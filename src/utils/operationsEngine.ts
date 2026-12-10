import {
  AdminMemberBundle,
  BestieConnectionRecord,
  BestieProfileRecord,
  CrmSegmentId,
  LoyaltyAccount,
  NewCustomerReferralBenefitMode,
  OrderRecord,
  ProgramSettings,
  RedemptionRecord,
  ReferralRecord,
  SettingsChangeDiff,
  TierId,
  UserProfile,
} from '../types/loyalty';
import {
  buildWhatsappContactUrl,
  calculateEarnedPoints,
  calculatePointsCopValue,
  computeTierProgress,
  DEFAULT_PROGRAM_SETTINGS,
  evaluateRedemptionEligibility,
  formatCop,
  getEffectiveTiers,
  getTierLabelFromSettings,
  isCampaignCurrentlyActive,
  normalizeProgramSettings,
} from './loyaltyRules';
import { renderWhatsappMessageTemplate } from './businessProfile';
import {
  BestieRecurringRewardPlan,
  BestieReversalPlan,
  computeMultiBestieOrderReversal,
  computeMultiBestieRecurringRewards,
  getColombiaMonthKey,
  MultiBestieRecurringRewardPlan,
  MultiBestieReversalPlan,
} from './bestiesEngine';

/**
 * Normalizes any invoice/order number into a strict, collision-free Firestore document ID.
 * Example: "FAC-1045" or " fac 1045 " -> "inv_FAC1045"
 */
export function normalizeInvoiceKey(rawInvoiceNumber: string): {
  displayInvoiceId: string;
  docId: string;
  valid: boolean;
} {
  const cleanedDisplay = rawInvoiceNumber.trim().toUpperCase().replace(/\s+/g, '-');
  const alphaNum = cleanedDisplay.replace(/[^A-Z0-9]/g, '');
  if (alphaNum.length < 2 || alphaNum.length > 60) {
    return { displayInvoiceId: cleanedDisplay, docId: '', valid: false };
  }
  return {
    displayInvoiceId: cleanedDisplay.slice(0, 80),
    docId: `inv_${alphaNum}`,
    valid: true,
  };
}

/**
 * Generates a deterministic, human-friendly Dulzara Besties referral code for an eligible member.
 */
export function generateBestieReferralCode(uid: string, displayName?: string): string {
  const nameLetters = (displayName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z]/g, '')
    .toUpperCase()
    .slice(0, 3);
  const uidClean = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const suffix = (nameLetters + uidClean + 'DULZ').slice(0, 6);
  return `BESTIE-${suffix}`;
}

/**
 * Generates a unique single-use WhatsApp redemption code (CANJE-XXXXXXXX).
 */
export function generateRedemptionCode(randomSeed?: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  if (randomSeed && randomSeed.length >= 6) {
    const clean = randomSeed.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 8);
    return `CANJE-${clean.padEnd(6, 'D')}`;
  }
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `CANJE-${code}`;
}

/**
 * Safely parses a Firestore Timestamp, Date, ISO string, or number to milliseconds.
 */
export function toMillis(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof value === 'object' && value !== null) {
    const maybeTs = value as { toMillis?: () => number; seconds?: number };
    if (typeof maybeTs.toMillis === 'function') return maybeTs.toMillis();
    if (typeof maybeTs.seconds === 'number') return maybeTs.seconds * 1000;
  }
  return null;
}

/**
 * Computes automatic CRM segment strictly from recorded purchases (never inventing product preferences).
 */
export function computeMemberSegment(params: {
  ordersCount: number;
  lastOrderAt?: unknown;
  nowMs?: number;
  inactiveDaysThreshold?: number;
}): CrmSegmentId {
  const now = params.nowMs ?? Date.now();
  const inactiveDays = params.inactiveDaysThreshold ?? 60;
  const orders = Math.max(0, Math.trunc(params.ordersCount));

  if (orders === 0) return 'nueva';

  const lastOrderMs = toMillis(params.lastOrderAt);
  if (lastOrderMs !== null) {
    const daysSinceLast = Math.floor((now - lastOrderMs) / (24 * 60 * 60 * 1000));
    if (daysSinceLast > inactiveDays) {
      return 'inactiva';
    }
  }

  if (orders === 1) return 'nueva';
  if (orders <= 3) return 'recurrente';
  return 'frecuente';
}

export interface MemberCommercialFlags {
  segment: CrmSegmentId;
  hasRedeemablePoints: boolean;
  hasExpiringPointsSoon: boolean;
  isReferrer: boolean;
}

export function evaluateMemberCommercialFlags(
  account: LoyaltyAccount,
  settings: Pick<ProgramSettings, 'minRedeemPoints'> = DEFAULT_PROGRAM_SETTINGS,
  nowMs = Date.now()
): MemberCommercialFlags {
  const segment = computeMemberSegment({
    ordersCount: account.ordersCount ?? 0,
    lastOrderAt: account.lastOrderAt,
    nowMs,
  });

  const expMs = toMillis(account.nextExpirationDate);
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const hasExpiringPointsSoon = Boolean(
    (account.nextExpiringPoints ?? 0) > 0 &&
      expMs !== null &&
      expMs > nowMs &&
      expMs - nowMs <= thirtyDaysMs
  );

  return {
    segment,
    hasRedeemablePoints: account.availablePoints >= settings.minRedeemPoints,
    hasExpiringPointsSoon,
    isReferrer: account.referralsCompletedCount > 0,
  };
}

export function getCrmSegmentLabel(segment: CrmSegmentId): string {
  switch (segment) {
    case 'nueva':
      return 'Nueva clienta';
    case 'recurrente':
      return 'Clienta recurrente';
    case 'frecuente':
      return 'Clienta frecuente';
    case 'inactiva':
      return 'Clienta inactiva';
  }
}

/**
 * Matches a member quickly across name, email, WhatsApp digits, or memberCode (DUL-XXXXXX).
 */
export function matchesMemberSearch(
  profile: Pick<UserProfile, 'displayName' | 'email' | 'whatsapp' | 'memberCode'>,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const qDigits = q.replace(/[^\d]/g, '');
  const phoneDigits = profile.whatsapp.replace(/[^\d]/g, '');

  return (
    profile.displayName.toLowerCase().includes(q) ||
    profile.email.toLowerCase().includes(q) ||
    profile.memberCode.toLowerCase().includes(q) ||
    profile.whatsapp.toLowerCase().includes(q) ||
    (qDigits.length >= 4 && phoneDigits.includes(qDigits))
  );
}

export function searchMemberBundles(
  members: AdminMemberBundle[],
  query: string
): AdminMemberBundle[] {
  return members.filter((m) => matchesMemberSearch(m.profile, query));
}

// ============================================================================
// Pure Purchase Credit + Referral Evaluation + Multi-Besties Engine
// ============================================================================

export interface ReferralQualificationDecision {
  qualified: boolean;
  reason?: string;
  referrerRewardPoints: number;
  newCustomerBenefitMode: NewCustomerReferralBenefitMode;
  newCustomerBonusPoints: number;
}

/**
 * Evaluates all Dulzara Besties referral eligibility conditions strictly before crediting any reward.
 */
