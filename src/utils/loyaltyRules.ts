import {
  BestieCountBonusTier,
  BusinessDayKey,
  BusinessDaySchedule,
  LoyaltyTier,
  ProgramSettings,
  RoundingMode,
  SCHEMA_LIMITS,
  TierId,
} from '../types/loyalty';

const VALID_BUSINESS_DAY_KEYS: BusinessDayKey[] = [
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
  'domingo',
];

function isValidTime24h(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

/**
 * Detects an old auto-seeded placeholder schedule string that was previously stored
 * before custom per-day/24h schedule settings existed, so it is never displayed publicly.
 */
export function isLegacyUnconfiguredScheduleText(value: string | undefined): boolean {
  const normalized = (value || '').trim().toLowerCase();
  if (!normalized) return false;
  return /^lunes a s[aá]bado\s*[·\-–]\s*9:00\s*a\.m\.\s*[–\-]\s*7:00\s*p\.m\.(?:\s*\(hora colombia\))?$/.test(
    normalized
  );
}

export function sanitizeBusinessHoursDaily(raw: unknown): BusinessDaySchedule[] {
  if (!Array.isArray(raw)) return [];
  const byDay = new Map<BusinessDayKey, BusinessDaySchedule>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<BusinessDaySchedule>;
    if (!candidate.day || !VALID_BUSINESS_DAY_KEYS.includes(candidate.day)) continue;
    const enabled = Boolean(candidate.enabled);
    const openTime = isValidTime24h(candidate.openTime) ? candidate.openTime.trim() : '09:00';
    const closeTime = isValidTime24h(candidate.closeTime) ? candidate.closeTime.trim() : '18:00';
    byDay.set(candidate.day, {
      day: candidate.day,
      enabled,
      openTime,
      closeTime,
    });
  }
  if (byDay.size === 0) return [];
  return VALID_BUSINESS_DAY_KEYS.filter((k) => byDay.has(k)).map((k) => byDay.get(k)!);
}

export const DEFAULT_TIERS: LoyaltyTier[] = [
  {
    tierId: 'sweet',
    name: 'Dulzara Sweet',
    minSpend12mCop: 0,
    pointsMultiplier: 1,
    maintenanceNote: 'Nivel inicial permanente para todas las clientas registradas.',
    benefits: [
      'Inscripción gratuita al club Dulzara Rewards',
      'Acumulación de DulziPoints en todas tus compras elegibles',
      'Acceso completo a Dulzara Besties para conectar con tus amigas',
      'Acceso a promociones exclusivas para miembros',
    ],
    active: true,
    sortOrder: 1,
  },
  {
    tierId: 'glow',
    name: 'Dulzara Glow',
    minSpend12mCop: 200000,
    pointsMultiplier: 1,
    maintenanceNote: 'Se mantiene cumpliendo el monto acumulado en el periodo de evaluación.',
    benefits: [
      'Todos los beneficios del nivel inicial',
      'Acceso anticipado a lanzamientos y novedades',
      'Promociones exclusivas de temporada',
      'Acceso preferente a colecciones limitadas',
    ],
    active: true,
    sortOrder: 2,
  },
  {
    tierId: 'vip',
    name: 'Dulzara VIP',
    minSpend12mCop: 500000,
    pointsMultiplier: 1,
    maintenanceNote: 'Nivel superior sujeto al consumo acumulado vigente del periodo.',
    benefits: [
      'Todos los beneficios de los niveles anteriores',
      'Asesoría prioritaria de belleza por WhatsApp',
      'Regalos sorpresa en campañas seleccionadas (sujeto a disponibilidad)',
      'Acceso anticipado a promociones especiales del club',
    ],
    active: true,
    sortOrder: 3,
  },
];

export const DEFAULT_PROGRAM_SETTINGS: ProgramSettings = {
  version: 2,
  brandName: 'Dulzara Rewards',
  storeName: 'Dulzara Store',
  legalEntityName: 'Dulzara',
  businessCity: 'Colombia',
  logoUrl: '',
  faviconUrl: '',
  storeUrl: 'https://dulzara.vercel.app/',
  storeLinkEnabled: true,
  whatsappNumber: '+573000000000',
  whatsappEnabled: true,
  supportEmail: '',
  supportEmailEnabled: false,
  commercialEmail: '',
  instagramUrl: '',
  instagramEnabled: false,
  tiktokUrl: '',
  tiktokEnabled: false,
  facebookUrl: '',
  facebookEnabled: false,
  businessHours: '',
  businessHoursEnabled: false,
  businessHours24h: false,
  businessHoursDaily: [],
  businessHours24hMessage: '',
  availabilityMessage: '',
  platformAlwaysAvailableMessage: '',
  supportInfoText:
    'Escríbenos por nuestros canales oficiales si tienes dudas sobre tus compras, DulziPoints o canjes.',
  whatsappDefaultInquiryMessage:
    'Hola, quiero conocer más sobre {{marca}}.',
  whatsappDefaultMemberHelpMessage:
    'Hola, soy {{nombre}} (Miembro {{codigo}}) y quiero ayuda con {{marca}}.',
  whatsappDefaultMemberIdMessage:
    '¡Hola! Acabo de crear mi tarjeta en {{marca}}. Mi nombre es {{nombre}} y mi ID de miembro es {{codigo}} para sumar mis puntos.',
  whatsappDefaultRedemptionMessage:
    '¡Hola! Soy {{nombre}} ({{codigo}}) y quiero usar mi código de canje {{codigo_canje}} por {{puntos}} DulziPoints ({{descuento}} de descuento) en mi pedido.',
  welcomeTitle: '¡Holiii de nuevo!',
  welcomeSubtitle:
    'Tu tarjeta {{marca}} ya está activa. Comparte tu ID por WhatsApp para que acreditemos tus compras fácilmente.',
  termsCustomFooter: '',
  privacyCustomPolicyNote: '',

  // 1. DulziPoints
  copPerPoint: 1000,
  pointsPerEarnUnit: 1,
  copValuePerPoint: 30,
  welcomeBonusPoints: 20,
  pointsExpirationDays: 180,
  pointsRoundingMode: 'floor',
  pointsGlobalMultiplier: 1,
  minEarnOrderCop: 1000,

  // 2. Canjes
  minRedeemPoints: 50,
  minRedeemOrderCop: 30000,
  maxRedeemDiscountPercent: 10,
  redemptionExpiryHours: 48,
  redemptionCompatibleWithPromos: true,
  maxRedemptionsPerMonth: 0,

  // 3. Dulzara Besties (Ilimitadas por defecto + tope proporcional por compra)
  bestiesRecurringEnabled: true,
  bestiesCopPerPoint: 2000,
  bestiesPointsPerUnit: 1,
  bestiesMaxActiveConnections: 0, // 0 = ilimitadas
  bestiesMonthlyPointsCap: 0, // 0 = sin límite mensual obligatorio
  bestiesMonthlyPointsCapPerConnection: 0, // 0 = sin límite por amiga
  bestiesMonthlyPointsCapPerMember: 0, // 0 = sin límite global
  bestiesMaxOrderRewardPercent: 6, // Protección de rentabilidad por compra con distribución proporcional
  bestiesMaxOrderRewardCop: 0, // 0 = sin límite fijo en COP adicional
  bestiesChangeCooldownDays: 30,
  bestiesMinOrderCop: 0,
  bestiesCompatibleWithPromos: true,
  bestiesCompatibleWithReferrals: false,
  bestiesMonthlyBudgetCop: 500000,
  bestiesEligibilityNote:
    'Aplica a compras pagadas y entregadas posteriores a la vinculación, sin domicilios ni valores pagados con puntos.',
  multiBestiesConfigVersion: 2,
  bestiesTierBonusesEnabled: false,
  bestiesTierBonuses: [],

  // 4. Referidos
  referralReferrerPoints: 100,
  referralNewCustomerDiscountCop: 2000,
  referralNewCustomerBenefitMode: 'pre_payment_discount',
  referralMinOrderCop: 40000,
  referralMonthlyCap: 5,
  referralFirstPurchaseOnly: true,
  referralBenefitExpiryDays: 90,

  // 5. Niveles
  tiersEnabled: true,
  tierEvaluationMonths: 12,
  tiersConfig: DEFAULT_TIERS,

  // 6. Campañas y rentabilidad
  pointsModuleEnabled: true,
  referralsModuleEnabled: true,
  campaignActive: false,
  campaignName: '',
  campaignBonusPoints: 0,
  campaignMultiplier: 1,
  campaignStartsAt: '',
  campaignEndsAt: '',
  campaignBudgetCop: 0,
  campaignDiscountPercent: 0,
  minProfitMarginPercent: 25,

  // 7. Comunicaciones
  emailSenderName: 'Dulzara Rewards',
  emailReplyTo: '',
  emailFooterNote:
    'Recibes este mensaje porque autorizaste recibir novedades y beneficios de Dulzara Rewards.',
  defaultAnnouncementOnSettingsSave: false,

  // 8. Apariencia y textos dinámicos
  heroHeadline: '',
  heroSubheadline: '',
  bestiesHeadline: '',
  publicAnnouncementText: '',
  publicAnnouncementActive: false,

  // Legal
  termsVersion: '2026.2',
  requireTermsReacceptance: false,

  // Controles de emergencia, capacidad y gobernanza
  operationalMode: 'normal',
  capacityAlertTrackingPct: 60,
  capacityAlertWarningPct: 80,
  capacityAlertRiskPct: 90,
  capacityAlertCriticalPct: 95,
  maintenanceMode: false,
  pauseRegistrations: false,
  pausePointCredits: false,
  pauseRedemptions: false,
  pauseBestiesLinks: false,
  pauseReferrals: false,
  pauseCampaigns: false,
  highAdjustmentThresholdPoints: 200,
  redemptionReversalPolicy: 'clamp_and_track_debt',
  updatedBy: 'sistema-inicial',
};

