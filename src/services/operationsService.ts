import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  QueryDocumentSnapshot,
  runTransaction,
  serverTimestamp,
  startAfter,
  Timestamp,
  where,
  writeBatch,
  DocumentData,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  AdminMemberBundle,
  AnalyticsDailyRecord,
  BestieConnectionRecord,
  BestieProfileRecord,
  BestieRewardJobRecord,
  LoyaltyAccount,
  OrderBestieRewardBreakdown,
  OrderRecord,
  PointsTransaction,
  ProgramSettings,
  RedemptionRecord,
  ReferralCodeRecord,
  ReferralRecord,
  SCHEMA_LIMITS,
  UserProfile,
} from '../types/loyalty';
import {
  calculatePointsCopValue,
  formatCop,
  formatPointsWord,
  getTierLabelFromSettings,
  normalizeReferralCode,
} from '../utils/loyaltyRules';
import { extractOrderBestieRewards } from '../utils/bestiesEngine';
import {
  applyChunkCompletionToJob,
  BESTIE_ATOMIC_INLINE_LIMIT,
  BESTIE_JOB_CHUNK_SIZE,
  buildBestieNotificationId,
  buildBestieRewardJobId,
  buildBestieRewardJobWritePayload,
  buildBestieTransactionId,
  createInitialBestieRewardJob,
  selectNextBestieJobChunk,
} from '../utils/bestieJobEngine';
import {
  computeDirectAdminRedemptionPlan,
  computeOrderReversalPlan,
  computePurchaseCreditPlan,
  computeRedemptionConfirmation,
  computeRedemptionRelease,
  computeRedemptionReservation,
  DirectAdminRedemptionPlan,
  generateBestieReferralCode,
  generateRedemptionCode,
  normalizeInvoiceKey,
  PurchaseCreditPreview,
} from '../utils/operationsEngine';
import { PaginatedResult } from './firestoreService';
import { fetchActiveBestieConnectionsForUser } from './bestiesService';
import { logSecurityEvent } from './adminEnterpriseService';
import { checkOperationAllowedByEmergencyControls } from '../utils/securityGuard';
import { recordClientRead, recordClientWrite } from '../utils/resilienceEngine';