export function evaluateReferralQualification(params: {
  buyerUserId: string;
  buyerOrdersCountBefore: number;
  eligibleSubtotalCop: number;
  referral: Pick<
    ReferralRecord,
    'referrerUserId' | 'referredUserId' | 'status' | 'newCustomerBenefitGranted'
  > | null;
  referrerMonthlyRewardedCount: number;
  settings?: ProgramSettings;
}): ReferralQualificationDecision {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const mode: NewCustomerReferralBenefitMode =
    settings.referralNewCustomerBenefitMode || 'pre_payment_discount';

  if (!settings.referralsModuleEnabled || settings.pauseReferrals) {
    return {
      qualified: false,
      reason: 'El módulo de referidos está desactivado o pausado.',
      referrerRewardPoints: 0,
      newCustomerBenefitMode: mode,
      newCustomerBonusPoints: 0,
    };
  }

  if (!params.referral) {
    return {
      qualified: false,
      reason: 'No existe un referido pendiente vinculado.',
      referrerRewardPoints: 0,
      newCustomerBenefitMode: mode,
      newCustomerBonusPoints: 0,
    };
  }

  if (params.referral.referrerUserId === params.buyerUserId) {
    return {
      qualified: false,
      reason: 'No se permite autorreferido.',
      referrerRewardPoints: 0,
      newCustomerBenefitMode: mode,
      newCustomerBonusPoints: 0,
    };
  }

  if (params.referral.status === 'rewarded' || params.referral.status === 'completed') {
    return {
      qualified: false,
      reason: 'La recompensa de este referido ya fue otorgada anteriormente.',
      referrerRewardPoints: 0,
      newCustomerBenefitMode: mode,
      newCustomerBonusPoints: 0,
    };
  }

  if (params.referral.status === 'rejected' || params.referral.status === 'cancelled') {
    return {
      qualified: false,
      reason: 'El referido está cancelado o rechazado.',
      referrerRewardPoints: 0,
      newCustomerBenefitMode: mode,
      newCustomerBonusPoints: 0,
    };
  }

  if (settings.referralFirstPurchaseOnly !== false && params.buyerOrdersCountBefore > 0) {
    return {
      qualified: false,
      reason: 'Solo aplica en la primera compra elegible de una nueva clienta.',
      referrerRewardPoints: 0,
      newCustomerBenefitMode: mode,
      newCustomerBonusPoints: 0,
    };
  }

  if (params.eligibleSubtotalCop < settings.referralMinOrderCop) {
    return {
      qualified: false,
      reason: `La compra mínima para activar el referido es de ${formatCop(settings.referralMinOrderCop, true)}.`,
      referrerRewardPoints: 0,
      newCustomerBenefitMode: mode,
      newCustomerBonusPoints: 0,
    };
  }

  if (params.referrerMonthlyRewardedCount >= settings.referralMonthlyCap) {
    return {
      qualified: false,
      reason: `La clienta que invitó ya alcanzó el límite mensual de ${settings.referralMonthlyCap} referidos.`,
      referrerRewardPoints: 0,
      newCustomerBenefitMode: mode,
      newCustomerBonusPoints: 0,
    };
  }

  const newCustomerBonusPoints =
    mode === 'next_purchase_reward' && !params.referral.newCustomerBenefitGranted
      ? Math.floor(
          settings.referralNewCustomerDiscountCop /
            Math.max(1, settings.copValuePerPoint)
        )
      : 0;

  return {
    qualified: true,
    referrerRewardPoints: settings.referralReferrerPoints,
    newCustomerBenefitMode: mode,
    newCustomerBonusPoints,
  };
}

export interface PurchaseCreditPreview {
  valid: boolean;
  error?: string;
  invoiceDisplayId: string;
  invoiceDocId: string;
  eligibleSubtotalCop: number;
  ordinaryPoints: number;
  ordinaryCopValue: number;
  campaignBonusPoints: number;
  welcomeBonusPoints: number;
  newCustomerReferralPoints: number;
  totalPointsToBuyer: number;
  totalCopValueToBuyer: number;
  totalPointsEmittedAllAccounts: number;
  totalNominalCostCopAllAccounts: number;
  referralDecision: ReferralQualificationDecision;
  bestieReward: BestieRecurringRewardPlan;
  multiBestieRewards: MultiBestieRecurringRewardPlan;
  previousTierId: TierId;
  nextTierId: TierId;
  tierUpgraded: boolean;
  newOrdersCount: number;
  newTotalSpendCop: number;
  newAverageTicketCop: number;
  newQualifyingSpend12mCop: number;
  newAvailablePoints: number;
  newLifetimePointsEarned: number;
  newSegment: CrmSegmentId;
  unlocksBestieCode: boolean;
}

/**
 * Pure preview and transactional state calculation for crediting a WhatsApp purchase
 * across the buyer, optional referrer, and ALL active Besties of the buyer.
 */
