import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BestieConnectionRecord,
  BestieDirectoryEntry,
  BestieProfileRecord,
  BestieRequestRecord,
  PointsTransaction,
  ProgramSettings,
  UserProfile,
} from '../types/loyalty';
import {
  BestieSuspiciousSignal,
  buildBestieConnectionId,
  buildBestieRequestId,
  buildDefaultBestieProfile,
  computeNameInitials,
  detectSuspiciousBestiePatterns,
  formatPublicBestieName,
  getColombiaMonthKey,
  normalizeBestieLookupCode,
  validateBestieRequestAcceptance,
  validateBestieRequestCreation,
} from '../utils/bestiesEngine';
import { DEFAULT_PROGRAM_SETTINGS } from '../utils/loyaltyRules';

function getTsMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (val instanceof Date) return val.getTime();
  if (
    typeof val === 'object' &&
    val !== null &&
    'toMillis' in val &&
    typeof (val as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return 0;
}

/**
 * Optional server-side cross-validation against /api/besties/validate-action
 * (silently skipped when hosted statically without Express).
 */
async function verifyBestieActionWithServerIfAvailable(
  payload: Record<string, unknown>
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  try {
    const token = await currentUser.getIdToken();
    const res = await fetch('/api/besties/validate-action', {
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
 * Fetches all active Bestie connections for a given member (bounded read, sorted newest first).
 * Supports unlimited / multi-Besties per member.
 */
export async function fetchActiveBestieConnectionsForUser(
  uid: string,
  maxItems = 100
): Promise<BestieConnectionRecord[]> {
  if (!uid) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'bestieConnections'),
        where('memberIds', 'array-contains', uid),
        limit(maxItems)
      )
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as BestieConnectionRecord)
      .filter((c) => c.status === 'active')
      .sort((a, b) => getTsMs(b.connectedAt) - getTsMs(a.connectedAt));
  } catch {
    return [];
  }
}

/**
 * Seamlessly initializes bestieDirectory/{memberCode} and bestieProfiles/{uid}
 * for BOTH new and pre-existing members without altering existing accounts or referral history.
 */
export async function ensureMemberBestieSetup(
  profile: UserProfile
): Promise<BestieProfileRecord> {
  const profileRef = doc(db, 'bestieProfiles', profile.uid);
  const directoryRef = doc(db, 'bestieDirectory', profile.memberCode);

  const [profileSnap, directorySnap] = await Promise.all([
    getDoc(profileRef).catch(() => null),
    getDoc(directoryRef).catch(() => null),
  ]);

  const publicName = formatPublicBestieName(profile.displayName);
  const initials = computeNameInitials(profile.displayName);
  const now = serverTimestamp();

  if (!directorySnap?.exists()) {
    const dirPayload: Record<string, unknown> = {
      code: profile.memberCode,
      userId: profile.uid,
      publicName,
      initials,
      active: profile.status === 'active',
      updatedAt: now,
    };
    if (profile.photoUrl) dirPayload.photoUrl = profile.photoUrl;
    await setDoc(directoryRef, dirPayload).catch(() => {
      // Non-blocking if concurrent init already succeeded
    });
  }

  if (profileSnap?.exists()) {
    return profileSnap.data() as BestieProfileRecord;
  }

  const initialRecord = buildDefaultBestieProfile(profile);
  const firestorePayload: Record<string, unknown> = {
    ...initialRecord,
    updatedAt: now,
  };
  await setDoc(profileRef, firestorePayload).catch((error) => {
    handleFirestoreError(error, OperationType.WRITE, `bestieProfiles/${profile.uid}`);
  });
  return initialRecord;
}

/**
 * Zero-PII code lookup supporting personal memberCode (DUL-...) or legacy referral code (BESTIE-...).
 */
export async function lookupBestieByCode(
  rawCode: string
): Promise<BestieDirectoryEntry | null> {
  const code = normalizeBestieLookupCode(rawCode);
  if (code.length < 5) return null;

  // 1. Primary lookup: bestieDirectory/{DUL-...}
  const dirSnap = await getDoc(doc(db, 'bestieDirectory', code)).catch(() => null);
  if (dirSnap?.exists() && dirSnap.data().active) {
    return dirSnap.data() as BestieDirectoryEntry;
  }

  // 2. Fallback lookup if friend shared a BESTIE-... referral code
  if (code.startsWith('BESTIE-')) {
    const refCodeSnap = await getDoc(doc(db, 'referralCodes', code)).catch(() => null);
    if (refCodeSnap?.exists() && refCodeSnap.data().active) {
      const targetUid = String(refCodeSnap.data().userId);
      const bpSnap = await getDoc(doc(db, 'bestieProfiles', targetUid)).catch(() => null);
      if (bpSnap?.exists()) {
        const bp = bpSnap.data() as BestieProfileRecord;
        return {
          code: bp.personalCode,
          userId: bp.userId,
          publicName: bp.publicName,
          initials: bp.initials,
          ...(bp.photoUrl ? { photoUrl: bp.photoUrl } : {}),
          active: true,
        };
      }
    }
  }

  return null;
}

/**
 * Sends a mutual-acceptance Bestie request to another Dulzara member by code.
 * Supports unlimited or configurable multi-Besties while blocking duplicates & self-links.
 */
export async function sendBestieRequestTransaction(params: {
  fromProfile: UserProfile;
  targetCode: string;
  settings: ProgramSettings;
}): Promise<BestieRequestRecord> {
  const normalizedCode = normalizeBestieLookupCode(params.targetCode);
  if (normalizedCode.length < 5) {
    throw new Error('Ingresa un código personal válido (por ejemplo DUL-XXXXXX).');
  }

  // Ensure sender has bestieProfile & directory ready (supports older accounts)
  const senderProfileReady = await ensureMemberBestieSetup(params.fromProfile);

  const targetEntry = await lookupBestieByCode(normalizedCode);
  if (!targetEntry) {
    throw new Error(
      `No encontramos una clienta activa con el código "${normalizedCode}". Pídele a tu amiga que entre a su sección Dulzara Besties y verifique su código personal.`
    );
  }

  if (targetEntry.userId === params.fromProfile.uid) {
    throw new Error('No puedes vincularte contigo misma como Bestie.');
  }

  const forwardReqId = buildBestieRequestId(params.fromProfile.uid, targetEntry.userId);
  const reverseReqId = buildBestieRequestId(targetEntry.userId, params.fromProfile.uid);

  const [targetBpSnap, fwdPreSnap, revPreSnap, senderActiveConns] = await Promise.all([
    getDoc(doc(db, 'bestieProfiles', targetEntry.userId)).catch(() => null),
    getDoc(doc(db, 'bestieRequests', forwardReqId)).catch(() => null),
    getDoc(doc(db, 'bestieRequests', reverseReqId)).catch(() => null),
    fetchActiveBestieConnectionsForUser(params.fromProfile.uid, 100),
  ]);

  const targetBestieProfile = targetBpSnap?.exists()
    ? (targetBpSnap.data() as BestieProfileRecord)
    : null;

  const existingPending: BestieRequestRecord[] = [];
  if (fwdPreSnap?.exists() && fwdPreSnap.data().status === 'pending') {
    existingPending.push({ id: fwdPreSnap.id, ...fwdPreSnap.data() } as BestieRequestRecord);
  }
  if (revPreSnap?.exists() && revPreSnap.data().status === 'pending') {
    existingPending.push({ id: revPreSnap.id, ...revPreSnap.data() } as BestieRequestRecord);
  }

  const targetActiveCount =
    typeof targetBestieProfile?.activeConnectionsCount === 'number'
      ? targetBestieProfile.activeConnectionsCount
      : targetBestieProfile?.activeConnectionId
        ? 1
        : 0;

  // Server-side cross-validation
  await verifyBestieActionWithServerIfAvailable({
    action: 'send_request',
    targetUid: targetEntry.userId,
    fromBestieProfile: senderProfileReady,
    toBestieProfile: targetBestieProfile,
    existingPendingRequests: existingPending,
    existingActiveConnections: senderActiveConns.map((c) => ({
      memberIds: c.memberIds,
      status: c.status,
    })),
    fromActiveConnectionsCount: senderActiveConns.length,
    toActiveConnectionsCount: targetActiveCount,
    settings: params.settings,
  });

  try {
    return await runTransaction(db, async (tx) => {
      const fromBpRef = doc(db, 'bestieProfiles', params.fromProfile.uid);
      const toBpRef = doc(db, 'bestieProfiles', targetEntry.userId);
      const fwdRef = doc(db, 'bestieRequests', forwardReqId);
      const revRef = doc(db, 'bestieRequests', reverseReqId);

      const [fromBpSnap, toBpSnap, fwdSnap, revSnap] = await Promise.all([
        tx.get(fromBpRef),
        tx.get(toBpRef),
        tx.get(fwdRef),
        tx.get(revRef),
      ]);

      const fromBp = fromBpSnap.exists()
        ? (fromBpSnap.data() as BestieProfileRecord)
        : senderProfileReady;
      const toBp = toBpSnap.exists() ? (toBpSnap.data() as BestieProfileRecord) : null;

      const txPending: Pick<BestieRequestRecord, 'fromUserId' | 'toUserId' | 'status'>[] = [];
      if (fwdSnap.exists()) {
        txPending.push(fwdSnap.data() as BestieRequestRecord);
      }
      if (revSnap.exists()) {
        txPending.push(revSnap.data() as BestieRequestRecord);
      }

      const check = validateBestieRequestCreation({
        fromUid: params.fromProfile.uid,
        toUid: targetEntry.userId,
        fromBestieProfile: fromBp,
        toBestieProfile: toBp,
        existingPendingRequests: txPending,
        existingActiveConnections: senderActiveConns,
        fromActiveConnectionsCount: senderActiveConns.length,
        toActiveConnectionsCount:
          typeof toBp?.activeConnectionsCount === 'number'
            ? toBp.activeConnectionsCount
            : toBp?.activeConnectionId
              ? 1
              : 0,
        settings: params.settings,
      });

      if (!check.valid) {
        throw new Error(check.error || 'No se pudo enviar la solicitud Bestie.');
      }

      const now = serverTimestamp();
      const nowMs = Date.now();

      const reqPayload: Record<string, unknown> = {
        fromUserId: params.fromProfile.uid,
        fromCode: fromBp.personalCode,
        fromName: fromBp.publicName,
        fromInitials: fromBp.initials,
        ...(fromBp.photoUrl ? { fromPhotoUrl: fromBp.photoUrl } : {}),
        toUserId: targetEntry.userId,
        toCode: targetEntry.code,
        toName: targetEntry.publicName,
        toInitials: targetEntry.initials,
        status: 'pending',
        createdAt: fwdSnap.exists() ? fwdSnap.data().createdAt : now,
        updatedAt: now,
      };

      tx.set(fwdRef, reqPayload);

      // Privacy-safe in-app notification for recipient (ZERO PII)
      tx.set(doc(db, 'notifications', `notif_breq_${forwardReqId.slice(0, 22)}_${nowMs}`), {
        userId: targetEntry.userId,
        type: 'bestie_request',
        title: '¡Tienes una solicitud Bestie!',
        body: `${fromBp.publicName} quiere conectar contigo como Dulzara Bestie para ganar puntos juntas.`,
        read: false,
        createdAt: now,
      });

      return { id: forwardReqId, ...reqPayload } as unknown as BestieRequestRecord;
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Bestie') ||
        error.message.includes('solicitud') ||
        error.message.includes('código') ||
        error.message.includes('esperar') ||
        error.message.includes('conectada') ||
        error.message.includes('límite') ||
        error.message.includes('máximo') ||
        error.message.includes('clienta'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `bestieRequests/${forwardReqId}`);
  }
}

/**
 * Atomically accepts an incoming Bestie request, creating a new reciprocal connection
 * alongside any existing active Bestie connections. Awards ZERO points upon acceptance.
 */
export async function acceptBestieRequestTransaction(params: {
  requestId: string;
  actorProfile: UserProfile;
  settings: ProgramSettings;
}): Promise<{ connectionId: string; partnerName: string }> {
  await ensureMemberBestieSetup(params.actorProfile);

  const preReqSnap = await getDoc(doc(db, 'bestieRequests', params.requestId)).catch(() => null);
  if (!preReqSnap?.exists()) {
    throw new Error('No encontramos esta solicitud Bestie.');
  }
  const preReq = { id: preReqSnap.id, ...preReqSnap.data() } as BestieRequestRecord;

  const [preFromSnap, preToSnap, actorActiveConns] = await Promise.all([
    getDoc(doc(db, 'bestieProfiles', preReq.fromUserId)).catch(() => null),
    getDoc(doc(db, 'bestieProfiles', preReq.toUserId)).catch(() => null),
    fetchActiveBestieConnectionsForUser(params.actorProfile.uid, 100),
  ]);

  const preFromBp = preFromSnap?.exists() ? (preFromSnap.data() as BestieProfileRecord) : null;
  const fromActiveCount =
    typeof preFromBp?.activeConnectionsCount === 'number'
      ? preFromBp.activeConnectionsCount
      : preFromBp?.activeConnectionId
        ? 1
        : 0;

  await verifyBestieActionWithServerIfAvailable({
    action: 'accept_request',
    requestRecord: preReq,
    fromBestieProfile: preFromBp,
    toBestieProfile: preToSnap?.exists() ? preToSnap.data() : null,
    existingActiveConnections: actorActiveConns.map((c) => ({
      memberIds: c.memberIds,
      status: c.status,
    })),
    fromActiveConnectionsCount: fromActiveCount,
    toActiveConnectionsCount: actorActiveConns.length,
    settings: params.settings,
  });

  try {
    return await runTransaction(db, async (tx) => {
      const reqRef = doc(db, 'bestieRequests', params.requestId);
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) {
        throw new Error('La solicitud ya no está disponible.');
      }
      const reqData = { id: reqSnap.id, ...reqSnap.data() } as BestieRequestRecord;

      const fromBpRef = doc(db, 'bestieProfiles', reqData.fromUserId);
      const toBpRef = doc(db, 'bestieProfiles', reqData.toUserId);

      const [fromBpSnap, toBpSnap] = await Promise.all([
        tx.get(fromBpRef),
        tx.get(toBpRef),
      ]);

      if (!fromBpSnap.exists() || !toBpSnap.exists()) {
        throw new Error('No se pudo cargar el perfil Bestie de ambas cuentas.');
      }

      const fromBp = fromBpSnap.data() as BestieProfileRecord;
      const toBp = toBpSnap.data() as BestieProfileRecord;

      const curFromCount =
        typeof fromBp.activeConnectionsCount === 'number'
          ? fromBp.activeConnectionsCount
          : fromBp.activeConnectionId
            ? 1
            : 0;
      const curToCount = Math.max(
        actorActiveConns.length,
        typeof toBp.activeConnectionsCount === 'number'
          ? toBp.activeConnectionsCount
          : toBp.activeConnectionId
            ? 1
            : 0
      );

      const check = validateBestieRequestAcceptance({
        actorUid: params.actorProfile.uid,
        request: reqData,
        fromBestieProfile: fromBp,
        toBestieProfile: toBp,
        existingActiveConnections: actorActiveConns,
        fromActiveConnectionsCount: curFromCount,
        toActiveConnectionsCount: curToCount,
        settings: params.settings,
      });

      if (!check.valid) {
        throw new Error(check.error || 'No se pudo aceptar esta solicitud.');
      }

      const now = serverTimestamp();
      const nowMs = Date.now();
      const monthKey = getColombiaMonthKey(nowMs);
      const connectionId = buildBestieConnectionId(reqData.fromUserId, reqData.toUserId, nowMs);
      const connRef = doc(db, 'bestieConnections', connectionId);

      // 1. Create active reciprocal connection (0 points awarded on connect)
      const connPayload: Record<string, unknown> = {
        memberIds: [reqData.fromUserId, reqData.toUserId],
        memberAId: reqData.fromUserId,
        memberAName: fromBp.publicName,
        memberAInitials: fromBp.initials,
        ...(fromBp.photoUrl ? { memberAPhotoUrl: fromBp.photoUrl } : {}),
        memberBId: reqData.toUserId,
        memberBName: toBp.publicName,
        memberBInitials: toBp.initials,
        ...(toBp.photoUrl ? { memberBPhotoUrl: toBp.photoUrl } : {}),
        status: 'active',
        connectedAt: now,
        totalPointsEarnedByA: 0,
        totalPointsEarnedByB: 0,
        currentMonthKey: monthKey,
        currentMonthPointsEarnedByA: 0,
        currentMonthPointsEarnedByB: 0,
        totalOrdersLinked: 0,
        updatedAt: now,
      };
      tx.set(connRef, connPayload);

      // 2. Update request status to accepted
      tx.update(reqRef, {
        status: 'accepted',
        updatedAt: now,
      });

      // 3. Atomically update BOTH Bestie profiles (leaving points counters untouched!)
      const nextFromBp: Record<string, unknown> = {
        ...fromBp,
        activeConnectionId: connectionId,
        activeBestieUserId: toBp.userId,
        activeBestieName: toBp.publicName,
        activeBestieInitials: toBp.initials,
        activeConnectionsCount: curFromCount + 1,
        connectedAt: now,
        updatedAt: now,
      };
      if (toBp.photoUrl) nextFromBp.activeBestiePhotoUrl = toBp.photoUrl;
      else delete nextFromBp.activeBestiePhotoUrl;

      const nextToBp: Record<string, unknown> = {
        ...toBp,
        activeConnectionId: connectionId,
        activeBestieUserId: fromBp.userId,
        activeBestieName: fromBp.publicName,
        activeBestieInitials: fromBp.initials,
        activeConnectionsCount: curToCount + 1,
        connectedAt: now,
        updatedAt: now,
      };
      if (fromBp.photoUrl) nextToBp.activeBestiePhotoUrl = fromBp.photoUrl;
      else delete nextToBp.activeBestiePhotoUrl;

      tx.set(fromBpRef, nextFromBp);
      tx.set(toBpRef, nextToBp);

      // 4. Privacy-safe mutual celebration notification for requester
      tx.set(doc(db, 'notifications', `notif_bconn_${connectionId.slice(0, 24)}`), {
        userId: reqData.fromUserId,
        type: 'bestie_connected',
        title: '¡Ya son Besties!',
        body: `¡${toBp.publicName} aceptó tu solicitud! Ahora ambas ganan puntos cada vez que alguna compre en Dulzara.`,
        read: false,
        createdAt: now,
      });

      return { connectionId, partnerName: fromBp.publicName };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('solicitud') ||
        error.message.includes('Bestie') ||
        error.message.includes('esperar') ||
        error.message.includes('máximo') ||
        error.message.includes('activa'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `bestieRequests/${params.requestId}`);
  }
}

export async function rejectBestieRequestTransaction(params: {
  requestId: string;
  actorUid: string;
}): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, 'bestieRequests', params.requestId);
      const snap = await tx.get(reqRef);
      if (!snap.exists()) throw new Error('Solicitud no encontrada.');
      const data = snap.data() as BestieRequestRecord;
      if (data.toUserId !== params.actorUid || data.status !== 'pending') {
        throw new Error('Esta solicitud no puede rechazarse.');
      }
      tx.update(reqRef, { status: 'rejected', updatedAt: serverTimestamp() });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Solicitud')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `bestieRequests/${params.requestId}`);
  }
}

export async function cancelBestieRequestTransaction(params: {
  requestId: string;
  actorUid: string;
}): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const reqRef = doc(db, 'bestieRequests', params.requestId);
      const snap = await tx.get(reqRef);
      if (!snap.exists()) throw new Error('Solicitud no encontrada.');
      const data = snap.data() as BestieRequestRecord;
      if (data.fromUserId !== params.actorUid || data.status !== 'pending') {
        throw new Error('Esta solicitud no puede cancelarse.');
      }
      tx.update(reqRef, { status: 'cancelled', updatedAt: serverTimestamp() });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Solicitud')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `bestieRequests/${params.requestId}`);
  }
}