function getTodayDateKey(dateStr?: string): string {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildDefaultLoyaltyAccount(userId: string): LoyaltyAccount {
  return {
    userId,
    availablePoints: 0,
    pendingPoints: 0,
    reservedPoints: 0,
    lifetimePointsEarned: 0,
    lifetimePointsRedeemed: 0,
    qualifyingSpend12mCop: 0,
    ordersCount: 0,
    totalSpendCop: 0,
    averageTicketCop: 0,
    tierId: 'sweet',
    referralsCompletedCount: 0,
  };
}

/**
 * Counts how many referrals a referrer already earned this calendar month (bounded query).
 */
async function countReferrerMonthlyRewards(referrerUid: string): Promise<number> {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  try {
    const snap = await getDocs(
      query(
        collection(db, 'referrals'),
        where('referrerUserId', '==', referrerUid),
        where('status', '==', 'rewarded'),
        limit(100)
      )
    );
    return snap.docs.filter((d) => {
      const updated = d.data().updatedAt;
      const ms =
        updated && typeof updated.toMillis === 'function'
          ? updated.toMillis()
          : 0;
      return ms >= startOfMonth.getTime();
    }).length;
  } catch {
    return 0;
  }
}

/**
 * Optionally cross-checks purchase credit math against /api/operations/validate-credit
 * when the Express backend is present (silently skips if hosted statically on Vercel).
 */
async function verifyCreditWithServerIfAvailable(payload: {
  invoiceNumber: string;
  eligibleSubtotalCop: number;
  buyerUserId: string;
  buyerAccount: LoyaltyAccount;
  pendingReferral: ReferralRecord | null;
  referrerMonthlyRewardedCount: number;
  buyerBestieProfile?: BestieProfileRecord | null;
  recipientBestieProfile?: BestieProfileRecord | null;
  activeBestieConnection?: BestieConnectionRecord | null;
  activeBestieConnections?: BestieConnectionRecord[];
  bestieProfilesByUid?: Record<string, BestieProfileRecord | null>;
  isPromotionalOrder?: boolean;
  orderDateMs?: number;
  idempotencyKey?: string;
  settings: ProgramSettings;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  try {
    const token = await currentUser.getIdToken();
    const res = await fetch('/api/operations/validate-credit', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (res.status === 404 || res.status === 405 || res.status === 503) {
      // Static hosting without Express backend — Firestore rules remain authoritative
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

// ============================================================================
// 1. Admin: Credit Purchase Transaction (Atomic Multi-Besties + Duplicate Guard)
// ============================================================================

export async function creditPurchaseTransaction(params: {
  buyerUserId: string;
  invoiceNumber: string;
  eligibleSubtotalCop: number;
  orderDate?: string;
  referralCodeOverride?: string;
  isPromotionalOrder?: boolean;
  idempotencyKey?: string;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
}): Promise<{
  plan: PurchaseCreditPreview;
  orderDocId: string;
  referralRewarded: boolean;
  bestiePointsAwarded: number;
  bestieRecipientsCount: number;
  bestieRecipientName?: string;
  bestieJobId?: string;
  bestiePendingCount?: number;
}> {
  const emergency = checkOperationAllowedByEmergencyControls(params.settings, 'credit_purchase');
  if (!emergency.allowed) {
    throw new Error(emergency.reason || 'La acreditación de puntos está pausada temporalmente.');
  }

  const invoice = normalizeInvoiceKey(params.invoiceNumber);
  if (!invoice.valid) {
    throw new Error('Ingresa un número de factura válido (mínimo 2 caracteres alfanuméricos).');
  }

  const dateKey = getTodayDateKey(params.orderDate);
  const orderDateMs = Date.parse(`${dateKey}T12:00:00`) || Date.now();
  const normalizedOverrideCode = normalizeReferralCode(params.referralCodeOverride || '');

  // Pre-fetch candidate referral & monthly cap outside transaction (read-only)
  const existingRefDoc = await getDoc(doc(db, 'referrals', `ref_${params.buyerUserId}`)).catch(() => null);
  let preReferral: ReferralRecord | null = existingRefDoc?.exists()
    ? ({ id: existingRefDoc.id, ...existingRefDoc.data() } as ReferralRecord)
    : null;

  let candidateCodeRecord: ReferralCodeRecord | null = null;
  if (!preReferral) {
    const buyerSnap = await getDoc(doc(db, 'users', params.buyerUserId)).catch(() => null);
    const codeToResolve =
      normalizedOverrideCode ||
      normalizeReferralCode((buyerSnap?.data()?.referredByCode as string) || '');
    if (codeToResolve) {
      const codeSnap = await getDoc(doc(db, 'referralCodes', codeToResolve)).catch(() => null);
      if (codeSnap?.exists() && codeSnap.data().active) {
        candidateCodeRecord = codeSnap.data() as ReferralCodeRecord;
      }
    }
  }

  const referrerUidForCap = preReferral?.referrerUserId || candidateCodeRecord?.userId || null;
  const referrerMonthlyCount = referrerUidForCap
    ? await countReferrerMonthlyRewards(referrerUidForCap)
    : 0;

  // Optional server-side cross-validation
  const preAccountSnap = await getDoc(doc(db, 'loyaltyAccounts', params.buyerUserId)).catch(() => null);
  const preAccount = preAccountSnap?.exists()
    ? (preAccountSnap.data() as LoyaltyAccount)
    : buildDefaultLoyaltyAccount(params.buyerUserId);

  const syntheticPendingRef: ReferralRecord | null =
    preReferral ||
    (candidateCodeRecord
      ? {
          id: `ref_${params.buyerUserId}`,
          referrerUserId: candidateCodeRecord.userId,
          referredUserId: params.buyerUserId,
          referralCode: candidateCodeRecord.code,
          referredDisplayLabel: 'Nueva clienta',
          status: 'pending_first_order',
          rewardPoints: 0,
        }
      : null);

  // Pre-fetch ALL active Bestie connections & recipient profiles for multi-Besties crediting
  const [preBuyerBpSnap, preActiveConnections] = await Promise.all([
    getDoc(doc(db, 'bestieProfiles', params.buyerUserId)).catch(() => null),
    fetchActiveBestieConnectionsForUser(params.buyerUserId, 100),
  ]);
  const preBuyerBp = preBuyerBpSnap?.exists()
    ? (preBuyerBpSnap.data() as BestieProfileRecord)
    : null;

  // Deduplicate direct Bestie partner UIDs
  const partnerUidSet = new Set<string>();
  const uniqueConnections: BestieConnectionRecord[] = [];
  for (const conn of preActiveConnections) {
    const partnerUid = conn.memberIds.find((id) => id !== params.buyerUserId) || '';
    if (!partnerUid || partnerUid === params.buyerUserId || partnerUidSet.has(partnerUid)) {
      continue;
    }
    partnerUidSet.add(partnerUid);
    uniqueConnections.push(conn);
  }

  const preBestieProfilesByUid: Record<string, BestieProfileRecord | null> = {};
  const preBestieAccountsByUid: Record<string, LoyaltyAccount | null> = {};
  await Promise.all(
    Array.from(partnerUidSet).map(async (uid) => {
      const [bpSnap, accSnap] = await Promise.all([
        getDoc(doc(db, 'bestieProfiles', uid)).catch(() => null),
        getDoc(doc(db, 'loyaltyAccounts', uid)).catch(() => null),
      ]);
      preBestieProfilesByUid[uid] = bpSnap?.exists()
        ? (bpSnap.data() as BestieProfileRecord)
        : null;
      preBestieAccountsByUid[uid] = accSnap?.exists()
        ? (accSnap.data() as LoyaltyAccount)
        : null;
    })
  );

  await verifyCreditWithServerIfAvailable({
    invoiceNumber: params.invoiceNumber,
    eligibleSubtotalCop: Math.trunc(params.eligibleSubtotalCop),
    buyerUserId: params.buyerUserId,
    buyerAccount: preAccount,
    pendingReferral: syntheticPendingRef,
    referrerMonthlyRewardedCount: referrerMonthlyCount,
    buyerBestieProfile: preBuyerBp,
    activeBestieConnections: uniqueConnections,
    bestieProfilesByUid: preBestieProfilesByUid,
    isPromotionalOrder: Boolean(params.isPromotionalOrder),
    orderDateMs,
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
    settings: params.settings,
  });

  // Firestore transaction write cap is 500 docs; each Bestie writes 5 docs -> 35 Besties = 175 writes safely inside main TX
  const TX_BESTIE_LIMIT = BESTIE_ATOMIC_INLINE_LIMIT;
  const txConnections = uniqueConnections.slice(0, TX_BESTIE_LIMIT);
  const overflowConnections = uniqueConnections.slice(TX_BESTIE_LIMIT);

  try {
    const txResult = await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', invoice.docId);
      const buyerUserRef = doc(db, 'users', params.buyerUserId);
      const buyerAccountRef = doc(db, 'loyaltyAccounts', params.buyerUserId);
      const referralDocRef = doc(db, 'referrals', `ref_${params.buyerUserId}`);
      const dailyRef = doc(db, 'analyticsDaily', dateKey);
      const buyerBestieProfileRef = doc(db, 'bestieProfiles', params.buyerUserId);

      // Step A: Atomic read phase (ALL reads before ANY writes)
      const [
        orderSnap,
        buyerUserSnap,
        buyerAccountSnap,
        referralSnap,
        dailySnap,
        buyerBestieProfileSnap,
      ] = await Promise.all([
        tx.get(orderRef),
        tx.get(buyerUserRef),
        tx.get(buyerAccountRef),
        tx.get(referralDocRef),
        tx.get(dailyRef),
        tx.get(buyerBestieProfileRef),
      ]);

      if (orderSnap.exists()) {
        void logSecurityEvent({
          eventType: 'duplicate_invoice_blocked',
          severity: 'warning',
          actorUid: params.actorUid,
          actorEmail: params.actorEmail,
          targetId: invoice.docId,
          summary: `Intento bloqueado de acreditar factura duplicada #${invoice.displayInvoiceId} para UID ${params.buyerUserId}.`,
        });
        throw new Error(
          `La factura ${invoice.displayInvoiceId} ya fue registrada anteriormente. No se permiten acreditaciones duplicadas.`
        );
      }

      if (!buyerUserSnap.exists()) {
        throw new Error('No se encontró el perfil de la clienta seleccionada.');
      }

      const buyerProfile = buyerUserSnap.data() as UserProfile;
      const buyerAccount: LoyaltyAccount = buyerAccountSnap.exists()
        ? (buyerAccountSnap.data() as LoyaltyAccount)
        : buildDefaultLoyaltyAccount(params.buyerUserId);
      const buyerBestieProfile: BestieProfileRecord | null = buyerBestieProfileSnap.exists()
        ? (buyerBestieProfileSnap.data() as BestieProfileRecord)
        : null;

      // Resolve pending referral inside transaction
      let activeReferral: ReferralRecord | null = referralSnap.exists()
        ? ({ id: referralSnap.id, ...referralSnap.data() } as ReferralRecord)
        : null;

      let resolvedCodeDoc: ReferralCodeRecord | null = null;
      if (!activeReferral) {
        const lookupCode =
          normalizedOverrideCode || normalizeReferralCode(buyerProfile.referredByCode || '');
        if (lookupCode) {
          const codeSnap = await tx.get(doc(db, 'referralCodes', lookupCode));
          if (codeSnap.exists() && codeSnap.data().active) {
            resolvedCodeDoc = codeSnap.data() as ReferralCodeRecord;
            if (resolvedCodeDoc.userId !== params.buyerUserId) {
              activeReferral = {
                id: referralDocRef.id,
                referrerUserId: resolvedCodeDoc.userId,
                referredUserId: params.buyerUserId,
                referralCode: resolvedCodeDoc.code,
                referredDisplayLabel: buyerProfile.displayName.split(' ')[0] || 'Clienta',
                status: 'pending_first_order',
                rewardPoints: 0,
              };
            }
          }
        }
      }

      let referrerAccountSnap = null;
      if (activeReferral && activeReferral.referrerUserId !== params.buyerUserId) {
        referrerAccountSnap = await tx.get(
          doc(db, 'loyaltyAccounts', activeReferral.referrerUserId)
        );
      }

      // Read first TX_BESTIE_LIMIT active Bestie connections + profiles + accounts inside TX
      const freshConnections: BestieConnectionRecord[] = [];
      const freshBestieProfilesByUid: Record<string, BestieProfileRecord | null> = {
        ...preBestieProfilesByUid,
      };
      const freshBestieAccountsByUid: Record<string, LoyaltyAccount | null> = {
        ...preBestieAccountsByUid,
      };
      const freshConnById = new Map<string, BestieConnectionRecord>();

      await Promise.all(
        txConnections.map(async (conn) => {
          const recUid = conn.memberIds.find((id) => id !== params.buyerUserId) || '';
          if (!recUid) return;
          const [cSnap, rBpSnap, rAccSnap] = await Promise.all([
            tx.get(doc(db, 'bestieConnections', conn.id)),
            tx.get(doc(db, 'bestieProfiles', recUid)),
            tx.get(doc(db, 'loyaltyAccounts', recUid)),
          ]);
          if (cSnap.exists() && cSnap.data().status === 'active') {
            const cData = { id: cSnap.id, ...cSnap.data() } as BestieConnectionRecord;
            freshConnections.push(cData);
            freshConnById.set(cData.id, cData);
          }
          if (rBpSnap.exists()) {
            freshBestieProfilesByUid[recUid] = rBpSnap.data() as BestieProfileRecord;
          }
          if (rAccSnap.exists()) {
            freshBestieAccountsByUid[recUid] = rAccSnap.data() as LoyaltyAccount;
          }
        })
      );

      // Append overflow active connections (>35) so proportional budget accounts for 100% of active Besties
      for (const oc of overflowConnections) {
        freshConnections.push(oc);
        freshConnById.set(oc.id, oc);
      }

      // Compute authoritative multi-account credit plan
      const plan = computePurchaseCreditPlan({
        invoiceNumber: params.invoiceNumber,
        eligibleSubtotalCop: Math.trunc(params.eligibleSubtotalCop),
        buyerUserId: params.buyerUserId,
        buyerAccount,
        pendingReferral: activeReferral,
        referrerMonthlyRewardedCount: referrerMonthlyCount,
        buyerBestieProfile,
        activeBestieConnections: freshConnections,
        bestieProfilesByUid: freshBestieProfilesByUid,
        isPromotionalOrder: Boolean(params.isPromotionalOrder),
        settings: params.settings,
        orderDateMs,
      });

      if (!plan.valid) {
        throw new Error(plan.error || 'No se pudo validar la acreditación.');
      }

      const now = serverTimestamp();
      const nowMs = Date.now();
      const expiresAt = Timestamp.fromMillis(
        nowMs + params.settings.pointsExpirationDays * 24 * 60 * 60 * 1000
      );
      const lastOrderTs = Timestamp.fromMillis(orderDateMs);

      // Filter eligible Bestie recipients whose accounts exist
      const validBestieRecipients = plan.multiBestieRewards.recipients.filter(
        (r) =>
          r.eligible &&
          r.awardedBestiePoints > 0 &&
          r.recipientUserId &&
          r.connectionId &&
          freshConnById.has(r.connectionId) &&
          freshBestieAccountsByUid[r.recipientUserId] &&
          freshBestieProfilesByUid[r.recipientUserId]
      );

      const bestieBreakdownList: OrderBestieRewardBreakdown[] = validBestieRecipients.map((r) => ({
        connectionId: r.connectionId!,
        recipientUserId: r.recipientUserId!,
        recipientName: r.recipientPublicName || 'Amiga Bestie',
        pointsAwarded: r.awardedBestiePoints,
        copValue: r.awardedBestieCopValue,
        monthKey: r.monthKey,
      }));
      const totalBestieAwardedPoints = bestieBreakdownList.reduce(
        (acc, b) => acc + b.pointsAwarded,
        0
      );

      // Step B: Atomic write phase
      const newBestieCode =
        buyerAccount.referralCode ||
        generateBestieReferralCode(params.buyerUserId, buyerProfile.displayName);

      // 1. Order record (unique invoice doc ID prevents duplicates globally)
      const orderPayload: Record<string, unknown> = {
        externalOrderId: plan.invoiceDisplayId,
        userId: params.buyerUserId,
        eligibleSubtotalCop: plan.eligibleSubtotalCop,
        discountCop: 0,
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        pointsCalculated: plan.ordinaryPoints,
        source: 'whatsapp_manual',
        orderDate: dateKey,
        isPromotionalOrder: Boolean(params.isPromotionalOrder),
        createdAt: now,
        updatedAt: now,
      };
      if (bestieBreakdownList.length > 0) {
        const firstB = bestieBreakdownList[0];
        orderPayload.bestieConnectionId = firstB.connectionId;
        orderPayload.bestieRecipientUserId = firstB.recipientUserId;
        orderPayload.bestiePointsCalculated = firstB.pointsAwarded;
        orderPayload.bestieMonthKey = firstB.monthKey;
        orderPayload.bestieRewards = bestieBreakdownList.slice(0, 100);
        orderPayload.bestieTotalPointsCalculated = totalBestieAwardedPoints;
        orderPayload.bestieProportionalCapApplied = plan.multiBestieRewards.proportionalCapApplied;
      }
      tx.set(orderRef, orderPayload);

      // 2. Consolidated LoyaltyAccount update
      const updatedAccountPayload: Record<string, unknown> = {
        userId: params.buyerUserId,
        availablePoints: plan.newAvailablePoints,
        pendingPoints: buyerAccount.pendingPoints,
        reservedPoints: buyerAccount.reservedPoints,
        lifetimePointsEarned: plan.newLifetimePointsEarned,
        lifetimePointsRedeemed: buyerAccount.lifetimePointsRedeemed,
        qualifyingSpend12mCop: plan.newQualifyingSpend12mCop,
        ordersCount: plan.newOrdersCount,
        totalSpendCop: plan.newTotalSpendCop,
        averageTicketCop: plan.newAverageTicketCop,
        lastOrderAt: lastOrderTs,
        crmSegment: plan.newSegment,
        tierId: plan.nextTierId,
        referralCode: newBestieCode,
        referralsCompletedCount: buyerAccount.referralsCompletedCount,
        nextExpiringPoints:
          (buyerAccount.nextExpiringPoints ?? 0) > 0
            ? buyerAccount.nextExpiringPoints
            : plan.totalPointsToBuyer,
        nextExpirationDate: buyerAccount.nextExpirationDate ?? expiresAt,
        updatedAt: now,
      };
      tx.set(buyerAccountRef, updatedAccountPayload);

      // 3. Auto-activate personal referral code upon first valid purchase
      if (plan.unlocksBestieCode) {
        tx.set(doc(db, 'referralCodes', newBestieCode), {
          code: newBestieCode,
          userId: params.buyerUserId,
          active: true,
          createdAt: now,
        });
      }

      // 4. Immutable PointsTransaction for ordinary purchase points
      const purchaseTxId = `tx_${invoice.docId}_earn`;
      tx.set(doc(db, 'pointsTransactions', purchaseTxId), {
        userId: params.buyerUserId,
        type: 'purchase_earn',
        status: 'available',
        pointsDelta: plan.ordinaryPoints,
        copEquivalent: plan.ordinaryCopValue,
        orderId: plan.invoiceDisplayId,
        description: `Compra validada factura #${plan.invoiceDisplayId} (${formatCop(plan.eligibleSubtotalCop, true)})`,
        expiresAt,
        createdBy: params.actorEmail,
        createdAt: now,
      });

      // 5. FIFO PointsLot for expiration tracking
      tx.set(doc(db, 'pointsLots', `lot_${invoice.docId}`), {
        userId: params.buyerUserId,
        initialPoints: plan.totalPointsToBuyer,
        remainingPoints: plan.totalPointsToBuyer,
        status: 'available',
        orderId: plan.invoiceDisplayId,
        expiresAt,
        createdAt: now,
      });

      // 6. Optional first-purchase welcome bonus transaction
      if (plan.welcomeBonusPoints > 0) {
        tx.set(doc(db, 'pointsTransactions', `tx_${invoice.docId}_welcome`), {
          userId: params.buyerUserId,
          type: 'welcome_bonus',
          status: 'available',
          pointsDelta: plan.welcomeBonusPoints,
          copEquivalent: calculatePointsCopValue(
            plan.welcomeBonusPoints,
            params.settings.copValuePerPoint
          ),
          orderId: plan.invoiceDisplayId,
          description: `Bono de bienvenida por tu primera compra (#${plan.invoiceDisplayId})`,
          expiresAt,
          createdBy: params.actorEmail,
          createdAt: now,
        });
      }

      // 6B. Optional active campaign bonus points transaction
      if (plan.campaignBonusPoints > 0) {
        tx.set(doc(db, 'pointsTransactions', `tx_${invoice.docId}_camp`), {
          userId: params.buyerUserId,
          type: 'campaign_bonus',
          status: 'available',
          pointsDelta: plan.campaignBonusPoints,
          copEquivalent: calculatePointsCopValue(
            plan.campaignBonusPoints,
            params.settings.copValuePerPoint
          ),
          orderId: plan.invoiceDisplayId,
          description: `Bono de campaña${params.settings.campaignName ? ` "${params.settings.campaignName}"` : ''} (#${plan.invoiceDisplayId})`,
          expiresAt,
          createdBy: params.actorEmail,
          createdAt: now,
        });
      }

      // 7. Automatic initial referral reward
      let referralRewarded = false;
      let totalIssuedPoints = plan.totalPointsToBuyer;

      if (
        plan.referralDecision.qualified &&
        activeReferral &&
        referrerAccountSnap?.exists()
      ) {
        const referrerAccount = referrerAccountSnap.data() as LoyaltyAccount;
        const rewardPts = plan.referralDecision.referrerRewardPoints;
        const rewardCop = calculatePointsCopValue(
          rewardPts,
          params.settings.copValuePerPoint
        );
        totalIssuedPoints += rewardPts;
        referralRewarded = true;

        tx.set(doc(db, 'loyaltyAccounts', activeReferral.referrerUserId), {
          ...referrerAccount,
          availablePoints: referrerAccount.availablePoints + rewardPts,
          lifetimePointsEarned: referrerAccount.lifetimePointsEarned + rewardPts,
          referralsCompletedCount: referrerAccount.referralsCompletedCount + 1,
          updatedAt: now,
        });

        tx.set(referralDocRef, {
          referrerUserId: activeReferral.referrerUserId,
          referredUserId: params.buyerUserId,
          referralCode: activeReferral.referralCode,
          referredDisplayLabel:
            activeReferral.referredDisplayLabel ||
            buyerProfile.displayName.split(' ')[0] ||
            'Amiga Dulzara',
          status: 'rewarded',
          orderId: plan.invoiceDisplayId,
          rewardPoints: rewardPts,
          newCustomerBenefitMode: plan.referralDecision.newCustomerBenefitMode,
          newCustomerBenefitGranted: true,
          createdAt: referralSnap.exists() ? referralSnap.data().createdAt : now,
          updatedAt: now,
        });

        tx.set(doc(db, 'pointsTransactions', `tx_${invoice.docId}_bestie`), {
          userId: activeReferral.referrerUserId,
          type: 'referral_reward',
          status: 'available',
          pointsDelta: rewardPts,
          copEquivalent: rewardCop,
          orderId: plan.invoiceDisplayId,
          description: `Recompensa Dulzara Besties por primera compra de ${buyerProfile.displayName.split(' ')[0]}`,
          expiresAt,
          createdBy: params.actorEmail,
          createdAt: now,
        });

        tx.set(doc(db, 'notifications', `notif_${invoice.docId}_ref`), {
          userId: activeReferral.referrerUserId,
          type: 'referral',
          title: `¡Ganaste +${rewardPts} ${formatPointsWord(rewardPts)} por invitar a una amiga!`,
          body: `Tu amiga ${buyerProfile.displayName.split(' ')[0]} completó su primera compra elegible y sumaste ${formatCop(rewardCop, true)} a tu saldo.`,
          read: false,
          createdAt: now,
        });

        if (plan.newCustomerReferralPoints > 0) {
          tx.set(doc(db, 'pointsTransactions', `tx_${invoice.docId}_bestie_new`), {
            userId: params.buyerUserId,
            type: 'referral_reward',
            status: 'available',
            pointsDelta: plan.newCustomerReferralPoints,
            copEquivalent: calculatePointsCopValue(
              plan.newCustomerReferralPoints,
              params.settings.copValuePerPoint
            ),
            orderId: plan.invoiceDisplayId,
            description: `Recompensa Dulzara Besties para tu próxima compra (${activeReferral.referralCode})`,
            expiresAt,
            createdBy: params.actorEmail,
            createdAt: now,
          });
        }
      } else if (!referralSnap.exists() && resolvedCodeDoc && activeReferral) {
        tx.set(referralDocRef, {
          referrerUserId: activeReferral.referrerUserId,
          referredUserId: params.buyerUserId,
          referralCode: activeReferral.referralCode,
          referredDisplayLabel: buyerProfile.displayName.split(' ')[0] || 'Clienta',
          status: 'pending_first_order',
          rewardPoints: 0,
          createdAt: now,
          updatedAt: now,
        });
      }

      // 7B. Multi-Besties Recurring Shared Rewards (Atomic for first TX_BESTIE_LIMIT Besties)
      const referralPointsIssuedToday = referralRewarded
        ? plan.referralDecision.referrerRewardPoints + plan.newCustomerReferralPoints
        : 0;
      const ordinaryPointsIssuedToday =
        plan.ordinaryPoints + plan.welcomeBonusPoints + plan.campaignBonusPoints;

      const txConnIdSet = new Set(txConnections.map((c) => c.id));
      const inTxRecipients = validBestieRecipients.filter((r) => txConnIdSet.has(r.connectionId!));
      const overflowRecipients = validBestieRecipients.filter(
        (r) => !txConnIdSet.has(r.connectionId!)
      );

      totalIssuedPoints += totalBestieAwardedPoints;
      const buyerPublicLabel =
        buyerBestieProfile?.publicName || buyerProfile.displayName.split(' ')[0] || 'tu Bestie';

      for (const rec of inTxRecipients) {
        const recUid = rec.recipientUserId!;
        const conn = freshConnById.get(rec.connectionId!)!;
        const recAccount = freshBestieAccountsByUid[recUid]!;
        const recProfile = freshBestieProfilesByUid[recUid]!;
        const pts = rec.awardedBestiePoints;
        const copVal = rec.awardedBestieCopValue;
        const recipientIsA = conn.memberAId === recUid;

        tx.set(doc(db, 'loyaltyAccounts', recUid), {
          ...recAccount,
          availablePoints: recAccount.availablePoints + pts,
          lifetimePointsEarned: recAccount.lifetimePointsEarned + pts,
          updatedAt: now,
        });

        tx.set(doc(db, 'bestieProfiles', recUid), {
          ...recProfile,
          lifetimeBestiePointsEarned: (recProfile.lifetimeBestiePointsEarned ?? 0) + pts,
          currentMonthKey: rec.monthKey,
          currentMonthBestiePointsEarned: rec.recipientMonthlyEarnedAfter,
          updatedAt: now,
        });

        const sameConnMonth = conn.currentMonthKey === rec.monthKey;
        const prevMonthA = sameConnMonth ? conn.currentMonthPointsEarnedByA ?? 0 : 0;
        const prevMonthB = sameConnMonth ? conn.currentMonthPointsEarnedByB ?? 0 : 0;

        tx.update(doc(db, 'bestieConnections', conn.id), {
          totalPointsEarnedByA: conn.totalPointsEarnedByA + (recipientIsA ? pts : 0),
          totalPointsEarnedByB: conn.totalPointsEarnedByB + (recipientIsA ? 0 : pts),
          currentMonthKey: rec.monthKey,
          currentMonthPointsEarnedByA: prevMonthA + (recipientIsA ? pts : 0),
          currentMonthPointsEarnedByB: prevMonthB + (recipientIsA ? 0 : pts),
          totalOrdersLinked: (conn.totalOrdersLinked ?? 0) + 1,
          updatedAt: now,
        });

        const shortUid = recUid.slice(0, 12);
        // Privacy-safe ledger entry (NEVER leaks purchase total, products, phone, or email)
        tx.set(doc(db, 'pointsTransactions', `tx_${invoice.docId}_b_${shortUid}`), {
          userId: recUid,
          type: 'bestie_purchase_reward',
          status: 'available',
          pointsDelta: pts,
          copEquivalent: copVal,
          orderId: plan.invoiceDisplayId,
          bestieConnectionId: conn.id,
          description: `Recompensa Dulzara Besties por una compra de ${buyerPublicLabel}`,
          expiresAt,
          createdBy: params.actorEmail,
          createdAt: now,
        });

        tx.set(doc(db, 'notifications', `notif_${invoice.docId}_b_${shortUid}`), {
          userId: recUid,
          type: 'bestie_reward',
          title: `¡Recibiste +${pts} ${formatPointsWord(pts)} gracias a ${buyerPublicLabel}!`,
          body: `Tu Bestie realizó una compra en Dulzara y sumaste ${pts} ${formatPointsWord(pts)} (${formatCop(copVal, true)}) a tu saldo.`,
          read: false,
          createdAt: now,
        });
      }

      // 8. Celebration notification for the buyer
      tx.set(doc(db, 'notifications', `notif_${invoice.docId}_buyer`), {
        userId: params.buyerUserId,
        type: 'points_available',
        title: `¡Sumaste +${plan.totalPointsToBuyer} ${formatPointsWord(plan.totalPointsToBuyer)} Dulzara!`,
        body: `Acreditamos tu compra #${plan.invoiceDisplayId} por ${formatCop(plan.eligibleSubtotalCop, true)}. Ya tienes ${plan.newAvailablePoints} ${formatPointsWord(plan.newAvailablePoints)} disponibles.`,
        read: false,
        createdAt: now,
      });

      if (plan.tierUpgraded) {
        const tierLabel = getTierLabelFromSettings(plan.nextTierId, params.settings);
        tx.set(doc(db, 'notifications', `notif_${invoice.docId}_tier`), {
          userId: params.buyerUserId,
          type: 'tier',
          title: `¡Subiste a nivel ${tierLabel}!`,
          body: `Felicidades ${buyerProfile.displayName.split(' ')[0]}, desbloqueaste los beneficios exclusivos de ${tierLabel}.`,
          read: false,
          createdAt: now,
        });
      }

      // 9. Incremental daily KPI analytics update
      const prevDaily = dailySnap.exists()
        ? (dailySnap.data() as AnalyticsDailyRecord)
        : {
            dateKey,
            newMembers: 0,
            ordersCount: 0,
            grossSalesCop: 0,
            discountsCop: 0,
            pointsIssued: 0,
            ordinaryPointsIssued: 0,
            referralPointsIssued: 0,
            bestiePointsIssued: 0,
            bestieOrdersCount: 0,
            pointsRedeemed: 0,
          };

      tx.set(dailyRef, {
        dateKey,
        newMembers: prevDaily.newMembers,
        ordersCount: prevDaily.ordersCount + 1,
        grossSalesCop: prevDaily.grossSalesCop + plan.eligibleSubtotalCop,
        discountsCop: prevDaily.discountsCop,
        pointsIssued: prevDaily.pointsIssued + totalIssuedPoints,
        ordinaryPointsIssued:
          (prevDaily.ordinaryPointsIssued ?? 0) + ordinaryPointsIssuedToday,
        referralPointsIssued:
          (prevDaily.referralPointsIssued ?? 0) + referralPointsIssuedToday,
        bestiePointsIssued: (prevDaily.bestiePointsIssued ?? 0) + totalBestieAwardedPoints,
        bestieOrdersCount:
          (prevDaily.bestieOrdersCount ?? 0) + (totalBestieAwardedPoints > 0 ? 1 : 0),
        pointsRedeemed: prevDaily.pointsRedeemed,
        updatedAt: now,
      });

      // 10. Immutable AuditLog
      tx.set(doc(db, 'auditLogs', `audit_${invoice.docId}_${nowMs}`), {
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'credit_purchase_points',
        targetCollection: 'orders',
        targetId: invoice.docId,
        reason: `Factura ${plan.invoiceDisplayId} validada por WhatsApp`,
        summary: `Acreditados +${plan.totalPointsToBuyer} puntos a ${buyerProfile.memberCode} por ${formatCop(plan.eligibleSubtotalCop, true)}${referralRewarded ? ' (+bono referido inicial)' : ''}${totalBestieAwardedPoints > 0 ? ` (+${totalBestieAwardedPoints} puntos a ${validBestieRecipients.length} ${validBestieRecipients.length === 1 ? 'Bestie' : 'Besties'})` : ''}`.slice(
          0,
          400
        ),
        createdAt: now,
      });

      // 11. Persistent Resumable Bestie Reward Job when >35 Besties (never loses overflow if tab closes)
      let persistedBestieJobId: string | undefined;
      if (overflowRecipients.length > 0) {
        const jobSpec = createInitialBestieRewardJob({
          orderDocId: invoice.docId,
          externalOrderId: plan.invoiceDisplayId,
          buyerUserId: params.buyerUserId,
          buyerDisplayName: buyerProfile.displayName,
          eligibleSubtotalCop: plan.eligibleSubtotalCop,
          multiBestiePlan: plan.multiBestieRewards,
          settings: params.settings,
          actorUid: params.actorUid,
          actorEmail: params.actorEmail,
          alreadyProcessedRecipientIds: inTxRecipients.map((r) => r.recipientUserId!),
        });
        persistedBestieJobId = jobSpec.id;
        tx.set(
          doc(db, 'bestieRewardJobs', jobSpec.id),
          buildBestieRewardJobWritePayload(jobSpec, { createdAt: now, updatedAt: now })
        );
      }

      return {
        plan,
        orderDocId: invoice.docId,
        referralRewarded,
        bestiePointsAwarded: totalBestieAwardedPoints,
        bestieRecipientsCount: validBestieRecipients.length,
        bestieRecipientName: validBestieRecipients[0]?.recipientPublicName,
        overflowCount: overflowRecipients.length,
        bestieJobId: persistedBestieJobId,
      };
    });

    recordClientWrite(
      6 + Math.min(txResult.bestieRecipientsCount, BESTIE_ATOMIC_INLINE_LIMIT) * 5,
      'creditPurchaseTransaction'
    );

    // If a persistent Bestie job was created (>35 Besties), attempt to process chunks resiliently.
    // Any network failure leaves the job persisted in Firestore so Admin can resume it without duplicating points.
    let bestiePendingCount = txResult.overflowCount;
    if (txResult.bestieJobId && txResult.overflowCount > 0) {
      let safetyLoops = 0;
      while (bestiePendingCount > 0 && safetyLoops < 10) {
        safetyLoops += 1;
        try {
          const chunkRes = await processBestieRewardJobChunk({
            jobId: txResult.bestieJobId,
            chunkSize: BESTIE_JOB_CHUNK_SIZE,
            actorUid: params.actorUid,
            actorEmail: params.actorEmail,
            expirationDays: params.settings.pointsExpirationDays,
          });
          bestiePendingCount = chunkRes.remainingCount;
          if (chunkRes.status === 'completed' || chunkRes.status === 'paused' || chunkRes.status === 'cancelled') {
            break;
          }
        } catch {
          // Safe: job remains persisted in `bestieRewardJobs` and resumable from Admin -> Sistema y rendimiento
          break;
        }
      }
    }

    return {
      plan: txResult.plan,
      orderDocId: txResult.orderDocId,
      referralRewarded: txResult.referralRewarded,
      bestiePointsAwarded: txResult.bestiePointsAwarded,
      bestieRecipientsCount: txResult.bestieRecipientsCount,
      bestieRecipientName: txResult.bestieRecipientName,
      ...(txResult.bestieJobId ? { bestieJobId: txResult.bestieJobId, bestiePendingCount } : {}),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('factura') ||
        error.message.includes('clienta') ||
        error.message.includes('importe'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `orders/${invoice.docId}`);
  }
}

// ============================================================================
// 2. Admin: Order Cancellation / Return Reversal (Non-destructive)
// ============================================================================

export async function reverseOrderTransaction(params: {
  orderDocId: string;
  mode: 'cancel' | 'return';
  reason: string;
  partialRefundCop?: number;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
}): Promise<{ pointsDeducted: number; bestiePointsDeducted: number; bestieAccountsReversed: number }> {
  const cleanReason = params.reason.trim().slice(0, SCHEMA_LIMITS.AUDIT_REASON_MAX);
  if (cleanReason.length < 4) {
    throw new Error('Ingresa un motivo breve para el registro de auditoría.');
  }

  try {
    return await runTransaction(db, async (tx) => {
      const orderRef = doc(db, 'orders', params.orderDocId);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('No se encontró la compra seleccionada.');
      }
      const order = { id: orderSnap.id, ...orderSnap.data() } as OrderRecord;
      const accountRef = doc(db, 'loyaltyAccounts', order.userId);
      const accountSnap = await tx.get(accountRef);
      if (!accountSnap.exists()) {
        throw new Error('No se encontró la cuenta de puntos de esta clienta.');
      }
      const account = accountSnap.data() as LoyaltyAccount;

      // Check if an async Bestie reward job exists for this order so pending recipients are NEVER reversed
      const jobRef = doc(db, 'bestieRewardJobs', buildBestieRewardJobId(params.orderDocId));
      const jobSnap = await tx.get(jobRef);
      const existingJob = jobSnap.exists()
        ? ({ id: jobSnap.id, ...jobSnap.data() } as BestieRewardJobRecord)
        : null;
      const processedSet = existingJob
        ? new Set(existingJob.processedRecipientIds ?? [])
        : null;

      // Read ONLY already-credited Bestie accounts & profiles
      const rawOrderRewards = extractOrderBestieRewards(order);
      const orderRewards = (
        processedSet
          ? rawOrderRewards.filter((rw) => processedSet.has(rw.recipientUserId))
          : rawOrderRewards
      ).slice(0, 40);
      const bestieAccountsByUid: Record<string, LoyaltyAccount | null> = {};
      const bestieProfilesByUid: Record<string, BestieProfileRecord | null> = {};

      await Promise.all(
        orderRewards.map(async (rw) => {
          const [bAccSnap, bProfSnap] = await Promise.all([
            tx.get(doc(db, 'loyaltyAccounts', rw.recipientUserId)),
            tx.get(doc(db, 'bestieProfiles', rw.recipientUserId)),
          ]);
          bestieAccountsByUid[rw.recipientUserId] = bAccSnap.exists()
            ? (bAccSnap.data() as LoyaltyAccount)
            : null;
          bestieProfilesByUid[rw.recipientUserId] = bProfSnap.exists()
            ? (bProfSnap.data() as BestieProfileRecord)
            : null;
        })
      );

      const effectiveOrderForReversal: OrderRecord = processedSet
        ? {
            ...order,
            bestieRewards: (order.bestieRewards ?? []).filter((rw) =>
              processedSet.has(rw.recipientUserId)
            ),
          }
        : order;

      const plan = computeOrderReversalPlan({
        order: effectiveOrderForReversal,
        account,
        partialRefundCop: params.partialRefundCop,
        bestieAccountsByUid,
        bestieProfilesByUid,
        settings: params.settings,
      });
      if (!plan.valid) {
        throw new Error(plan.error || 'Esta compra no puede revertirse.');
      }

      const now = serverTimestamp();
      const nowMs = Date.now();

      tx.update(orderRef, {
        paymentStatus: params.mode === 'return' ? 'refunded' : 'cancelled',
        deliveryStatus: params.mode === 'return' ? 'returned' : 'cancelled',
        ...(plan.isPartialReturn ? { partialRefundCop: plan.refundedSubtotalCop } : {}),
        notes: cleanReason.slice(0, 240),
        updatedAt: now,
      });

      tx.set(accountRef, {
        ...account,
        availablePoints: plan.newAvailablePoints,
        qualifyingSpend12mCop: plan.newQualifyingSpend12mCop,
        ordersCount: plan.newOrdersCount,
        totalSpendCop: plan.newTotalSpendCop,
        averageTicketCop: plan.newAverageTicketCop,
        tierId: plan.newTierId,
        crmSegment: plan.newSegment,
        updatedAt: now,
      });

      tx.set(doc(db, 'pointsTransactions', `tx_rev_${params.orderDocId}_${nowMs}`), {
        userId: order.userId,
        type: 'reversal',
        status: 'reversed',
        pointsDelta: -plan.pointsToDeduct,
        copEquivalent: -calculatePointsCopValue(
          plan.pointsToDeduct,
          params.settings.copValuePerPoint
        ),
        orderId: order.externalOrderId,
        description: `Reversión por ${plan.isPartialReturn ? 'devolución parcial' : params.mode === 'return' ? 'devolución' : 'cancelación'} factura #${order.externalOrderId}`,
        createdBy: params.actorEmail,
        createdAt: now,
      });

      tx.set(doc(db, 'notifications', `notif_rev_${params.orderDocId}_${nowMs}`), {
        userId: order.userId,
        type: 'order',
        title: `Ajuste en tu compra #${order.externalOrderId}`,
        body: `Registramos la ${plan.isPartialReturn ? 'devolución parcial' : params.mode === 'return' ? 'devolución' : 'cancelación'} de esta factura y ajustamos ${plan.pointsToDeduct} ${formatPointsWord(plan.pointsToDeduct)}.`,
        read: false,
        createdAt: now,
      });

      // Atomically reverse recurring points across EVERY affected Bestie account (clamped >= 0)
      let bestiePointsDeducted = 0;
      let bestieAccountsReversed = 0;

      for (const bRev of plan.multiBestieReversal.reversals) {
        if (!bRev.hasBestieReversal || !bRev.recipientUserId || bRev.bestiePointsToDeduct <= 0) {
          continue;
        }
        const bUid = bRev.recipientUserId;
        const bAcc = bestieAccountsByUid[bUid];
        const bProf = bestieProfilesByUid[bUid];
        if (!bAcc) continue;

        bestiePointsDeducted += bRev.bestiePointsToDeduct;
        bestieAccountsReversed += 1;
        const shortUid = bUid.slice(0, 10);

        tx.set(doc(db, 'loyaltyAccounts', bUid), {
          ...bAcc,
          availablePoints: bRev.newBestieAvailablePoints,
          updatedAt: now,
        });

        if (bProf) {
          tx.set(doc(db, 'bestieProfiles', bUid), {
            ...bProf,
            lifetimeBestiePointsEarned: bRev.newBestieLifetimeEarned,
            currentMonthBestiePointsEarned: bRev.newBestieMonthEarned,
            updatedAt: now,
          });
        }

        const txPayload: Record<string, unknown> = {
          userId: bUid,
          type: 'bestie_reversal',
          status: 'reversed',
          pointsDelta: -bRev.bestiePointsToDeduct,
          copEquivalent: -calculatePointsCopValue(
            bRev.bestiePointsToDeduct,
            params.settings.copValuePerPoint
          ),
          orderId: order.externalOrderId,
          description: `Ajuste Dulzara Besties por ${plan.isPartialReturn ? 'devolución parcial' : params.mode === 'return' ? 'devolución' : 'cancelación'} de una compra vinculada`,
          createdBy: params.actorEmail,
          createdAt: now,
        };
        if (bRev.connectionId) {
          txPayload.bestieConnectionId = bRev.connectionId;
        }
        tx.set(doc(db, 'pointsTransactions', `tx_brev_${params.orderDocId}_${shortUid}_${nowMs}`), txPayload);

        tx.set(doc(db, 'notifications', `notif_brev_${params.orderDocId}_${shortUid}_${nowMs}`), {
          userId: bUid,
          type: 'order',
          title: 'Ajuste en puntos Dulzara Besties',
          body: `Se ajustaron ${bRev.bestiePointsToDeduct} ${formatPointsWord(bRev.bestiePointsToDeduct)} Dulzara Besties debido a una devolución o cancelación.`,
          read: false,
          createdAt: now,
        });
      }

      // Cancel any remaining pending recipients on the Bestie reward job atomically
      if (existingJob && existingJob.status !== 'cancelled') {
        tx.update(jobRef, {
          status: 'cancelled',
          lastError: `Cancelado automáticamente por ${params.mode === 'return' ? 'devolución' : 'cancelación'} de factura (${cleanReason})`.slice(0, 300),
          updatedAt: now,
        });
      }

      tx.set(doc(db, 'auditLogs', `audit_rev_${params.orderDocId}_${nowMs}`), {
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: params.mode === 'return' ? 'refund_order_reversal' : 'cancel_order_reversal',
        targetCollection: 'orders',
        targetId: params.orderDocId,
        reason: cleanReason,
        summary: `Revertidos ${plan.pointsToDeduct} puntos ordinarios${bestiePointsDeducted > 0 ? ` y ${bestiePointsDeducted} puntos Bestie (${bestieAccountsReversed} ${bestieAccountsReversed === 1 ? 'cuenta' : 'cuentas'})` : ''} de factura #${order.externalOrderId}${plan.isPartialReturn ? ` (parcial ${formatCop(plan.refundedSubtotalCop, true)})` : ''}`.slice(
          0,
          400
        ),
        createdAt: now,
      });

      return { pointsDeducted: plan.pointsToDeduct, bestiePointsDeducted, bestieAccountsReversed };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('compra') ||
        error.message.includes('factura') ||
        error.message.includes('motivo'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${params.orderDocId}`);
  }
}

// ============================================================================
// 3. Admin: Justified Manual Points Adjustment
// ============================================================================

export async function adminAdjustPointsTransaction(params: {
  userId: string;
  pointsDelta: number;
  reason: string;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
}): Promise<{ newAvailablePoints: number }> {
  const delta = Math.trunc(params.pointsDelta);
  const cleanReason = params.reason.trim().slice(0, SCHEMA_LIMITS.AUDIT_REASON_MAX);
  if (delta === 0) {
    throw new Error('Ingresa una cantidad de puntos distinta de cero.');
  }
  if (cleanReason.length < 4) {
    throw new Error('Ingresa una justificación breve para la auditoría.');
  }

  try {
    return await runTransaction(db, async (tx) => {
      const accountRef = doc(db, 'loyaltyAccounts', params.userId);
      const accountSnap = await tx.get(accountRef);
      if (!accountSnap.exists()) {
        throw new Error('No se encontró la cuenta de la clienta.');
      }
      const account = accountSnap.data() as LoyaltyAccount;
      const nextAvailable = account.availablePoints + delta;
      if (nextAvailable < 0) {
        throw new Error(
          `El ajuste dejaría saldo negativo. Saldo disponible actual: ${account.availablePoints} puntos.`
        );
      }

      const now = serverTimestamp();
      const nowMs = Date.now();

      tx.set(accountRef, {
        ...account,
        availablePoints: nextAvailable,
        lifetimePointsEarned:
          delta > 0 ? account.lifetimePointsEarned + delta : account.lifetimePointsEarned,
        updatedAt: now,
      });

      tx.set(doc(db, 'pointsTransactions', `tx_adj_${params.userId.slice(0, 8)}_${nowMs}`), {
        userId: params.userId,
        type: 'admin_adjustment',
        status: 'available',
        pointsDelta: delta,
        copEquivalent:
          delta >= 0
            ? calculatePointsCopValue(delta, params.settings.copValuePerPoint)
            : -calculatePointsCopValue(Math.abs(delta), params.settings.copValuePerPoint),
        description: `Ajuste administrativo: ${cleanReason.slice(0, 180)}`,
        createdBy: params.actorEmail,
        createdAt: now,
      });

      tx.set(doc(db, 'notifications', `notif_adj_${params.userId.slice(0, 8)}_${nowMs}`), {
        userId: params.userId,
        type: 'benefit',
        title: delta > 0 ? `Recibiste +${delta} puntos en Dulzara` : 'Ajuste en tu saldo Dulzara',
        body: cleanReason.slice(0, 260),
        read: false,
        createdAt: now,
      });

      tx.set(doc(db, 'auditLogs', `audit_adj_${params.userId.slice(0, 8)}_${nowMs}`), {
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'admin_points_adjustment',
        targetCollection: 'loyaltyAccounts',
        targetId: params.userId,
        reason: cleanReason,
        summary: `Ajuste de ${delta > 0 ? `+${delta}` : delta} puntos (nuevo saldo: ${nextAvailable})`,
        createdAt: now,
      });

      return { newAvailablePoints: nextAvailable };
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('saldo') || error.message.includes('cuenta'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `loyaltyAccounts/${params.userId}`);
  }
}

// ============================================================================
// 4. Admin: Link Pending Referral Manually (WhatsApp Flow before 1st Purchase)
// ============================================================================

export async function linkPendingReferralAdmin(params: {
  referredUserId: string;
  referralCode: string;
  actorUid: string;
  actorEmail: string;
}): Promise<ReferralRecord> {
  const code = normalizeReferralCode(params.referralCode);
  if (!code) {
    throw new Error('Ingresa un código Dulzara Besties válido (ej. BESTIE-XXXXXX).');
  }

  try {
    return await runTransaction(db, async (tx) => {
      const codeRef = doc(db, 'referralCodes', code);
      const referredUserRef = doc(db, 'users', params.referredUserId);
      const referredAccountRef = doc(db, 'loyaltyAccounts', params.referredUserId);
      const referralRef = doc(db, 'referrals', `ref_${params.referredUserId}`);

      const [codeSnap, userSnap, accountSnap, existingRefSnap] = await Promise.all([
        tx.get(codeRef),
        tx.get(referredUserRef),
        tx.get(referredAccountRef),
        tx.get(referralRef),
      ]);

      if (!codeSnap.exists() || !codeSnap.data().active) {
        throw new Error(`No encontramos un código Besties activo con "${code}".`);
      }
      if (!userSnap.exists()) {
        throw new Error('No se encontró la clienta referida.');
      }

      const codeData = codeSnap.data() as ReferralCodeRecord;
      if (codeData.userId === params.referredUserId) {
        throw new Error('Una clienta no puede referirse a sí misma.');
      }

      if (existingRefSnap.exists()) {
        throw new Error('Esta clienta ya tiene un referido vinculado.');
      }

      const ordersCount = accountSnap.exists()
        ? ((accountSnap.data().ordersCount as number) ?? 0)
        : 0;
      if (ordersCount > 0) {
        throw new Error('Solo se puede vincular un referido antes de la primera compra.');
      }

      const userProfile = userSnap.data() as UserProfile;
      const now = serverTimestamp();
      const nowMs = Date.now();
      const label = userProfile.displayName.split(' ')[0] || 'Clienta Dulzara';

      const payload = {
        referrerUserId: codeData.userId,
        referredUserId: params.referredUserId,
        referralCode: code,
        referredDisplayLabel: label,
        status: 'pending_first_order' as const,
        rewardPoints: 0,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(referralRef, payload);
      tx.update(referredUserRef, {
        referredByCode: code,
        updatedAt: now,
      });
      tx.set(doc(db, 'auditLogs', `audit_linkref_${params.referredUserId.slice(0, 8)}_${nowMs}`), {
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'link_pending_referral',
        targetCollection: 'referrals',
        targetId: referralRef.id,
        reason: `Vinculación manual por WhatsApp con código ${code}`,
        summary: `${userProfile.memberCode} vinculada al código ${code} (pendiente primera compra)`,
        createdAt: now,
      });

      return { id: referralRef.id, ...payload };
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('código') || error.message.includes('referido') || error.message.includes('compra') || error.message.includes('sí misma'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `referrals/ref_${params.referredUserId}`);
  }
}

// ============================================================================
// 5. Member: Reserve Points & Generate Unique WhatsApp Redemption Code
// ============================================================================

export async function reserveRedemptionPointsTransaction(params: {
  userId: string;
  pointsRequested: number;
  settings: ProgramSettings;
}): Promise<RedemptionRecord> {
  const code = generateRedemptionCode();
  const expiryHours = Math.min(
    720,
    Math.max(1, Math.trunc(params.settings.redemptionExpiryHours ?? 48))
  );
  const expiresAtDate = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

  let redemptionsThisMonth = 0;
  if ((params.settings.maxRedemptionsPerMonth ?? 0) > 0) {
    try {
      const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
      const recent = await fetchMemberRedemptions(params.userId);
      redemptionsThisMonth = recent.filter(
        (r) =>
          (r.status === 'reserved' || r.status === 'confirmed') &&
          getDocTimestampMs(r.createdAt) >= startOfMonth
      ).length;
    } catch {
      redemptionsThisMonth = 0;
    }
  }

  try {
    return await runTransaction(db, async (tx) => {
      const accountRef = doc(db, 'loyaltyAccounts', params.userId);
      const redemptionRef = doc(db, 'redemptions', code);

      const [accountSnap, existingCodeSnap] = await Promise.all([
        tx.get(accountRef),
        tx.get(redemptionRef),
      ]);

      if (existingCodeSnap.exists()) {
        throw new Error('Intenta nuevamente para generar un código único.');
      }
      if (!accountSnap.exists()) {
        throw new Error('No se encontró tu cuenta de DulziPoints.');
      }

      const account = accountSnap.data() as LoyaltyAccount;
      const plan = computeRedemptionReservation({
        pointsRequested: params.pointsRequested,
        account,
        redemptionsThisMonth,
        settings: params.settings,
      });

      if (!plan.valid) {
        throw new Error(plan.error || 'No se pudo reservar estos puntos.');
      }

      const now = serverTimestamp();
      const expiresAtTs = Timestamp.fromDate(expiresAtDate);

      // Strict invariant-preserving transfer: availablePoints + reservedPoints is unchanged
      tx.update(accountRef, {
        availablePoints: plan.newAvailablePoints,
        reservedPoints: plan.newReservedPoints,
        updatedAt: now,
      });

      const redemptionPayload = {
        userId: params.userId,
        code,
        pointsReserved: plan.pointsToReserve,
        copValue: plan.copValue,
        status: 'reserved' as const,
        expiresAt: expiresAtTs,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(redemptionRef, redemptionPayload);

      tx.set(doc(db, 'pointsTransactions', `tx_res_${code}`), {
        userId: params.userId,
        type: 'redemption_reserve',
        status: 'reserved',
        pointsDelta: -plan.pointsToReserve,
        copEquivalent: -plan.copValue,
        description: `Reserva temporal de canje (${code}) para pedido por WhatsApp`,
        createdBy: params.userId,
        createdAt: now,
      });

      return {
        id: code,
        ...redemptionPayload,
        expiresAt: expiresAtDate,
      };
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('puntos') || error.message.includes('canje') || error.message.includes('código'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `redemptions/${code}`);
  }
}

// ============================================================================
// 6. Member or Admin: Release Unused / Expired Redemption Reservation
// ============================================================================

export async function releaseRedemptionTransaction(params: {
  redemptionCode: string;
  actorUid: string;
  actorEmail: string;
  isAdminActor: boolean;
  reason?: string;
}): Promise<{ pointsReturned: number }> {
  const cleanCode = params.redemptionCode.trim().toUpperCase();

  try {
    return await runTransaction(db, async (tx) => {
      const redemptionRef = doc(db, 'redemptions', cleanCode);
      const redemptionSnap = await tx.get(redemptionRef);
      if (!redemptionSnap.exists()) {
        throw new Error(`No existe el código de canje ${cleanCode}.`);
      }

      const redemption = {
        id: redemptionSnap.id,
        ...redemptionSnap.data(),
      } as RedemptionRecord;

      const accountRef = doc(db, 'loyaltyAccounts', redemption.userId);
      const accountSnap = await tx.get(accountRef);
      if (!accountSnap.exists()) {
        throw new Error('No se encontró la cuenta asociada al canje.');
      }

      const account = accountSnap.data() as LoyaltyAccount;
      const plan = computeRedemptionRelease({ redemption, account });
      if (!plan.valid) {
        throw new Error(plan.error || 'Este código no puede liberarse.');
      }

      const now = serverTimestamp();
      const nowMs = Date.now();

      tx.update(accountRef, {
        availablePoints: plan.newAvailablePoints,
        reservedPoints: plan.newReservedPoints,
        updatedAt: now,
      });

      tx.update(redemptionRef, {
        status: 'released',
        updatedAt: now,
      });

      tx.set(doc(db, 'pointsTransactions', `tx_rel_${cleanCode}_${nowMs}`), {
        userId: redemption.userId,
        type: 'redemption_release',
        status: 'available',
        pointsDelta: plan.pointsReturned,
        copEquivalent: redemption.copValue,
        description: `Puntos devueltos al liberar reserva de canje (${cleanCode})`,
        createdBy: params.isAdminActor ? params.actorEmail : params.actorUid,
        createdAt: now,
      });

      if (params.isAdminActor) {
        tx.set(doc(db, 'notifications', `notif_rel_${cleanCode}_${nowMs}`), {
          userId: redemption.userId,
          type: 'redemption',
          title: `Liberamos tu reserva ${cleanCode}`,
          body: `Devolvimos ${plan.pointsReturned} puntos a tu saldo disponible para que los uses cuando quieras.`,
          read: false,
          createdAt: now,
        });

        tx.set(doc(db, 'auditLogs', `audit_rel_${cleanCode}_${nowMs}`), {
          actorUid: params.actorUid,
          actorEmail: params.actorEmail,
          action: 'release_redemption_code',
          targetCollection: 'redemptions',
          targetId: cleanCode,
          reason: (params.reason || 'Reserva cancelada o vencida').slice(0, 300),
          summary: `Liberados ${plan.pointsReturned} puntos del código ${cleanCode}`,
          createdAt: now,
        });
      }

      return { pointsReturned: plan.pointsReturned };
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('código') || error.message.includes('reservado'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `redemptions/${cleanCode}`);
  }
}

// ============================================================================
// 7. Admin: Validate & Confirm WhatsApp Redemption Code (Single-Use Guard)
// ============================================================================

export async function confirmRedemptionTransaction(params: {
  redemptionCode: string;
  orderSubtotalCop: number;
  invoiceNumber?: string;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
}): Promise<{ pointsConfirmed: number; discountCop: number }> {
  const cleanCode = params.redemptionCode.trim().toUpperCase();
  const dateKey = getTodayDateKey();

  try {
    return await runTransaction(db, async (tx) => {
      const redemptionRef = doc(db, 'redemptions', cleanCode);
      const dailyRef = doc(db, 'analyticsDaily', dateKey);

      const [redemptionSnap, dailySnap] = await Promise.all([
        tx.get(redemptionRef),
        tx.get(dailyRef),
      ]);

      if (!redemptionSnap.exists()) {
        throw new Error(`No encontramos ningún canje con el código ${cleanCode}.`);
      }

      const redemption = {
        id: redemptionSnap.id,
        ...redemptionSnap.data(),
      } as RedemptionRecord;

      const accountRef = doc(db, 'loyaltyAccounts', redemption.userId);
      const accountSnap = await tx.get(accountRef);
      if (!accountSnap.exists()) {
        throw new Error('No se encontró la cuenta de puntos de la clienta.');
      }

      const account = accountSnap.data() as LoyaltyAccount;
      const plan = computeRedemptionConfirmation({
        redemption,
        account,
        orderSubtotalCop: Math.trunc(params.orderSubtotalCop),
        settings: params.settings,
      });

      if (!plan.valid) {
        throw new Error(plan.error || 'No se pudo validar el código de canje.');
      }

      const now = serverTimestamp();
      const nowMs = Date.now();
      const cleanInvoice = params.invoiceNumber?.trim().toUpperCase().slice(0, 80);

      tx.update(redemptionRef, {
        status: 'confirmed',
        orderSubtotalCop: Math.trunc(params.orderSubtotalCop),
        ...(cleanInvoice ? { orderId: cleanInvoice } : {}),
        updatedAt: now,
      });

      tx.set(accountRef, {
        ...account,
        reservedPoints: plan.newReservedPoints,
        lifetimePointsRedeemed: plan.newLifetimePointsRedeemed,
        updatedAt: now,
      });

      tx.set(doc(db, 'pointsTransactions', `tx_cnf_${cleanCode}`), {
        userId: redemption.userId,
        type: 'redemption_confirm',
        status: 'redeemed',
        pointsDelta: 0,
        copEquivalent: plan.discountCop,
        ...(cleanInvoice ? { orderId: cleanInvoice } : {}),
        description: `Canje confirmado (${cleanCode}) — Descuento de ${formatCop(plan.discountCop, true)} aplicado`,
        createdBy: params.actorEmail,
        createdAt: now,
      });

      tx.set(doc(db, 'notifications', `notif_cnf_${cleanCode}`), {
        userId: redemption.userId,
        type: 'redemption',
        title: `¡Disfruta tu descuento de ${formatCop(plan.discountCop, true)}!`,
        body: `Confirmamos tu código ${cleanCode} por ${plan.pointsConfirmed} puntos en tu pedido Dulzara.`,
        read: false,
        createdAt: now,
      });

      const prevDaily = dailySnap.exists()
        ? (dailySnap.data() as AnalyticsDailyRecord)
        : {
            dateKey,
            newMembers: 0,
            ordersCount: 0,
            grossSalesCop: 0,
            discountsCop: 0,
            pointsIssued: 0,
            pointsRedeemed: 0,
          };

      tx.set(dailyRef, {
        dateKey,
        newMembers: prevDaily.newMembers,
        ordersCount: prevDaily.ordersCount,
        grossSalesCop: prevDaily.grossSalesCop,
        discountsCop: prevDaily.discountsCop + plan.discountCop,
        pointsIssued: prevDaily.pointsIssued,
        pointsRedeemed: prevDaily.pointsRedeemed + plan.pointsConfirmed,
        updatedAt: now,
      });

      tx.set(doc(db, 'auditLogs', `audit_cnf_${cleanCode}_${nowMs}`), {
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'confirm_redemption_code',
        targetCollection: 'redemptions',
        targetId: cleanCode,
        reason: `Descuento aplicado en pedido de ${formatCop(params.orderSubtotalCop, true)}`,
        summary: `Confirmado canje ${cleanCode}: ${plan.pointsConfirmed} puntos (${formatCop(plan.discountCop, true)})`,
        createdAt: now,
      });

      return {
        pointsConfirmed: plan.pointsConfirmed,
        discountCop: plan.discountCop,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('código') ||
        error.message.includes('canje') ||
        error.message.includes('tope') ||
        error.message.includes('mínima') ||
        error.message.includes('reutilizar'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `redemptions/${cleanCode}`);
  }
}

async function verifyDirectRedeemWithServerIfAvailable(payload: {
  invoiceNumber: string;
  orderSubtotalCop: number;
  pointsToUse: number;
  customerAuthorized: boolean;
  isPromotionalOrder?: boolean;
  redemptionsThisMonth?: number;
  account: LoyaltyAccount;
  settings: ProgramSettings;
}): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) return;
  try {
    const token = await currentUser.getIdToken();
    const res = await fetch('/api/operations/validate-direct-redeem', {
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

async function countMemberConfirmedRedemptionsThisMonth(userId: string): Promise<number> {
  const now = new Date();
  const startOfMonthMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  try {
    const snap = await getDocs(
      query(
        collection(db, 'redemptions'),
        where('userId', '==', userId),
        where('status', '==', 'confirmed'),
        limit(100)
      )
    );
    return snap.docs.filter((d) => {
      const ts = d.data().createdAt;
      const ms = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0;
      return ms >= startOfMonthMs;
    }).length;
  } catch {
    return 0;
  }
}

// ============================================================================
// 7B. Admin: Direct Point Redemption on Purchase (No Prior Code Required)
// ============================================================================

export async function executeDirectRedemptionTransaction(params: {
  userId: string;
  invoiceNumber: string;
  orderSubtotalCop: number;
  pointsToUse: number;
  customerAuthorized: boolean;
  isPromotionalOrder?: boolean;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
}): Promise<{ plan: DirectAdminRedemptionPlan }> {
  const emergency = checkOperationAllowedByEmergencyControls(params.settings, 'redemption');
  if (!emergency.allowed) {
    throw new Error(emergency.reason || 'Los canjes de puntos están temporalmente pausados.');
  }

  const accountRef = doc(db, 'loyaltyAccounts', params.userId);
  const preAccountSnap = await getDoc(accountRef);
  if (!preAccountSnap.exists()) {
    throw new Error('No se encontró la cuenta de puntos de esta clienta.');
  }
  const preAccount = preAccountSnap.data() as LoyaltyAccount;

  const redemptionsThisMonth =
    (params.settings.maxRedemptionsPerMonth ?? 0) > 0
      ? await countMemberConfirmedRedemptionsThisMonth(params.userId)
      : 0;

  await verifyDirectRedeemWithServerIfAvailable({
    invoiceNumber: params.invoiceNumber,
    orderSubtotalCop: Math.trunc(params.orderSubtotalCop),
    pointsToUse: Math.trunc(params.pointsToUse),
    customerAuthorized: params.customerAuthorized,
    isPromotionalOrder: params.isPromotionalOrder,
    redemptionsThisMonth,
    account: preAccount,
    settings: params.settings,
  });

  const prePlan = computeDirectAdminRedemptionPlan({
    invoiceNumber: params.invoiceNumber,
    orderSubtotalCop: params.orderSubtotalCop,
    pointsToUse: params.pointsToUse,
    customerAuthorized: params.customerAuthorized,
    isPromotionalOrder: params.isPromotionalOrder,
    redemptionsThisMonth,
    account: preAccount,
    settings: params.settings,
  });

  if (!prePlan.valid || !prePlan.redemptionDocId) {
    throw new Error(prePlan.error || 'No se pudo validar el uso de puntos en esta compra.');
  }

  const dateKey = getTodayDateKey();
  const redemptionRef = doc(db, 'redemptions', prePlan.redemptionDocId);
  const dailyRef = doc(db, 'analyticsDaily', dateKey);

  try {
    return await runTransaction(db, async (tx) => {
      const [accountSnap, existingRedemptionSnap, dailySnap] = await Promise.all([
        tx.get(accountRef),
        tx.get(redemptionRef),
        tx.get(dailyRef),
      ]);

      if (!accountSnap.exists()) {
        throw new Error('No se encontró la cuenta de puntos de la clienta.');
      }

      if (existingRedemptionSnap.exists()) {
        throw new Error(
          `Ya existe un canje directo aplicado sobre la factura #${prePlan.invoiceDisplayId}. No se puede descontar dos veces.`
        );
      }

      const liveAccount = accountSnap.data() as LoyaltyAccount;
      const plan = computeDirectAdminRedemptionPlan({
        invoiceNumber: params.invoiceNumber,
        orderSubtotalCop: params.orderSubtotalCop,
        pointsToUse: params.pointsToUse,
        customerAuthorized: params.customerAuthorized,
        isPromotionalOrder: params.isPromotionalOrder,
        redemptionsThisMonth,
        account: liveAccount,
        settings: params.settings,
      });

      if (!plan.valid) {
        throw new Error(plan.error || 'No se pudo aplicar el canje directo.');
      }

      const now = serverTimestamp();
      const nowMs = Date.now();

      tx.set(accountRef, {
        ...liveAccount,
        availablePoints: plan.remainingAvailablePoints,
        lifetimePointsRedeemed: plan.newLifetimePointsRedeemed,
        updatedAt: now,
      });

      tx.set(redemptionRef, {
        userId: params.userId,
        code: plan.redemptionCode,
        pointsReserved: plan.pointsToUse,
        copValue: plan.discountCop,
        status: 'confirmed',
        orderId: plan.invoiceDisplayId,
        orderSubtotalCop: plan.orderSubtotalCop,
        expiresAt: now,
        createdAt: now,
        updatedAt: now,
      });

      tx.set(doc(db, 'pointsTransactions', `tx_dred_${plan.redemptionDocId}`), {
        userId: params.userId,
        type: 'redemption_confirm',
        status: 'redeemed',
        pointsDelta: -plan.pointsToUse,
        copEquivalent: -plan.discountCop,
        orderId: plan.invoiceDisplayId,
        description: `Uso de ${plan.pointsToUse} ${formatPointsWord(plan.pointsToUse)} en compra #${plan.invoiceDisplayId} — Descuento ${formatCop(plan.discountCop, true)}`,
        createdBy: params.actorEmail,
        createdAt: now,
      });

      tx.set(doc(db, 'notifications', `notif_dred_${plan.redemptionDocId}`), {
        userId: params.userId,
        type: 'redemption',
        title: `¡Usaste ${plan.pointsToUse} DulziPoints en tu compra!`,
        body: `Aplicamos un descuento de ${formatCop(plan.discountCop, true)} en tu factura #${plan.invoiceDisplayId}. Tu nuevo saldo disponible es ${plan.remainingAvailablePoints} ${formatPointsWord(plan.remainingAvailablePoints)}.`,
        read: false,
        createdAt: now,
      });

      const prevDaily = dailySnap.exists()
        ? (dailySnap.data() as AnalyticsDailyRecord)
        : {
            dateKey,
            newMembers: 0,
            ordersCount: 0,
            grossSalesCop: 0,
            discountsCop: 0,
            pointsIssued: 0,
            pointsRedeemed: 0,
          };

      tx.set(dailyRef, {
        dateKey,
        newMembers: prevDaily.newMembers,
        ordersCount: prevDaily.ordersCount,
        grossSalesCop: prevDaily.grossSalesCop,
        discountsCop: prevDaily.discountsCop + plan.discountCop,
        pointsIssued: prevDaily.pointsIssued,
        ...(typeof prevDaily.ordinaryPointsIssued === 'number'
          ? { ordinaryPointsIssued: prevDaily.ordinaryPointsIssued }
          : {}),
        ...(typeof prevDaily.referralPointsIssued === 'number'
          ? { referralPointsIssued: prevDaily.referralPointsIssued }
          : {}),
        ...(typeof prevDaily.bestiePointsIssued === 'number'
          ? { bestiePointsIssued: prevDaily.bestiePointsIssued }
          : {}),
        ...(typeof prevDaily.bestieOrdersCount === 'number'
          ? { bestieOrdersCount: prevDaily.bestieOrdersCount }
          : {}),
        pointsRedeemed: prevDaily.pointsRedeemed + plan.pointsToUse,
        updatedAt: now,
      });

      tx.set(doc(db, 'auditLogs', `audit_dred_${plan.redemptionDocId}_${nowMs}`), {
        actorUid: params.actorUid,
        actorEmail: params.actorEmail,
        action: 'direct_admin_redemption',
        targetCollection: 'redemptions',
        targetId: plan.redemptionDocId,
        reason: `Canje directo autorizado por la clienta en factura #${plan.invoiceDisplayId} (${formatCop(plan.orderSubtotalCop, true)})`,
        summary: `Descontados ${plan.pointsToUse} puntos (${formatCop(plan.discountCop, true)}). Valor final a pagar: ${formatCop(plan.finalPayableCop, true)}. Saldo restante: ${plan.remainingAvailablePoints}.`,
        createdAt: now,
      });

      return { plan };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('factura') ||
        error.message.includes('puntos') ||
        error.message.includes('canje') ||
        error.message.includes('tope') ||
        error.message.includes('autorizó') ||
        error.message.includes('mínim'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `redemptions/${prePlan.redemptionDocId}`);
  }
}

// ============================================================================
// 8. Bounded Queries for Member & Admin Operational Views
// ============================================================================

function getDocTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'object' && value !== null && 'toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (value instanceof Date) return value.getTime();
  return 0;
}

export async function fetchMemberRedemptions(uid: string): Promise<RedemptionRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'redemptions'),
        where('userId', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(10)
      )
    );
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as RedemptionRecord);
  } catch {
    try {
      const fallbackSnap = await getDocs(
        query(collection(db, 'redemptions'), where('userId', '==', uid), limit(20))
      );
      return fallbackSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as RedemptionRecord)
        .sort((a, b) => getDocTimestampMs(b.createdAt) - getDocTimestampMs(a.createdAt))
        .slice(0, 10);
    } catch {
      return [];
    }
  }
}

