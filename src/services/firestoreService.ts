import {
  collection,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  QueryDocumentSnapshot,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  DocumentData,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  AdminRole,
  AdminUserRecord,
  AuditLog,
  LoyaltyAccount,
  NotificationItem,
  OrderRecord,
  PointsTransaction,
  ProgramSettings,
  ReferralRecord,
  SCHEMA_LIMITS,
  SettingsHistoryRecord,
  UserProfile,
} from '../types/loyalty';
import {
  buildProgramSettingsWritePayload,
  DEFAULT_PROGRAM_SETTINGS,
  generateMemberCode,
  LEGAL_DOC_VERSION,
  normalizeProgramSettings,
  safeBoundedInt,
} from '../utils/loyaltyRules';
import {
  computeNameInitials,
  formatPublicBestieName,
} from '../utils/bestiesEngine';
import { computeSettingsDiff } from '../utils/operationsEngine';
import {
  firestoreQuotaBreaker,
  invalidateCachedPublicSettings,
  isPublicSettingsCacheFresh,
  readCachedPublicSettings,
  recordClientCacheHit,
  recordClientRead,
  recordClientWrite,
  withExponentialBackoff,
  writeCachedPublicSettings,
} from '../utils/resilienceEngine';
import { validateProgramSettingsPayload } from '../utils/securityGuard';

export interface PaginatedResult<T> {
  items: T[];
  lastCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

// Versioned memory + localStorage TTL cache & in-flight deduplication to minimize Firestore reads
let settingsMemoryCache: { data: ProgramSettings; cachedAtMs: number } | null = null;
const inflightRequests = new Map<string, Promise<unknown>>();

function dedupe<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inflightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const promise = fetcher().finally(() => {
    inflightRequests.delete(key);
  });
  inflightRequests.set(key, promise);
  return promise;
}

export function invalidateProgramSettingsCache() {
  settingsMemoryCache = null;
  invalidateCachedPublicSettings();
}

/**
 * Reads centralized public program configuration with versioned memory + localStorage TTL
 * caching (adapting to operationalMode) and exponential backoff on transient errors.
 * Financial transactions still pass { forceNetwork: true } when authoritative rules are required.
 */
export async function fetchPublicProgramSettings(options?: {
  forceNetwork?: boolean;
}): Promise<ProgramSettings> {
  const now = Date.now();
  const forceNetwork = Boolean(options?.forceNetwork);

  if (!forceNetwork) {
    if (
      settingsMemoryCache &&
      isPublicSettingsCacheFresh(
        {
          settings: settingsMemoryCache.data,
          version: settingsMemoryCache.data.version ?? 1,
          cachedAtMs: settingsMemoryCache.cachedAtMs,
        },
        now
      )
    ) {
      recordClientCacheHit('settings/public_program (memory)');
      return settingsMemoryCache.data;
    }

    const stored = readCachedPublicSettings();
    if (stored && isPublicSettingsCacheFresh(stored, now)) {
      const normalized = normalizeProgramSettings(stored.settings);
      settingsMemoryCache = { data: normalized, cachedAtMs: stored.cachedAtMs };
      recordClientCacheHit('settings/public_program (localStorage)');
      return normalized;
    }
  }

  if (!firestoreQuotaBreaker.canAttempt(now)) {
    const fallback = readCachedPublicSettings()?.settings;
    return fallback ? normalizeProgramSettings(fallback) : DEFAULT_PROGRAM_SETTINGS;
  }

  return dedupe(forceNetwork ? 'settings/public_program:force' : 'settings/public_program', async () => {
    try {
      const snap = await withExponentialBackoff(
        () => getDoc(doc(db, 'settings', 'public_program')),
        { maxAttempts: 2, breaker: firestoreQuotaBreaker }
      );
      recordClientRead(1, 'settings/public_program');
      const data = normalizeProgramSettings(
        snap.exists() ? (snap.data() as Partial<ProgramSettings>) : null
      );
      const savedAt = Date.now();
      settingsMemoryCache = { data, cachedAtMs: savedAt };
      writeCachedPublicSettings(data, savedAt);
      return data;
    } catch {
      const fallback = readCachedPublicSettings()?.settings;
      return fallback ? normalizeProgramSettings(fallback) : DEFAULT_PROGRAM_SETTINGS;
    }
  });
}