/**
 * Atomically unlinks ONE specific active Bestie connection while preserving
 * all other active Besties for both members.
 */
export async function unlinkBestieTransaction(params: {
  actorUid: string;
  connectionId?: string;
  reason?: string;
  settings: ProgramSettings;
}): Promise<{ cooldownDays: number }> {
  const cooldownDays = Math.max(
    0,
    Math.trunc(
      params.settings.bestiesChangeCooldownDays ??
        DEFAULT_PROGRAM_SETTINGS.bestiesChangeCooldownDays ??
        0
    )
  );
  const cooldownDate =
    cooldownDays > 0 ? new Date(Date.now() + cooldownDays * 24 * 60 * 60 * 1000) : null;
  const cleanReason = (params.reason || 'Desvinculación solicitada por la clienta')
    .trim()
    .slice(0, 240);

  // Pre-fetch actor's active connections to smoothly reassign legacy pointer if needed
  const actorActiveConns = await fetchActiveBestieConnectionsForUser(params.actorUid, 100);

  try {
    return await runTransaction(db, async (tx) => {
      const actorBpRef = doc(db, 'bestieProfiles', params.actorUid);
      const actorBpSnap = await tx.get(actorBpRef);
      if (!actorBpSnap.exists()) {
        throw new Error('No tienes una conexión Bestie activa.');
      }
      const actorBp = actorBpSnap.data() as BestieProfileRecord;
      const targetConnectionId =
        params.connectionId || actorBp.activeConnectionId || actorActiveConns[0]?.id || '';

      if (!targetConnectionId) {
        throw new Error('No tienes una conexión Bestie activa en este momento.');
      }

      const connRef = doc(db, 'bestieConnections', targetConnectionId);
      const connSnap = await tx.get(connRef);
      if (!connSnap.exists() || connSnap.data().status !== 'active') {
        throw new Error('Esta conexión Bestie ya fue finalizada.');
      }

      const conn = { id: connSnap.id, ...connSnap.data() } as BestieConnectionRecord;
      if (!conn.memberIds.includes(params.actorUid)) {
        throw new Error('No tienes permiso para desvincular esta conexión Bestie.');
      }

      const partnerUid = conn.memberIds.find((id) => id !== params.actorUid) || '';
      const partnerBpRef = partnerUid ? doc(db, 'bestieProfiles', partnerUid) : null;
      const partnerBpSnap = partnerBpRef ? await tx.get(partnerBpRef) : null;

      const now = serverTimestamp();
      const cooldownTs = cooldownDate ? Timestamp.fromDate(cooldownDate) : null;

      tx.update(connRef, {
        status: 'unlinked',
        unlinkedAt: now,
        unlinkedByUserId: params.actorUid,
        unlinkReason: cleanReason,
        updatedAt: now,
      });

      const remainingActorConn = actorActiveConns.find((c) => c.id !== targetConnectionId) || null;

      const buildUnlinkedBp = (
        bp: BestieProfileRecord,
        fallbackConn: BestieConnectionRecord | null
      ) => {
        const prevCount =
          typeof bp.activeConnectionsCount === 'number'
            ? bp.activeConnectionsCount
            : bp.activeConnectionId
              ? 1
              : 0;
        const nextCount = Math.max(0, prevCount - 1);
        const shouldReplacePointer = bp.activeConnectionId === targetConnectionId;

        const next: Record<string, unknown> = {
          ...bp,
          activeConnectionsCount: nextCount,
          lastUnlinkedAt: now,
          unlinksCount: (bp.unlinksCount ?? 0) + 1,
          updatedAt: now,
        };

        if (cooldownTs) {
          next.cooldownUntil = cooldownTs;
        }

        if (shouldReplacePointer) {
          if (fallbackConn) {
            const partnerIsA = fallbackConn.memberAId !== bp.userId;
            next.activeConnectionId = fallbackConn.id;
            next.activeBestieUserId = partnerIsA
              ? fallbackConn.memberAId
              : fallbackConn.memberBId;
            next.activeBestieName = partnerIsA
              ? fallbackConn.memberAName
              : fallbackConn.memberBName;
            next.activeBestieInitials = partnerIsA
              ? fallbackConn.memberAInitials
              : fallbackConn.memberBInitials;
            const photo = partnerIsA
              ? fallbackConn.memberAPhotoUrl
              : fallbackConn.memberBPhotoUrl;
            if (photo) next.activeBestiePhotoUrl = photo;
            else delete next.activeBestiePhotoUrl;
          } else {
            next.activeConnectionId = '';
            next.activeBestieUserId = '';
            next.activeBestieName = '';
            next.activeBestieInitials = '';
            delete next.activeBestiePhotoUrl;
          }
        }
        return next;
      };

      tx.set(actorBpRef, buildUnlinkedBp(actorBp, remainingActorConn));
      if (partnerBpRef && partnerBpSnap?.exists()) {
        tx.set(
          partnerBpRef,
          buildUnlinkedBp(partnerBpSnap.data() as BestieProfileRecord, null)
        );
      }

      return { cooldownDays };
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Bestie')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `bestieProfiles/${params.actorUid}`);
  }
}

export interface MemberBestieState {
  bestieProfile: BestieProfileRecord;
  /** All active reciprocal Bestie connections (unlimited / multi-Besties) */
  activeConnections: BestieConnectionRecord[];
  /** Legacy compatibility pointer to the most recent active connection */
  activeConnection: BestieConnectionRecord | null;
  incomingRequests: BestieRequestRecord[];
  outgoingRequests: BestieRequestRecord[];
  bestieActivity: PointsTransaction[];
}

export async function fetchMemberBestieState(
  profile: UserProfile
): Promise<MemberBestieState> {
  const bestieProfile = await ensureMemberBestieSetup(profile);

  const [inSnap, outSnap, activeConnections, txSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'bestieRequests'),
        where('toUserId', '==', profile.uid),
        limit(30)
      )
    ).catch(() => null),
    getDocs(
      query(
        collection(db, 'bestieRequests'),
        where('fromUserId', '==', profile.uid),
        limit(30)
      )
    ).catch(() => null),
    fetchActiveBestieConnectionsForUser(profile.uid, 100),
    getDocs(
      query(
        collection(db, 'pointsTransactions'),
        where('userId', '==', profile.uid),
        limit(60)
      )
    ).catch(() => null),
  ]);

  const incomingRequests = (inSnap?.docs ?? [])
    .map((d) => ({ id: d.id, ...d.data() }) as BestieRequestRecord)
    .filter((r) => r.status === 'pending')
    .sort((a, b) => getTsMs(b.createdAt) - getTsMs(a.createdAt));

  const outgoingRequests = (outSnap?.docs ?? [])
    .map((d) => ({ id: d.id, ...d.data() }) as BestieRequestRecord)
    .filter((r) => r.status === 'pending')
    .sort((a, b) => getTsMs(b.createdAt) - getTsMs(a.createdAt));

  const bestieActivity = (txSnap?.docs ?? [])
    .map((d) => ({ id: d.id, ...d.data() }) as PointsTransaction)
    .filter((t) => t.type === 'bestie_purchase_reward' || t.type === 'bestie_reversal')
    .sort((a, b) => getTsMs(b.createdAt) - getTsMs(a.createdAt))
    .slice(0, 40);

  return {
    bestieProfile,
    activeConnections,
    activeConnection: activeConnections[0] ?? null,
    incomingRequests,
    outgoingRequests,
    bestieActivity,
  };
}