export function computePurchaseCreditPlan(params: {
  invoiceNumber: string;
  eligibleSubtotalCop: number;
  buyerUserId: string;
  buyerAccount: LoyaltyAccount;
  pendingReferral: Pick<
    ReferralRecord,
    'referrerUserId' | 'referredUserId' | 'status' | 'newCustomerBenefitGranted'
  > | null;
  referrerMonthlyRewardedCount?: number;
  // Legacy single-Bestie inputs (supported seamlessly)
  buyerBestieProfile?: BestieProfileRecord | null;
  recipientBestieProfile?: BestieProfileRecord | null;
  activeBestieConnection?: Pick<
    BestieConnectionRecord,
    'id' | 'memberIds' | 'status' | 'connectedAt'
  > | null;
  // Multi-Besties inputs (unlimited Besties)
  activeBestieConnections?: Pick<
    BestieConnectionRecord,
    | 'id'
    | 'memberIds'
    | 'memberAId'
    | 'memberAName'
    | 'memberBId'
    | 'memberBName'
    | 'status'
    | 'connectedAt'
    | 'currentMonthKey'
    | 'currentMonthPointsEarnedByA'
    | 'currentMonthPointsEarnedByB'
  >[];
  bestieProfilesByUid?: Record<string, BestieProfileRecord | null | undefined>;
  isPromotionalOrder?: boolean;
  settings?: ProgramSettings;
  orderDateMs?: number;
}): PurchaseCreditPreview {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const orderDateMs = params.orderDateMs ?? Date.now();
  const emptyMultiBestie: MultiBestieRecurringRewardPlan = {
    eligible: false,
    monthKey: getColombiaMonthKey(orderDateMs),
    activeConnectionsEvaluated: 0,
    eligibleRecipientsCount: 0,
    recipients: [],
    totalRawPoints: 0,
    totalAwardedPoints: 0,
    totalAwardedCopValue: 0,
    proportionalCapApplied: false,
    orderBudgetPoints: null,
    orderBudgetCop: null,
    skippedReasons: [],
    primaryReward: {
      eligible: false,
      monthKey: getColombiaMonthKey(orderDateMs),
      rawBestiePoints: 0,
      awardedBestiePoints: 0,
      awardedBestieCopValue: 0,
      recipientMonthlyEarnedBefore: 0,
      recipientMonthlyEarnedAfter: 0,
      monthlyCap: Math.max(0, Math.trunc(settings.bestiesMonthlyPointsCapPerMember ?? 0)),
      capReachedNow: false,
      cappedPartially: false,
    },
  };

  const invoice = normalizeInvoiceKey(params.invoiceNumber);
  const subtotal = Math.trunc(
    Number.isFinite(params.eligibleSubtotalCop) ? params.eligibleSubtotalCop : 0
  );

  const ordersCountBefore = Math.max(0, Math.trunc(params.buyerAccount.ordersCount ?? 0));
  const totalSpendBefore = Math.max(
    0,
    Math.trunc(params.buyerAccount.totalSpendCop ?? params.buyerAccount.qualifyingSpend12mCop ?? 0)
  );
  const qualifyingBefore = Math.max(0, Math.trunc(params.buyerAccount.qualifyingSpend12mCop ?? 0));

  const emptyReferral: ReferralQualificationDecision = {
    qualified: false,
    referrerRewardPoints: 0,
    newCustomerBenefitMode: settings.referralNewCustomerBenefitMode || 'pre_payment_discount',
    newCustomerBonusPoints: 0,
  };

  const invalidResult = (error: string): PurchaseCreditPreview => ({
    valid: false,
    error,
    invoiceDisplayId: invoice.displayInvoiceId,
    invoiceDocId: invoice.valid ? invoice.docId : '',
    eligibleSubtotalCop: subtotal,
    ordinaryPoints: 0,
    ordinaryCopValue: 0,
    campaignBonusPoints: 0,
    welcomeBonusPoints: 0,
    newCustomerReferralPoints: 0,
    totalPointsToBuyer: 0,
    totalCopValueToBuyer: 0,
    totalPointsEmittedAllAccounts: 0,
    totalNominalCostCopAllAccounts: 0,
    referralDecision: emptyReferral,
    bestieReward: emptyMultiBestie.primaryReward,
    multiBestieRewards: emptyMultiBestie,
    previousTierId: params.buyerAccount.tierId,
    nextTierId: params.buyerAccount.tierId,
    tierUpgraded: false,
    newOrdersCount: ordersCountBefore,
    newTotalSpendCop: totalSpendBefore,
    newAverageTicketCop: ordersCountBefore > 0 ? Math.floor(totalSpendBefore / ordersCountBefore) : 0,
    newQualifyingSpend12mCop: qualifyingBefore,
    newAvailablePoints: params.buyerAccount.availablePoints,
    newLifetimePointsEarned: params.buyerAccount.lifetimePointsEarned,
    newSegment: params.buyerAccount.crmSegment ?? 'nueva',
    unlocksBestieCode: false,
  });

  if (!invoice.valid) {
    return invalidResult(
      'Ingresa un número de factura válido (mínimo 2 caracteres alfanuméricos).'
    );
  }

  const minEarnOrder = Math.max(100, Math.trunc(settings.minEarnOrderCop ?? settings.copPerPoint));
  if (!Number.isInteger(subtotal) || subtotal < minEarnOrder) {
    return invalidResult(
      `Ingresa un importe elegible válido en productos (mínimo ${formatCop(minEarnOrder, true)}).`
    );
  }

  // Combine global multiplier, current tier multiplier, and active campaign multiplier
  const effectiveTiers = getEffectiveTiers(settings);
  const currentTierObj = effectiveTiers.find((t) => t.tierId === params.buyerAccount.tierId);
  const tierMultiplier =
    settings.tiersEnabled && currentTierObj?.pointsMultiplier && currentTierObj.pointsMultiplier > 0
      ? currentTierObj.pointsMultiplier
      : 1;
  const campaignActive = isCampaignCurrentlyActive(settings, orderDateMs);
  const campaignMultiplier = campaignActive ? Math.max(1, settings.campaignMultiplier ?? 1) : 1;
  const combinedMultiplier =
    Math.max(0.1, settings.pointsGlobalMultiplier ?? 1) * tierMultiplier * campaignMultiplier;

  const ordinaryPoints = calculateEarnedPoints(subtotal, settings.copPerPoint, {
    pointsPerUnit: settings.pointsPerEarnUnit,
    roundingMode: settings.pointsRoundingMode,
    multiplier: combinedMultiplier,
    minOrderCop: minEarnOrder,
  });
  const ordinaryCopValue = calculatePointsCopValue(ordinaryPoints, settings.copValuePerPoint);

  const campaignBonusPoints =
    campaignActive && (settings.campaignBonusPoints ?? 0) > 0
      ? Math.trunc(settings.campaignBonusPoints ?? 0)
      : 0;

  const welcomeBonusPoints =
    ordersCountBefore === 0 && settings.welcomeBonusPoints > 0
      ? Math.trunc(settings.welcomeBonusPoints)
      : 0;

  const referralDecision = evaluateReferralQualification({
    buyerUserId: params.buyerUserId,
    buyerOrdersCountBefore: ordersCountBefore,
    eligibleSubtotalCop: subtotal,
    referral: params.pendingReferral,
    referrerMonthlyRewardedCount: params.referrerMonthlyRewardedCount ?? 0,
    settings,
  });

  const newCustomerReferralPoints = referralDecision.qualified
    ? referralDecision.newCustomerBonusPoints
    : 0;

  const totalPointsToBuyer =
    ordinaryPoints + campaignBonusPoints + welcomeBonusPoints + newCustomerReferralPoints;
  const totalCopValueToBuyer = calculatePointsCopValue(
    totalPointsToBuyer,
    settings.copValuePerPoint
  );

  const newOrdersCount = ordersCountBefore + 1;
  const newTotalSpendCop = totalSpendBefore + subtotal;
  const newAverageTicketCop = Math.floor(newTotalSpendCop / newOrdersCount);
  const newQualifyingSpend12mCop = qualifyingBefore + subtotal;
  const newAvailablePoints = params.buyerAccount.availablePoints + totalPointsToBuyer;
  const newLifetimePointsEarned = params.buyerAccount.lifetimePointsEarned + totalPointsToBuyer;

  const tierResult = computeTierProgress(newQualifyingSpend12mCop, effectiveTiers);
  const nextTierId = settings.tiersEnabled ? tierResult.currentTier.tierId : params.buyerAccount.tierId;
  const tierOrder: Record<TierId, number> = { sweet: 1, glow: 2, vip: 3 };
  const tierUpgraded = tierOrder[nextTierId] > tierOrder[params.buyerAccount.tierId];

  // Assemble connections list supporting both multi-Besties and legacy single-Bestie input
  let connectionsToEvaluate = params.activeBestieConnections ?? [];
  const profilesMap: Record<string, BestieProfileRecord | null | undefined> = {
    ...(params.bestieProfilesByUid ?? {}),
  };

  if (connectionsToEvaluate.length === 0 && params.activeBestieConnection) {
    const legacyConn = params.activeBestieConnection;
    const recipientUid = legacyConn.memberIds.find((id) => id !== params.buyerUserId) || '';
    if (recipientUid && params.recipientBestieProfile) {
      profilesMap[recipientUid] = params.recipientBestieProfile;
    }
    connectionsToEvaluate = [
      {
        ...legacyConn,
        memberAId: legacyConn.memberIds[0] || '',
        memberAName:
          legacyConn.memberIds[0] === recipientUid
            ? params.recipientBestieProfile?.publicName ||
              params.buyerBestieProfile?.activeBestieName ||
              'Tu Bestie'
            : params.buyerBestieProfile?.publicName || 'Clienta',
        memberBId: legacyConn.memberIds[1] || '',
        memberBName:
          legacyConn.memberIds[1] === recipientUid
            ? params.recipientBestieProfile?.publicName ||
              params.buyerBestieProfile?.activeBestieName ||
              'Tu Bestie'
            : params.buyerBestieProfile?.publicName || 'Clienta',
      },
    ];
  }

  const multiBestieRewards = computeMultiBestieRecurringRewards({
    buyerUserId: params.buyerUserId,
    eligibleSubtotalCop: subtotal,
    orderDateMs,
    initialReferralQualifiedOnOrder: referralDecision.qualified,
    isPromotionalOrder: Boolean(params.isPromotionalOrder),
    activeConnections: connectionsToEvaluate,
    profilesByUid: profilesMap,
    settings,
  });

  const totalPointsEmittedAllAccounts =
    totalPointsToBuyer +
    (referralDecision.qualified ? referralDecision.referrerRewardPoints : 0) +
    multiBestieRewards.totalAwardedPoints;
  const totalNominalCostCopAllAccounts = calculatePointsCopValue(
    totalPointsEmittedAllAccounts,
    settings.copValuePerPoint
  );

  const newSegment = computeMemberSegment({
    ordersCount: newOrdersCount,
    lastOrderAt: orderDateMs,
    nowMs: Date.now(),
  });

  const unlocksBestieCode = !params.buyerAccount.referralCode;

  return {
    valid: true,
    invoiceDisplayId: invoice.displayInvoiceId,
    invoiceDocId: invoice.docId,
    eligibleSubtotalCop: subtotal,
    ordinaryPoints,
    ordinaryCopValue,
    campaignBonusPoints,
    welcomeBonusPoints,
    newCustomerReferralPoints,
    totalPointsToBuyer,
    totalCopValueToBuyer,
    totalPointsEmittedAllAccounts,
    totalNominalCostCopAllAccounts,
    referralDecision,
    bestieReward: multiBestieRewards.primaryReward,
    multiBestieRewards,
    previousTierId: params.buyerAccount.tierId,
    nextTierId,
    tierUpgraded,
    newOrdersCount,
    newTotalSpendCop,
    newAverageTicketCop,
    newQualifyingSpend12mCop,
    newAvailablePoints,
    newLifetimePointsEarned,
    newSegment,
    unlocksBestieCode,
  };
}

// ============================================================================
// Pure Order Reversal / Cancellation / Refund Plan (Multi-Besties aware)
// ============================================================================

