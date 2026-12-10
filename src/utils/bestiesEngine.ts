import {
  BestieConnectionRecord,
  BestieCountBonusTier,
  BestieProfileRecord,
  BestieRequestRecord,
  LoyaltyAccount,
  OrderBestieRewardBreakdown,
  OrderRecord,
  ProgramSettings,
  UserProfile,
} from '../types/loyalty';
import {
  applyRounding,
  calculateEarnedPoints,
  calculatePointsCopValue,
  DEFAULT_PROGRAM_SETTINGS,
  formatCop,
  formatPointsWord,
  normalizeProgramSettings,
} from './loyaltyRules';

function toMillis(value: unknown): number | null {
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
 * Returns the calendar month key (YYYY-MM) strictly in Colombia timezone (America/Bogota, UTC-5).
 */
export function getColombiaMonthKey(dateMs = Date.now()): string {
  const safeMs = Number.isFinite(dateMs) ? dateMs : Date.now();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date(safeMs));
  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  return `${year}-${month}`;
}

/**
 * Extracts a privacy-safe public display label (First name + optional initial) without PII.
 */
export function formatPublicBestieName(displayName: string): string {
  const clean = displayName.trim().replace(/\s+/g, ' ');
  if (!clean) return 'Amiga Dulzara';
  const parts = clean.split(' ');
  if (parts.length === 1) return parts[0].slice(0, 40);
  const first = parts[0];
  const lastInitial = parts[1].charAt(0).toUpperCase();
  return `${first} ${lastInitial}.`.slice(0, 40);
}

/**
 * Computes 1-2 uppercase initials for warm editorial avatar badges.
 */