export async function fetchRedemptionByCode(code: string): Promise<{
  redemption: RedemptionRecord;
  profile: UserProfile | null;
  account: LoyaltyAccount | null;
} | null> {
  const cleanCode = code.trim().toUpperCase();
  if (!cleanCode) return null;
  const snap = await getDoc(doc(db, 'redemptions', cleanCode));
  if (!snap.exists()) return null;
  const redemption = { id: snap.id, ...snap.data() } as RedemptionRecord;
  const [userSnap, accSnap] = await Promise.all([
    getDoc(doc(db, 'users', redemption.userId)).catch(() => null),
    getDoc(doc(db, 'loyaltyAccounts', redemption.userId)).catch(() => null),
  ]);
  return {
    redemption,
    profile: userSnap?.exists() ? (userSnap.data() as UserProfile) : null,
    account: accSnap?.exists() ? (accSnap.data() as LoyaltyAccount) : null,
  };
}

export async function fetchAdminMembersWithAccountsPage(
  pageSize = 20,
  cursor?: QueryDocumentSnapshot<DocumentData> | null,
  options?: { includeBestieProfiles?: boolean }
): Promise<PaginatedResult<AdminMemberBundle>> {
  const path = 'users';
  const includeBestieProfiles = options?.includeBestieProfiles === true;
  try {
    const constraints = [
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    recordClientRead(Math.max(1, snap.docs.length), 'admin.members.page');
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;

    const accounts = await Promise.all(
      docs.map(async (d) => {
        const accSnap = await getDoc(doc(db, 'loyaltyAccounts', d.id)).catch(() => null);
        recordClientRead(1, 'admin.members.account');
        return accSnap?.exists()
          ? (accSnap.data() as LoyaltyAccount)
          : buildDefaultLoyaltyAccount(d.id);
      })
    );

    const bestieProfiles = includeBestieProfiles
      ? await Promise.all(
          docs.map(async (d) => {
            const bpSnap = await getDoc(doc(db, 'bestieProfiles', d.id)).catch(() => null);
            recordClientRead(1, 'admin.members.bestieProfile');
            return bpSnap?.exists() ? (bpSnap.data() as BestieProfileRecord) : null;
          })
        )
      : docs.map(() => null);

    return {
      items: docs.map((d, idx) => ({
        profile: d.data() as UserProfile,
        account: accounts[idx],
        bestieProfile: bestieProfiles[idx],
      })),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ============================================================================
// 8B. Invoice Idempotency Check & Persistent Bestie Reward Jobs Queue
// ============================================================================

export async function checkOrderIdempotencyByInvoice(rawInvoiceNumber: string): Promise<{
  valid: boolean;
  exists: boolean;
  docId?: string;
  displayInvoiceId?: string;
  order?: OrderRecord;
}> {
  const normalized = normalizeInvoiceKey(rawInvoiceNumber);
  if (!normalized.valid) {
    return { valid: false, exists: false };
  }
  try {
    const snap = await getDoc(doc(db, 'orders', normalized.docId));
    recordClientRead(1, 'admin.checkOrderIdempotency');
    if (!snap.exists()) {
      return {
        valid: true,
        exists: false,
        docId: normalized.docId,
        displayInvoiceId: normalized.displayInvoiceId,
      };
    }
    return {
      valid: true,
      exists: true,
      docId: normalized.docId,
      displayInvoiceId: normalized.displayInvoiceId,
      order: { id: snap.id, ...snap.data() } as OrderRecord,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `orders/${normalized.docId}`);
  }
}

export async function fetchBestieRewardJobsPage(
  pageSize = 20,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<BestieRewardJobRecord>> {
  const path = 'bestieRewardJobs';
  try {
    const constraints = [
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize + 1),
    ];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    recordClientRead(Math.max(1, snap.docs.length), 'admin.bestieJobs.page');
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as BestieRewardJobRecord),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch {
    return { items: [], lastCursor: null, hasMore: false };
  }
}

/**
 * Processes the next resumable chunk of a persistent BestieRewardJob strictly idempotently.
 * Each recipient is verified via deterministic `pointsTransactions` ID so retries NEVER double-credit.
 */
export async function processBestieRewardJobChunk(params: {
  jobId: string;
  chunkSize?: number;
  actorUid: string;
  actorEmail: string;
  expirationDays?: number;
}): Promise<{
  processedInChunk: number;
  remainingCount: number;
  status: BestieRewardJobRecord['status'];
}> {
  const jobRef = doc(db, 'bestieRewardJobs', params.jobId);
  const jobSnap = await getDoc(jobRef);
  recordClientRead(1, 'admin.bestieJobs.get');
  if (!jobSnap.exists()) {
    throw new Error('No se encontró el lote de recompensas Besties solicitado.');
  }

  const job = { id: jobSnap.id, ...jobSnap.data() } as BestieRewardJobRecord;
  if (job.status === 'completed' || job.status === 'cancelled') {
    return {
      processedInChunk: 0,
      remainingCount: Math.max(0, job.totalRecipients - job.processedCount),
      status: job.status,
    };
  }

  const chunk = selectNextBestieJobChunk(job, params.chunkSize ?? BESTIE_JOB_CHUNK_SIZE);
  if (chunk.length === 0) {
    await runTransaction(db, async (tx) => {
      tx.update(jobRef, { status: 'completed', updatedAt: serverTimestamp() });
    });
    return { processedInChunk: 0, remainingCount: 0, status: 'completed' };
  }

  const nowMs = Date.now();
  const expiresAt = Timestamp.fromMillis(
    nowMs + Math.max(30, params.expirationDays ?? 365) * 24 * 60 * 60 * 1000
  );
  const buyerLabel = job.buyerDisplayName.split(' ')[0] || 'tu Bestie';

  const newlyProcessed: typeof chunk = [];
  const failedIds: string[] = [];
  let lastError: string | undefined;

  for (const item of chunk) {
    const txDocId = buildBestieTransactionId(job.orderId, item.recipientUserId);
    const notifDocId = buildBestieNotificationId(job.orderId, item.recipientUserId);
    try {
      await runTransaction(db, async (tx) => {
        const txRef = doc(db, 'pointsTransactions', txDocId);
        const accRef = doc(db, 'loyaltyAccounts', item.recipientUserId);
        const bpRef = doc(db, 'bestieProfiles', item.recipientUserId);
        const connRef = doc(db, 'bestieConnections', item.connectionId);

        const [existingTxSnap, accSnap, bpSnap, connSnap] = await Promise.all([
          tx.get(txRef),
          tx.get(accRef),
          tx.get(bpRef),
          tx.get(connRef),
        ]);
        recordClientRead(4, 'admin.bestieJobs.chunkItem');

        // Strict idempotency guard: already credited earlier -> skip writes cleanly
        if (existingTxSnap.exists()) {
          return;
        }
        if (!accSnap.exists() || !bpSnap.exists() || !connSnap.exists()) {
          throw new Error('Cuenta o conexión Bestie no encontrada al procesar el lote.');
        }

        const recAccount = accSnap.data() as LoyaltyAccount;
        const recProfile = bpSnap.data() as BestieProfileRecord;
        const conn = connSnap.data() as BestieConnectionRecord;
        const pts = Math.max(0, Math.trunc(item.pointsAwarded));
        const copVal = Math.max(0, Math.trunc(item.copValue));
        const recipientIsA = conn.memberAId === item.recipientUserId;
        const now = serverTimestamp();

        tx.set(accRef, {
          ...recAccount,
          availablePoints: recAccount.availablePoints + pts,
          lifetimePointsEarned: recAccount.lifetimePointsEarned + pts,
          updatedAt: now,
        });

        const sameProfileMonth = recProfile.currentMonthKey === item.monthKey;
        tx.set(bpRef, {
          ...recProfile,
          lifetimeBestiePointsEarned: (recProfile.lifetimeBestiePointsEarned ?? 0) + pts,
          currentMonthKey: item.monthKey,
          currentMonthBestiePointsEarned:
            (sameProfileMonth ? recProfile.currentMonthBestiePointsEarned ?? 0 : 0) + pts,
          updatedAt: now,
        });

        const sameConnMonth = conn.currentMonthKey === item.monthKey;
        const prevMonthA = sameConnMonth ? conn.currentMonthPointsEarnedByA ?? 0 : 0;
        const prevMonthB = sameConnMonth ? conn.currentMonthPointsEarnedByB ?? 0 : 0;
        tx.update(connRef, {
          totalPointsEarnedByA: conn.totalPointsEarnedByA + (recipientIsA ? pts : 0),
          totalPointsEarnedByB: conn.totalPointsEarnedByB + (recipientIsA ? 0 : pts),
          currentMonthKey: item.monthKey,
          currentMonthPointsEarnedByA: prevMonthA + (recipientIsA ? pts : 0),
          currentMonthPointsEarnedByB: prevMonthB + (recipientIsA ? 0 : pts),
          totalOrdersLinked: (conn.totalOrdersLinked ?? 0) + 1,
          updatedAt: now,
        });

        tx.set(txRef, {
          userId: item.recipientUserId,
          type: 'bestie_purchase_reward',
          status: 'available',
          pointsDelta: pts,
          copEquivalent: copVal,
          orderId: job.externalOrderId,
          bestieConnectionId: item.connectionId,
          description: `Recompensa Dulzara Besties por una compra de ${buyerLabel}`,
          expiresAt,
          createdBy: params.actorEmail,
          createdAt: now,
        });

        tx.set(doc(db, 'notifications', notifDocId), {
          userId: item.recipientUserId,
          type: 'bestie_reward',
          title: `¡Recibiste +${pts} ${formatPointsWord(pts)} gracias a ${buyerLabel}!`,
          body: `Tu Bestie realizó una compra en Dulzara y sumaste ${pts} ${formatPointsWord(pts)} (${formatCop(copVal, true)}) a tu saldo.`,
          read: false,
          createdAt: now,
        });
      });

      recordClientWrite(5, 'admin.bestieJobs.chunkItem');
      newlyProcessed.push(item);
    } catch (err) {
      failedIds.push(item.recipientUserId);
      lastError = err instanceof Error ? err.message : 'Error procesando destinataria Bestie';
    }
  }

  const nextState = applyChunkCompletionToJob(job, newlyProcessed, failedIds, lastError);
  await runTransaction(db, async (tx) => {
    const freshSnap = await tx.get(jobRef);
    if (!freshSnap.exists()) return;
    tx.update(jobRef, {
      status: nextState.status,
      processedRecipientIds: nextState.processedRecipientIds,
      failedRecipientIds: nextState.failedRecipientIds,
      processedCount: nextState.processedCount,
      processedPoints: nextState.processedPoints,
      ...(nextState.lastError ? { lastError: nextState.lastError } : {}),
      updatedAt: serverTimestamp(),
    });
  });
  recordClientWrite(1, 'admin.bestieJobs.updateStatus');

  return {
    processedInChunk: newlyProcessed.length,
    remainingCount: nextState.remainingCount,
    status: nextState.status,
  };
}

export async function updateBestieRewardJobStatus(params: {
  jobId: string;
  status: 'paused' | 'cancelled';
  reason: string;
  actorUid: string;
  actorEmail: string;
}): Promise<void> {
  const jobRef = doc(db, 'bestieRewardJobs', params.jobId);
  const now = serverTimestamp();
  const nowMs = Date.now();
  const cleanReason = params.reason.trim().slice(0, 240) || 'Cambio manual de estado';
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(jobRef);
    if (!snap.exists()) {
      throw new Error('No se encontró el lote de recompensas Besties.');
    }
    tx.update(jobRef, {
      status: params.status,
      lastError: cleanReason,
      updatedAt: now,
    });
    tx.set(doc(db, 'auditLogs', `audit_bjob_${params.jobId.slice(0, 20)}_${nowMs}`), {
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      action: `bestie_job_${params.status}`,
      targetCollection: 'bestieRewardJobs',
      targetId: params.jobId,
      reason: cleanReason,
      summary: `Lote Besties ${params.jobId} marcado como ${params.status}.`,
      createdAt: now,
    });
  });
  recordClientWrite(2, 'admin.bestieJobs.manualStatus');
}

export async function fetchAdminOrdersPage(
  pageSize = 20,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<OrderRecord>> {
  const path = 'orders';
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
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as OrderRecord),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAdminReferralsPage(
  pageSize = 20,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<ReferralRecord>> {
  const path = 'referrals';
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
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as ReferralRecord),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAdminRedemptionsPage(
  pageSize = 20,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): Promise<PaginatedResult<RedemptionRecord>> {
  const path = 'redemptions';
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
      items: docs.map((d) => ({ id: d.id, ...d.data() }) as RedemptionRecord),
      lastCursor: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAdminAnalyticsDaily(daysLimit = 30): Promise<AnalyticsDailyRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'analyticsDaily'), orderBy('dateKey', 'desc'), limit(daysLimit))
    );
    return snap.docs.map((d) => d.data() as AnalyticsDailyRecord);
  } catch {
    return [];
  }
}