export interface OrderReversalPlan {
  valid: boolean;
  error?: string;
  isPartialReturn: boolean;
  refundedSubtotalCop: number;
  pointsToDeduct: number;
  newAvailablePoints: number;
  newQualifyingSpend12mCop: number;
  newOrdersCount: number;
  newTotalSpendCop: number;
  newAverageTicketCop: number;
  newTierId: TierId;
  newSegment: CrmSegmentId;
  bestieReversal: BestieReversalPlan;
  multiBestieReversal: MultiBestieReversalPlan;
}

export function computeOrderReversalPlan(params: {
  order: Pick<
    OrderRecord,
    | 'eligibleSubtotalCop'
    | 'pointsCalculated'
    | 'paymentStatus'
    | 'bestieRewards'
    | 'bestieConnectionId'
    | 'bestieRecipientUserId'
    | 'bestiePointsCalculated'
    | 'bestieMonthKey'
  >;
  account: LoyaltyAccount;
  partialRefundCop?: number;
  // Legacy single-Bestie inputs
  bestieAccount?: LoyaltyAccount | null;
  bestieProfile?: BestieProfileRecord | null;
  // Multi-Besties inputs
  bestieAccountsByUid?: Record<string, LoyaltyAccount | null | undefined>;
  bestieProfilesByUid?: Record<string, BestieProfileRecord | null | undefined>;
  settings?: ProgramSettings;
}): OrderReversalPlan {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const emptyMultiBestieReversal: MultiBestieReversalPlan = {
    hasAnyReversal: false,
    totalPointsToDeduct: 0,
    totalShortfallPoints: 0,
    reversals: [],
    primaryReversal: {
      hasBestieReversal: false,
      bestiePointsToDeduct: 0,
      bestieShortfallPoints: 0,
      newBestieAvailablePoints: params.bestieAccount?.availablePoints ?? 0,
      newBestieLifetimeEarned: params.bestieProfile?.lifetimeBestiePointsEarned ?? 0,
      newBestieMonthEarned: params.bestieProfile?.currentMonthBestiePointsEarned ?? 0,
    },
  };

  if (
    params.order.paymentStatus === 'refunded' ||
    params.order.paymentStatus === 'cancelled'
  ) {
    return {
      valid: false,
      error: 'Esta factura ya fue cancelada o devuelta anteriormente.',
      isPartialReturn: false,
      refundedSubtotalCop: 0,
      pointsToDeduct: 0,
      newAvailablePoints: params.account.availablePoints,
      newQualifyingSpend12mCop: params.account.qualifyingSpend12mCop,
      newOrdersCount: params.account.ordersCount ?? 0,
      newTotalSpendCop: params.account.totalSpendCop ?? 0,
      newAverageTicketCop: params.account.averageTicketCop ?? 0,
      newTierId: params.account.tierId,
      newSegment: params.account.crmSegment ?? 'nueva',
      bestieReversal: emptyMultiBestieReversal.primaryReversal,
      multiBestieReversal: emptyMultiBestieReversal,
    };
  }

  const orderSubtotal = Math.max(0, Math.trunc(params.order.eligibleSubtotalCop));
  const rawRefund =
    params.partialRefundCop !== undefined && Number.isFinite(params.partialRefundCop)
      ? Math.trunc(params.partialRefundCop)
      : orderSubtotal;
  const refundedSubtotalCop = Math.min(orderSubtotal, Math.max(0, rawRefund));

  if (refundedSubtotalCop <= 0) {
    return {
      valid: false,
      error: 'El importe a devolver debe ser mayor a $0 COP.',
      isPartialReturn: false,
      refundedSubtotalCop: 0,
      pointsToDeduct: 0,
      newAvailablePoints: params.account.availablePoints,
      newQualifyingSpend12mCop: params.account.qualifyingSpend12mCop,
      newOrdersCount: params.account.ordersCount ?? 0,
      newTotalSpendCop: params.account.totalSpendCop ?? 0,
      newAverageTicketCop: params.account.averageTicketCop ?? 0,
      newTierId: params.account.tierId,
      newSegment: params.account.crmSegment ?? 'nueva',
      bestieReversal: emptyMultiBestieReversal.primaryReversal,
      multiBestieReversal: emptyMultiBestieReversal,
    };
  }

  const isPartialReturn = refundedSubtotalCop < orderSubtotal;
  const originalPoints = Math.max(0, Math.trunc(params.order.pointsCalculated));
  const proportionalPoints = isPartialReturn
    ? Math.floor((originalPoints * refundedSubtotalCop) / Math.max(1, orderSubtotal))
    : originalPoints;

  const pointsToDeduct = Math.min(params.account.availablePoints, proportionalPoints);
  const newAvailablePoints = Math.max(0, params.account.availablePoints - pointsToDeduct);
  const newQualifyingSpend12mCop = Math.max(
    0,
    params.account.qualifyingSpend12mCop - refundedSubtotalCop
  );
  const newOrdersCount = isPartialReturn
    ? Math.max(1, params.account.ordersCount ?? 1)
    : Math.max(0, (params.account.ordersCount ?? 1) - 1);
  const prevTotalSpend = params.account.totalSpendCop ?? params.account.qualifyingSpend12mCop;
  const newTotalSpendCop = Math.max(0, prevTotalSpend - refundedSubtotalCop);
  const newAverageTicketCop =
    newOrdersCount > 0 ? Math.floor(newTotalSpendCop / newOrdersCount) : 0;

  const tierResult = computeTierProgress(newQualifyingSpend12mCop, getEffectiveTiers(settings));
  const newTierId = settings.tiersEnabled ? tierResult.currentTier.tierId : params.account.tierId;
  const newSegment = computeMemberSegment({
    ordersCount: newOrdersCount,
    lastOrderAt: params.account.lastOrderAt,
  });

  const accountsMap: Record<string, LoyaltyAccount | null | undefined> = {
    ...(params.bestieAccountsByUid ?? {}),
  };
  const profilesMap: Record<string, BestieProfileRecord | null | undefined> = {
    ...(params.bestieProfilesByUid ?? {}),
  };
  if (params.order.bestieRecipientUserId) {
    if (!accountsMap[params.order.bestieRecipientUserId] && params.bestieAccount) {
      accountsMap[params.order.bestieRecipientUserId] = params.bestieAccount;
    }
    if (!profilesMap[params.order.bestieRecipientUserId] && params.bestieProfile) {
      profilesMap[params.order.bestieRecipientUserId] = params.bestieProfile;
    }
  }

  const multiBestieReversal = computeMultiBestieOrderReversal({
    order: params.order,
    refundedSubtotalCop,
    bestieAccountsByUid: accountsMap,
    bestieProfilesByUid: profilesMap,
  });

  return {
    valid: true,
    isPartialReturn,
    refundedSubtotalCop,
    pointsToDeduct,
    newAvailablePoints,
    newQualifyingSpend12mCop,
    newOrdersCount,
    newTotalSpendCop,
    newAverageTicketCop,
    newTierId,
    newSegment,
    bestieReversal: multiBestieReversal.primaryReversal,
    multiBestieReversal,
  };
}

// ============================================================================
// Pure Settings Diff Engine (for Admin Configuration Center & History)
// ============================================================================

