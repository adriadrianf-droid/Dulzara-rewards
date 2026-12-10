import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  AdminMemberBundle,
  AdminRole,
  AdminTaskResolutionRecord,
  AdminUserRecord,
  AuditLog,
  BestieDirectoryEntry,
  BestieProfileRecord,
  LoyaltyAccount,
  MemberNoteRecord,
  OrderRecord,
  ProgramSettings,
  RedemptionRecord,
  ReferralCodeRecord,
  SCHEMA_LIMITS,
  SecurityEventRecord,
  UserProfile,
} from '../types/loyalty';
import { calculatePointsCopValue, formatCop } from '../utils/loyaltyRules';
import { normalizeInvoiceKey, searchMemberBundles } from '../utils/operationsEngine';
import {
  buildSafeCsv,
  computeManualPointsAdjustmentPlan,
  computeOrderAmountCorrectionPlan,
  ManualAdjustmentCategory,
  ManualPointsAdjustmentPlan,
  OrderAmountCorrectionPlan,
  sanitizePlainText,
} from '../utils/securityGuard';

// ============================================================================
// 1. Selective Universal Admin Search (Bounded Queries — Never Downloads Full DB)
// ============================================================================

export interface UniversalSearchResults {
  members: AdminMemberBundle[];
  orders: OrderRecord[];
  redemptions: RedemptionRecord[];
  referralCodes: ReferralCodeRecord[];
  besties: BestieDirectoryEntry[];
}

export async function performSelectiveUniversalSearch(
  rawQuery: string,
  cachedMembers: AdminMemberBundle[]
): Promise<UniversalSearchResults> {
  const q = sanitizePlainText(rawQuery, 100);
  if (q.length < 2) {
    return { members: [], orders: [], redemptions: [], referralCodes: [], besties: [] };
  }

  const upper = q.toUpperCase().replace(/\s+/g, '');
  const lower = q.toLowerCase();

  // 1. Instant match against already-loaded page of members (zero extra reads)
  const localMembers = searchMemberBundles(cachedMembers, q).slice(0, 6);
  const memberMap = new Map<string, AdminMemberBundle>(
    localMembers.map((m) => [m.profile.uid, m])
  );

  // 2. Targeted exact-key Firestore lookups (bounded reads, never scanning whole DB)
  const tasks: Promise<void>[] = [];
  const orders: OrderRecord[] = [];
  const redemptions: RedemptionRecord[] = [];
  const referralCodes: ReferralCodeRecord[] = [];
  const besties: BestieDirectoryEntry[] = [];

  // Exact email lookup
  if (lower.includes('@') && lower.includes('.')) {
    tasks.push(
      getDocs(query(collection(db, 'users'), where('email', '==', lower), limit(3)))
        .then(async (snap) => {
          for (const d of snap.docs) {
            if (memberMap.has(d.id)) continue;
            const accSnap = await getDoc(doc(db, 'loyaltyAccounts', d.id)).catch(() => null);
            if (accSnap?.exists()) {
              memberMap.set(d.id, {
                profile: d.data() as UserProfile,
                account: accSnap.data() as LoyaltyAccount,
              });
            }
          }
        })
        .catch(() => undefined)
    );
  }

  // Exact memberCode DUL-... or Bestie directory code
  if (/^DUL-[A-Z0-9]{4,14}$/.test(upper)) {
    tasks.push(
      getDoc(doc(db, 'bestieDirectory', upper))
        .then(async (snap) => {
          if (snap.exists()) {
            const entry = snap.data() as BestieDirectoryEntry;
            besties.push(entry);
            if (!memberMap.has(entry.userId)) {
              const [uSnap, aSnap] = await Promise.all([
                getDoc(doc(db, 'users', entry.userId)).catch(() => null),
                getDoc(doc(db, 'loyaltyAccounts', entry.userId)).catch(() => null),
              ]);
              if (uSnap?.exists() && aSnap?.exists()) {
                memberMap.set(entry.userId, {
                  profile: uSnap.data() as UserProfile,
                  account: aSnap.data() as LoyaltyAccount,
                });
              }
            }
          }
        })
        .catch(() => undefined)
    );
  }

  // Exact redemption code CANJE-...
  if (/^CANJE-[A-Z0-9]{4,14}$/.test(upper)) {
    tasks.push(
      getDoc(doc(db, 'redemptions', upper))
        .then((snap) => {
          if (snap.exists()) {
            redemptions.push({ id: snap.id, ...snap.data() } as RedemptionRecord);
          }
        })
        .catch(() => undefined)
    );
  }

  // Exact referral code BESTIE-...
  if (/^BESTIE-[A-Z0-9]{4,12}$/.test(upper)) {
    tasks.push(
      getDoc(doc(db, 'referralCodes', upper))
        .then((snap) => {
          if (snap.exists()) {
            referralCodes.push(snap.data() as ReferralCodeRecord);
          }
        })
        .catch(() => undefined)
    );
  }

  // Exact invoice lookup (orders/inv_...)
  const inv = normalizeInvoiceKey(q);
  if (inv.valid && /[0-9]/.test(inv.docId)) {
    tasks.push(
      getDoc(doc(db, 'orders', inv.docId))
        .then((snap) => {
          if (snap.exists()) {
            orders.push({ id: snap.id, ...snap.data() } as OrderRecord);
          }
        })
        .catch(() => undefined)
    );
  }

  await Promise.all(tasks);

  return {
    members: Array.from(memberMap.values()).slice(0, 8),
    orders,
    redemptions,
    referralCodes,
    besties,
  };
}