export const LEGAL_DOC_VERSION = '2026.2';

/**
 * Merges a stored Firestore settings document with defaults, smoothly migrating
 * legacy single-Bestie defaults (1 connection / 150 cap) into the unlimited
 * Multi-Besties model until an admin explicitly configures custom limits.
 */
export function normalizeProgramSettings(
  raw?: Partial<ProgramSettings> | null
): ProgramSettings {
  if (!raw) {
    return {
      ...DEFAULT_PROGRAM_SETTINGS,
      tiersConfig: DEFAULT_TIERS.map((t) => ({ ...t, benefits: [...t.benefits] })),
    };
  }

  const isLegacySingleBestieDoc =
    (raw.multiBestiesConfigVersion ?? 0) < 2 &&
    raw.bestiesMonthlyPointsCapPerMember === undefined;

  const merged: ProgramSettings = {
    ...DEFAULT_PROGRAM_SETTINGS,
    ...raw,
    pointsPerEarnUnit: Math.max(1, Math.trunc(raw.pointsPerEarnUnit ?? 1)),
    pointsRoundingMode:
      raw.pointsRoundingMode === 'round' || raw.pointsRoundingMode === 'ceil'
        ? raw.pointsRoundingMode
        : 'floor',
    pointsGlobalMultiplier:
      typeof raw.pointsGlobalMultiplier === 'number' &&
      Number.isFinite(raw.pointsGlobalMultiplier) &&
      raw.pointsGlobalMultiplier > 0
        ? raw.pointsGlobalMultiplier
        : 1,
    minEarnOrderCop: Math.max(0, Math.trunc(raw.minEarnOrderCop ?? raw.copPerPoint ?? 1000)),
    redemptionExpiryHours: Math.max(1, Math.trunc(raw.redemptionExpiryHours ?? 48)),
    redemptionCompatibleWithPromos: raw.redemptionCompatibleWithPromos ?? true,
    maxRedemptionsPerMonth: Math.max(0, Math.trunc(raw.maxRedemptionsPerMonth ?? 0)),
    bestiesPointsPerUnit: Math.max(1, Math.trunc(raw.bestiesPointsPerUnit ?? 1)),
    bestiesMaxActiveConnections: isLegacySingleBestieDoc
      ? 0
      : Math.max(0, Math.trunc(raw.bestiesMaxActiveConnections ?? 0)),
    bestiesMonthlyPointsCapPerConnection: Math.max(
      0,
      Math.trunc(raw.bestiesMonthlyPointsCapPerConnection ?? 0)
    ),
    bestiesMonthlyPointsCapPerMember: isLegacySingleBestieDoc
      ? 0
      : Math.max(
          0,
          Math.trunc(raw.bestiesMonthlyPointsCapPerMember ?? raw.bestiesMonthlyPointsCap ?? 0)
        ),
    bestiesMonthlyPointsCap: isLegacySingleBestieDoc
      ? 0
      : Math.max(
          0,
          Math.trunc(raw.bestiesMonthlyPointsCapPerMember ?? raw.bestiesMonthlyPointsCap ?? 0)
        ),
    bestiesMaxOrderRewardPercent:
      typeof raw.bestiesMaxOrderRewardPercent === 'number' &&
      Number.isFinite(raw.bestiesMaxOrderRewardPercent)
        ? Math.max(0, raw.bestiesMaxOrderRewardPercent)
        : DEFAULT_PROGRAM_SETTINGS.bestiesMaxOrderRewardPercent,
    bestiesMaxOrderRewardCop: Math.max(0, Math.trunc(raw.bestiesMaxOrderRewardCop ?? 0)),
    bestiesCompatibleWithReferrals: raw.bestiesCompatibleWithReferrals ?? false,
    referralFirstPurchaseOnly: raw.referralFirstPurchaseOnly ?? true,
    referralBenefitExpiryDays: Math.max(1, Math.trunc(raw.referralBenefitExpiryDays ?? 90)),
    tierEvaluationMonths: Math.max(1, Math.trunc(raw.tierEvaluationMonths ?? 12)),
    campaignMultiplier:
      typeof raw.campaignMultiplier === 'number' &&
      Number.isFinite(raw.campaignMultiplier) &&
      raw.campaignMultiplier > 0
        ? raw.campaignMultiplier
        : 1,
    campaignBonusPoints: Math.max(0, Math.trunc(raw.campaignBonusPoints ?? 0)),
    campaignBudgetCop: Math.max(0, Math.trunc(raw.campaignBudgetCop ?? 0)),
    campaignDiscountPercent: Math.max(0, Number(raw.campaignDiscountPercent ?? 0)),
    minProfitMarginPercent: Math.max(0, Number(raw.minProfitMarginPercent ?? 25)),
    termsVersion: (raw.termsVersion || DEFAULT_PROGRAM_SETTINGS.termsVersion || '2026.2').trim(),
    requireTermsReacceptance: Boolean(raw.requireTermsReacceptance),
    bestiesTierBonusesEnabled: Boolean(raw.bestiesTierBonusesEnabled),
    bestiesTierBonuses: Array.isArray(raw.bestiesTierBonuses)
      ? raw.bestiesTierBonuses
          .slice(0, 8)
          .map((row): BestieCountBonusTier => ({
            minBesties: Math.max(1, Math.min(500, Math.trunc(Number(row.minBesties) || 1))),
            multiplier: Number(
              Math.min(5, Math.max(1, Number.isFinite(Number(row.multiplier)) ? Number(row.multiplier) : 1)).toFixed(2)
            ),
            bonusPoints: Math.max(0, Math.min(500, Math.trunc(Number(row.bonusPoints) || 0))),
            ...(row.label ? { label: String(row.label).trim().slice(0, 48) } : {}),
          }))
          .sort((a, b) => a.minBesties - b.minBesties)
      : [],
    emailSenderName: (raw.emailSenderName ?? DEFAULT_PROGRAM_SETTINGS.emailSenderName ?? 'Dulzara Rewards')
      .trim()
      .slice(0, 80),
    emailReplyTo: (raw.emailReplyTo ?? raw.commercialEmail ?? '').trim().slice(0, 180),
    emailFooterNote: (
      raw.emailFooterNote ??
      DEFAULT_PROGRAM_SETTINGS.emailFooterNote ??
      ''
    )
      .trim()
      .slice(0, 240),
    defaultAnnouncementOnSettingsSave: Boolean(raw.defaultAnnouncementOnSettingsSave),
    storeName: (raw.storeName ?? DEFAULT_PROGRAM_SETTINGS.storeName ?? 'Dulzara Store')
      .trim()
      .slice(0, 80),
    legalEntityName: (raw.legalEntityName ?? DEFAULT_PROGRAM_SETTINGS.legalEntityName ?? 'Dulzara')
      .trim()
      .slice(0, 100),
    businessCity: (raw.businessCity ?? DEFAULT_PROGRAM_SETTINGS.businessCity ?? 'Colombia')
      .trim()
      .slice(0, 100),
    faviconUrl: (raw.faviconUrl ?? '').trim().slice(0, 500),
    storeLinkEnabled: raw.storeLinkEnabled !== false,
    whatsappEnabled: raw.whatsappEnabled !== false,
    supportEmail: (raw.supportEmail ?? '').trim().slice(0, 180),
    supportEmailEnabled:
      raw.supportEmailEnabled !== undefined
        ? Boolean(raw.supportEmailEnabled)
        : Boolean((raw.supportEmail ?? '').trim()),
    commercialEmail: (raw.commercialEmail ?? raw.emailReplyTo ?? '').trim().slice(0, 180),
    instagramUrl: (raw.instagramUrl ?? '').trim().slice(0, 240),
    instagramEnabled: Boolean(raw.instagramEnabled),
    tiktokUrl: (raw.tiktokUrl ?? '').trim().slice(0, 240),
    tiktokEnabled: Boolean(raw.tiktokEnabled),
    facebookUrl: (raw.facebookUrl ?? '').trim().slice(0, 240),
    facebookEnabled: Boolean(raw.facebookEnabled),
    businessHours: (() => {
      const candidate = (raw.businessHours ?? '').trim().slice(0, 180);
      return isLegacyUnconfiguredScheduleText(candidate) ? '' : candidate;
    })(),
    businessHoursDaily: sanitizeBusinessHoursDaily(raw.businessHoursDaily),
    businessHours24h: Boolean(raw.businessHours24h),
    businessHoursEnabled: (() => {
      if (raw.businessHoursEnabled !== undefined) {
        return Boolean(raw.businessHoursEnabled);
      }
      const cleanLegacy = (raw.businessHours ?? '').trim();
      if (cleanLegacy && !isLegacyUnconfiguredScheduleText(cleanLegacy)) {
        return true;
      }
      const daily = sanitizeBusinessHoursDaily(raw.businessHoursDaily);
      if (Boolean(raw.businessHours24h) || daily.some((d) => d.enabled)) {
        return true;
      }
      return false;
    })(),
    businessHours24hMessage: (raw.businessHours24hMessage ?? '').trim().slice(0, 180),
    availabilityMessage: (raw.availabilityMessage ?? '').trim().slice(0, 260),
    platformAlwaysAvailableMessage: (raw.platformAlwaysAvailableMessage ?? '')
      .trim()
      .slice(0, 260),
    supportInfoText: (
      raw.supportInfoText ??
      DEFAULT_PROGRAM_SETTINGS.supportInfoText ??
      ''
    )
      .trim()
      .slice(0, 320),
    whatsappDefaultInquiryMessage: (
      raw.whatsappDefaultInquiryMessage ??
      DEFAULT_PROGRAM_SETTINGS.whatsappDefaultInquiryMessage ??
      ''
    )
      .trim()
      .slice(0, 360),
    whatsappDefaultMemberHelpMessage: (
      raw.whatsappDefaultMemberHelpMessage ??
      DEFAULT_PROGRAM_SETTINGS.whatsappDefaultMemberHelpMessage ??
      ''
    )
      .trim()
      .slice(0, 360),
    whatsappDefaultMemberIdMessage: (
      raw.whatsappDefaultMemberIdMessage ??
      DEFAULT_PROGRAM_SETTINGS.whatsappDefaultMemberIdMessage ??
      ''
    )
      .trim()
      .slice(0, 360),
    whatsappDefaultRedemptionMessage: (
      raw.whatsappDefaultRedemptionMessage ??
      DEFAULT_PROGRAM_SETTINGS.whatsappDefaultRedemptionMessage ??
      ''
    )
      .trim()
      .slice(0, 360),
    welcomeTitle: (raw.welcomeTitle ?? DEFAULT_PROGRAM_SETTINGS.welcomeTitle ?? '')
      .trim()
      .slice(0, 100),
    welcomeSubtitle: (raw.welcomeSubtitle ?? DEFAULT_PROGRAM_SETTINGS.welcomeSubtitle ?? '')
      .trim()
      .slice(0, 260),
    termsCustomFooter: (raw.termsCustomFooter ?? '').trim().slice(0, 1200),
    privacyCustomPolicyNote: (raw.privacyCustomPolicyNote ?? '').trim().slice(0, 1200),
    heroHeadline: (raw.heroHeadline ?? '').trim().slice(0, 140),
    heroSubheadline: (raw.heroSubheadline ?? '').trim().slice(0, 260),
    bestiesHeadline: (raw.bestiesHeadline ?? '').trim().slice(0, 140),
    publicAnnouncementText: (raw.publicAnnouncementText ?? '').trim().slice(0, 220),
    publicAnnouncementActive: Boolean(raw.publicAnnouncementActive),
    operationalMode:
      raw.operationalMode === 'optimized' ||
      raw.operationalMode === 'high_capacity' ||
      raw.operationalMode === 'emergency'
        ? raw.operationalMode
        : 'normal',
    capacityAlertTrackingPct: safeBoundedInt(raw.capacityAlertTrackingPct ?? 60, 60, 20, 95),
    capacityAlertWarningPct: safeBoundedInt(raw.capacityAlertWarningPct ?? 80, 80, 30, 98),
    capacityAlertRiskPct: safeBoundedInt(raw.capacityAlertRiskPct ?? 90, 90, 40, 99),
    capacityAlertCriticalPct: safeBoundedInt(raw.capacityAlertCriticalPct ?? 95, 95, 50, 100),
    tiersConfig:
      Array.isArray(raw.tiersConfig) && raw.tiersConfig.length >= 2
        ? raw.tiersConfig.map((t, idx) => ({
            tierId: t.tierId,
            name: (t.name || DEFAULT_TIERS[idx]?.name || `Nivel ${idx + 1}`).trim(),
            minSpend12mCop: Math.max(0, Math.trunc(t.minSpend12mCop ?? 0)),
            pointsMultiplier:
              typeof t.pointsMultiplier === 'number' && t.pointsMultiplier > 0
                ? t.pointsMultiplier
                : 1,
            maintenanceNote: t.maintenanceNote || '',
            benefits: Array.isArray(t.benefits) ? t.benefits.filter(Boolean) : [],
            active: t.active !== false,
            sortOrder: Math.trunc(t.sortOrder ?? idx + 1),
          }))
        : DEFAULT_TIERS.map((t) => ({ ...t, benefits: [...t.benefits] })),
  };

  return merged;
}