const SETTINGS_FIELD_METADATA: {
  key: keyof ProgramSettings;
  label: string;
  category: string;
  format?: (val: unknown) => string;
}[] = [
  { key: 'brandName', label: 'Nombre comercial', category: 'Datos del negocio' },
  { key: 'storeName', label: 'Nombre de la tienda', category: 'Datos del negocio' },
  { key: 'legalEntityName', label: 'Responsable legal / razón social', category: 'Datos del negocio' },
  { key: 'businessCity', label: 'Ciudad / ubicación comercial', category: 'Datos del negocio' },
  { key: 'logoUrl', label: 'Logo oficial (URL)', category: 'Datos del negocio' },
  { key: 'faviconUrl', label: 'Favicon (URL)', category: 'Datos del negocio' },
  { key: 'storeUrl', label: 'Enlace de tienda', category: 'Datos del negocio' },
  { key: 'storeLinkEnabled', label: 'Enlace de tienda activo', category: 'Datos del negocio', format: (v) => (v ? 'Activo' : 'Oculto') },
  { key: 'whatsappNumber', label: 'WhatsApp Business oficial', category: 'Datos del negocio' },
  { key: 'whatsappEnabled', label: 'Canal WhatsApp activo', category: 'Datos del negocio', format: (v) => (v ? 'Activo' : 'Oculto') },
  { key: 'supportEmail', label: 'Correo de atención al cliente', category: 'Datos del negocio' },
  { key: 'supportEmailEnabled', label: 'Correo de soporte visible', category: 'Datos del negocio', format: (v) => (v ? 'Activo' : 'Oculto') },
  { key: 'commercialEmail', label: 'Correo comunicaciones comerciales', category: 'Datos del negocio' },
  { key: 'instagramUrl', label: 'Enlace Instagram', category: 'Datos del negocio' },
  { key: 'instagramEnabled', label: 'Instagram activo', category: 'Datos del negocio', format: (v) => (v ? 'Activo' : 'Oculto') },
  { key: 'tiktokUrl', label: 'Enlace TikTok', category: 'Datos del negocio' },
  { key: 'tiktokEnabled', label: 'TikTok activo', category: 'Datos del negocio', format: (v) => (v ? 'Activo' : 'Oculto') },
  { key: 'facebookUrl', label: 'Enlace Facebook', category: 'Datos del negocio' },
  { key: 'facebookEnabled', label: 'Facebook activo', category: 'Datos del negocio', format: (v) => (v ? 'Activo' : 'Oculto') },
  { key: 'businessHoursEnabled', label: 'Mostrar horario de atención', category: 'Datos del negocio', format: (v) => (v ? 'Visible' : 'Oculto') },
  { key: 'businessHours24h', label: 'Atención 24 horas', category: 'Datos del negocio', format: (v) => (v ? 'Sí (24 horas)' : 'Horario personalizado') },
  {
    key: 'businessHoursDaily',
    label: 'Horarios por día',
    category: 'Datos del negocio',
    format: (v) => {
      if (!Array.isArray(v) || v.length === 0) return 'Sin días configurados';
      const activeCount = v.filter((d) => d && typeof d === 'object' && (d as { enabled?: boolean }).enabled).length;
      return activeCount > 0 ? `${activeCount} día(s) activo(s)` : 'Sin días activos';
    },
  },
  { key: 'businessHours', label: 'Resumen personalizado de horario', category: 'Datos del negocio' },
  { key: 'businessHours24hMessage', label: 'Mensaje de atención 24 horas', category: 'Datos del negocio' },
  { key: 'availabilityMessage', label: 'Mensaje de disponibilidad', category: 'Datos del negocio' },
  { key: 'platformAlwaysAvailableMessage', label: 'Mensaje de disponibilidad 24/7 de la plataforma', category: 'Datos del negocio' },
  { key: 'supportInfoText', label: 'Información de contacto y soporte', category: 'Datos del negocio' },
  { key: 'whatsappDefaultInquiryMessage', label: 'Mensaje WhatsApp (consulta pública)', category: 'Datos del negocio' },
  { key: 'whatsappDefaultMemberHelpMessage', label: 'Mensaje WhatsApp (ayuda clienta)', category: 'Datos del negocio' },
  { key: 'whatsappDefaultMemberIdMessage', label: 'Mensaje WhatsApp (compartir ID)', category: 'Datos del negocio' },
  { key: 'whatsappDefaultRedemptionMessage', label: 'Mensaje WhatsApp (código de canje)', category: 'Datos del negocio' },
  { key: 'welcomeTitle', label: 'Título de bienvenida', category: 'Datos del negocio' },
  { key: 'welcomeSubtitle', label: 'Mensaje de bienvenida', category: 'Datos del negocio' },
  { key: 'termsCustomFooter', label: 'Texto legal adicional (Términos)', category: 'Datos del negocio' },
  { key: 'privacyCustomPolicyNote', label: 'Política adicional (Privacidad)', category: 'Datos del negocio' },
  { key: 'copPerPoint', label: 'COP por unidad de acumulación', category: 'DulziPoints', format: (v) => formatCop(Number(v), true) },
  { key: 'pointsPerEarnUnit', label: 'Puntos por unidad', category: 'DulziPoints' },
  { key: 'copValuePerPoint', label: 'Valor en COP de cada punto', category: 'DulziPoints', format: (v) => formatCop(Number(v), true) },
  { key: 'welcomeBonusPoints', label: 'Bono de bienvenida', category: 'DulziPoints' },
  { key: 'pointsExpirationDays', label: 'Vigencia de puntos (días)', category: 'DulziPoints' },
  { key: 'pointsRoundingMode', label: 'Regla de redondeo', category: 'DulziPoints' },
  { key: 'pointsGlobalMultiplier', label: 'Multiplicador global', category: 'DulziPoints', format: (v) => `${v}x` },
  { key: 'minEarnOrderCop', label: 'Compra mínima para acumular', category: 'DulziPoints', format: (v) => formatCop(Number(v), true) },
  { key: 'minRedeemPoints', label: 'Mínimo de puntos para canje', category: 'Canjes' },
  { key: 'minRedeemOrderCop', label: 'Pedido mínimo para canje', category: 'Canjes', format: (v) => formatCop(Number(v), true) },
  { key: 'maxRedeemDiscountPercent', label: 'Porcentaje máximo de descuento', category: 'Canjes', format: (v) => `${v}%` },
  { key: 'redemptionExpiryHours', label: 'Vigencia de reserva (horas)', category: 'Canjes', format: (v) => `${v} h` },
  { key: 'redemptionCompatibleWithPromos', label: 'Canjes acumulables con promos', category: 'Canjes', format: (v) => (v ? 'Sí' : 'No') },
  { key: 'maxRedemptionsPerMonth', label: 'Máximo canjes/mes', category: 'Canjes', format: (v) => (Number(v) === 0 ? 'Ilimitados' : String(v)) },
  { key: 'bestiesRecurringEnabled', label: 'Dulzara Besties activo', category: 'Dulzara Besties', format: (v) => (v ? 'Sí' : 'No') },
  { key: 'bestiesCopPerPoint', label: 'COP por unidad Bestie', category: 'Dulzara Besties', format: (v) => formatCop(Number(v), true) },
  { key: 'bestiesPointsPerUnit', label: 'Puntos Bestie por unidad', category: 'Dulzara Besties' },
  { key: 'bestiesMaxActiveConnections', label: 'Máximo Besties por clienta', category: 'Dulzara Besties', format: (v) => (Number(v) === 0 ? 'Ilimitadas' : String(v)) },
  { key: 'bestiesMonthlyPointsCapPerConnection', label: 'Tope mensual por conexión', category: 'Dulzara Besties', format: (v) => (Number(v) === 0 ? 'Sin límite' : `${v} puntos`) },
  { key: 'bestiesMonthlyPointsCapPerMember', label: 'Tope mensual global Besties', category: 'Dulzara Besties', format: (v) => (Number(v) === 0 ? 'Sin límite' : `${v} puntos`) },
  { key: 'bestiesMaxOrderRewardPercent', label: 'Tope Bestie por compra (%)', category: 'Dulzara Besties', format: (v) => (Number(v) === 0 ? 'Sin límite' : `${v}%`) },
  { key: 'bestiesMaxOrderRewardCop', label: 'Tope Bestie por compra (COP)', category: 'Dulzara Besties', format: (v) => (Number(v) === 0 ? 'Sin límite' : formatCop(Number(v), true)) },
  { key: 'bestiesChangeCooldownDays', label: 'Espera tras desvincular (días)', category: 'Dulzara Besties' },
  { key: 'bestiesMinOrderCop', label: 'Compra mínima elegible Besties', category: 'Dulzara Besties', format: (v) => formatCop(Number(v), true) },
  { key: 'bestiesCompatibleWithPromos', label: 'Besties acumulable con promos', category: 'Dulzara Besties', format: (v) => (v ? 'Sí' : 'No') },
  { key: 'bestiesCompatibleWithReferrals', label: 'Besties acumulable con referido', category: 'Dulzara Besties', format: (v) => (v ? 'Sí' : 'No') },
  { key: 'bestiesMonthlyBudgetCop', label: 'Presupuesto mensual Besties', category: 'Dulzara Besties', format: (v) => formatCop(Number(v), true) },
  { key: 'bestiesTierBonusesEnabled', label: 'Tabla de bonificación por cantidad de Besties', category: 'Dulzara Besties', format: (v) => (v ? 'Activa' : 'Desactivada') },
  { key: 'referralReferrerPoints', label: 'Puntos por referido', category: 'Referidos' },
  { key: 'referralNewCustomerDiscountCop', label: 'Beneficio nueva clienta', category: 'Referidos', format: (v) => formatCop(Number(v), true) },
  { key: 'referralNewCustomerBenefitMode', label: 'Modo beneficio nueva clienta', category: 'Referidos' },
  { key: 'referralMinOrderCop', label: 'Compra mínima referido', category: 'Referidos', format: (v) => formatCop(Number(v), true) },
  { key: 'referralMonthlyCap', label: 'Máximo referidos/mes', category: 'Referidos' },
  { key: 'referralFirstPurchaseOnly', label: 'Solo primera compra', category: 'Referidos', format: (v) => (v ? 'Sí' : 'No') },
  { key: 'referralBenefitExpiryDays', label: 'Vigencia beneficio referido (días)', category: 'Referidos' },
  { key: 'tiersEnabled', label: 'Niveles activos', category: 'Niveles', format: (v) => (v ? 'Sí' : 'No') },
  { key: 'tierEvaluationMonths', label: 'Periodo evaluación niveles (meses)', category: 'Niveles' },
  { key: 'campaignActive', label: 'Campaña activa', category: 'Promociones', format: (v) => (v ? 'Sí' : 'No') },
  { key: 'campaignName', label: 'Nombre de campaña', category: 'Promociones' },
  { key: 'campaignBonusPoints', label: 'Bono especial campaña (puntos)', category: 'Promociones' },
  { key: 'campaignMultiplier', label: 'Multiplicador campaña', category: 'Promociones', format: (v) => `${v}x` },
  { key: 'campaignBudgetCop', label: 'Presupuesto promocional', category: 'Promociones', format: (v) => formatCop(Number(v), true) },
  { key: 'minProfitMarginPercent', label: 'Margen mínimo de rentabilidad', category: 'Promociones', format: (v) => `${v}%` },
  { key: 'emailSenderName', label: 'Nombre remitente de correos', category: 'Comunicaciones' },
  { key: 'emailReplyTo', label: 'Correo de respuesta', category: 'Comunicaciones' },
  { key: 'emailFooterNote', label: 'Nota legal al pie de correos', category: 'Comunicaciones' },
  { key: 'defaultAnnouncementOnSettingsSave', label: 'Sugerir comunicado al guardar cambios', category: 'Comunicaciones', format: (v) => (v ? 'Sí' : 'No') },
  { key: 'heroHeadline', label: 'Titular principal de portada', category: 'Apariencia y textos' },
  { key: 'heroSubheadline', label: 'Subtítulo de portada', category: 'Apariencia y textos' },
  { key: 'bestiesHeadline', label: 'Titular sección Dulzara Besties', category: 'Apariencia y textos' },
  { key: 'publicAnnouncementActive', label: 'Aviso público visible en portada', category: 'Apariencia y textos', format: (v) => (v ? 'Activo' : 'Oculto') },
  { key: 'publicAnnouncementText', label: 'Texto de aviso público', category: 'Apariencia y textos' },
  { key: 'termsVersion', label: 'Versión de términos', category: 'Configuración general' },
  { key: 'requireTermsReacceptance', label: 'Exigir nueva aceptación de términos', category: 'Configuración general', format: (v) => (v ? 'Sí' : 'No') },
  {
    key: 'operationalMode',
    label: 'Modo operativo de capacidad',
    category: 'Sistema y rendimiento',
    format: (v) =>
      v === 'optimized'
        ? 'Optimizado'
        : v === 'high_capacity'
          ? 'Capacidad elevada'
          : v === 'emergency'
            ? 'Emergencia'
            : 'Normal',
  },
  { key: 'capacityAlertTrackingPct', label: 'Umbral de seguimiento (%)', category: 'Sistema y rendimiento', format: (v) => `${v}%` },
  { key: 'capacityAlertWarningPct', label: 'Umbral de advertencia (%)', category: 'Sistema y rendimiento', format: (v) => `${v}%` },
  { key: 'capacityAlertRiskPct', label: 'Umbral de riesgo (%)', category: 'Sistema y rendimiento', format: (v) => `${v}%` },
  { key: 'capacityAlertCriticalPct', label: 'Umbral crítico (%)', category: 'Sistema y rendimiento', format: (v) => `${v}%` },
];