// ============================================================================
// 2. Audited Manual DulziPoints Adjustment (Reserved-Points Protected)
// ============================================================================

async function verifyAdjustmentWithServerIfAvailable(payload: {
  userId: string;
  pointsDelta: number;
  reason: string;
  account: LoyaltyAccount;
  settings: ProgramSettings;
  reinforcedConfirmed: boolean;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  try {
    const token = await currentUser.getIdToken();
    const res = await fetch('/api/operations/validate-adjustment', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (res.status === 404 || res.status === 405 || res.status === 503) return;
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data?.error) throw new Error(String(data.error));
    }
  } catch (err) {
    if (err instanceof Error && err.message && !err.message.includes('fetch')) {
      throw err;
    }
  }
}

export async function executeAuditedPointsAdjustmentTransaction(params: {
  userId: string;
  pointsDelta: number;
  category: ManualAdjustmentCategory;
  reason: string;
  reinforcedConfirmed: boolean;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
}): Promise<{ plan: ManualPointsAdjustmentPlan }> {
  const accSnapPre = await getDoc(doc(db, 'loyaltyAccounts', params.userId));
  if (!accSnapPre.exists()) {
    throw new Error('No encontramos la cuenta de puntos de esta clienta.');
  }
  const preAccount = accSnapPre.data() as LoyaltyAccount;
  const prePlan = computeManualPointsAdjustmentPlan({
    account: preAccount,
    pointsDelta: params.pointsDelta,
    reason: params.reason,
    settings: params.settings,
  });
  if (!prePlan.valid) {
    throw new Error(prePlan.error || 'Ajuste inválido.');
  }
  if (prePlan.requiresReinforcedConfirmation && !params.reinforcedConfirmed) {
    throw new Error(
      `Ajuste elevado (>= ${prePlan.thresholdPoints} puntos): requiere confirmación reforzada.`
    );
  }

  await verifyAdjustmentWithServerIfAvailable({
    userId: params.userId,
    pointsDelta: prePlan.pointsDelta,
    reason: prePlan.sanitizedReason,
    account: preAccount,
    settings: params.settings,
    reinforcedConfirmed: params.reinforcedConfirmed,
  });

  const categoryLabels: Record<ManualAdjustmentCategory, string> = {
    bonus: 'Bonificación especial',
    compensation: 'Compensación de error',
    admin_adjustment: 'Ajuste administrativo',
    audited_reversal: 'Reversión auditada',
  };

  let finalPlan = prePlan;

  try {
    await runTransaction(db, async (tx) => {
      const accountRef = doc(db, 'loyaltyAccounts', params.userId);
      const accountSnap = await tx.get(accountRef);
      if (!accountSnap.exists()) {
        throw new Error('Cuenta de puntos no encontrada.');
      }
      const account = accountSnap.data() as LoyaltyAccount;
      const plan = computeManualPointsAdjustmentPlan({
        account,
        pointsDelta: params.pointsDelta,
        reason: params.reason,
        settings: params.settings,
      });
      if (!plan.valid) {
        throw new Error(plan.error || 'Ajuste no válido.');
      }
      finalPlan = plan;

      const now = serverTimestamp();
      const stamp = Date.now();
      const txId = `adj_${stamp}_${params.userId.slice(0, 8)}`;
      const auditId = `audit_adj_${stamp}_${params.actorUid.slice(0, 8)}`;

      // Strictly update availablePoints (and lifetimePointsEarned ONLY if positive).
      // NEVER modifies ordersCount, totalSpendCop, qualifyingSpend12mCop, tierId, Besties, or Referrals.
      const nextLifetimeEarned =
        plan.pointsDelta > 0
          ? account.lifetimePointsEarned + plan.pointsDelta
          : account.lifetimePointsEarned;

      tx.update(accountRef, {
        availablePoints: plan.newAvailablePoints,
        lifetimePointsEarned: nextLifetimeEarned,
        updatedAt: now,
      });

      tx.set(doc(db, 'pointsTransactions', txId), {
        userId: params.userId,
        type: params.category === 'audited_reversal' ? 'reversal' : 'admin_adjustment',
        status: plan.pointsDelta < 0 ? 'reversed' : 'available',
        pointsDelta: plan.pointsDelta,
        copEquivalent: plan.copImpact,
        description: `${categoryLabels[params.category]}: ${plan.sanitizedReason}`,
        createdBy: params.actorUid,
        createdAt: now,
      });

      tx.set(doc(db, 'auditLogs', auditId), {
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'manual_points_adjustment',
        targetCollection: 'loyaltyAccounts',
        targetId: params.userId,
        reason: plan.sanitizedReason.slice(0, SCHEMA_LIMITS.AUDIT_REASON_MAX),
        summary: `${categoryLabels[params.category]} (${plan.pointsDelta > 0 ? '+' : ''}${plan.pointsDelta} puntos · ${formatCop(plan.copImpact, true)}). Saldo: ${plan.previousAvailablePoints} -> ${plan.newAvailablePoints}.`,
        createdAt: now,
      });

      if (plan.requiresReinforcedConfirmation) {
        tx.set(doc(db, 'securityEvents', `sec_adj_${stamp}_${params.userId.slice(0, 6)}`), {
          eventType: 'high_points_adjustment',
          severity: 'warning',
          actorUid: params.actorUid,
          actorEmail: params.actorEmail,
          targetId: params.userId,
          summary: `Ajuste manual elevado (${plan.pointsDelta > 0 ? '+' : ''}${plan.pointsDelta} puntos, ${formatCop(plan.copImpact, true)}). Saldo ${plan.previousAvailablePoints} -> ${plan.newAvailablePoints}. Motivo: ${plan.sanitizedReason}`,
          createdAt: now,
        });
      }
    });
  } catch (err) {
    if (err instanceof Error && err.message && !err.message.includes('permission-denied')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `loyaltyAccounts/${params.userId}`);
  }

  return { plan: finalPlan };
}