export function computeNameInitials(displayName: string): string {
  const clean = displayName.trim().replace(/\s+/g, ' ');
  if (!clean) return 'D';
  const parts = clean.split(' ').filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0].charAt(0)}${parts[1].charAt(0)}`.toUpperCase();
}

/**
 * Normalizes a Bestie connection code (accepts personal memberCode DUL-... or BESTIE-...).
 */
export function normalizeBestieLookupCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

/**
 * Builds deterministic sorted connection ID between two members at a given timestamp.
 */
export function buildBestieConnectionId(uidA: string, uidB: string, stampMs = Date.now()): string {
  const sorted = [uidA, uidB].sort();
  return `conn_${sorted[0].slice(0, 8)}_${sorted[1].slice(0, 8)}_${stampMs}`;
}

/**
 * Builds deterministic pending request ID between two members to prevent duplicates.
 */
export function buildBestieRequestId(fromUid: string, toUid: string): string {
  return `breq_${fromUid.slice(0, 14)}_${toUid.slice(0, 14)}`;
}

/**
 * Checks if a member is currently in their post-unlink cooldown window.
 */
export function evaluateBestieCooldown(
  profile: Pick<BestieProfileRecord, 'cooldownUntil'> | null | undefined,
  nowMs = Date.now()
): { inCooldown: boolean; remainingDays: number; cooldownUntilMs: number | null } {
  const untilMs = toMillis(profile?.cooldownUntil);
  if (untilMs === null || untilMs <= nowMs) {
    return { inCooldown: false, remainingDays: 0, cooldownUntilMs: null };
  }
  const remainingDays = Math.max(1, Math.ceil((untilMs - nowMs) / (24 * 60 * 60 * 1000)));
  return { inCooldown: true, remainingDays, cooldownUntilMs: untilMs };
}

/**
 * Resolves the effective active connection count for a member profile.
 */
export function getActiveConnectionsCount(
  profile: BestieProfileRecord | null | undefined,
  explicitCount?: number
): number {
  if (typeof explicitCount === 'number' && Number.isFinite(explicitCount)) {
    return Math.max(0, Math.trunc(explicitCount));
  }
  if (typeof profile?.activeConnectionsCount === 'number') {
    return Math.max(0, Math.trunc(profile.activeConnectionsCount));
  }
  return profile?.activeConnectionId ? 1 : 0;
}

export interface BestieActionValidation {
  valid: boolean;
  error?: string;
}

/**
 * Pure validation before sending a reciprocal Bestie connection request.
 * Supports unlimited Besties (bestiesMaxActiveConnections === 0) or configurable max.
 */
export function validateBestieRequestCreation(params: {
  fromUid: string;
  toUid: string;
  fromBestieProfile: BestieProfileRecord | null;
  toBestieProfile: BestieProfileRecord | null;
  existingPendingRequests: Pick<BestieRequestRecord, 'fromUserId' | 'toUserId' | 'status'>[];
  existingActiveConnections?: Pick<BestieConnectionRecord, 'memberIds' | 'status'>[];
  fromActiveConnectionsCount?: number;
  toActiveConnectionsCount?: number;
  settings?: ProgramSettings;
  nowMs?: number;
}): BestieActionValidation {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const nowMs = params.nowMs ?? Date.now();

  if (settings.bestiesRecurringEnabled === false || settings.pauseBestiesLinks) {
    return { valid: false, error: 'La conexión entre Besties está pausada temporalmente.' };
  }

  if (!params.fromUid || !params.toUid) {
    return { valid: false, error: 'Código no válido.' };
  }

  if (params.fromUid === params.toUid) {
    return { valid: false, error: 'No puedes vincularte contigo misma como Bestie.' };
  }

  // Prevent duplicate active connection between the exact same pair
  const alreadyConnected = (params.existingActiveConnections ?? []).some(
    (c) =>
      c.status === 'active' &&
      Array.isArray(c.memberIds) &&
      c.memberIds.includes(params.fromUid) &&
      c.memberIds.includes(params.toUid)
  );
  if (alreadyConnected) {
    return {
      valid: false,
      error: 'Ya estás conectada como Bestie con esta amiga.',
    };
  }

  const maxConnections = Math.max(0, Math.trunc(settings.bestiesMaxActiveConnections ?? 0));
  if (maxConnections > 0) {
    const fromCount = getActiveConnectionsCount(
      params.fromBestieProfile,
      params.fromActiveConnectionsCount
    );
    if (fromCount >= maxConnections) {
      return {
        valid: false,
        error: `Ya alcanzaste el límite configurado de ${maxConnections} ${maxConnections === 1 ? 'Bestie activa' : 'Besties activas'}.`,
      };
    }

    const toCount = getActiveConnectionsCount(
      params.toBestieProfile,
      params.toActiveConnectionsCount
    );
    if (toCount >= maxConnections) {
      return {
        valid: false,
        error: `Esta clienta ya alcanzó el máximo configurado de ${maxConnections} ${maxConnections === 1 ? 'Bestie activa' : 'Besties activas'}.`,
      };
    }
  }

  const fromCooldown = evaluateBestieCooldown(params.fromBestieProfile, nowMs);
  if (fromCooldown.inCooldown) {
    return {
      valid: false,
      error: `Debes esperar ${fromCooldown.remainingDays} ${fromCooldown.remainingDays === 1 ? 'día' : 'días'} después de tu última desvinculación para conectar con otra Bestie.`,
    };
  }

  const toCooldown = evaluateBestieCooldown(params.toBestieProfile, nowMs);
  if (toCooldown.inCooldown) {
    return {
      valid: false,
      error: 'Esta clienta se encuentra en su periodo de espera tras una desvinculación reciente.',
    };
  }

  const hasDuplicatePending = params.existingPendingRequests.some(
    (r) =>
      r.status === 'pending' &&
      ((r.fromUserId === params.fromUid && r.toUserId === params.toUid) ||
        (r.fromUserId === params.toUid && r.toUserId === params.fromUid))
  );
  if (hasDuplicatePending) {
    return {
      valid: false,
      error: 'Ya existe una solicitud pendiente entre tú y esta clienta.',
    };
  }

  return { valid: true };
}

/**
 * Pure validation before accepting an incoming Bestie request (supports unlimited/multi-Besties).
 */
export function validateBestieRequestAcceptance(params: {
  actorUid: string;
  request: Pick<BestieRequestRecord, 'fromUserId' | 'toUserId' | 'status'>;
  fromBestieProfile: BestieProfileRecord | null;
  toBestieProfile: BestieProfileRecord | null;
  existingActiveConnections?: Pick<BestieConnectionRecord, 'memberIds' | 'status'>[];
  fromActiveConnectionsCount?: number;
  toActiveConnectionsCount?: number;
  settings?: ProgramSettings;
  nowMs?: number;
}): BestieActionValidation {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const nowMs = params.nowMs ?? Date.now();

  if (settings.bestiesRecurringEnabled === false || settings.pauseBestiesLinks) {
    return { valid: false, error: 'La conexión entre Besties está pausada temporalmente.' };
  }

  if (params.request.status !== 'pending') {
    return { valid: false, error: 'Esta solicitud ya no está pendiente.' };
  }

  if (params.request.toUserId !== params.actorUid) {
    return { valid: false, error: 'Solo quien recibió la solicitud puede aceptarla.' };
  }

  if (params.request.fromUserId === params.request.toUserId) {
    return { valid: false, error: 'No se permite autorreferido ni autovinculación.' };
  }

  const alreadyConnected = (params.existingActiveConnections ?? []).some(
    (c) =>
      c.status === 'active' &&
      Array.isArray(c.memberIds) &&
      c.memberIds.includes(params.request.fromUserId) &&
      c.memberIds.includes(params.request.toUserId)
  );
  if (alreadyConnected) {
    return {
      valid: false,
      error: 'Ya existe una conexión Bestie activa entre ambas cuentas.',
    };
  }

  const maxConnections = Math.max(0, Math.trunc(settings.bestiesMaxActiveConnections ?? 0));
  if (maxConnections > 0) {
    const fromCount = getActiveConnectionsCount(
      params.fromBestieProfile,
      params.fromActiveConnectionsCount
    );
    const toCount = getActiveConnectionsCount(
      params.toBestieProfile,
      params.toActiveConnectionsCount
    );
    if (fromCount >= maxConnections || toCount >= maxConnections) {
      return {
        valid: false,
        error: `Una de las dos cuentas ya alcanzó el máximo configurado de ${maxConnections} ${maxConnections === 1 ? 'Bestie activa' : 'Besties activas'}.`,
      };
    }
  }

  if (evaluateBestieCooldown(params.fromBestieProfile, nowMs).inCooldown) {
    return {
      valid: false,
      error: 'La persona que envió la solicitud está en periodo de espera tras desvincularse.',
    };
  }

  const myCooldown = evaluateBestieCooldown(params.toBestieProfile, nowMs);
  if (myCooldown.inCooldown) {
    return {
      valid: false,
      error: `Debes esperar ${myCooldown.remainingDays} ${myCooldown.remainingDays === 1 ? 'día' : 'días'} para volver a vincularte.`,
    };
  }

  return { valid: true };
}

// ============================================================================
// Multi-Besties Recurring Reward Calculator with Proportional Order Cost Cap
// ============================================================================

export interface BestieCountBonusResolution {
  matched: boolean;
  tier: BestieCountBonusTier | null;
  multiplier: number;
  bonusPoints: number;
  label?: string;
}

/**
 * Resolves the optional bonus tier based on how many active Besties a recipient has.
 * Distinct from multi-Bestie purchase accumulation: only applies when
 * settings.bestiesTierBonusesEnabled === true and a configured row matches.
 */
export function resolveBestieCountBonusTier(
  activeBestiesCount: number,
  rawSettings?: Partial<ProgramSettings> | null
): BestieCountBonusResolution {
  const settings = normalizeProgramSettings(rawSettings ?? DEFAULT_PROGRAM_SETTINGS);
  if (!settings.bestiesTierBonusesEnabled || !Array.isArray(settings.bestiesTierBonuses) || settings.bestiesTierBonuses.length === 0) {
    return { matched: false, tier: null, multiplier: 1, bonusPoints: 0 };
  }
  const safeCount = Math.max(0, Math.trunc(activeBestiesCount));
  let matchedTier: BestieCountBonusTier | null = null;
  for (const row of settings.bestiesTierBonuses) {
    if (safeCount >= row.minBesties) {
      if (!matchedTier || row.minBesties > matchedTier.minBesties) {
        matchedTier = row;
      }
    }
  }
  if (!matchedTier) {
    return { matched: false, tier: null, multiplier: 1, bonusPoints: 0 };
  }
  return {
    matched: true,
    tier: matchedTier,
    multiplier: Math.max(1, matchedTier.multiplier || 1),
    bonusPoints: Math.max(0, Math.trunc(matchedTier.bonusPoints ?? 0)),
    label: matchedTier.label || `${matchedTier.minBesties}+ Besties`,
  };
}

export interface BestieRecurringRewardPlan {
  eligible: boolean;
  reason?: string;
  connectionId?: string;
  recipientUserId?: string;
  recipientPublicName?: string;
  monthKey: string;
  rawBestiePoints: number;
  awardedBestiePoints: number;
  awardedBestieCopValue: number;
  recipientMonthlyEarnedBefore: number;
  recipientMonthlyEarnedAfter: number;
  connectionMonthlyEarnedBefore?: number;
  connectionMonthlyEarnedAfter?: number;
  monthlyCap: number;
  capReachedNow: boolean;
  cappedPartially: boolean;
  proportionalAdjusted?: boolean;
  bonusTierLabel?: string;
  bonusMultiplierApplied?: number;
  bonusPointsApplied?: number;
}

export interface MultiBestieRecurringRewardPlan {
  eligible: boolean;
  reason?: string;
  monthKey: string;
  activeConnectionsEvaluated: number;
  eligibleRecipientsCount: number;
  recipients: BestieRecurringRewardPlan[];
  totalRawPoints: number;
  totalAwardedPoints: number;
  totalAwardedCopValue: number;
  proportionalCapApplied: boolean;
  orderBudgetPoints: number | null;
  orderBudgetCop: number | null;
  proportionalCapNote?: string;
  skippedReasons: { connectionId: string; recipientName: string; reason: string }[];
  /** Legacy compatibility field representing the first awarded Bestie */
  primaryReward: BestieRecurringRewardPlan;
}

/**
 * Evaluates recurring rewards across ALL active Bestie connections of the buyer.
 * Guarantees:
 * - Zero retroactive rewards (orderDateMs must be >= connection.connectedAt).
 * - Zero self-rewards & zero multilevel/indirect chains (only direct active connections).
 * - Configurable per-connection monthly cap (0 = unlimited).
 * - Configurable per-member monthly cap (0 = unlimited).
 * - Configurable per-order total Bestie budget cap (% and/or COP) with fair
 *   proportional distribution across all eligible Besties when triggered.
 */
export function computeMultiBestieRecurringRewards(params: {
  buyerUserId: string;
  eligibleSubtotalCop: number;
  orderDateMs: number;
  initialReferralQualifiedOnOrder: boolean;
  isPromotionalOrder?: boolean;
  activeConnections: Pick<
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
  profilesByUid: Record<string, BestieProfileRecord | null | undefined>;
  settings?: ProgramSettings;
}): MultiBestieRecurringRewardPlan {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const monthKey = getColombiaMonthKey(params.orderDateMs);
  const copPerUnit = Math.max(100, Math.trunc(settings.bestiesCopPerPoint ?? 2000));
  const pointsPerUnit = Math.max(1, Math.trunc(settings.bestiesPointsPerUnit ?? 1));
  const perConnectionCap = Math.max(0, Math.trunc(settings.bestiesMonthlyPointsCapPerConnection ?? 0));
  const perMemberCap = Math.max(
    0,
    Math.trunc(settings.bestiesMonthlyPointsCapPerMember ?? settings.bestiesMonthlyPointsCap ?? 0)
  );
  const minOrderCop = Math.max(0, Math.trunc(settings.bestiesMinOrderCop ?? 0));
  const valPerPt = Math.max(1, Math.trunc(settings.copValuePerPoint));
  const roundingMode = settings.pointsRoundingMode ?? 'floor';

  const emptyPrimary = (reason: string): BestieRecurringRewardPlan => ({
    eligible: false,
    reason,
    monthKey,
    rawBestiePoints: 0,
    awardedBestiePoints: 0,
    awardedBestieCopValue: 0,
    recipientMonthlyEarnedBefore: 0,
    recipientMonthlyEarnedAfter: 0,
    monthlyCap: perMemberCap,
    capReachedNow: false,
    cappedPartially: false,
  });

  const emptyMulti = (reason: string): MultiBestieRecurringRewardPlan => ({
    eligible: false,
    reason,
    monthKey,
    activeConnectionsEvaluated: params.activeConnections.length,
    eligibleRecipientsCount: 0,
    recipients: [],
    totalRawPoints: 0,
    totalAwardedPoints: 0,
    totalAwardedCopValue: 0,
    proportionalCapApplied: false,
    orderBudgetPoints: null,
    orderBudgetCop: null,
    skippedReasons: [],
    primaryReward: emptyPrimary(reason),
  });

  if (settings.bestiesRecurringEnabled === false) {
    return emptyMulti('El programa recurrente Dulzara Besties está desactivado.');
  }

  if (params.isPromotionalOrder && settings.bestiesCompatibleWithPromos === false) {
    return emptyMulti(
      'Las compras promocionales no acumulan recompensa Besties según la configuración actual.'
    );
  }

  if (params.initialReferralQualifiedOnOrder && settings.bestiesCompatibleWithReferrals !== true) {
    return emptyMulti(
      'Esta compra activa el bono inicial de referido, que tiene prioridad y no se acumula con Besties recurrente.'
    );
  }

  const subtotal = Math.max(0, Math.trunc(params.eligibleSubtotalCop));
  if (subtotal < minOrderCop) {
    return emptyMulti(
      `La compra elegible mínima para generar puntos Bestie es de ${formatCop(minOrderCop, true)}.`
    );
  }

  const baseRawPointsPerBestie = calculateEarnedPoints(subtotal, copPerUnit, {
    pointsPerUnit,
    roundingMode,
    minOrderCop,
  });
  if (baseRawPointsPerBestie <= 0) {
    return emptyMulti(
      `El importe no alcanza ${formatCop(copPerUnit, true)} para generar puntos Bestie.`
    );
  }

  // Deduplicate active connections by recipient UID (never double-credit the same friend)
  const seenRecipients = new Set<string>();
  const directConnections = params.activeConnections
    .filter(
      (c) =>
        c.status === 'active' &&
        Array.isArray(c.memberIds) &&
        c.memberIds.length === 2 &&
        c.memberIds.includes(params.buyerUserId)
    )
    .sort((a, b) => (toMillis(a.connectedAt) ?? 0) - (toMillis(b.connectedAt) ?? 0));

  if (directConnections.length === 0) {
    return emptyMulti('La clienta no tiene conexiones Bestie activas.');
  }

  interface Candidate {
    connectionId: string;
    recipientUserId: string;
    recipientPublicName: string;
    connectedAtMs: number;
    rawPoints: number;
    preCapPoints: number;
    recipientMonthlyEarnedBefore: number;
    connectionMonthlyEarnedBefore: number;
    cappedByMonthly: boolean;
    bonusTierLabel?: string;
    bonusMultiplierApplied?: number;
    bonusPointsApplied?: number;
  }

  const candidates: Candidate[] = [];
  const skippedReasons: { connectionId: string; recipientName: string; reason: string }[] = [];

  for (const conn of directConnections) {
    const recipientUserId = conn.memberIds.find((id) => id !== params.buyerUserId) || '';
    if (!recipientUserId || recipientUserId === params.buyerUserId) continue;
    if (seenRecipients.has(recipientUserId)) continue;
    seenRecipients.add(recipientUserId);

    const isRecipientA = conn.memberAId === recipientUserId;
    const recipientProfile = params.profilesByUid[recipientUserId] ?? null;
    const recipientPublicName =
      recipientProfile?.publicName ||
      (isRecipientA ? conn.memberAName : conn.memberBName) ||
      'Amiga Bestie';

    const connectedAtMs = toMillis(conn.connectedAt);
    if (connectedAtMs !== null && params.orderDateMs < connectedAtMs) {
      skippedReasons.push({
        connectionId: conn.id,
        recipientName: recipientPublicName,
        reason: 'La compra es anterior a la fecha de vinculación (sin beneficios retroactivos).',
      });
      continue;
    }

    const recipientMonthBefore =
      recipientProfile && recipientProfile.currentMonthKey === monthKey
        ? Math.max(0, Math.trunc(recipientProfile.currentMonthBestiePointsEarned))
        : 0;

    const connMonthBefore =
      conn.currentMonthKey === monthKey
        ? Math.max(
            0,
            Math.trunc(
              isRecipientA
                ? conn.currentMonthPointsEarnedByA ?? 0
                : conn.currentMonthPointsEarnedByB ?? 0
            )
          )
        : 0;

    // Optional Besties-count bonus tier (only when explicitly enabled by admin)
    const recipientActiveCount = Math.max(1, getActiveConnectionsCount(recipientProfile));
    const bonusResolution = resolveBestieCountBonusTier(recipientActiveCount, settings);
    const boostedRawPoints = bonusResolution.matched
      ? applyRounding(baseRawPointsPerBestie * bonusResolution.multiplier, roundingMode) +
        bonusResolution.bonusPoints
      : baseRawPointsPerBestie;

    let allowed = boostedRawPoints;
    let cappedByMonthly = false;

    if (perConnectionCap > 0) {
      const connRemaining = Math.max(0, perConnectionCap - connMonthBefore);
      if (connRemaining < allowed) {
        allowed = connRemaining;
        cappedByMonthly = true;
      }
    }

    if (perMemberCap > 0) {
      const memberRemaining = Math.max(0, perMemberCap - recipientMonthBefore);
      if (memberRemaining < allowed) {
        allowed = memberRemaining;
        cappedByMonthly = true;
      }
    }

    if (allowed <= 0) {
      skippedReasons.push({
        connectionId: conn.id,
        recipientName: recipientPublicName,
        reason:
          perConnectionCap > 0 && connMonthBefore >= perConnectionCap
            ? `Alcanzó el tope mensual por conexión (${perConnectionCap} ${formatPointsWord(perConnectionCap)}).`
            : `Alcanzó el tope mensual de Besties (${perMemberCap} ${formatPointsWord(perMemberCap)}).`,
      });
      continue;
    }

    candidates.push({
      connectionId: conn.id,
      recipientUserId,
      recipientPublicName,
      connectedAtMs: connectedAtMs ?? 0,
      rawPoints: boostedRawPoints,
      preCapPoints: allowed,
      recipientMonthlyEarnedBefore: recipientMonthBefore,
      connectionMonthlyEarnedBefore: connMonthBefore,
      cappedByMonthly,
      bonusTierLabel: bonusResolution.label,
      bonusMultiplierApplied: bonusResolution.matched ? bonusResolution.multiplier : undefined,
      bonusPointsApplied: bonusResolution.matched ? bonusResolution.bonusPoints : undefined,
    });
  }

  if (candidates.length === 0) {
    const firstSkip = skippedReasons[0]?.reason || 'Ninguna Bestie vinculada resultó elegible en esta compra.';
    return {
      ...emptyMulti(firstSkip),
      skippedReasons,
    };
  }

  // Per-order total Bestie budget cap (protects profitability with multiple Besties)
  const maxOrderPct = Math.max(0, Number(settings.bestiesMaxOrderRewardPercent ?? 0));
  const maxOrderCop = Math.max(0, Math.trunc(settings.bestiesMaxOrderRewardCop ?? 0));

  let budgetCopByPct: number | null = null;
  if (maxOrderPct > 0) {
    budgetCopByPct = Math.floor((subtotal * maxOrderPct) / 100);
  }
  let budgetCopByFixed: number | null = maxOrderCop > 0 ? maxOrderCop : null;

  let effectiveBudgetCop: number | null = null;
  if (budgetCopByPct !== null && budgetCopByFixed !== null) {
    effectiveBudgetCop = Math.min(budgetCopByPct, budgetCopByFixed);
  } else if (budgetCopByPct !== null) {
    effectiveBudgetCop = budgetCopByPct;
  } else if (budgetCopByFixed !== null) {
    effectiveBudgetCop = budgetCopByFixed;
  }

  const orderBudgetPoints =
    effectiveBudgetCop !== null ? Math.floor(effectiveBudgetCop / valPerPt) : null;

  const totalPreCapPoints = candidates.reduce((acc, c) => acc + c.preCapPoints, 0);
  let proportionalCapApplied = false;
  let proportionalCapNote: string | undefined;

  let finalPointsByIndex: number[] = candidates.map((c) => c.preCapPoints);

  if (orderBudgetPoints !== null && totalPreCapPoints > orderBudgetPoints) {
    proportionalCapApplied = true;
    const budgetPts = Math.max(0, orderBudgetPoints);

    // Proportional floor share + deterministic remainder allocation by largest fraction then oldest link
    const exactShares = candidates.map((c, idx) => {
      const exact = (c.preCapPoints * budgetPts) / totalPreCapPoints;
      const floored = Math.floor(exact);
      return {
        idx,
        floored,
        remainder: exact - floored,
        connectedAtMs: c.connectedAtMs,
      };
    });

    let allocated = exactShares.reduce((acc, s) => acc + s.floored, 0);
    let remainingToDistribute = Math.max(0, budgetPts - allocated);

    const sortedForRemainder = [...exactShares].sort((a, b) => {
      if (Math.abs(b.remainder - a.remainder) > 1e-9) return b.remainder - a.remainder;
      return a.connectedAtMs - b.connectedAtMs;
    });

    finalPointsByIndex = exactShares.map((s) => s.floored);
    for (let i = 0; i < sortedForRemainder.length && remainingToDistribute > 0; i += 1) {
      const targetIdx = sortedForRemainder[i].idx;
      if (finalPointsByIndex[targetIdx] < candidates[targetIdx].preCapPoints) {
        finalPointsByIndex[targetIdx] += 1;
        remainingToDistribute -= 1;
        allocated += 1;
      }
    }

    proportionalCapNote = `Se aplicó el presupuesto máximo Bestie por compra (${budgetPts} ${formatPointsWord(budgetPts)} / ${formatCop(budgetPts * valPerPt, true)}) distribuido proporcionalmente entre ${candidates.length} Besties elegibles.`;
  }

  const recipients: BestieRecurringRewardPlan[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i];
    const awarded = finalPointsByIndex[i];
    if (awarded <= 0) {
      skippedReasons.push({
        connectionId: c.connectionId,
        recipientName: c.recipientPublicName,
        reason: 'El reparto proporcional del tope por compra resultó en 0 puntos para esta conexión.',
      });
      continue;
    }

    const recipientAfter = c.recipientMonthlyEarnedBefore + awarded;
    const connAfter = c.connectionMonthlyEarnedBefore + awarded;
    const capReachedNow =
      (perMemberCap > 0 && recipientAfter >= perMemberCap) ||
      (perConnectionCap > 0 && connAfter >= perConnectionCap);

    recipients.push({
      eligible: true,
      connectionId: c.connectionId,
      recipientUserId: c.recipientUserId,
      recipientPublicName: c.recipientPublicName,
      monthKey,
      rawBestiePoints: c.rawPoints,
      awardedBestiePoints: awarded,
      awardedBestieCopValue: calculatePointsCopValue(awarded, valPerPt),
      recipientMonthlyEarnedBefore: c.recipientMonthlyEarnedBefore,
      recipientMonthlyEarnedAfter: recipientAfter,
      connectionMonthlyEarnedBefore: c.connectionMonthlyEarnedBefore,
      connectionMonthlyEarnedAfter: connAfter,
      monthlyCap: perMemberCap,
      capReachedNow,
      cappedPartially: awarded < c.rawPoints,
      proportionalAdjusted: proportionalCapApplied && awarded < c.preCapPoints,
      ...(c.bonusTierLabel ? { bonusTierLabel: c.bonusTierLabel } : {}),
      ...(c.bonusMultiplierApplied ? { bonusMultiplierApplied: c.bonusMultiplierApplied } : {}),
      ...(c.bonusPointsApplied ? { bonusPointsApplied: c.bonusPointsApplied } : {}),
    });
  }

  const totalAwardedPoints = recipients.reduce((acc, r) => acc + r.awardedBestiePoints, 0);
  const totalAwardedCopValue = calculatePointsCopValue(totalAwardedPoints, valPerPt);

  return {
    eligible: recipients.length > 0,
    reason:
      recipients.length === 0
        ? proportionalCapNote || 'No se generaron puntos Bestie en esta compra.'
        : undefined,
    monthKey,
    activeConnectionsEvaluated: directConnections.length,
    eligibleRecipientsCount: recipients.length,
    recipients,
    totalRawPoints: totalPreCapPoints,
    totalAwardedPoints,
    totalAwardedCopValue,
    proportionalCapApplied,
    orderBudgetPoints,
    orderBudgetCop: effectiveBudgetCop,
    proportionalCapNote,
    skippedReasons,
    primaryReward:
      recipients[0] ??
      emptyPrimary(proportionalCapNote || 'No se generaron puntos Bestie en esta compra.'),
  };
}

/**
 * Backward-compatible single-Bestie wrapper over computeMultiBestieRecurringRewards.
 */
export function computeBestieRecurringReward(params: {
  buyerUserId: string;
  eligibleSubtotalCop: number;
  orderDateMs: number;
  initialReferralQualifiedOnOrder: boolean;
  isPromotionalOrder?: boolean;
  buyerBestieProfile: BestieProfileRecord | null;
  recipientBestieProfile: BestieProfileRecord | null;
  activeConnection: Pick<
    BestieConnectionRecord,
    'id' | 'memberIds' | 'status' | 'connectedAt'
  > | null;
  settings?: ProgramSettings;
}): BestieRecurringRewardPlan {
  if (!params.activeConnection) {
    return computeMultiBestieRecurringRewards({
      buyerUserId: params.buyerUserId,
      eligibleSubtotalCop: params.eligibleSubtotalCop,
      orderDateMs: params.orderDateMs,
      initialReferralQualifiedOnOrder: params.initialReferralQualifiedOnOrder,
      isPromotionalOrder: params.isPromotionalOrder,
      activeConnections: [],
      profilesByUid: {},
      settings: params.settings,
    }).primaryReward;
  }

  const conn = params.activeConnection;
  const recipientUid = conn.memberIds.find((id) => id !== params.buyerUserId) || '';
  const multi = computeMultiBestieRecurringRewards({
    buyerUserId: params.buyerUserId,
    eligibleSubtotalCop: params.eligibleSubtotalCop,
    orderDateMs: params.orderDateMs,
    initialReferralQualifiedOnOrder: params.initialReferralQualifiedOnOrder,
    isPromotionalOrder: params.isPromotionalOrder,
    activeConnections: [
      {
        ...conn,
        memberAId: conn.memberIds[0] || '',
        memberAName:
          conn.memberIds[0] === recipientUid
            ? params.recipientBestieProfile?.publicName ||
              params.buyerBestieProfile?.activeBestieName ||
              'Tu Bestie'
            : params.buyerBestieProfile?.publicName || 'Clienta',
        memberBId: conn.memberIds[1] || '',
        memberBName:
          conn.memberIds[1] === recipientUid
            ? params.recipientBestieProfile?.publicName ||
              params.buyerBestieProfile?.activeBestieName ||
              'Tu Bestie'
            : params.buyerBestieProfile?.publicName || 'Clienta',
      },
    ],
    profilesByUid: recipientUid
      ? { [recipientUid]: params.recipientBestieProfile }
      : {},
    settings: params.settings,
  });

  if (multi.recipients.length > 0) {
    return multi.recipients[0];
  }
  return multi.primaryReward;
}

// ============================================================================
// Multi-Bestie Proportional Order Reversal (Cancellations & Returns)
// ============================================================================

export interface BestieReversalPlan {
  hasBestieReversal: boolean;
  connectionId?: string;
  recipientUserId?: string;
  recipientName?: string;
  bestiePointsToDeduct: number;
  bestieShortfallPoints: number;
  newBestieAvailablePoints: number;
  newBestieLifetimeEarned: number;
  newBestieMonthEarned: number;
}

export interface MultiBestieReversalPlan {
  hasAnyReversal: boolean;
  totalPointsToDeduct: number;
  totalShortfallPoints: number;
  reversals: BestieReversalPlan[];
  primaryReversal: BestieReversalPlan;
}

/**
 * Extracts all Bestie rewards recorded on an order, supporting both modern
 * multi-Bestie `order.bestieRewards[]` and legacy single-Bestie fields.
 */
export function extractOrderBestieRewards(
  order: Pick<
    OrderRecord,
    | 'bestieRewards'
    | 'bestieConnectionId'
    | 'bestieRecipientUserId'
    | 'bestiePointsCalculated'
    | 'bestieMonthKey'
  >
): OrderBestieRewardBreakdown[] {
  if (Array.isArray(order.bestieRewards) && order.bestieRewards.length > 0) {
    return order.bestieRewards.filter(
      (r) => r.recipientUserId && Math.trunc(r.pointsAwarded) > 0
    );
  }
  if (order.bestieRecipientUserId && (order.bestiePointsCalculated ?? 0) > 0) {
    return [
      {
        connectionId: order.bestieConnectionId || '',
        recipientUserId: order.bestieRecipientUserId,
        recipientName: 'Bestie',
        pointsAwarded: Math.trunc(order.bestiePointsCalculated ?? 0),
        copValue: 0,
        monthKey: order.bestieMonthKey || '',
      },
    ];
  }
  return [];
}

/**
 * Computes proportional or full Bestie points reversal across EVERY Bestie
 * account that received rewards from the order. Never produces negative balances.
 */
export function computeMultiBestieOrderReversal(params: {
  order: Pick<
    OrderRecord,
    | 'eligibleSubtotalCop'
    | 'bestieRewards'
    | 'bestieConnectionId'
    | 'bestieRecipientUserId'
    | 'bestiePointsCalculated'
    | 'bestieMonthKey'
  >;
  refundedSubtotalCop: number;
  bestieAccountsByUid: Record<string, LoyaltyAccount | null | undefined>;
  bestieProfilesByUid: Record<string, BestieProfileRecord | null | undefined>;
}): MultiBestieReversalPlan {
  const rewards = extractOrderBestieRewards(params.order);
  const emptyPrimary: BestieReversalPlan = {
    hasBestieReversal: false,
    bestiePointsToDeduct: 0,
    bestieShortfallPoints: 0,
    newBestieAvailablePoints: 0,
    newBestieLifetimeEarned: 0,
    newBestieMonthEarned: 0,
  };

  if (rewards.length === 0) {
    return {
      hasAnyReversal: false,
      totalPointsToDeduct: 0,
      totalShortfallPoints: 0,
      reversals: [],
      primaryReversal: emptyPrimary,
    };
  }

  const orderSubtotal = Math.max(1, Math.trunc(params.order.eligibleSubtotalCop));
  const safeRefund = Math.min(orderSubtotal, Math.max(0, Math.trunc(params.refundedSubtotalCop)));

  const reversals: BestieReversalPlan[] = [];
  for (const reward of rewards) {
    const account = params.bestieAccountsByUid[reward.recipientUserId] ?? null;
    const profile = params.bestieProfilesByUid[reward.recipientUserId] ?? null;
    if (!account) continue;

    const originalPts = Math.max(0, Math.trunc(reward.pointsAwarded));
    const targetPointsToReverse =
      safeRefund >= orderSubtotal
        ? originalPts
        : Math.floor((originalPts * safeRefund) / orderSubtotal);

    if (targetPointsToReverse <= 0) continue;

    const pointsToDeduct = Math.min(account.availablePoints, targetPointsToReverse);
    const shortfall = Math.max(0, targetPointsToReverse - pointsToDeduct);
    const sameMonth = Boolean(reward.monthKey) && profile?.currentMonthKey === reward.monthKey;

    reversals.push({
      hasBestieReversal: true,
      connectionId: reward.connectionId,
      recipientUserId: reward.recipientUserId,
      recipientName: reward.recipientName || profile?.publicName || 'Bestie',
      bestiePointsToDeduct: pointsToDeduct,
      bestieShortfallPoints: shortfall,
      newBestieAvailablePoints: Math.max(0, account.availablePoints - pointsToDeduct),
      newBestieLifetimeEarned: Math.max(
        0,
        (profile?.lifetimeBestiePointsEarned ?? 0) - pointsToDeduct
      ),
      newBestieMonthEarned: sameMonth
        ? Math.max(0, (profile?.currentMonthBestiePointsEarned ?? 0) - pointsToDeduct)
        : profile?.currentMonthBestiePointsEarned ?? 0,
    });
  }

  return {
    hasAnyReversal: reversals.length > 0,
    totalPointsToDeduct: reversals.reduce((acc, r) => acc + r.bestiePointsToDeduct, 0),
    totalShortfallPoints: reversals.reduce((acc, r) => acc + r.bestieShortfallPoints, 0),
    reversals,
    primaryReversal: reversals[0] ?? emptyPrimary,
  };
}

/**
 * Backward-compatible single-Bestie reversal wrapper.
 */
export function computeBestieOrderReversal(params: {
  order: Pick<
    OrderRecord,
    'eligibleSubtotalCop' | 'bestieRecipientUserId' | 'bestiePointsCalculated' | 'bestieMonthKey'
  >;
  refundedSubtotalCop: number;
  bestieAccount: LoyaltyAccount | null;
  bestieProfile: BestieProfileRecord | null;
}): BestieReversalPlan {
  const uid = params.order.bestieRecipientUserId || '';
  if (!uid || !params.bestieAccount) {
    return {
      hasBestieReversal: false,
      bestiePointsToDeduct: 0,
      bestieShortfallPoints: 0,
      newBestieAvailablePoints: params.bestieAccount?.availablePoints ?? 0,
      newBestieLifetimeEarned: params.bestieProfile?.lifetimeBestiePointsEarned ?? 0,
      newBestieMonthEarned: params.bestieProfile?.currentMonthBestiePointsEarned ?? 0,
    };
  }
  const multi = computeMultiBestieOrderReversal({
    order: params.order,
    refundedSubtotalCop: params.refundedSubtotalCop,
    bestieAccountsByUid: { [uid]: params.bestieAccount },
    bestieProfilesByUid: { [uid]: params.bestieProfile },
  });
  return multi.primaryReversal;
}

// ============================================================================
// Economic Cost Simulator (Single & Multi-Besties 1 / 5 / 10 / 20 / 50)
// ============================================================================

export interface BestiesCostSimulation {
  ordinaryRatePercent: number;
  bestieRatePercent: number;
  combinedMaxRatePercent: number;
  sampleOrderCop: number;
  sampleOrdinaryPoints: number;
  sampleBestiePoints: number;
  sampleBestieCostCop: number;
  maxMonthlyLiabilityPerMemberCop: number;
  estimatedMonthlyBudgetCoverageMembers: number;
}

export function simulateBestiesEconomicCost(
  rawSettings: Partial<ProgramSettings>,
  sampleOrderCop = 80000
): BestiesCostSimulation {
  const settings = normalizeProgramSettings(rawSettings);
  const copPerPt = Math.max(1, settings.copPerPoint);
  const ptsPerUnit = Math.max(1, settings.pointsPerEarnUnit ?? 1);
  const valPerPt = Math.max(1, settings.copValuePerPoint);
  const bestieCopPerPt = Math.max(100, settings.bestiesCopPerPoint ?? 2000);
  const bestiePtsPerUnit = Math.max(1, settings.bestiesPointsPerUnit ?? 1);
  const monthlyCap = Math.max(
    0,
    settings.bestiesMonthlyPointsCapPerMember ?? settings.bestiesMonthlyPointsCap ?? 0
  );
  const monthlyBudget = Math.max(0, settings.bestiesMonthlyBudgetCop ?? 500000);
  const enabled = settings.bestiesRecurringEnabled !== false;

  const ordinaryRatePercent = Number((((valPerPt * ptsPerUnit) / copPerPt) * 100).toFixed(2));
  const bestieRatePercent = enabled
    ? Number((((valPerPt * bestiePtsPerUnit) / bestieCopPerPt) * 100).toFixed(2))
    : 0;
  const combinedMaxRatePercent = Number((ordinaryRatePercent + bestieRatePercent).toFixed(2));

  const sampleOrdinaryPoints = calculateEarnedPoints(sampleOrderCop, copPerPt, {
    pointsPerUnit: ptsPerUnit,
    roundingMode: settings.pointsRoundingMode,
    multiplier: settings.pointsGlobalMultiplier,
  });
  const sampleBestiePoints = enabled
    ? calculateEarnedPoints(sampleOrderCop, bestieCopPerPt, {
        pointsPerUnit: bestiePtsPerUnit,
        roundingMode: settings.pointsRoundingMode,
      })
    : 0;
  const sampleBestieCostCop = sampleBestiePoints * valPerPt;
  const maxMonthlyLiabilityPerMemberCop = enabled && monthlyCap > 0 ? monthlyCap * valPerPt : 0;
  const estimatedMonthlyBudgetCoverageMembers =
    maxMonthlyLiabilityPerMemberCop > 0
      ? Math.floor(monthlyBudget / maxMonthlyLiabilityPerMemberCop)
      : 0;

  return {
    ordinaryRatePercent,
    bestieRatePercent,
    combinedMaxRatePercent,
    sampleOrderCop,
    sampleOrdinaryPoints,
    sampleBestiePoints,
    sampleBestieCostCop,
    maxMonthlyLiabilityPerMemberCop,
    estimatedMonthlyBudgetCoverageMembers,
  };
}

export interface MultiBestiesFinancialSimulation {
  sampleOrderCop: number;
  bestiesCount: number;
  buyerPoints: number;
  buyerCostCop: number;
  rawPointsPerBestie: number;
  effectivePointsPerBestieAvg: number;
  totalBestiePointsAwarded: number;
  totalBestieCostCop: number;
  proportionalCapTriggered: boolean;
  totalLoyaltyCostCop: number;
  totalLoyaltyPercentOfSale: number;
  estimatedNetMarginPercent: number;
  bonusTierLabel?: string;
  bonusMultiplierApplied: number;
  bonusPointsPerBestie: number;
  marginWarning?: string;
}

export interface MultiBestiesSimulationOptions {
  overrideBestiesCopPerPoint?: number;
  overrideBestiesPointsPerUnit?: number;
  recipientBestiesCount?: number;
}

export function simulateMultiBestiesEconomicCost(
  rawSettings: Partial<ProgramSettings>,
  sampleOrderCop = 80000,
  bestiesCount = 5,
  assumedGrossMarginPercent = 45,
  options?: MultiBestiesSimulationOptions
): MultiBestiesFinancialSimulation {
  const s = normalizeProgramSettings(rawSettings);
  const safeOrder = Math.max(1000, Math.trunc(sampleOrderCop));
  const safeCount = Math.max(0, Math.min(200, Math.trunc(bestiesCount)));
  const valPerPt = Math.max(1, s.copValuePerPoint);
  const effectiveBestieCop = Math.max(
    100,
    Math.trunc(options?.overrideBestiesCopPerPoint ?? s.bestiesCopPerPoint ?? 2000)
  );
  const effectiveBestiePts = Math.max(
    1,
    Math.trunc(options?.overrideBestiesPointsPerUnit ?? s.bestiesPointsPerUnit ?? 1)
  );

  const buyerPoints = calculateEarnedPoints(safeOrder, s.copPerPoint, {
    pointsPerUnit: s.pointsPerEarnUnit,
    roundingMode: s.pointsRoundingMode,
    multiplier: s.pointsGlobalMultiplier,
    minOrderCop: s.minEarnOrderCop,
  });
  const buyerCostCop = buyerPoints * valPerPt;

  const baseRawPerBestie =
    s.bestiesRecurringEnabled !== false
      ? calculateEarnedPoints(safeOrder, effectiveBestieCop, {
          pointsPerUnit: effectiveBestiePts,
          roundingMode: s.pointsRoundingMode,
          minOrderCop: s.bestiesMinOrderCop,
        })
      : 0;

  const bonusRes = resolveBestieCountBonusTier(
    options?.recipientBestiesCount ?? safeCount,
    s
  );
  const rawPointsPerBestie =
    baseRawPerBestie > 0 && bonusRes.matched
      ? applyRounding(baseRawPerBestie * bonusRes.multiplier, s.pointsRoundingMode) +
        bonusRes.bonusPoints
      : baseRawPerBestie;

  const totalRawBestiePoints = rawPointsPerBestie * safeCount;
  const maxOrderPct = Math.max(0, Number(s.bestiesMaxOrderRewardPercent ?? 0));
  const maxOrderCop = Math.max(0, Math.trunc(s.bestiesMaxOrderRewardCop ?? 0));

  let budgetCop: number | null = null;
  if (maxOrderPct > 0 && maxOrderCop > 0) {
    budgetCop = Math.min(Math.floor((safeOrder * maxOrderPct) / 100), maxOrderCop);
  } else if (maxOrderPct > 0) {
    budgetCop = Math.floor((safeOrder * maxOrderPct) / 100);
  } else if (maxOrderCop > 0) {
    budgetCop = maxOrderCop;
  }

  const budgetPoints = budgetCop !== null ? Math.floor(budgetCop / valPerPt) : null;
  const proportionalCapTriggered =
    budgetPoints !== null && totalRawBestiePoints > budgetPoints && safeCount > 0;
  const totalBestiePointsAwarded = proportionalCapTriggered
    ? Math.max(0, budgetPoints ?? 0)
    : totalRawBestiePoints;
  const totalBestieCostCop = totalBestiePointsAwarded * valPerPt;
  const effectivePointsPerBestieAvg =
    safeCount > 0 ? Number((totalBestiePointsAwarded / safeCount).toFixed(1)) : 0;

  const totalLoyaltyCostCop = buyerCostCop + totalBestieCostCop;
  const totalLoyaltyPercentOfSale = Number(
    ((totalLoyaltyCostCop / safeOrder) * 100).toFixed(2)
  );
  const estimatedNetMarginPercent = Number(
    (assumedGrossMarginPercent - totalLoyaltyPercentOfSale).toFixed(2)
  );
  const minMargin = Math.max(0, Number(s.minProfitMarginPercent ?? 25));

  let marginWarning: string | undefined;
  if (totalLoyaltyPercentOfSale > 15) {
    marginWarning = `El costo combinado de fidelización (${totalLoyaltyPercentOfSale}%) supera el 15% de la venta. Revisa el tope Bestie por compra.`;
  } else if (estimatedNetMarginPercent < minMargin) {
    marginWarning = `Con un margen bruto estimado del ${assumedGrossMarginPercent}%, el margen neto (${estimatedNetMarginPercent}%) queda debajo del mínimo configurado (${minMargin}%).`;
  }

  return {
    sampleOrderCop: safeOrder,
    bestiesCount: safeCount,
    buyerPoints,
    buyerCostCop,
    rawPointsPerBestie,
    effectivePointsPerBestieAvg,
    totalBestiePointsAwarded,
    totalBestieCostCop,
    proportionalCapTriggered,
    totalLoyaltyCostCop,
    totalLoyaltyPercentOfSale,
    estimatedNetMarginPercent,
    bonusTierLabel: bonusRes.label,
    bonusMultiplierApplied: bonusRes.multiplier,
    bonusPointsPerBestie: bonusRes.bonusPoints,
    marginWarning,
  };
}

/**
 * Detects soft anti-fraud signals without auto-penalizing legitimate shared-home/Wi-Fi users.
 */
export interface BestieSuspiciousSignal {
  severity: 'info' | 'warning';
  code: string;
  description: string;
  relatedUserIds: string[];
}

export function detectSuspiciousBestiePatterns(params: {
  profiles: BestieProfileRecord[];
  connections: BestieConnectionRecord[];
  requests: BestieRequestRecord[];
}): BestieSuspiciousSignal[] {
  const signals: BestieSuspiciousSignal[] = [];

  for (const p of params.profiles) {
    if ((p.unlinksCount ?? 0) >= 2) {
      signals.push({
        severity: 'warning',
        code: 'frequent_unlinks',
        description: `${p.publicName} (${p.personalCode}) registra ${p.unlinksCount} desvinculaciones de Bestie.`,
        relatedUserIds: [p.userId],
      });
    }
  }

  // Flag excessive rejected requests from the same sender
  const rejectedBySender = new Map<string, { count: number; name: string }>();
  for (const r of params.requests) {
    if (r.status === 'rejected') {
      const prev = rejectedBySender.get(r.fromUserId) || { count: 0, name: r.fromName };
      rejectedBySender.set(r.fromUserId, { count: prev.count + 1, name: prev.name });
    }
  }
  for (const [uid, info] of rejectedBySender.entries()) {
    if (info.count >= 3) {
      signals.push({
        severity: 'info',
        code: 'repeated_rejected_requests',
        description: `${info.name} tiene ${info.count} solicitudes Bestie rechazadas.`,
        relatedUserIds: [uid],
      });
    }
  }

  return signals;
}

/**
 * Builds privacy-safe WhatsApp share URL to invite a friend to connect as Bestie.
 */
export function buildBestieConnectInviteUrl(params: {
  personalCode: string;
  appOrigin: string;
  displayName?: string;
}): string {
  const cleanOrigin = params.appOrigin.replace(/\/$/, '');
  const inviteLink = `${cleanOrigin}/mi-dulzara?bestie=${encodeURIComponent(params.personalCode)}`;
  const firstName = params.displayName ? params.displayName.split(' ')[0] : '';
  const text = `${firstName ? `¡Hola! Soy ${firstName}. ` : '¡Hola! '}Conéctate conmigo como mi Dulzara Bestie usando mi código ${params.personalCode} y ganamos puntos cada vez que alguna compre en Dulzara: ${inviteLink}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * Builds WhatsApp share URL for sharing Dulzara Store with your Bestie.
 */