export function computeSettingsDiff(
  prevRaw: ProgramSettings,
  nextRaw: ProgramSettings
): SettingsChangeDiff[] {
  const prev = normalizeProgramSettings(prevRaw);
  const next = normalizeProgramSettings(nextRaw);
  const diffs: SettingsChangeDiff[] = [];

  for (const meta of SETTINGS_FIELD_METADATA) {
    const a = prev[meta.key];
    const b = next[meta.key];
    if (String(a ?? '') !== String(b ?? '')) {
      const fmt = meta.format ?? ((val: unknown) => String(val ?? ''));
      diffs.push({
        field: String(meta.key),
        label: meta.label,
        category: meta.category,
        previousValue: fmt(a),
        nextValue: fmt(b),
      });
    }
  }

  // Compare tiers configuration
  const prevTiers = JSON.stringify(getEffectiveTiers(prev));
  const nextTiers = JSON.stringify(getEffectiveTiers(next));
  if (prevTiers !== nextTiers) {
    diffs.push({
      field: 'tiersConfig',
      label: 'Configuración de niveles (nombres, umbrales, multiplicadores o beneficios)',
      category: 'Niveles',
      previousValue: getEffectiveTiers(prev)
        .map((t) => `${t.name} (${formatCop(t.minSpend12mCop)})`)
        .join(' · '),
      nextValue: getEffectiveTiers(next)
        .map((t) => `${t.name} (${formatCop(t.minSpend12mCop)})`)
        .join(' · '),
    });
  }

  // Compare Besties bonus tiers table
  const prevBonusTiers = JSON.stringify(prev.bestiesTierBonuses ?? []);
  const nextBonusTiers = JSON.stringify(next.bestiesTierBonuses ?? []);
  if (prevBonusTiers !== nextBonusTiers) {
    diffs.push({
      field: 'bestiesTierBonuses',
      label: 'Tabla de bonificación por cantidad de Besties',
      category: 'Dulzara Besties',
      previousValue:
        (prev.bestiesTierBonuses ?? []).length > 0
          ? (prev.bestiesTierBonuses ?? [])
              .map((r) => `${r.minBesties}+ → ${r.multiplier}x${r.bonusPoints ? ` +${r.bonusPoints} pts` : ''}`)
              .join(' · ')
          : 'Sin niveles configurados',
      nextValue:
        (next.bestiesTierBonuses ?? []).length > 0
          ? (next.bestiesTierBonuses ?? [])
              .map((r) => `${r.minBesties}+ → ${r.multiplier}x${r.bonusPoints ? ` +${r.bonusPoints} pts` : ''}`)
              .join(' · ')
          : 'Sin niveles configurados',
    });
  }

  return diffs;
}

// ============================================================================
// Pure Redemption Reservation / Validation / Release Engine
// ============================================================================

export interface RedemptionReservePlan {
  valid: boolean;
  error?: string;
  pointsToReserve: number;
  copValue: number;
  newAvailablePoints: number;
  newReservedPoints: number;
}