// ============================================================================
// 3. Audited Order Amount Correction (With Bestie Recalculation & Compensating Ledger)
// ============================================================================

export async function correctOrderAmountTransaction(params: {
  orderDocId: string;
  newEligibleSubtotalCop: number;
  reason: string;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
}): Promise<{ plan: OrderAmountCorrectionPlan }> {
  const cleanReason = sanitizePlainText(params.reason, 280);
  if (cleanReason.length < 6) {
    throw new Error('Ingresa un motivo claro de auditoría (mínimo 6 caracteres).');
  }

  let finalPlan: OrderAmountCorrectionPlan | null = null;

  try {
    await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', params.orderDocId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Factura no encontrada.');
      }
      const order = { id: orderSnap.id, ...orderSnap.data() } as OrderRecord;

      const buyerAccRef = doc(db, 'loyaltyAccounts', order.userId);
      const buyerAccSnap = await tx.get(buyerAccRef);
      if (!buyerAccSnap.exists()) {
        throw new Error('Cuenta de la clienta no encontrada.');
      }
      const buyerAcc = buyerAccSnap.data() as LoyaltyAccount;

      const bestieUid = order.bestieRecipientUserId || '';
      const bestieAccRef = bestieUid ? doc(db, 'loyaltyAccounts', bestieUid) : null;
      const bestieProfRef = bestieUid ? doc(db, 'bestieProfiles', bestieUid) : null;
      const [bestieAccSnap, bestieProfSnap] =
        bestieAccRef && bestieProfRef
          ? await Promise.all([tx.get(bestieAccRef), tx.get(bestieProfRef)])
          : [null, null];

      const bestieAcc = bestieAccSnap?.exists()
        ? (bestieAccSnap.data() as LoyaltyAccount)
        : null;
      const bestieProf = bestieProfSnap?.exists()
        ? (bestieProfSnap.data() as BestieProfileRecord)
        : null;

      const plan = computeOrderAmountCorrectionPlan({
        order,
        newEligibleSubtotalCop: params.newEligibleSubtotalCop,
        buyerAvailablePoints: buyerAcc.availablePoints,
        bestieAvailablePoints: bestieAcc?.availablePoints ?? 0,
        settings: params.settings,
      });

      if (!plan.valid) {
        throw new Error(plan.error || 'No se pudo corregir la factura.');
      }
      finalPlan = plan;

      const now = serverTimestamp();
      const stamp = Date.now();

      // Update order preserving original record & appending correction note
      const correctionNote = `[Corrección ${new Date().toISOString().slice(0, 10)}] ${formatCop(plan.previousSubtotalCop)} -> ${formatCop(plan.newSubtotalCop)} (${cleanReason})`;
      tx.update(orderRef, {
        eligibleSubtotalCop: plan.newSubtotalCop,
        pointsCalculated: plan.newOrdinaryPoints,
        ...(bestieUid ? { bestiePointsCalculated: plan.newBestiePoints } : {}),
        notes: `${order.notes ? `${order.notes} | ` : ''}${correctionNote}`.slice(0, 300),
        updatedAt: now,
      });

      // Update buyer account with compensating ledger entry
      const nextBuyerAvail = Math.max(0, buyerAcc.availablePoints + plan.actualBuyerDelta);
      const nextSpend = Math.max(0, (buyerAcc.totalSpendCop ?? buyerAcc.qualifyingSpend12mCop) + plan.subtotalDiffCop);
      const nextQualSpend = Math.max(0, buyerAcc.qualifyingSpend12mCop + plan.subtotalDiffCop);
      const nextOrdersCount = Math.max(1, buyerAcc.ordersCount ?? 1);

      tx.update(buyerAccRef, {
        availablePoints: nextBuyerAvail,
        lifetimePointsEarned: Math.max(
          0,
          buyerAcc.lifetimePointsEarned + (plan.actualBuyerDelta > 0 ? plan.actualBuyerDelta : 0)
        ),
        qualifyingSpend12mCop: nextQualSpend,
        totalSpendCop: nextSpend,
        averageTicketCop: Math.floor(nextSpend / nextOrdersCount),
        updatedAt: now,
      });

      if (plan.actualBuyerDelta !== 0) {
        tx.set(doc(db, 'pointsTransactions', `corr_${stamp}_${order.userId.slice(0, 8)}`), {
          userId: order.userId,
          type: plan.actualBuyerDelta < 0 ? 'reversal' : 'admin_adjustment',
          status: plan.actualBuyerDelta < 0 ? 'reversed' : 'available',
          pointsDelta: plan.actualBuyerDelta,
          copEquivalent: calculatePointsCopValue(
            Math.abs(plan.actualBuyerDelta),
            params.settings.copValuePerPoint
          ),
          orderId: order.id,
          description: `Corrección factura #${order.externalOrderId}: ${cleanReason}`,
          createdBy: params.actorUid,
          createdAt: now,
        });
      }

      // Compensate Bestie if linked
      if (bestieAccRef && bestieAcc && bestieProfRef && bestieProf && plan.actualBestieDelta !== 0) {
        tx.update(bestieAccRef, {
          availablePoints: Math.max(0, bestieAcc.availablePoints + plan.actualBestieDelta),
          lifetimePointsEarned: Math.max(
            0,
            bestieAcc.lifetimePointsEarned +
              (plan.actualBestieDelta > 0 ? plan.actualBestieDelta : 0)
          ),
          updatedAt: now,
        });
        tx.update(bestieProfRef, {
          lifetimeBestiePointsEarned: Math.max(
            0,
            bestieProf.lifetimeBestiePointsEarned + plan.actualBestieDelta
          ),
          currentMonthBestiePointsEarned:
            order.bestieMonthKey === bestieProf.currentMonthKey
              ? Math.max(0, bestieProf.currentMonthBestiePointsEarned + plan.actualBestieDelta)
              : bestieProf.currentMonthBestiePointsEarned,
          updatedAt: now,
        });
        tx.set(doc(db, 'pointsTransactions', `bcorr_${stamp}_${bestieUid.slice(0, 8)}`), {
          userId: bestieUid,
          type: plan.actualBestieDelta < 0 ? 'bestie_reversal' : 'bestie_purchase_reward',
          status: plan.actualBestieDelta < 0 ? 'reversed' : 'available',
          pointsDelta: plan.actualBestieDelta,
          copEquivalent: calculatePointsCopValue(
            Math.abs(plan.actualBestieDelta),
            params.settings.copValuePerPoint
          ),
          orderId: order.id,
          description: `Ajuste por corrección de compra Bestie (${cleanReason})`,
          createdBy: params.actorUid,
          createdAt: now,
        });
      }

      tx.set(doc(db, 'auditLogs', `audit_corr_${stamp}_${params.actorUid.slice(0, 8)}`), {
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'correct_order_amount',
        targetCollection: 'orders',
        targetId: order.id,
        reason: cleanReason.slice(0, SCHEMA_LIMITS.AUDIT_REASON_MAX),
        summary: `Factura #${order.externalOrderId} corregida: ${formatCop(plan.previousSubtotalCop)} -> ${formatCop(plan.newSubtotalCop)} (ajuste compradora ${plan.actualBuyerDelta} pts, Bestie ${plan.actualBestieDelta} pts).`,
        createdAt: now,
      });

      tx.set(doc(db, 'securityEvents', `sec_corr_${stamp}_${order.id.slice(0, 8)}`), {
        eventType: 'order_corrected',
        severity: 'info',
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        targetId: order.id,
        summary: `Corrección de importe en factura #${order.externalOrderId}: ${formatCop(plan.previousSubtotalCop)} -> ${formatCop(plan.newSubtotalCop)}.${plan.buyerShortfallPoints > 0 ? ` Saldo pendiente trazado: ${plan.buyerShortfallPoints} puntos.` : ''}`,
        createdAt: now,
      });
    });
  } catch (err) {
    if (err instanceof Error && err.message && !err.message.includes('permission-denied')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `orders/${params.orderDocId}`);
  }

  return { plan: finalPlan! };
}