export async function getMemberProfile(uid: string): Promise<UserProfile | null> {
  return dedupe(`users/${uid}`, async () => {
    const path = `users/${uid}`;
    try {
      const snap = await withExponentialBackoff(
        () => getDoc(doc(db, 'users', uid)),
        { maxAttempts: 2, breaker: firestoreQuotaBreaker }
      );
      recordClientRead(1, 'users/{uid}');
      if (!snap.exists()) return null;
      return snap.data() as UserProfile;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  });
}

export async function getLoyaltyAccount(uid: string): Promise<LoyaltyAccount | null> {
  return dedupe(`loyaltyAccounts/${uid}`, async () => {
    const path = `loyaltyAccounts/${uid}`;
    try {
      const snap = await withExponentialBackoff(
        () => getDoc(doc(db, 'loyaltyAccounts', uid)),
        { maxAttempts: 2, breaker: firestoreQuotaBreaker }
      );
      recordClientRead(1, 'loyaltyAccounts/{uid}');
      if (!snap.exists()) return null;
      return snap.data() as LoyaltyAccount;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  });
}

/**
 * Idempotent & recoverable member initialization:
 * - Safely recovers partial signups (e.g., Auth succeeded but Firestore failed midway)
 *   without duplicating records or overwriting existing balances.
 * - Eliminates unnecessary registration writes by deferring `bestieProfiles/{uid}` to
 *   lazy Besties initialization (already handled seamlessly by `ensureMemberBestieSetup`)
 *   and skipping the redundant `commercial_marketing` consent doc when opt-in is false.
 *   Result: 4 writes on standard signup (users + loyaltyAccounts + terms consent + bestieDirectory),
 *   5 writes if marketing opt-in or referral is included.
 */
export async function createInitialMemberRecords(params: {
  uid: string;
  displayName: string;
  email: string;
  whatsapp: string;
  marketingOptIn: boolean;
  referredByCode?: string;
  termsVersion?: string;
}): Promise<{ profile: UserProfile; account: LoyaltyAccount }> {
  const memberCode = generateMemberCode(params.uid);
  const now = serverTimestamp();
  const effectiveTermsVersion = (params.termsVersion || LEGAL_DOC_VERSION).trim().slice(0, 32);

  // Check existing documents first to guarantee idempotency on recovery retries
  const [existingProfileSnap, existingAccountSnap, existingDirectorySnap] = await Promise.all([
    getDoc(doc(db, 'users', params.uid)).catch(() => null),
    getDoc(doc(db, 'loyaltyAccounts', params.uid)).catch(() => null),
    getDoc(doc(db, 'bestieDirectory', memberCode)).catch(() => null),
  ]);
  recordClientRead(3, 'registration:idempotency-check');

  if (existingProfileSnap?.exists() && existingAccountSnap?.exists()) {
    return {
      profile: existingProfileSnap.data() as UserProfile,
      account: existingAccountSnap.data() as LoyaltyAccount,
    };
  }

  const profilePayload: Record<string, unknown> = {
    uid: params.uid,
    memberCode,
    displayName: params.displayName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    email: params.email.trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
    whatsapp: params.whatsapp.trim().slice(0, SCHEMA_LIMITS.WHATSAPP_MAX),
    marketingOptIn: Boolean(params.marketingOptIn),
    preferences: [],
    acceptedTermsVersion: effectiveTermsVersion,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };

  let resolvedReferrerUid: string | null = null;
  const cleanRefCode = params.referredByCode
    ? params.referredByCode.trim().toUpperCase().slice(0, 24)
    : '';
  if (cleanRefCode) {
    profilePayload.referredByCode = cleanRefCode;
    try {
      const codeSnap = await getDoc(doc(db, 'referralCodes', cleanRefCode));
      recordClientRead(1, 'referralCodes/{code}');
      if (
        codeSnap.exists() &&
        codeSnap.data().active === true &&
        codeSnap.data().userId !== params.uid
      ) {
        resolvedReferrerUid = String(codeSnap.data().userId);
      }
    } catch {
      // Non-blocking: admin can still link referral manually before first purchase
    }
  }

  const loyaltyPayload: LoyaltyAccount = {
    userId: params.uid,
    availablePoints: 0,
    pendingPoints: 0,
    reservedPoints: 0,
    lifetimePointsEarned: 0,
    lifetimePointsRedeemed: 0,
    qualifyingSpend12mCop: 0,
    tierId: 'sweet' as const,
    referralsCompletedCount: 0,
    updatedAt: now,
  };

  // Deterministic consent doc IDs prevent duplicates if a registration batch is retried
  const uidShort = params.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
  const termsConsentId = `consent_${uidShort}_terms_reg`;
  const marketingConsentId = `consent_${uidShort}_mkt_reg`;

  const batch = writeBatch(db);
  let writesCount = 0;

  if (!existingProfileSnap?.exists()) {
    batch.set(doc(db, 'users', params.uid), profilePayload);
    writesCount += 1;
    batch.set(doc(db, 'consentRecords', termsConsentId), {
      userId: params.uid,
      purpose: 'program_terms_and_data',
      granted: true,
      version: effectiveTermsVersion,
      source: 'registration',
      createdAt: now,
    });
    writesCount += 1;
    if (params.marketingOptIn) {
      batch.set(doc(db, 'consentRecords', marketingConsentId), {
        userId: params.uid,
        purpose: 'commercial_marketing',
        granted: true,
        version: effectiveTermsVersion,
        source: 'registration',
        createdAt: now,
      });
      writesCount += 1;
    }
  }

  if (!existingAccountSnap?.exists()) {
    batch.set(doc(db, 'loyaltyAccounts', params.uid), loyaltyPayload);
    writesCount += 1;
  }

  if (resolvedReferrerUid && cleanRefCode && !existingProfileSnap?.exists()) {
    batch.set(doc(db, 'referrals', `ref_${params.uid}`), {
      referrerUserId: resolvedReferrerUid,
      referredUserId: params.uid,
      referralCode: cleanRefCode,
      referredDisplayLabel:
        params.displayName.trim().split(' ')[0].slice(0, 60) || 'Amiga Dulzara',
      status: 'pending_first_order',
      rewardPoints: 0,
      createdAt: now,
      updatedAt: now,
    });
    writesCount += 1;
  }

  // Keep zero-PII Bestie directory ready for immediate code sharing;
  // defer bestieProfiles/{uid} until first Besties module access (saves 1 write per signup).
  if (!existingDirectorySnap?.exists()) {
    const publicBestieName = formatPublicBestieName(params.displayName);
    const bestieInitials = computeNameInitials(params.displayName);
    batch.set(doc(db, 'bestieDirectory', memberCode), {
      code: memberCode,
      userId: params.uid,
      publicName: publicBestieName,
      initials: bestieInitials,
      active: true,
      updatedAt: now,
    });
    writesCount += 1;
  }

  if (writesCount > 0) {
    try {
      await batch.commit();
      recordClientWrite(writesCount, 'registration:init-member');
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
    }
  }

  return {
    profile: existingProfileSnap?.exists()
      ? (existingProfileSnap.data() as UserProfile)
      : {
          uid: params.uid,
          memberCode,
          displayName: profilePayload.displayName as string,
          email: profilePayload.email as string,
          whatsapp: profilePayload.whatsapp as string,
          referredByCode: profilePayload.referredByCode as string | undefined,
          marketingOptIn: Boolean(params.marketingOptIn),
          preferences: [],
          acceptedTermsVersion: effectiveTermsVersion,
          status: 'active',
        },
    account: existingAccountSnap?.exists()
      ? (existingAccountSnap.data() as LoyaltyAccount)
      : loyaltyPayload,
  };
}

/**
 * Records explicit member acceptance of an updated terms version when required by admin.
 */
export async function acceptUpdatedTermsVersion(params: {
  uid: string;
  termsVersion: string;
}): Promise<void> {
  const cleanVersion = params.termsVersion.trim().slice(0, 32) || LEGAL_DOC_VERSION;
  const now = serverTimestamp();
  const batch = writeBatch(db);
  batch.update(doc(db, 'users', params.uid), {
    acceptedTermsVersion: cleanVersion,
    updatedAt: now,
  });
  batch.set(doc(db, 'consentRecords', `consent_${params.uid.slice(0, 16)}_terms_${Date.now()}`), {
    userId: params.uid,
    purpose: 'program_terms_and_data',
    granted: true,
    version: cleanVersion,
    source: 'profile_update',
    createdAt: now,
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${params.uid}`);
  }
}

/**
 * Updates only voluntary, non-privileged fields on users/{uid} and logs consent changes.
 * Skips Firestore write completely when no field actually changed (zero no-op writes).
 */
export async function updateMemberProfileFields(params: {
  uid: string;
  displayName: string;
  whatsapp: string;
  birthDate?: string;
  marketingOptIn: boolean;
  previousMarketingOptIn: boolean;
  preferences: string[];
  termsVersion?: string;
  previousProfile?: Pick<UserProfile, 'displayName' | 'whatsapp' | 'birthDate' | 'preferences'>;
}): Promise<{ changed: boolean }> {
  const nextName = params.displayName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  const nextWhatsapp = params.whatsapp.trim().slice(0, SCHEMA_LIMITS.WHATSAPP_MAX);
  const nextBirth = params.birthDate?.trim() ? params.birthDate.trim().slice(0, 10) : '';
  const nextPrefs = params.preferences.slice(0, SCHEMA_LIMITS.PREFERENCES_MAX);

  if (
    params.previousProfile &&
    params.previousProfile.displayName === nextName &&
    params.previousProfile.whatsapp === nextWhatsapp &&
    (params.previousProfile.birthDate || '') === nextBirth &&
    params.marketingOptIn === params.previousMarketingOptIn &&
    JSON.stringify(params.previousProfile.preferences ?? []) === JSON.stringify(nextPrefs)
  ) {
    return { changed: false };
  }

  const now = serverTimestamp();
  const batch = writeBatch(db);

  const updates: Record<string, unknown> = {
    displayName: nextName,
    whatsapp: nextWhatsapp,
    marketingOptIn: Boolean(params.marketingOptIn),
    preferences: nextPrefs,
    birthDate: nextBirth,
    updatedAt: now,
  };

  batch.update(doc(db, 'users', params.uid), updates);
  let writes = 1;

  if (params.marketingOptIn !== params.previousMarketingOptIn) {
    const consentId = `consent_${params.uid.slice(0, 16)}_mkt_${Date.now()}`;
    batch.set(doc(db, 'consentRecords', consentId), {
      userId: params.uid,
      purpose: 'commercial_marketing',
      granted: Boolean(params.marketingOptIn),
      version: (params.termsVersion || LEGAL_DOC_VERSION).trim().slice(0, 32),
      source: 'profile_update',
      createdAt: now,
    });
    writes += 1;
  }

  try {
    await batch.commit();
    recordClientWrite(writes, 'users/{uid}:profile-update');
    return { changed: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${params.uid}`);
  }
}

export async function submitAccountDeletionRequest(
  uid: string,
  reason: string
): Promise<void> {
  const path = `users/${uid}`;
  const now = serverTimestamp();
  try {
    await updateDoc(doc(db, 'users', uid), {
      status: 'deletion_requested',
      deletionRequestedAt: now,
      deletionReason:
        reason.trim().slice(0, SCHEMA_LIMITS.DELETION_REASON_MAX) ||
        'Solicitud voluntaria de la clienta',
      updatedAt: now,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Cursor-paginated queries for member data (strictly bounded with limit).
 */
export async function fetchMemberTransactionsPage(
  uid: string,
  pageSize = 10,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<PointsTransaction>> {
  const path = 'pointsTransactions';
  try {
    const constraints = [
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as PointsTransaction),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMemberOrdersPage(
  uid: string,
  pageSize = 10,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<OrderRecord>> {
  const path = 'orders';
  try {
    const constraints = [
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as OrderRecord),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMemberReferralsPage(
  uid: string,
  pageSize = 10,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<ReferralRecord>> {
  const path = 'referrals';
  try {
    const constraints = [
      where('referrerUserId', '==', uid),
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as ReferralRecord),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchMemberNotificationsPage(
  uid: string,
  pageSize = 10,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<NotificationItem>> {
  const path = 'notifications';
  try {
    const constraints = [
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as NotificationItem),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function markNotificationAsRead(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ============================================================================
// Admin Operations (Server-Verified + Firestore RBAC Protected)
// ============================================================================

export async function checkAdminDocument(uid: string): Promise<AdminUserRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    recordClientRead(1, 'admins/{uid}');
    if (!snap.exists()) return null;
    return snap.data() as AdminUserRecord;
  } catch {
    return null;
  }
}

export interface AdminCountsSummary {
  totalMembers: number;
  totalOrders: number;
  totalAuditLogs: number;
  totalReferrals: number;
}

/**
 * Uses Firestore aggregation getCountFromServer() for ultra-low quota cost.
 */
export async function fetchAdminCountsSummary(): Promise<AdminCountsSummary> {
  try {
    const [membersSnap, ordersSnap, auditSnap, referralsSnap] = await Promise.all([
      getCountFromServer(collection(db, 'users')),
      getCountFromServer(collection(db, 'orders')),
      getCountFromServer(collection(db, 'auditLogs')),
      getCountFromServer(collection(db, 'referrals')),
    ]);
    return {
      totalMembers: membersSnap.data().count,
      totalOrders: ordersSnap.data().count,
      totalAuditLogs: auditSnap.data().count,
      totalReferrals: referralsSnap.data().count,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admin-aggregates');
  }
}

export async function fetchAdminMembersPage(
  pageSize = 15,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<UserProfile>> {
  const path = 'users';
  try {
    const constraints = [
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((d) => d.data() as UserProfile),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAdminAuditLogsPage(
  pageSize = 15,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<AuditLog>> {
  const path = 'auditLogs';
  try {
    const constraints = [
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as AuditLog),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function verifySettingsUpdateWithServerIfAvailable(payload: {
  previousSettings: ProgramSettings;
  nextSettings: ProgramSettings;
  reason: string;
  restoredFromVersion?: number;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  try {
    const token = await currentUser.getIdToken();
    const res = await fetch('/api/settings/validate-update', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (res.status === 404 || res.status === 405 || res.status === 503) {
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data?.error) {
        throw new Error(String(data.error));
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message && !err.message.includes('fetch')) {
      throw err;
    }
  }
}

/**
 * Atomically saves the full 6-category ProgramSettings document, writes an immutable
 * SettingsHistoryRecord snapshot for safe rollback, and logs both AuditLog & SecurityEvent.
 */
export async function saveProgramSettingsWithAudit(params: {
  settings: Omit<ProgramSettings, 'updatedAt' | 'updatedBy'>;
  previousSettings?: ProgramSettings;
  actorUid: string;
  actorEmail: string;
  reason: string;
  restoredFromVersion?: number;
}): Promise<ProgramSettings> {
  const cleanReason = params.reason.trim().slice(0, SCHEMA_LIMITS.AUDIT_REASON_MAX);
  if (cleanReason.length < 3) {
    throw new Error('Ingresa un motivo claro para el historial de cambios.');
  }

  // Ensure Firestore receives a fresh JWT when email_verified was recently updated
  const currentUser = auth.currentUser;
  if (currentUser) {
    const tokenResult = await currentUser.getIdTokenResult().catch(() => null);
    if (currentUser.emailVerified && tokenResult?.claims?.email_verified !== true) {
      await currentUser.getIdToken(true).catch(() => undefined);
    }
  }

  const effectiveActorUid = (currentUser?.uid || params.actorUid).trim();
  const rawActorEmail = (currentUser?.email || params.actorEmail || 'admin@dulzara.co').trim();
  const effectiveActorEmail = (rawActorEmail.length >= 5 ? rawActorEmail : 'admin@dulzara.co').slice(0, 180);

  const previous = normalizeProgramSettings(
    params.previousSettings ?? (await fetchPublicProgramSettings())
  );
  const normalizedCandidate = normalizeProgramSettings({
    ...params.settings,
    multiBestiesConfigVersion: 2,
  });

  const validation = validateProgramSettingsPayload(normalizedCandidate);
  if (!validation.valid) {
    throw new Error(validation.errors[0] || 'La configuración contiene parámetros inválidos.');
  }

  // Server-side cross-validation when Express server is available
  await verifySettingsUpdateWithServerIfAvailable({
    previousSettings: previous,
    nextSettings: normalizedCandidate,
    reason: cleanReason,
    ...(params.restoredFromVersion ? { restoredFromVersion: params.restoredFromVersion } : {}),
  });

  const snapshotForHistory = buildProgramSettingsWritePayload(
    normalizedCandidate,
    effectiveActorEmail
  );
  const safeVersion = Number(snapshotForHistory.version);
  const safePreviousVersion = safeBoundedInt(previous.version, 0, 0);
  const safeRestoredFromVersion =
    params.restoredFromVersion !== undefined
      ? safeBoundedInt(params.restoredFromVersion, 1, 1)
      : undefined;

  const now = serverTimestamp();
  const nowMs = Date.now();
  const uidSuffix = effectiveActorUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || 'admin';
  const auditId = `audit_${nowMs}_${uidSuffix}`;
  const historyId = `v${safeVersion}_${nowMs}`;
  const secEventId = `sec_cfg_${nowMs}_${uidSuffix}`;
  const diffs = computeSettingsDiff(previous, normalizedCandidate);

  const payload: Record<string, unknown> = {
    ...snapshotForHistory,
    updatedAt: now,
  };

  const historyDoc: Record<string, unknown> = {
    version: safeVersion,
    previousVersion: safePreviousVersion,
    actorUid: effectiveActorUid,
    actorEmail: effectiveActorEmail,
    reason: cleanReason,
    changesCount: diffs.length,
    changes: diffs.slice(0, 80),
    snapshot: snapshotForHistory,
    ...(safeRestoredFromVersion ? { restoredFromVersion: safeRestoredFromVersion } : {}),
    createdAt: now,
  };

  const summaryText = safeRestoredFromVersion
    ? `Restaurada configuración desde v${safeRestoredFromVersion} como v${safeVersion} (${diffs.length} cambios)`
    : `Actualización configuración v${safeVersion} (${diffs.length} cambios): ${payload.pointsPerEarnUnit} pt/$${payload.copPerPoint} COP, valor $${payload.copValuePerPoint} COP, Besties ${payload.bestiesPointsPerUnit}/$${payload.bestiesCopPerPoint} COP`;

  const commitSettingsBatch = async () => {
    const batch = writeBatch(db);
    batch.set(doc(db, 'settings', 'public_program'), payload);
    batch.set(doc(db, 'settingsHistory', historyId), historyDoc);
    batch.set(doc(db, 'auditLogs', auditId), {
      actorUid: effectiveActorUid,
      actorEmail: effectiveActorEmail,
      action: safeRestoredFromVersion ? 'restore_program_settings' : 'update_program_settings',
      targetCollection: 'settings',
      targetId: 'public_program',
      reason: cleanReason,
      summary: summaryText.slice(0, 400),
      createdAt: now,
    });
    batch.set(doc(db, 'securityEvents', secEventId), {
      eventType: safeRestoredFromVersion ? 'settings_restored' : 'settings_updated',
      severity: validation.warnings.length > 0 || diffs.length >= 4 ? 'warning' : 'info',
      actorUid: effectiveActorUid,
      actorEmail: effectiveActorEmail,
      targetId: `settings_v${safeVersion}`,
      summary: summaryText.slice(0, 400),
      createdAt: now,
    });
    await batch.commit();
  };

  try {
    await commitSettingsBatch();
  } catch (firstError) {
    const errCode =
      firstError && typeof firstError === 'object' && 'code' in firstError
        ? String((firstError as { code?: unknown }).code)
        : '';
    if (errCode === 'permission-denied' && auth.currentUser) {
      await auth.currentUser.getIdToken(true).catch(() => undefined);
      try {
        await commitSettingsBatch();
      } catch (retryError) {
        handleFirestoreError(retryError, OperationType.WRITE, 'settings/public_program');
      }
    } else {
      handleFirestoreError(firstError, OperationType.WRITE, 'settings/public_program');
    }
  }

  invalidateProgramSettingsCache();
  const savedNormalized = normalizeProgramSettings(
    snapshotForHistory as Partial<ProgramSettings>
  );
  writeCachedPublicSettings(savedNormalized);
  recordClientWrite(4, 'settings/public_program+audit');
  return savedNormalized;
}

/**
 * Fetches immutable version history of ProgramSettings for audit and safe 1-click restore.
 */
export async function fetchSettingsHistory(maxItems = 25): Promise<SettingsHistoryRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'settingsHistory'),
        orderBy('createdAt', 'desc'),
        limit(maxItems)
      )
    );
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as SettingsHistoryRecord);
  } catch {
    try {
      const fallback = await getDocs(query(collection(db, 'settingsHistory'), limit(maxItems)));
      return fallback.docs
        .map((d) => ({ id: d.id, ...d.data() }) as SettingsHistoryRecord)
        .sort((a, b) => (b.version || 0) - (a.version || 0));
    } catch {
      return [];
    }
  }
}

export async function registerAdminUserWithAudit(params: {
  targetUid: string;
  targetEmail: string;
  role: AdminRole;
  actorUid: string;
  actorEmail: string;
  reason: string;
}): Promise<void> {
  const now = serverTimestamp();
  const auditId = `audit_admin_${Date.now()}_${params.actorUid.slice(0, 8)}`;

  const batch = writeBatch(db);
  batch.set(doc(db, 'admins', params.targetUid.trim()), {
    uid: params.targetUid.trim(),
    email: params.targetEmail.trim().toLowerCase(),
    role: params.role,
    grantedBy: params.actorEmail,
    createdAt: now,
  });
  batch.set(doc(db, 'auditLogs', auditId), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'grant_admin_role',
    targetCollection: 'admins',
    targetId: params.targetUid.trim(),
    reason: params.reason.trim().slice(0, SCHEMA_LIMITS.AUDIT_REASON_MAX),
    summary: `Rol administrativo '${params.role}' asignado a ${params.targetEmail.trim().toLowerCase()}`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `admins/${params.targetUid}`);
  }
}