export interface MemberFullDetail {
  profile: UserProfile;
  account: LoyaltyAccount;
  orders: OrderRecord[];
  transactions: PointsTransaction[];
  referralsMade: ReferralRecord[];
  referralReceived: ReferralRecord | null;
  redemptions: RedemptionRecord[];
}

async function queryByFieldResilient<T extends { createdAt?: unknown }>(
  collectionName: string,
  field: string,
  value: string,
  maxItems = 15
): Promise<T[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, collectionName),
        where(field, '==', value),
        orderBy('createdAt', 'desc'),
        limit(maxItems)
      )
    );
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as unknown as T);
  } catch {
    try {
      const fallbackSnap = await getDocs(
        query(collection(db, collectionName), where(field, '==', value), limit(maxItems * 2))
      );
      return fallbackSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as unknown as T)
        .sort((a, b) => getDocTimestampMs(b.createdAt) - getDocTimestampMs(a.createdAt))
        .slice(0, maxItems);
    } catch {
      return [];
    }
  }
}

export async function fetchMemberFullDetail(uid: string): Promise<MemberFullDetail | null> {
  const [userSnap, accSnap, orders, transactions, referralsMade, refRecSnap, redemptions] =
    await Promise.all([
      getDoc(doc(db, 'users', uid)),
      getDoc(doc(db, 'loyaltyAccounts', uid)),
      queryByFieldResilient<OrderRecord>('orders', 'userId', uid, 15),
      queryByFieldResilient<PointsTransaction>('pointsTransactions', 'userId', uid, 15),
      queryByFieldResilient<ReferralRecord>('referrals', 'referrerUserId', uid, 15),
      getDoc(doc(db, 'referrals', `ref_${uid}`)).catch(() => null),
      fetchMemberRedemptions(uid),
    ]);

  if (!userSnap.exists()) return null;

  return {
    profile: userSnap.data() as UserProfile,
    account: accSnap.exists()
      ? (accSnap.data() as LoyaltyAccount)
      : buildDefaultLoyaltyAccount(uid),
    orders,
    transactions,
    referralsMade,
    referralReceived: refRecSnap?.exists()
      ? ({ id: refRecSnap.id, ...refRecSnap.data() } as ReferralRecord)
      : null,
    redemptions,
  };
}