// ============================================================================
// 4. Member Internal Notes (Zero Client Visibility)
// ============================================================================

export async function fetchMemberInternalNotes(userId: string): Promise<MemberNoteRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'memberNotes'),
        where('userId', '==', userId),
        orderBy('createdAt', 'desc'),
        limit(25)
      )
    );
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as MemberNoteRecord);
  } catch {
    // Graceful fallback if composite index is still building
    try {
      const snap = await getDocs(
        query(collection(db, 'memberNotes'), where('userId', '==', userId), limit(25))
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as MemberNoteRecord);
    } catch {
      return [];
    }
  }
}

export async function addMemberInternalNote(params: {
  userId: string;
  category: MemberNoteRecord['category'];
  content: string;
  actorUid: string;
  actorEmail: string;
}): Promise<MemberNoteRecord> {
  const cleanContent = sanitizePlainText(params.content, 600);
  if (cleanContent.length < 3) {
    throw new Error('Escribe una nota de al menos 3 caracteres.');
  }
  const noteId = `note_${Date.now()}_${params.userId.slice(0, 8)}`;
  const payload = {
    userId: params.userId,
    category: params.category,
    content: cleanContent,
    createdByUid: params.actorUid,
    createdByEmail: params.actorEmail,
    createdAt: serverTimestamp(),
  };
  await setDoc(doc(db, 'memberNotes', noteId), payload);
  return { id: noteId, ...payload, createdAt: new Date() };
}

