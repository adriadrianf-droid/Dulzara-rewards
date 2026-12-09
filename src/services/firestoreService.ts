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
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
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
  UserProfile,
} from '../types/loyalty';
import {
  DEFAULT_PROGRAM_SETTINGS,
  generateMemberCode,
  LEGAL_DOC_VERSION,
} from '../utils/loyaltyRules';

export interface PaginatedResult<T> {
  items: T[];
  lastCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

// In-memory TTL cache (5 minutes) & in-flight deduplication to minimize Firestore reads
const CACHE_TTL_MS = 5 * 60 * 1000;
let settingsCache: { data: ProgramSettings; expiresAt: number } | null = null;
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
  settingsCache = null;
}

/**
 * Reads centralized public program configuration with 5-minute client caching.
 */
export async function fetchPublicProgramSettings(): Promise<ProgramSettings> {
  const now = Date.now();
  if (settingsCache && settingsCache.expiresAt > now) {
    return settingsCache.data;
  }

  return dedupe('settings/public_program', async () => {
    const path = 'settings/public_program';
    try {
      const snap = await getDoc(doc(db, 'settings', 'public_program'));
      const data = snap.exists()
        ? ({ ...DEFAULT_PROGRAM_SETTINGS, ...snap.data() } as ProgramSettings)
        : DEFAULT_PROGRAM_SETTINGS;
      settingsCache = { data, expiresAt: Date.now() + CACHE_TTL_MS };
      return data;
    } catch {
      // Fallback to default read-only values if public doc hasn't been initialized yet
      return DEFAULT_PROGRAM_SETTINGS;
    }
  });
}