export function computeRedemptionReservation(params: {
  pointsRequested: number;
  account: LoyaltyAccount;
  redemptionsThisMonth?: number;
  settings?: ProgramSettings;
}): RedemptionReservePlan {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const pts = Math.trunc(Number.isFinite(params.pointsRequested) ? params.pointsRequested : 0);

  if (!settings.pointsModuleEnabled || settings.pauseRedemptions) {
    return {
      valid: false,
      error: 'El módulo de canje está temporalmente desactivado.',
      pointsToReserve: 0,
      copValue: 0,
      newAvailablePoints: params.account.availablePoints,
      newReservedPoints: params.account.reservedPoints,
    };
  }

  const maxPerMonth = Math.max(0, Math.trunc(settings.maxRedemptionsPerMonth ?? 0));
  if (
    maxPerMonth > 0 &&
    typeof params.redemptionsThisMonth === 'number' &&
    params.redemptionsThisMonth >= maxPerMonth
  ) {
    return {
      valid: false,
      error: `Ya alcanzaste el máximo de ${maxPerMonth} ${maxPerMonth === 1 ? 'canje' : 'canjes'} permitidos este mes.`,
      pointsToReserve: 0,
      copValue: 0,
      newAvailablePoints: params.account.availablePoints,
      newReservedPoints: params.account.reservedPoints,
    };
  }

  if (pts < settings.minRedeemPoints) {
    return {
      valid: false,
      error: `El canje mínimo es de ${settings.minRedeemPoints} puntos.`,
      pointsToReserve: 0,
      copValue: 0,
      newAvailablePoints: params.account.availablePoints,
      newReservedPoints: params.account.reservedPoints,
    };
  }

  if (pts > params.account.availablePoints) {
    return {
      valid: false,
      error: `Solo tienes ${params.account.availablePoints} puntos disponibles para reservar.`,
      pointsToReserve: 0,
      copValue: 0,
      newAvailablePoints: params.account.availablePoints,
      newReservedPoints: params.account.reservedPoints,
    };
  }

  return {
    valid: true,
    pointsToReserve: pts,
    copValue: calculatePointsCopValue(pts, settings.copValuePerPoint),
    newAvailablePoints: params.account.availablePoints - pts,
    newReservedPoints: params.account.reservedPoints + pts,
  };
}

export interface RedemptionConfirmationPlan {
  valid: boolean;
  error?: string;
  pointsConfirmed: number;
  discountCop: number;
  newReservedPoints: number;
  newLifetimePointsRedeemed: number;
}

export function computeRedemptionConfirmation(params: {
  redemption: Pick<
    RedemptionRecord,
    'status' | 'pointsReserved' | 'copValue' | 'expiresAt'
  >;
  account: LoyaltyAccount;
  orderSubtotalCop: number;
  isPromotionalOrder?: boolean;
  settings?: ProgramSettings;
  nowMs?: number;
}): RedemptionConfirmationPlan {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const now = params.nowMs ?? Date.now();

  if (params.redemption.status !== 'reserved') {
    const label =
      params.redemption.status === 'confirmed'
        ? 'Este código de canje ya fue utilizado y no se puede reutilizar.'
        : 'Este código de canje ya fue liberado o expiró.';
    return {
      valid: false,
      error: label,
      pointsConfirmed: 0,
      discountCop: 0,
      newReservedPoints: params.account.reservedPoints,
      newLifetimePointsRedeemed: params.account.lifetimePointsRedeemed,
    };
  }

  const expiresMs = toMillis(params.redemption.expiresAt);
  if (expiresMs !== null && expiresMs <= now) {
    return {
      valid: false,
      error: 'Este código de canje venció. Libera la reserva para devolver los puntos a la clienta.',
      pointsConfirmed: 0,
      discountCop: 0,
      newReservedPoints: params.account.reservedPoints,
      newLifetimePointsRedeemed: params.account.lifetimePointsRedeemed,
    };
  }

  if (params.account.reservedPoints < params.redemption.pointsReserved) {
    return {
      valid: false,
      error: 'Saldo reservado inconsistente; verifica el historial de la clienta.',
      pointsConfirmed: 0,
      discountCop: 0,
      newReservedPoints: params.account.reservedPoints,
      newLifetimePointsRedeemed: params.account.lifetimePointsRedeemed,
    };
  }

  const eligibility = evaluateRedemptionEligibility({
    availablePoints: params.redemption.pointsReserved,
    orderSubtotalCop: Math.trunc(params.orderSubtotalCop),
    isPromotionalOrder: params.isPromotionalOrder,
    settings,
  });

  if (!eligibility.eligible) {
    return {
      valid: false,
      error: eligibility.reason || 'El pedido no cumple las condiciones mínimas de canje.',
      pointsConfirmed: 0,
      discountCop: 0,
      newReservedPoints: params.account.reservedPoints,
      newLifetimePointsRedeemed: params.account.lifetimePointsRedeemed,
    };
  }

  if (params.redemption.pointsReserved > eligibility.maxUsablePoints) {
    return {
      valid: false,
      error: `Este código reserva ${params.redemption.pointsReserved} puntos, pero el tope del ${settings.maxRedeemDiscountPercent}% sobre ${formatCop(params.orderSubtotalCop, true)} permite máximo ${eligibility.maxUsablePoints} puntos (${formatCop(eligibility.maxDiscountCop, true)}).`,
      pointsConfirmed: 0,
      discountCop: 0,
      newReservedPoints: params.account.reservedPoints,
      newLifetimePointsRedeemed: params.account.lifetimePointsRedeemed,
    };
  }

  const discountCop = calculatePointsCopValue(
    params.redemption.pointsReserved,
    settings.copValuePerPoint
  );

  return {
    valid: true,
    pointsConfirmed: params.redemption.pointsReserved,
    discountCop,
    newReservedPoints: Math.max(
      0,
      params.account.reservedPoints - params.redemption.pointsReserved
    ),
    newLifetimePointsRedeemed:
      params.account.lifetimePointsRedeemed + params.redemption.pointsReserved,
  };
}

export interface RedemptionReleasePlan {
  valid: boolean;
  error?: string;
  pointsReturned: number;
  newAvailablePoints: number;
  newReservedPoints: number;
}

export function computeRedemptionRelease(params: {
  redemption: Pick<RedemptionRecord, 'status' | 'pointsReserved'>;
  account: LoyaltyAccount;
}): RedemptionReleasePlan {
  if (params.redemption.status !== 'reserved') {
    return {
      valid: false,
      error: 'Solo se pueden liberar códigos en estado reservado.',
      pointsReturned: 0,
      newAvailablePoints: params.account.availablePoints,
      newReservedPoints: params.account.reservedPoints,
    };
  }

  const pts = Math.min(
    params.account.reservedPoints,
    Math.max(0, Math.trunc(params.redemption.pointsReserved))
  );

  return {
    valid: true,
    pointsReturned: pts,
    newAvailablePoints: params.account.availablePoints + pts,
    newReservedPoints: Math.max(0, params.account.reservedPoints - pts),
  };
}

// ============================================================================
// Pure Direct Admin Redemption Planner (No Prior Member Code Required)
// ============================================================================

export interface DirectAdminRedemptionPlan {
  valid: boolean;
  error?: string;
  invoiceDisplayId: string;
  invoiceDocId: string;
  redemptionDocId: string;
  redemptionCode: string;
  orderSubtotalCop: number;
  pointsToUse: number;
  discountCop: number;
  finalPayableCop: number;
  remainingAvailablePoints: number;
  newLifetimePointsRedeemed: number;
  maxUsablePoints: number;
  maxDiscountCop: number;
}

/**
 * Computes and validates a direct admin-applied point redemption on an order
 * without requiring the customer to generate a temporary code beforehand.
 * Enforces every redemption limit + mandatory customer authorization +
 * invoice-scoped idempotent doc ID so a redemption can never be deducted twice.
 */