// ============================================================================
// 5. Task Resolutions & Security Center
// ============================================================================

export async function fetchResolvedTaskKeys(): Promise<Set<string>> {
  try {
    const snap = await getDocs(
      query(collection(db, 'adminTaskResolutions'), orderBy('resolvedAt', 'desc'), limit(100))
    );
    return new Set(snap.docs.map((d) => String(d.data().taskKey || d.id)));
  } catch {
    return new Set();
  }
}

export async function resolveAdminTaskRecord(params: {
  taskKey: string;
  taskType: string;
  priority: 'high' | 'medium' | 'low';
  status: 'resolved' | 'dismissed';
  resolutionNote: string;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const cleanNote = sanitizePlainText(params.resolutionNote, 300);
  if (cleanNote.length < 3) {
    throw new Error('Ingresa una nota breve de resolución.');
  }
  const safeId = params.taskKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const now = serverTimestamp();
  const batch = writeBatch(db);
  batch.set(doc(db, 'adminTaskResolutions', safeId), {
    taskKey: params.taskKey.slice(0, 128),
    taskType: params.taskType.slice(0, 60),
    priority: params.priority,
    status: params.status,
    resolutionNote: cleanNote,
    resolvedByUid: params.actorUid,
    resolvedByEmail: params.actorEmail,
    resolvedAt: now,
  });
  batch.set(doc(db, 'auditLogs', `audit_task_${Date.now()}_${params.actorUid.slice(0, 8)}`), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: 'resolve_admin_task',
    targetCollection: 'adminTaskResolutions',
    targetId: safeId,
    reason: cleanNote,
    summary: `Tarea "${params.taskKey}" marcada como ${params.status === 'resolved' ? 'resuelta' : 'descartada'}.`,
    createdAt: now,
  });
  await batch.commit();
}