/**
 * Applies the configured rounding mode safely.
 */
export function applyRounding(value: number, mode: RoundingMode = 'floor'): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  // Guard against IEEE-754 micro-drift like 3.0000000000000004
  const normalized = Number(value.toFixed(6));
  switch (mode) {
    case 'ceil':
      return Math.ceil(normalized);
    case 'round':
      return Math.round(normalized);
    default:
      return Math.floor(normalized);
  }
}

/**
 * Checks whether a promotional campaign is currently active (respecting pauseCampaigns and dates).
 */
export function isCampaignCurrentlyActive(
  settings: ProgramSettings,
  nowMs = Date.now()
): boolean {
  if (settings.pauseCampaigns || !settings.campaignActive) return false;
  if (settings.campaignStartsAt) {
    const startMs = Date.parse(settings.campaignStartsAt);
    if (!Number.isNaN(startMs) && nowMs < startMs) return false;
  }
  if (settings.campaignEndsAt) {
    const endMs = Date.parse(settings.campaignEndsAt);
    // Include entire end date if ISO date YYYY-MM-DD
    const endAdjusted =
      settings.campaignEndsAt.length <= 10 ? endMs + 24 * 60 * 60 * 1000 - 1 : endMs;
    if (!Number.isNaN(endAdjusted) && nowMs > endAdjusted) return false;
  }
  return true;
}