export function computeDirectAdminRedemptionPlan(params: {
  invoiceNumber: string;
  orderSubtotalCop: number;
  pointsToUse: number;
  customerAuthorized: boolean;
  isPromotionalOrder?: boolean;
  redemptionsThisMonth?: number;
  account: Pick<LoyaltyAccount, 'availablePoints' | 'reservedPoints' | 'lifetimePointsRedeemed'>;
  settings?: ProgramSettings;
}): DirectAdminRedemptionPlan {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const invoice = normalizeInvoiceKey(params.invoiceNumber);
  const subtotal = Math.max(0, Math.trunc(Number.isFinite(params.orderSubtotalCop) ? params.orderSubtotalCop : 0));
  const requestedPoints = Math.max(0, Math.trunc(Number.isFinite(params.pointsToUse) ? params.pointsToUse : 0));
  const available = Math.max(0, Math.trunc(params.account.availablePoints));
  const alphaNum = invoice.docId.replace(/^inv_/, '').slice(0, 18) || 'ORD';
  const redemptionCode = `DIRECT-${alphaNum.padEnd(4, '0')}`;
  const redemptionDocId = invoice.valid ? `DIRECT-${alphaNum}` : '';

  const eligibility = evaluateRedemptionEligibility({
    availablePoints: available,
    orderSubtotalCop: subtotal,
    isPromotionalOrder: params.isPromotionalOrder,
    redemptionsThisMonth: params.redemptionsThisMonth,
    settings,
  });

  const fail = (error: string): DirectAdminRedemptionPlan => ({
    valid: false,
    error,
    invoiceDisplayId: invoice.displayInvoiceId,
    invoiceDocId: invoice.valid ? invoice.docId : '',
    redemptionDocId,
    redemptionCode,
    orderSubtotalCop: subtotal,
    pointsToUse: requestedPoints,
    discountCop: 0,
    finalPayableCop: subtotal,
    remainingAvailablePoints: available,
    newLifetimePointsRedeemed: params.account.lifetimePointsRedeemed,
    maxUsablePoints: eligibility.maxUsablePoints,
    maxDiscountCop: eligibility.maxDiscountCop,
  });

  if (!settings.pointsModuleEnabled || settings.pauseRedemptions || settings.maintenanceMode) {
    return fail('Los canjes de puntos están temporalmente pausados en la configuración.');
  }
  if (!params.customerAuthorized) {
    return fail('Debes confirmar que la clienta autorizó el uso de sus puntos en esta compra.');
  }
  if (!invoice.valid) {
    return fail('Ingresa un número de factura o pedido válido (mínimo 2 caracteres alfanuméricos).');
  }
  if (!eligibility.eligible) {
    return fail(eligibility.reason || 'La compra o el saldo no cumplen los requisitos de canje.');
  }
  if (requestedPoints < settings.minRedeemPoints) {
    return fail(`El mínimo de puntos para canjear es ${settings.minRedeemPoints} DulziPoints.`);
  }
  if (requestedPoints > available) {
    return fail(`La clienta solo tiene ${available} puntos disponibles.`);
  }
  if (requestedPoints > eligibility.maxUsablePoints) {
    return fail(
      `El tope del ${settings.maxRedeemDiscountPercent}% sobre ${formatCop(subtotal, true)} permite usar máximo ${eligibility.maxUsablePoints} puntos (${formatCop(eligibility.maxDiscountCop, true)}).`
    );
  }

  const discountCop = calculatePointsCopValue(requestedPoints, settings.copValuePerPoint);
  const finalPayableCop = Math.max(0, subtotal - discountCop);

  return {
    valid: true,
    invoiceDisplayId: invoice.displayInvoiceId,
    invoiceDocId: invoice.docId,
    redemptionDocId,
    redemptionCode,
    orderSubtotalCop: subtotal,
    pointsToUse: requestedPoints,
    discountCop,
    finalPayableCop,
    remainingAvailablePoints: available - requestedPoints,
    newLifetimePointsRedeemed: params.account.lifetimePointsRedeemed + requestedPoints,
    maxUsablePoints: eligibility.maxUsablePoints,
    maxDiscountCop: eligibility.maxDiscountCop,
  };
}

// ============================================================================
// WhatsApp Helpers for Real Commercial Flow (Member ID, Redemption, CRM)
// ============================================================================

export function buildMemberIdShareWhatsappUrl(params: {
  dulzaraWhatsapp: string;
  displayName: string;
  memberCode: string;
  brandName?: string;
  storeName?: string;
  messageTemplate?: string;
}): string {
  const template =
    params.messageTemplate?.trim() ||
    DEFAULT_PROGRAM_SETTINGS.whatsappDefaultMemberIdMessage ||
    '¡Hola! Acabo de crear mi tarjeta en {{marca}}. Mi nombre es {{nombre}} y mi ID de miembro es {{codigo}} para sumar mis puntos.';
  const message = renderWhatsappMessageTemplate(template, {
    marca: params.brandName || DEFAULT_PROGRAM_SETTINGS.brandName,
    tienda: params.storeName || DEFAULT_PROGRAM_SETTINGS.storeName || 'Dulzara Store',
    nombre: params.displayName,
    codigo: params.memberCode,
  });
  return buildWhatsappContactUrl(params.dulzaraWhatsapp, message);
}

export function buildRedemptionShareWhatsappUrl(params: {
  dulzaraWhatsapp: string;
  displayName: string;
  memberCode: string;
  redemptionCode: string;
  pointsReserved: number;
  copValue: number;
  brandName?: string;
  storeName?: string;
  messageTemplate?: string;
}): string {
  const template =
    params.messageTemplate?.trim() ||
    DEFAULT_PROGRAM_SETTINGS.whatsappDefaultRedemptionMessage ||
    '¡Hola! Soy {{nombre}} ({{codigo}}) y quiero usar mi código de canje {{codigo_canje}} por {{puntos}} DulziPoints ({{descuento}} de descuento) en mi pedido.';
  const message = renderWhatsappMessageTemplate(template, {
    marca: params.brandName || DEFAULT_PROGRAM_SETTINGS.brandName,
    tienda: params.storeName || DEFAULT_PROGRAM_SETTINGS.storeName || 'Dulzara Store',
    nombre: params.displayName,
    codigo: params.memberCode,
    codigo_canje: params.redemptionCode,
    puntos: params.pointsReserved,
    descuento: formatCop(params.copValue, true),
  });
  return buildWhatsappContactUrl(params.dulzaraWhatsapp, message);
}

/**
 * Builds a warm, compliant WhatsApp follow-up message based ONLY on verified points/segment/voluntary preferences.
 */
export function buildRepurchaseWhatsappMessage(params: {
  profile: Pick<UserProfile, 'displayName' | 'preferences'>;
  account: LoyaltyAccount;
  settings?: ProgramSettings;
}): string {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const firstName = params.profile.displayName.split(' ')[0] || 'hola';
  const flags = evaluateMemberCommercialFlags(params.account, settings);
  const tierName = getTierLabelFromSettings(params.account.tierId, settings);
  const copValue = calculatePointsCopValue(
    params.account.availablePoints,
    settings.copValuePerPoint
  );
  const prefs =
    params.profile.preferences && params.profile.preferences.length > 0
      ? ` Además tenemos novedades hermosas en ${params.profile.preferences.slice(0, 2).join(' y ')}.`
      : '';

  if (flags.hasExpiringPointsSoon && params.account.nextExpiringPoints) {
    return `¡Hola ${firstName}! Te saludamos desde Dulzara. Tienes ${params.account.nextExpiringPoints} puntos próximos a vencer (${formatCop(calculatePointsCopValue(params.account.nextExpiringPoints, settings.copValuePerPoint), true)}). Puedes usarlos en tu próximo pedido por WhatsApp.${prefs}`;
  }

  if (flags.hasRedeemablePoints) {
    return `¡Hola ${firstName}! En ${settings.brandName} ya tienes ${params.account.availablePoints} puntos disponibles equivalentes a ${formatCop(copValue, true)} de descuento listos para tu próximo pedido.${prefs} ¿Te ayudamos a elegir algo lindo hoy?`;
  }

  if (flags.segment === 'inactiva') {
    return `¡Hola ${firstName}! Hace un tiempo no nos visitas en Dulzara y te extrañamos. Recuerda que eres ${tierName} y en tu próxima compra sigues sumando DulziPoints.${prefs}`;
  }

  return `¡Hola ${firstName}! Gracias por ser parte de ${settings.brandName} (${tierName}). Recuerda compartir tu código Dulzara Besties con tus amigas para ganar +${settings.referralReferrerPoints} puntos cuando hagan su primera compra.${prefs}`;
}