export async function logSecurityEvent(params: {
  eventType: SecurityEventRecord['eventType'];
  severity: SecurityEventRecord['severity'];
  actorUid: string;
  actorEmail: string;
  targetId?: string;
  summary: string;
}): Promise<void> {
  try {
    const id = `sec_${Date.now()}_${params.actorUid.slice(0, 6)}`;
    await setDoc(doc(db, 'securityEvents', id), {
      eventType: params.eventType,
      severity: params.severity,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      ...(params.targetId ? { targetId: params.targetId.slice(0, 128) } : {}),
      summary: sanitizePlainText(params.summary, 400),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit telemetry
  }
}

export interface SecurityCenterOverview {
  events: SecurityEventRecord[];
  admins: AdminUserRecord[];
  recentAudits: AuditLog[];
}

export async function fetchSecurityCenterOverview(): Promise<SecurityCenterOverview> {
  const [eventsSnap, adminsSnap, auditsSnap] = await Promise.all([
    getDocs(query(collection(db, 'securityEvents'), orderBy('createdAt', 'desc'), limit(40))).catch(
      () => null
    ),
    getDocs(query(collection(db, 'admins'), limit(30))).catch(() => null),
    getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(25))).catch(
      () => null
    ),
  ]);

  return {
    events: eventsSnap
      ? eventsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as SecurityEventRecord)
      : [],
    admins: adminsSnap
      ? adminsSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as AdminUserRecord)
      : [],
    recentAudits: auditsSnap
      ? auditsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as AuditLog)
      : [],
  };
}