export interface AdminBestiesOverview {
  activeConnections: BestieConnectionRecord[];
  historicalConnections: BestieConnectionRecord[];
  pendingRequests: BestieRequestRecord[];
  allRequests: BestieRequestRecord[];
  profiles: BestieProfileRecord[];
  totalBestiePointsIssued: number;
  currentMonthBestiePointsIssued: number;
  totalBestieLinkedOrders: number;
  suspiciousSignals: BestieSuspiciousSignal[];
}

export async function fetchAdminBestiesOverview(): Promise<AdminBestiesOverview> {
  const [connSnap, reqSnap, profSnap] = await Promise.all([
    getDocs(query(collection(db, 'bestieConnections'), limit(150))).catch(() => null),
    getDocs(query(collection(db, 'bestieRequests'), limit(100))).catch(() => null),
    getDocs(query(collection(db, 'bestieProfiles'), limit(150))).catch(() => null),
  ]);

  const connections = (connSnap?.docs ?? [])
    .map((d) => ({ id: d.id, ...d.data() }) as BestieConnectionRecord)
    .sort((a, b) => getTsMs(b.connectedAt) - getTsMs(a.connectedAt));

  const allRequests = (reqSnap?.docs ?? [])
    .map((d) => ({ id: d.id, ...d.data() }) as BestieRequestRecord)
    .sort((a, b) => getTsMs(b.createdAt) - getTsMs(a.createdAt));

  const profiles = (profSnap?.docs ?? []).map((d) => d.data() as BestieProfileRecord);

  const activeConnections = connections.filter((c) => c.status === 'active');
  const historicalConnections = connections.filter((c) => c.status === 'unlinked');
  const pendingRequests = allRequests.filter((r) => r.status === 'pending');

  const currentMonthKey = getColombiaMonthKey();
  const totalBestiePointsIssued = connections.reduce(
    (sum, c) => sum + (c.totalPointsEarnedByA || 0) + (c.totalPointsEarnedByB || 0),
    0
  );
  const currentMonthBestiePointsIssued = profiles.reduce(
    (sum, p) =>
      sum +
      (p.currentMonthKey === currentMonthKey
        ? p.currentMonthBestiePointsEarned || 0
        : 0),
    0
  );
  const totalBestieLinkedOrders = connections.reduce(
    (sum, c) => sum + (c.totalOrdersLinked || 0),
    0
  );

  const suspiciousSignals = detectSuspiciousBestiePatterns({
    profiles,
    connections,
    requests: allRequests,
  });

  return {
    activeConnections,
    historicalConnections,
    pendingRequests,
    allRequests,
    profiles,
    totalBestiePointsIssued,
    currentMonthBestiePointsIssued,
    totalBestieLinkedOrders,
    suspiciousSignals,
  };
}