/**
 * Returns active configured tiers sorted by min spend threshold.
 */
export function getEffectiveTiers(settings?: Partial<ProgramSettings> | null): LoyaltyTier[] {
  const source =
    Array.isArray(settings?.tiersConfig) && settings.tiersConfig.length >= 2
      ? settings.tiersConfig
      : DEFAULT_TIERS;
  const active = source.filter((t) => t.active !== false);
  const finalList = active.length > 0 ? active : source;
  return [...finalList].sort((a, b) => a.minSpend12mCop - b.minSpend12mCop);
}

/**
 * Returns the live display name for a tier from ProgramSettings.
 */
export function getTierLabelFromSettings(
  tierId: TierId,
  settings?: Partial<ProgramSettings> | null
): string {
  const found = getEffectiveTiers(settings).find((t) => t.tierId === tierId);
  if (found?.name) return found.name;
  return getTierLabel(tierId);
}

/**
 * Formats integer Colombian Pesos cleanly (e.g., $40.000 COP).
 */
export function formatCop(amount: number, includeCurrency = false): string {
  const safeInt = Math.trunc(Number.isFinite(amount) ? amount : 0);
  const formatted = new Intl.NumberFormat('es-CO', {
    maximumFractionDigits: 0,
  }).format(safeInt);
  return includeCurrency ? `$${formatted} COP` : `$${formatted}`;
}

export function formatPointsWord(count: number): string {
  const abs = Math.abs(Math.trunc(Number.isFinite(count) ? count : 0));
  return abs === 1 ? 'punto' : 'puntos';
}

export interface CalculatePointsOptions {
  pointsPerUnit?: number;
  roundingMode?: RoundingMode;
  multiplier?: number;
  minOrderCop?: number;
}

/**
 * DulziPoints calculation supporting configurable pointsPerUnit, rounding mode,
 * multiplier, and minimum qualifying order while preserving backward compatibility.
 */
export function calculateEarnedPoints(
  eligibleSubtotalCop: number,
  copPerPoint = DEFAULT_PROGRAM_SETTINGS.copPerPoint,
  options?: CalculatePointsOptions
): number {
  if (!Number.isInteger(eligibleSubtotalCop) || eligibleSubtotalCop <= 0) {
    return 0;
  }
  if (!Number.isInteger(copPerPoint) || copPerPoint <= 0) {
    return 0;
  }
  const minOrder = Math.max(0, Math.trunc(options?.minOrderCop ?? 0));
  if (minOrder > 0 && eligibleSubtotalCop < minOrder) {
    return 0;
  }
  const pointsPerUnit = Math.max(1, Math.trunc(options?.pointsPerUnit ?? 1));
  const multiplier =
    typeof options?.multiplier === 'number' &&
    Number.isFinite(options.multiplier) &&
    options.multiplier > 0
      ? options.multiplier
      : 1;
  const roundingMode: RoundingMode = options?.roundingMode ?? 'floor';

  if (pointsPerUnit === 1 && multiplier === 1 && roundingMode === 'floor') {
    return Math.floor(eligibleSubtotalCop / copPerPoint);
  }

  const rawPoints = (eligibleSubtotalCop / copPerPoint) * pointsPerUnit * multiplier;
  return applyRounding(rawPoints, roundingMode);
}

/**
 * Pure integer COP equivalence of DulziPoints.
 */
export function calculatePointsCopValue(
  points: number,
  copValuePerPoint = DEFAULT_PROGRAM_SETTINGS.copValuePerPoint
): number {
  if (!Number.isInteger(points) || points <= 0) {
    return 0;
  }
  if (!Number.isInteger(copValuePerPoint) || copValuePerPoint <= 0) {
    return 0;
  }
  return points * copValuePerPoint;
}

export interface RedemptionEvaluation {
  eligible: boolean;
  maxUsablePoints: number;
  maxDiscountCop: number;
  reason?: string;
}