export async function getMemberProfile(uid: string): Promise<UserProfile | null> {
  return dedupe(`users/${uid}`, async () => {
    const path = `users/${uid}`;
    try {
      const snap = await getDoc(doc(db, 'users', uid));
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
      const snap = await getDoc(doc(db, 'loyaltyAccounts', uid));
      if (!snap.exists()) return null;
      return snap.data() as LoyaltyAccount;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  });
}

/**
 * Atomically initializes a new member's profile, zero-balance loyaltyAccount,
 * and immutable Colombian Ley 1581 consent records in a single writeBatch.
 */
export async function createInitialMemberRecords(params: {
  uid: string;
  displayName: string;
  email: string;
  whatsapp: string;
  marketingOptIn: boolean;
  referredByCode?: string;
}): Promise<{ profile: UserProfile; account: LoyaltyAccount }> {
  const memberCode = generateMemberCode(params.uid);
  const now = serverTimestamp();

  const profilePayload: Record<string, unknown> = {
    uid: params.uid,
    memberCode,
    displayName: params.displayName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    email: params.email.trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
    whatsapp: params.whatsapp.trim().slice(0, SCHEMA_LIMITS.WHATSAPP_MAX),
    marketingOptIn: Boolean(params.marketingOptIn),
    preferences: [],
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };

  if (params.referredByCode && params.referredByCode.trim()) {
    profilePayload.referredByCode = params.referredByCode.trim().toUpperCase().slice(0, 24);
  }

  const loyaltyPayload = {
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

  const termsConsentId = `consent_${params.uid.slice(0, 16)}_terms_${Date.now()}`;
  const marketingConsentId = `consent_${params.uid.slice(0, 16)}_mkt_${Date.now()}`;

  const batch = writeBatch(db);
  batch.set(doc(db, 'users', params.uid), profilePayload);
  batch.set(doc(db, 'loyaltyAccounts', params.uid), loyaltyPayload);
  batch.set(doc(db, 'consentRecords', termsConsentId), {
    userId: params.uid,
    purpose: 'program_terms_and_data',
    granted: true,
    version: LEGAL_DOC_VERSION,
    source: 'registration',
    createdAt: now,
  });
  batch.set(doc(db, 'consentRecords', marketingConsentId), {
    userId: params.uid,
    purpose: 'commercial_marketing',
    granted: Boolean(params.marketingOptIn),
    version: LEGAL_DOC_VERSION,
    source: 'registration',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }

  return {
    profile: {
      uid: params.uid,
      memberCode,
      displayName: profilePayload.displayName as string,
      email: profilePayload.email as string,
      whatsapp: profilePayload.whatsapp as string,
      referredByCode: profilePayload.referredByCode as string | undefined,
      marketingOptIn: Boolean(params.marketingOptIn),
      preferences: [],
      status: 'active',
    },
    account: loyaltyPayload,
  };
}

/**
 * Updates only voluntary, non-privileged fields on users/{uid} and logs consent changes.
 */
export async function updateMemberProfileFields(params: {
  uid: string;
  displayName: string;
  whatsapp: string;
  birthDate?: string;
  marketingOptIn: boolean;
  previousMarketingOptIn: boolean;
  preferences: string[];
}): Promise<void> {
  const now = serverTimestamp();
  const batch = writeBatch(db);

  const updates: Record<string, unknown> = {
    displayName: params.displayName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
    whatsapp: params.whatsapp.trim().slice(0, SCHEMA_LIMITS.WHATSAPP_MAX),
    marketingOptIn: Boolean(params.marketingOptIn),
    preferences: params.preferences.slice(0, SCHEMA_LIMITS.PREFERENCES_MAX),
    updatedAt: now,
  };

  if (params.birthDate && params.birthDate.trim()) {
    updates.birthDate = params.birthDate.trim().slice(0, 10);
  } else {
    updates.birthDate = '';
  }

  batch.update(doc(db, 'users', params.uid), updates);

  if (params.marketingOptIn !== params.previousMarketingOptIn) {
    const consentId = `consent_${params.uid.slice(0, 16)}_mkt_${Date.now()}`;
    batch.set(doc(db, 'consentRecords', consentId), {
      userId: params.uid,
      purpose: 'commercial_marketing',
      granted: Boolean(params.marketingOptIn),
      version: LEGAL_DOC_VERSION,
      source: 'profile_update',
      createdAt: now,
    });
  }

  try {
    await batch.commit();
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
      deletionReason: reason.trim().slice(0, SCHEMA_LIMITS.DELETION_REASON_MAX) || 'Solicitud voluntaria de la clienta',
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
  const path = `admins/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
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

export async function saveProgramSettingsWithAudit(params: {
  settings: Omit<ProgramSettings, 'updatedAt' | 'updatedBy'>;
  actorUid: string;
  actorEmail: string;
  reason: string;
}): Promise<ProgramSettings> {
  const now = serverTimestamp();
  const auditId = `audit_${Date.now()}_${params.actorUid.slice(0, 8)}`;

  const payload: Record<string, unknown> = {
    ...params.settings,
    version: Math.max(1, Math.trunc(params.settings.version)),
    brandName: params.settings.brandName.trim().slice(0, 80),
    logoUrl: (params.settings.logoUrl ?? '').trim().slice(0, SCHEMA_LIMITS.LOGO_URL_MAX),
    storeUrl: params.settings.storeUrl.trim().slice(0, SCHEMA_LIMITS.STORE_URL_MAX),
    whatsappNumber: params.settings.whatsappNumber.trim().slice(0, 24),
    copPerPoint: Math.max(100, Math.trunc(params.settings.copPerPoint)),
    copValuePerPoint: Math.max(1, Math.trunc(params.settings.copValuePerPoint)),
    welcomeBonusPoints: Math.max(0, Math.trunc(params.settings.welcomeBonusPoints)),
    minRedeemPoints: Math.max(1, Math.trunc(params.settings.minRedeemPoints)),
    minRedeemOrderCop: Math.max(0, Math.trunc(params.settings.minRedeemOrderCop)),
    maxRedeemDiscountPercent: Math.min(50, Math.max(1, Math.trunc(params.settings.maxRedeemDiscountPercent))),
    pointsExpirationDays: Math.min(730, Math.max(30, Math.trunc(params.settings.pointsExpirationDays))),
    referralReferrerPoints: Math.max(0, Math.trunc(params.settings.referralReferrerPoints)),
    referralNewCustomerDiscountCop: Math.max(0, Math.trunc(params.settings.referralNewCustomerDiscountCop)),
    referralMinOrderCop: Math.max(0, Math.trunc(params.settings.referralMinOrderCop)),
    referralMonthlyCap: Math.min(100, Math.max(0, Math.trunc(params.settings.referralMonthlyCap))),
    tiersEnabled: Boolean(params.settings.tiersEnabled),
    pointsModuleEnabled: Boolean(params.settings.pointsModuleEnabled),
    referralsModuleEnabled: Boolean(params.settings.referralsModuleEnabled),
    updatedBy: params.actorEmail,
    updatedAt: now,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'settings', 'public_program'), payload);
  batch.set(doc(db, 'auditLogs', auditId), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'update_program_settings',
    targetCollection: 'settings',
    targetId: 'public_program',
    reason: params.reason.trim().slice(0, SCHEMA_LIMITS.AUDIT_REASON_MAX),
    summary: `Actualización configuración v${payload.version}: 1 pt/$${payload.copPerPoint} COP, valor $${payload.copValuePerPoint} COP, niveles=${payload.tiersEnabled ? 'activos' : 'piloto'}`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/public_program');
  }

  invalidateProgramSettingsCache();
  return payload as unknown as ProgramSettings;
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