export function buildShareStoreWithBestieUrl(
  storeUrl: string,
  storeName = 'Dulzara Store'
): string {
  const cleanStoreName = storeName.trim() || 'Dulzara Store';
  const text = `¡Mira lo lindo que hay en ${cleanStoreName}! Recuerda que como somos Dulzara Besties, cada compra nos suma puntos a las dos: ${storeUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * Builds default BestieProfileRecord for any existing or new member (zero-disruption migration).
 */
export function buildDefaultBestieProfile(
  profile: Pick<UserProfile, 'uid' | 'memberCode' | 'displayName' | 'photoUrl'>,
  nowMs = Date.now()
): BestieProfileRecord {
  return {
    userId: profile.uid,
    personalCode: profile.memberCode,
    publicName: formatPublicBestieName(profile.displayName),
    initials: computeNameInitials(profile.displayName),
    ...(profile.photoUrl ? { photoUrl: profile.photoUrl } : {}),
    activeConnectionId: '',
    activeBestieUserId: '',
    activeBestieName: '',
    activeBestieInitials: '',
    activeConnectionsCount: 0,
    lifetimeBestiePointsEarned: 0,
    currentMonthKey: getColombiaMonthKey(nowMs),
    currentMonthBestiePointsEarned: 0,
    unlinksCount: 0,
  };
}

export { applyRounding };