/**
 * Evaluates DulziPoints redemption eligibility using strict integer COP math.
 */
export function evaluateRedemptionEligibility(params: {
  availablePoints: number;
  orderSubtotalCop: number;
  isPromotionalOrder?: boolean;
  redemptionsThisMonth?: number;
  settings?: Pick<
    ProgramSettings,
    | 'copValuePerPoint'
    | 'minRedeemPoints'
    | 'minRedeemOrderCop'
    | 'maxRedeemDiscountPercent'
    | 'redemptionCompatibleWithPromos'
    | 'maxRedemptionsPerMonth'
  >;
}): RedemptionEvaluation {
  const settings = params.settings ?? DEFAULT_PROGRAM_SETTINGS;
  const available = Math.max(0, Math.trunc(params.availablePoints));
  const subtotal = Math.max(0, Math.trunc(params.orderSubtotalCop));

  if (params.isPromotionalOrder && settings.redemptionCompatibleWithPromos === false) {
    return {
      eligible: false,
      maxUsablePoints: 0,
      maxDiscountCop: 0,
      reason: 'El canje de DulziPoints no es acumulable con pedidos promocionales según las reglas actuales.',
    };
  }

  const maxPerMonth = Math.max(0, Math.trunc(settings.maxRedemptionsPerMonth ?? 0));
  if (
    maxPerMonth > 0 &&
    typeof params.redemptionsThisMonth === 'number' &&
    params.redemptionsThisMonth >= maxPerMonth
  ) {
    return {
      eligible: false,
      maxUsablePoints: 0,
      maxDiscountCop: 0,
      reason: `Ya alcanzaste el máximo de ${maxPerMonth} ${maxPerMonth === 1 ? 'canje' : 'canjes'} permitidos por mes.`,
    };
  }

  if (available < settings.minRedeemPoints) {
    return {
      eligible: false,
      maxUsablePoints: 0,
      maxDiscountCop: 0,
      reason: `Necesitas al menos ${settings.minRedeemPoints} DulziPoints disponibles para canjear.`,
    };
  }

  if (subtotal < settings.minRedeemOrderCop) {
    return {
      eligible: false,
      maxUsablePoints: 0,
      maxDiscountCop: 0,
      reason: `La compra elegible mínima para canjear es de ${formatCop(settings.minRedeemOrderCop, true)}.`,
    };
  }

  const maxAllowedDiscountCop = Math.floor(
    (subtotal * settings.maxRedeemDiscountPercent) / 100
  );
  const maxPointsByCap = Math.floor(
    maxAllowedDiscountCop / settings.copValuePerPoint
  );
  const maxUsablePoints = Math.min(available, maxPointsByCap);

  if (maxUsablePoints < settings.minRedeemPoints) {
    return {
      eligible: false,
      maxUsablePoints: 0,
      maxDiscountCop: 0,
      reason: `Con el tope del ${settings.maxRedeemDiscountPercent}% sobre esta compra no se alcanza el mínimo de ${settings.minRedeemPoints} puntos.`,
    };
  }

  return {
    eligible: true,
    maxUsablePoints,
    maxDiscountCop: calculatePointsCopValue(
      maxUsablePoints,
      settings.copValuePerPoint
    ),
  };
}

/**
 * Computes current tier and progress to next tier from eligible spend.
 */
export function computeTierProgress(
  qualifyingSpend12mCop: number,
  tiers: LoyaltyTier[] = DEFAULT_TIERS
): {
  currentTier: LoyaltyTier;
  nextTier: LoyaltyTier | null;
  remainingCop: number;
  progressPercent: number;
} {
  const safeSpend = Math.max(0, Math.trunc(qualifyingSpend12mCop));
  const sorted = [...tiers].sort((a, b) => a.minSpend12mCop - b.minSpend12mCop);
  let currentTier = sorted[0];

  for (const tier of sorted) {
    if (safeSpend >= tier.minSpend12mCop) {
      currentTier = tier;
    }
  }

  const currentIdx = sorted.findIndex((t) => t.tierId === currentTier.tierId);
  const nextTier =
    currentIdx >= 0 && currentIdx < sorted.length - 1
      ? sorted[currentIdx + 1]
      : null;

  if (!nextTier) {
    return {
      currentTier,
      nextTier: null,
      remainingCop: 0,
      progressPercent: 100,
    };
  }

  const span = Math.max(1, nextTier.minSpend12mCop - currentTier.minSpend12mCop);
  const progressed = Math.max(0, safeSpend - currentTier.minSpend12mCop);
  const progressPercent = Math.min(100, Math.floor((progressed * 100) / span));

  return {
    currentTier,
    nextTier,
    remainingCop: Math.max(0, nextTier.minSpend12mCop - safeSpend),
    progressPercent,
  };
}

/**
 * Normalizes a Colombian WhatsApp phone input into E.164-like digits (+573XXXXXXXXX).
 */
export function normalizeColombianWhatsapp(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.length === 10 && digits.startsWith('3')) {
    return `+57${digits}`;
  }
  if (digits.startsWith('57') && digits.length === 12) {
    return `+${digits}`;
  }
  return trimmed.startsWith('+') ? `+${digits}` : `+${digits}`;
}

export function isValidWhatsapp(normalized: string): boolean {
  return (
    normalized.length >= SCHEMA_LIMITS.WHATSAPP_MIN &&
    normalized.length <= SCHEMA_LIMITS.WHATSAPP_MAX &&
    SCHEMA_LIMITS.WHATSAPP_REGEX.test(normalized)
  );
}

/**
 * Generates a deterministic, URL-safe, Firestore-compliant member ID from UID.
 */
export function generateMemberCode(uid: string): string {
  const cleaned = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const suffix = (cleaned + 'DULZARA2026').slice(0, 8);
  return `DUL-${suffix}`;
}

/**
 * Validates and normalizes an optional Dulzara Besties referral code.
 */
export function normalizeReferralCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidReferralCode(code: string): boolean {
  if (!code) return true;
  return SCHEMA_LIMITS.REFERRAL_CODE_REGEX.test(code);
}

/**
 * Validates HTTP(S) URLs strictly to prevent javascript: or data: injection.
 */