export async function upsertOrSuspendAdminUser(params: {
  targetUid: string;
  targetEmail: string;
  targetDisplayName?: string;
  role: AdminRole;
  active: boolean;
  reason: string;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const uid = params.targetUid.trim();
  const email = params.targetEmail.trim().toLowerCase();
  const cleanReason = sanitizePlainText(params.reason, 280);
  if (!uid || !email.includes('@') || cleanReason.length < 5) {
    throw new Error('Completa UID, correo válido y motivo de auditoría (mínimo 5 caracteres).');
  }

  const ref = doc(db, 'admins', uid);
  const existing = await getDoc(ref).catch(() => null);
  const now = serverTimestamp();
  const stamp = Date.now();
  const batch = writeBatch(db);

  if (existing?.exists()) {
    batch.update(ref, {
      email,
      ...(params.targetDisplayName ? { displayName: sanitizePlainText(params.targetDisplayName, 100) } : {}),
      role: params.role,
      active: params.active,
      ...(params.active ? {} : { revokedAt: now, revokedBy: params.actorEmail }),
      updatedAt: now,
    });
  } else {
    batch.set(ref, {
      uid,
      email,
      ...(params.targetDisplayName ? { displayName: sanitizePlainText(params.targetDisplayName, 100) } : {}),
      role: params.role,
      active: params.active,
      grantedBy: params.actorEmail,
      createdAt: now,
      updatedAt: now,
    });
  }

  batch.set(doc(db, 'auditLogs', `audit_rbac_${stamp}_${params.actorUid.slice(0, 6)}`), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    action: params.active ? 'update_admin_role' : 'suspend_admin_access',
    targetCollection: 'admins',
    targetId: uid,
    reason: cleanReason,
    summary: params.active
      ? `Permiso "${params.role}" activo para ${email}`
      : `Acceso administrativo suspendido para ${email}`,
    createdAt: now,
  });

  batch.set(doc(db, 'securityEvents', `sec_rbac_${stamp}_${uid.slice(0, 6)}`), {
    eventType: params.active ? 'admin_role_changed' : 'admin_revoked',
    severity: params.active ? 'warning' : 'critical',
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    targetId: uid,
    summary: params.active
      ? `Rol administrativo "${params.role}" asignado/actualizado para ${email}.`
      : `Acceso administrativo revocado/suspendido para ${email}. Motivo: ${cleanReason}`,
    createdAt: now,
  });

  await batch.commit();
}

// ============================================================================
// 6. Safe Formula-Protected CSV & Operational JSON Export Helpers
// ============================================================================

export function downloadSafeAdminCsv(
  filename: string,
  headers: string[],
  rows: unknown[][]
): void {
  const csv = buildSafeCsv(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function downloadSafeAdminJsonSnapshot(filename: string, payload: unknown): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.json') ? filename : `${filename}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