export function isSafeHttpUrl(url: string): boolean {
  if (!url.trim()) return true;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function buildWhatsappContactUrl(
  whatsappNumber: string,
  message: string
): string {
  const digits = (whatsappNumber || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export interface RegistrationValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  normalizedWhatsapp: string;
  normalizedReferralCode: string;
}

export function validateRegistrationInput(input: {
  displayName: string;
  email: string;
  whatsapp: string;
  password?: string;
  requirePassword?: boolean;
  referredByCode?: string;
  acceptedTerms: boolean;
}): RegistrationValidationResult {
  const errors: Record<string, string> = {};
  const name = input.displayName.trim();
  const email = input.email.trim().toLowerCase();
  const normalizedWhatsapp = normalizeColombianWhatsapp(input.whatsapp);
  const normalizedReferralCode = normalizeReferralCode(
    input.referredByCode ?? ''
  );

  if (
    name.length < SCHEMA_LIMITS.DISPLAY_NAME_MIN ||
    name.length > SCHEMA_LIMITS.DISPLAY_NAME_MAX
  ) {
    errors.displayName =
      'Ingresa tu nombre completo (entre 2 y 100 caracteres).';
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > SCHEMA_LIMITS.EMAIL_MAX) {
    errors.email = 'Ingresa un correo electrónico válido.';
  }

  if (!isValidWhatsapp(normalizedWhatsapp)) {
    errors.whatsapp =
      'Ingresa un número de WhatsApp válido (ej. 3001234567 o +573001234567).';
  }

  if (input.requirePassword) {
    const pwd = input.password ?? '';
    if (pwd.length < 8) {
      errors.password = 'La contraseña debe tener al menos 8 caracteres.';
    }
  }

  if (normalizedReferralCode && !isValidReferralCode(normalizedReferralCode)) {
    errors.referredByCode =
      'El código de referido debe tener el formato BESTIE-XXXXX.';
  }

  if (!input.acceptedTerms) {
    errors.acceptedTerms =
      'Debes aceptar los términos del programa y la política de tratamiento de datos para continuar.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalizedWhatsapp,
    normalizedReferralCode,
  };
}

export function getTierLabel(tierId: TierId): string {
  switch (tierId) {
    case 'vip':
      return 'Dulzara VIP';
    case 'glow':
      return 'Dulzara Glow';
    default:
      return 'Dulzara Sweet';
  }
}

export function safeBoundedInt(
  value: unknown,
  fallback: number,
  min: number,
  max?: number
): number {
  const num = Number(value);
  const base = Number.isFinite(num) ? Math.trunc(num) : Math.trunc(fallback);
  const clampedMin = Math.max(min, base);
  return max !== undefined ? Math.min(max, clampedMin) : clampedMin;
}

export function safeBoundedNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number
): number {
  const num = Number(value);
  const base = Number.isFinite(num) ? num : fallback;
  return Number(Math.min(max, Math.max(min, base)).toFixed(2));
}

/**
 * Pure serializer producing the exact ProgramSettings Firestore payload (without
 * the serverTimestamp() updatedAt sentinel), guaranteed to satisfy every key,
 * type, and range assertion in firestore.rules `isValidProgramSettings`.
 */
export function buildProgramSettingsWritePayload(
  candidate: ProgramSettings,
  actorEmail: string
): Record<string, unknown> {
  const normalizedCandidate = normalizeProgramSettings({
    ...candidate,
    multiBestiesConfigVersion: 2,
  });

  const cleanBrand = (normalizedCandidate.brandName || DEFAULT_PROGRAM_SETTINGS.brandName)
    .trim()
    .slice(0, 80);
  const cleanStoreUrl = (normalizedCandidate.storeUrl || DEFAULT_PROGRAM_SETTINGS.storeUrl)
    .trim()
    .slice(0, SCHEMA_LIMITS.STORE_URL_MAX);
  const cleanWhatsapp = (normalizedCandidate.whatsappNumber || DEFAULT_PROGRAM_SETTINGS.whatsappNumber)
    .trim()
    .slice(0, 24);
  const cleanUpdatedBy = (actorEmail || 'admin@dulzara.co').trim().slice(0, 180) || 'admin@dulzara.co';

  const rawTiers =
    Array.isArray(normalizedCandidate.tiersConfig) && normalizedCandidate.tiersConfig.length >= 2
      ? normalizedCandidate.tiersConfig
      : DEFAULT_TIERS;

  const sanitizedTiers = rawTiers.slice(0, 5).map((t, index) => ({
    tierId: t.tierId,
    name: (t.name || `Nivel ${index + 1}`).trim().slice(0, 48),
    minSpend12mCop: safeBoundedInt(t.minSpend12mCop, 0, 0),
    pointsMultiplier: safeBoundedNumber(t.pointsMultiplier ?? 1, 1, 0.5, 5),
    benefits: (t.benefits ?? []).slice(0, 8).map((b) => String(b).trim().slice(0, 160)),
    active: t.active !== false,
    sortOrder: safeBoundedInt(t.sortOrder, index + 1, 0),
    ...(t.maintenanceNote ? { maintenanceNote: t.maintenanceNote.trim().slice(0, 160) } : {}),
  }));

  const capPerMember = safeBoundedInt(
    normalizedCandidate.bestiesMonthlyPointsCapPerMember ?? normalizedCandidate.bestiesMonthlyPointsCap ?? 0,
    0,
    0,
    100000
  );

  return {
    version: safeBoundedInt(normalizedCandidate.version, 1, 1),
    brandName: cleanBrand.length >= 2 ? cleanBrand : DEFAULT_PROGRAM_SETTINGS.brandName,
    logoUrl: (normalizedCandidate.logoUrl ?? '').trim().slice(0, SCHEMA_LIMITS.LOGO_URL_MAX),
    storeUrl: cleanStoreUrl.length >= 8 ? cleanStoreUrl : DEFAULT_PROGRAM_SETTINGS.storeUrl,
    whatsappNumber:
      cleanWhatsapp.length >= 10 ? cleanWhatsapp : DEFAULT_PROGRAM_SETTINGS.whatsappNumber,

    // 1. DulziPoints
    copPerPoint: safeBoundedInt(normalizedCandidate.copPerPoint, DEFAULT_PROGRAM_SETTINGS.copPerPoint, 100),
    pointsPerEarnUnit: safeBoundedInt(normalizedCandidate.pointsPerEarnUnit ?? 1, 1, 1, 100),
    copValuePerPoint: safeBoundedInt(
      normalizedCandidate.copValuePerPoint,
      DEFAULT_PROGRAM_SETTINGS.copValuePerPoint,
      1
    ),
    welcomeBonusPoints: safeBoundedInt(
      normalizedCandidate.welcomeBonusPoints,
      DEFAULT_PROGRAM_SETTINGS.welcomeBonusPoints,
      0
    ),
    pointsExpirationDays: safeBoundedInt(
      normalizedCandidate.pointsExpirationDays,
      DEFAULT_PROGRAM_SETTINGS.pointsExpirationDays,
      30,
      730
    ),
    pointsRoundingMode:
      normalizedCandidate.pointsRoundingMode === 'round' ||
      normalizedCandidate.pointsRoundingMode === 'ceil'
        ? normalizedCandidate.pointsRoundingMode
        : 'floor',
    pointsGlobalMultiplier: safeBoundedNumber(
      normalizedCandidate.pointsGlobalMultiplier ?? 1,
      1,
      0.25,
      10
    ),
    minEarnOrderCop: safeBoundedInt(
      normalizedCandidate.minEarnOrderCop ?? normalizedCandidate.copPerPoint,
      DEFAULT_PROGRAM_SETTINGS.copPerPoint,
      0
    ),

    // 2. Canjes
    minRedeemPoints: safeBoundedInt(
      normalizedCandidate.minRedeemPoints,
      DEFAULT_PROGRAM_SETTINGS.minRedeemPoints,
      1
    ),
    minRedeemOrderCop: safeBoundedInt(
      normalizedCandidate.minRedeemOrderCop,
      DEFAULT_PROGRAM_SETTINGS.minRedeemOrderCop,
      0
    ),
    maxRedeemDiscountPercent: safeBoundedInt(
      normalizedCandidate.maxRedeemDiscountPercent,
      DEFAULT_PROGRAM_SETTINGS.maxRedeemDiscountPercent,
      1,
      50
    ),
    redemptionExpiryHours: safeBoundedInt(
      normalizedCandidate.redemptionExpiryHours ?? 48,
      48,
      1,
      720
    ),
    redemptionCompatibleWithPromos: normalizedCandidate.redemptionCompatibleWithPromos !== false,
    maxRedemptionsPerMonth: safeBoundedInt(
      normalizedCandidate.maxRedemptionsPerMonth ?? 0,
      0,
      0,
      100
    ),

    // 3. Dulzara Besties (Multi-Besties)
    bestiesRecurringEnabled: normalizedCandidate.bestiesRecurringEnabled !== false,
    bestiesCopPerPoint: safeBoundedInt(
      normalizedCandidate.bestiesCopPerPoint ?? 2000,
      2000,
      100,
      1000000
    ),
    bestiesPointsPerUnit: safeBoundedInt(
      normalizedCandidate.bestiesPointsPerUnit ?? 1,
      1,
      1,
      100
    ),
    bestiesMonthlyPointsCap: capPerMember,
    bestiesMonthlyPointsCapPerMember: capPerMember,
    bestiesMonthlyPointsCapPerConnection: safeBoundedInt(
      normalizedCandidate.bestiesMonthlyPointsCapPerConnection ?? 0,
      0,
      0,
      100000
    ),
    bestiesMaxActiveConnections: safeBoundedInt(
      normalizedCandidate.bestiesMaxActiveConnections ?? 0,
      0,
      0,
      500
    ),
    bestiesMaxOrderRewardPercent: safeBoundedNumber(
      normalizedCandidate.bestiesMaxOrderRewardPercent ?? 6,
      6,
      0,
      35
    ),
    bestiesMaxOrderRewardCop: safeBoundedInt(
      normalizedCandidate.bestiesMaxOrderRewardCop ?? 0,
      0,
      0
    ),
    bestiesChangeCooldownDays: safeBoundedInt(
      normalizedCandidate.bestiesChangeCooldownDays ?? 30,
      30,
      0,
      365
    ),
    bestiesMinOrderCop: safeBoundedInt(normalizedCandidate.bestiesMinOrderCop ?? 0, 0, 0),
    bestiesCompatibleWithPromos: normalizedCandidate.bestiesCompatibleWithPromos !== false,
    bestiesCompatibleWithReferrals: Boolean(normalizedCandidate.bestiesCompatibleWithReferrals),
    bestiesMonthlyBudgetCop: safeBoundedInt(
      normalizedCandidate.bestiesMonthlyBudgetCop ?? 500000,
      500000,
      0
    ),
    bestiesEligibilityNote: (
      normalizedCandidate.bestiesEligibilityNote ??
      DEFAULT_PROGRAM_SETTINGS.bestiesEligibilityNote ??
      ''
    )
      .trim()
      .slice(0, 240),
    multiBestiesConfigVersion: 2,
    bestiesTierBonusesEnabled: Boolean(normalizedCandidate.bestiesTierBonusesEnabled),
    bestiesTierBonuses: (normalizedCandidate.bestiesTierBonuses ?? []).slice(0, 8).map((row) => ({
      minBesties: safeBoundedInt(row.minBesties, 1, 1, 500),
      multiplier: safeBoundedNumber(row.multiplier, 1, 1, 5),
      bonusPoints: safeBoundedInt(row.bonusPoints ?? 0, 0, 0, 500),
      ...(row.label ? { label: String(row.label).trim().slice(0, 48) } : {}),
    })),

    // 4. Referidos
    referralReferrerPoints: safeBoundedInt(
      normalizedCandidate.referralReferrerPoints,
      DEFAULT_PROGRAM_SETTINGS.referralReferrerPoints,
      0
    ),
    referralNewCustomerDiscountCop: safeBoundedInt(
      normalizedCandidate.referralNewCustomerDiscountCop,
      DEFAULT_PROGRAM_SETTINGS.referralNewCustomerDiscountCop,
      0
    ),
    referralNewCustomerBenefitMode:
      normalizedCandidate.referralNewCustomerBenefitMode === 'next_purchase_reward'
        ? 'next_purchase_reward'
        : 'pre_payment_discount',
    referralMinOrderCop: safeBoundedInt(
      normalizedCandidate.referralMinOrderCop,
      DEFAULT_PROGRAM_SETTINGS.referralMinOrderCop,
      0
    ),
    referralMonthlyCap: safeBoundedInt(
      normalizedCandidate.referralMonthlyCap,
      DEFAULT_PROGRAM_SETTINGS.referralMonthlyCap,
      0,
      100
    ),
    referralFirstPurchaseOnly: normalizedCandidate.referralFirstPurchaseOnly !== false,
    referralBenefitExpiryDays: safeBoundedInt(
      normalizedCandidate.referralBenefitExpiryDays ?? 90,
      90,
      1,
      730
    ),

    // 5. Niveles
    tiersEnabled: Boolean(normalizedCandidate.tiersEnabled),
    tierEvaluationMonths: safeBoundedInt(
      normalizedCandidate.tierEvaluationMonths ?? 12,
      12,
      1,
      36
    ),
    tiersConfig: sanitizedTiers,

    // 6. Campañas y rentabilidad
    campaignActive: Boolean(normalizedCandidate.campaignActive),
    campaignName: (normalizedCandidate.campaignName ?? '').trim().slice(0, 100),
    campaignBonusPoints: safeBoundedInt(
      normalizedCandidate.campaignBonusPoints ?? 0,
      0,
      0,
      10000
    ),
    campaignMultiplier: safeBoundedNumber(
      normalizedCandidate.campaignMultiplier ?? 1,
      1,
      1,
      10
    ),
    campaignStartsAt: (normalizedCandidate.campaignStartsAt ?? '').trim().slice(0, 32),
    campaignEndsAt: (normalizedCandidate.campaignEndsAt ?? '').trim().slice(0, 32),
    campaignBudgetCop: safeBoundedInt(normalizedCandidate.campaignBudgetCop ?? 0, 0, 0),
    campaignDiscountPercent: safeBoundedNumber(
      normalizedCandidate.campaignDiscountPercent ?? 0,
      0,
      0,
      50
    ),
    minProfitMarginPercent: safeBoundedNumber(
      normalizedCandidate.minProfitMarginPercent ?? 25,
      25,
      0,
      90
    ),
    termsVersion: (normalizedCandidate.termsVersion || LEGAL_DOC_VERSION).trim().slice(0, 32),
    requireTermsReacceptance: Boolean(normalizedCandidate.requireTermsReacceptance),

    // 7. Comunicaciones
    emailSenderName: (
      normalizedCandidate.emailSenderName ||
      DEFAULT_PROGRAM_SETTINGS.emailSenderName ||
      'Dulzara Rewards'
    )
      .trim()
      .slice(0, 80),
    emailReplyTo: (
      normalizedCandidate.emailReplyTo ||
      normalizedCandidate.commercialEmail ||
      ''
    )
      .trim()
      .slice(0, 180),
    emailFooterNote: (normalizedCandidate.emailFooterNote ?? '').trim().slice(0, 240),
    defaultAnnouncementOnSettingsSave: Boolean(
      normalizedCandidate.defaultAnnouncementOnSettingsSave
    ),

    // 8. Datos del negocio, canales y textos legales/bienvenida
    storeName: (
      normalizedCandidate.storeName ||
      DEFAULT_PROGRAM_SETTINGS.storeName ||
      'Dulzara Store'
    )
      .trim()
      .slice(0, 80),
    legalEntityName: (
      normalizedCandidate.legalEntityName ||
      DEFAULT_PROGRAM_SETTINGS.legalEntityName ||
      'Dulzara'
    )
      .trim()
      .slice(0, 100),
    businessCity: (
      normalizedCandidate.businessCity ||
      DEFAULT_PROGRAM_SETTINGS.businessCity ||
      'Colombia'
    )
      .trim()
      .slice(0, 100),
    faviconUrl: (normalizedCandidate.faviconUrl ?? '').trim().slice(0, 500),
    storeLinkEnabled: normalizedCandidate.storeLinkEnabled !== false,
    whatsappEnabled: normalizedCandidate.whatsappEnabled !== false,
    supportEmail: (normalizedCandidate.supportEmail ?? '').trim().slice(0, 180),
    supportEmailEnabled: Boolean(normalizedCandidate.supportEmailEnabled),
    commercialEmail: (
      normalizedCandidate.commercialEmail ||
      normalizedCandidate.emailReplyTo ||
      ''
    )
      .trim()
      .slice(0, 180),
    instagramUrl: (normalizedCandidate.instagramUrl ?? '').trim().slice(0, 240),
    instagramEnabled: Boolean(normalizedCandidate.instagramEnabled),
    tiktokUrl: (normalizedCandidate.tiktokUrl ?? '').trim().slice(0, 240),
    tiktokEnabled: Boolean(normalizedCandidate.tiktokEnabled),
    facebookUrl: (normalizedCandidate.facebookUrl ?? '').trim().slice(0, 240),
    facebookEnabled: Boolean(normalizedCandidate.facebookEnabled),
    businessHours: isLegacyUnconfiguredScheduleText(normalizedCandidate.businessHours)
      ? ''
      : (normalizedCandidate.businessHours ?? '').trim().slice(0, 180),
    businessHoursEnabled: Boolean(normalizedCandidate.businessHoursEnabled),
    businessHours24h: Boolean(normalizedCandidate.businessHours24h),
    businessHoursDaily: sanitizeBusinessHoursDaily(normalizedCandidate.businessHoursDaily),
    businessHours24hMessage: (normalizedCandidate.businessHours24hMessage ?? '')
      .trim()
      .slice(0, 180),
    availabilityMessage: (normalizedCandidate.availabilityMessage ?? '')
      .trim()
      .slice(0, 260),
    platformAlwaysAvailableMessage: (normalizedCandidate.platformAlwaysAvailableMessage ?? '')
      .trim()
      .slice(0, 260),
    supportInfoText: (normalizedCandidate.supportInfoText ?? '').trim().slice(0, 320),
    whatsappDefaultInquiryMessage: (normalizedCandidate.whatsappDefaultInquiryMessage ?? '')
      .trim()
      .slice(0, 360),
    whatsappDefaultMemberHelpMessage: (normalizedCandidate.whatsappDefaultMemberHelpMessage ?? '')
      .trim()
      .slice(0, 360),
    whatsappDefaultMemberIdMessage: (normalizedCandidate.whatsappDefaultMemberIdMessage ?? '')
      .trim()
      .slice(0, 360),
    whatsappDefaultRedemptionMessage: (normalizedCandidate.whatsappDefaultRedemptionMessage ?? '')
      .trim()
      .slice(0, 360),
    welcomeTitle: (normalizedCandidate.welcomeTitle ?? '').trim().slice(0, 100),
    welcomeSubtitle: (normalizedCandidate.welcomeSubtitle ?? '').trim().slice(0, 260),
    termsCustomFooter: (normalizedCandidate.termsCustomFooter ?? '').trim().slice(0, 1200),
    privacyCustomPolicyNote: (normalizedCandidate.privacyCustomPolicyNote ?? '')
      .trim()
      .slice(0, 1200),

    // 9. Apariencia y textos dinámicos
    heroHeadline: (normalizedCandidate.heroHeadline ?? '').trim().slice(0, 140),
    heroSubheadline: (normalizedCandidate.heroSubheadline ?? '').trim().slice(0, 260),
    bestiesHeadline: (normalizedCandidate.bestiesHeadline ?? '').trim().slice(0, 140),
    publicAnnouncementText: (normalizedCandidate.publicAnnouncementText ?? '').trim().slice(0, 220),
    publicAnnouncementActive: Boolean(normalizedCandidate.publicAnnouncementActive),

    // Toggles, capacidad y operación
    operationalMode:
      normalizedCandidate.operationalMode === 'optimized' ||
      normalizedCandidate.operationalMode === 'high_capacity' ||
      normalizedCandidate.operationalMode === 'emergency'
        ? normalizedCandidate.operationalMode
        : 'normal',
    capacityAlertTrackingPct: safeBoundedInt(
      normalizedCandidate.capacityAlertTrackingPct ?? 60,
      60,
      20,
      95
    ),
    capacityAlertWarningPct: safeBoundedInt(
      normalizedCandidate.capacityAlertWarningPct ?? 80,
      80,
      30,
      98
    ),
    capacityAlertRiskPct: safeBoundedInt(
      normalizedCandidate.capacityAlertRiskPct ?? 90,
      90,
      40,
      99
    ),
    capacityAlertCriticalPct: safeBoundedInt(
      normalizedCandidate.capacityAlertCriticalPct ?? 95,
      95,
      50,
      100
    ),
    pointsModuleEnabled: Boolean(normalizedCandidate.pointsModuleEnabled),
    referralsModuleEnabled: Boolean(normalizedCandidate.referralsModuleEnabled),
    maintenanceMode: Boolean(normalizedCandidate.maintenanceMode),
    pauseRegistrations: Boolean(normalizedCandidate.pauseRegistrations),
    pausePointCredits: Boolean(normalizedCandidate.pausePointCredits),
    pauseRedemptions: Boolean(normalizedCandidate.pauseRedemptions),
    pauseBestiesLinks: Boolean(normalizedCandidate.pauseBestiesLinks),
    pauseReferrals: Boolean(normalizedCandidate.pauseReferrals),
    pauseCampaigns: Boolean(normalizedCandidate.pauseCampaigns),
    highAdjustmentThresholdPoints: safeBoundedInt(
      normalizedCandidate.highAdjustmentThresholdPoints ?? 200,
      200,
      50,
      50000
    ),
    redemptionReversalPolicy:
      normalizedCandidate.redemptionReversalPolicy === 'clamp_only'
        ? 'clamp_only'
        : 'clamp_and_track_debt',

    updatedBy: cleanUpdatedBy,
  };
}

