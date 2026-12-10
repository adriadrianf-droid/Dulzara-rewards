import {
  AdminMemberBundle,
  AdminRole,
  BestieConnectionRecord,
  BestieRequestRecord,
  LoyaltyAccount,
  OrderRecord,
  ProgramSettings,
  RedemptionRecord,
  ReferralRecord,
} from '../types/loyalty';
import { calculatePointsCopValue, DEFAULT_PROGRAM_SETTINGS, formatCop } from './loyaltyRules';
import {
  isSafeHttpOrAssetUrl,
  validateInternationalWhatsapp,
} from './businessProfile';
import { toMillis } from './operationsEngine';

// ============================================================================
// 1. 4-Role RBAC Matrix (Propietario / Administrador / Operador / Consulta)
// ============================================================================

export type AdminCapability =
  | 'view_dashboard'
  | 'search_universal'
  | 'credit_purchase'
  | 'direct_redeem'
  | 'adjust_points'
  | 'validate_redemption'
  | 'manage_referrals'
  | 'manage_besties'
  | 'reverse_or_correct_order'
  | 'manage_notes_and_tasks'
  | 'contact_crm'
  | 'send_communications'
  | 'edit_program_settings'
  | 'manage_admins'
  | 'toggle_emergency'
  | 'export_data'
  | 'export_security_report';

const ROLE_CAPABILITIES: Record<AdminRole, ReadonlySet<AdminCapability>> = {
  super_admin: new Set<AdminCapability>([
    'view_dashboard',
    'search_universal',
    'credit_purchase',
    'direct_redeem',
    'adjust_points',
    'validate_redemption',
    'manage_referrals',
    'manage_besties',
    'reverse_or_correct_order',
    'manage_notes_and_tasks',
    'contact_crm',
    'send_communications',
    'edit_program_settings',
    'manage_admins',
    'toggle_emergency',
    'export_data',
    'export_security_report',
  ]),
  admin: new Set<AdminCapability>([
    'view_dashboard',
    'search_universal',
    'credit_purchase',
    'direct_redeem',
    'adjust_points',
    'validate_redemption',
    'manage_referrals',
    'manage_besties',
    'reverse_or_correct_order',
    'manage_notes_and_tasks',
    'contact_crm',
    'send_communications',
    'edit_program_settings',
    'export_data',
  ]),
  operator: new Set<AdminCapability>([
    'view_dashboard',
    'search_universal',
    'credit_purchase',
    'direct_redeem',
    'validate_redemption',
    'manage_referrals',
    'manage_notes_and_tasks',
    'contact_crm',
  ]),
  viewer: new Set<AdminCapability>([
    'view_dashboard',
    'search_universal',
  ]),
};

export function hasAdminCapability(
  role: AdminRole | null | undefined,
  capability: AdminCapability
): boolean {
  if (!role) return false;
  return ROLE_CAPABILITIES[role]?.has(capability) ?? false;
}

export function getAdminRoleLabel(role: AdminRole | null | undefined): string {
  switch (role) {
    case 'super_admin':
      return 'Propietario';
    case 'admin':
      return 'Administrador';
    case 'operator':
      return 'Operador comercial';
    case 'viewer':
      return 'Consulta';
    default:
      return 'Sin permisos';
  }
}

// ============================================================================
// 2. Strict Schema, Prototype Pollution, NoSQL Operator & XSS Sanitization
// ============================================================================

const FORBIDDEN_OBJECT_KEYS = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

/**
 * Recursively detects prototype pollution keys or NoSQL operator keys ($gt, $ne, $where, etc.).
 */
export function hasUnsafeObjectKeys(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeObjectKeys(item, depth + 1));
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key) || key.startsWith('$') || key.includes('.')) {
      return true;
    }
    if (hasUnsafeObjectKeys(obj[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

/**
 * Validates that a plain object contains ONLY allowlisted keys and no prototype/NoSQL injection keys.
 */
export function validateStrictObjectKeys(
  payload: unknown,
  allowedKeys: ReadonlySet<string>
): { valid: boolean; unknownKeys: string[]; unsafeKeys: boolean } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, unknownKeys: [], unsafeKeys: false };
  }
  const unsafeKeys = hasUnsafeObjectKeys(payload);
  const unknownKeys = Object.keys(payload as Record<string, unknown>).filter(
    (k) => !allowedKeys.has(k)
  );
  return {
    valid: !unsafeKeys && unknownKeys.length === 0,
    unknownKeys,
    unsafeKeys,
  };
}

/**
 * Sanitizes plain text input by stripping control characters and trimming to strict max length.
 * React text nodes escape HTML automatically; this prevents control chars & script payloads in stored data.
 */
export function sanitizePlainText(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<\s*\/?\s*script[^>]*>/gi, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Checks whether a string contains suspicious XSS/HTML injection patterns for strict rejection on codes/IDs.
 */
export function containsScriptOrHtmlInjection(value: string): boolean {
  return /<\s*script|javascript:|on\w+\s*=|<\s*iframe|<\s*svg|<\s*img/i.test(value);
}

/**
 * Neutralizes CSV formula injection (Excel/Sheets DDE/formula execution via =, +, -, @, tab, CR).
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ''
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value);
  const cleaned = raw.replace(/\r?\n/g, ' ').trim();
  const neutralized = /^[=+\-@\t\r]/.test(cleaned) ? `'${cleaned}` : cleaned;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildSafeCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(','));
  // UTF-8 BOM for clean Spanish characters in Excel
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}`;
}

// ============================================================================
// 3. Emergency / Maintenance Enforcement Helper
// ============================================================================

export type ProtectedOperation =
  | 'registration'
  | 'credit_purchase'
  | 'redemption'
  | 'besties_link'
  | 'referral'
  | 'campaign';

export function checkOperationAllowedByEmergencyControls(
  settings: Partial<ProgramSettings> | null | undefined,
  operation: ProtectedOperation
): { allowed: boolean; reason?: string } {
  const s = settings ?? DEFAULT_PROGRAM_SETTINGS;
  if (s.maintenanceMode) {
    return {
      allowed: false,
      reason:
        'Dulzara Rewards está temporalmente en modo mantenimiento. Tus puntos y recompensas están seguros; intenta más tarde.',
    };
  }
  switch (operation) {
    case 'registration':
      if (s.pauseRegistrations) {
        return { allowed: false, reason: 'Los nuevos registros están pausados temporalmente.' };
      }
      break;
    case 'credit_purchase':
      if (s.pausePointCredits || s.pointsModuleEnabled === false) {
        return { allowed: false, reason: 'La acreditación de puntos está pausada temporalmente.' };
      }
      break;
    case 'redemption':
      if (s.pauseRedemptions || s.pointsModuleEnabled === false) {
        return { allowed: false, reason: 'Los canjes de puntos están pausados temporalmente.' };
      }
      break;
    case 'besties_link':
      if (s.pauseBestiesLinks || s.bestiesRecurringEnabled === false) {
        return { allowed: false, reason: 'Las nuevas vinculaciones Bestie están pausadas temporalmente.' };
      }
      break;
    case 'referral':
      if (s.pauseReferrals || s.referralsModuleEnabled === false) {
        return { allowed: false, reason: 'El programa de referidos está pausado temporalmente.' };
      }
      break;
    case 'campaign':
      if (s.pauseCampaigns || s.operationalMode === 'high_capacity' || s.operationalMode === 'emergency') {
        return {
          allowed: false,
          reason:
            s.operationalMode === 'emergency' || s.operationalMode === 'high_capacity'
              ? 'Las campañas comerciales están pospuestas temporalmente mientras la plataforma opera en modo de protección de capacidad.'
              : 'Las campañas promocionales están pausadas temporalmente.',
        };
      }
      break;
  }
  return { allowed: true };
}

// ============================================================================
// 4. Dynamic Manual Points Editor Planner (Reserved-Points Safe + Threshold)
// ============================================================================

export type ManualAdjustmentCategory =
  | 'bonus'
  | 'compensation'
  | 'admin_adjustment'
  | 'audited_reversal';

export interface ManualAdjustmentReasonPreset {
  id: string;
  label: string;
  defaultDirection: 'add' | 'subtract';
  category: ManualAdjustmentCategory;
  description: string;
}

export const MANUAL_ADJUSTMENT_REASON_PRESETS: readonly ManualAdjustmentReasonPreset[] = [
  {
    id: 'error_correction',
    label: 'Corrección de errores',
    defaultDirection: 'add',
    category: 'admin_adjustment',
    description: 'Corregir un saldo mal calculado o duplicado previamente.',
  },
  {
    id: 'special_bonus',
    label: 'Bonificación especial',
    defaultDirection: 'add',
    category: 'bonus',
    description: 'Cortesía o regalo puntual para fidelizar a la clienta.',
  },
  {
    id: 'customer_compensation',
    label: 'Compensación a una clienta',
    defaultDirection: 'add',
    category: 'compensation',
    description: 'Compensación por demora, incidencia o experiencia en el servicio.',
  },
  {
    id: 'promo_prize',
    label: 'Premio promocional',
    defaultDirection: 'add',
    category: 'bonus',
    description: 'Premio por sorteo, dinámica de redes o campaña especial.',
  },
  {
    id: 'return_adjustment',
    label: 'Devolución',
    defaultDirection: 'subtract',
    category: 'audited_reversal',
    description: 'Descuento manual por devolución fuera de factura automática.',
  },
  {
    id: 'cancellation_adjustment',
    label: 'Cancelación',
    defaultDirection: 'subtract',
    category: 'audited_reversal',
    description: 'Descuento manual por pedido o beneficio cancelado.',
  },
  {
    id: 'custom_other',
    label: 'Otro motivo personalizado',
    defaultDirection: 'add',
    category: 'admin_adjustment',
    description: 'Especifica un motivo extraordinario detallado para auditoría.',
  },
] as const;

export interface ManualPointsAdjustmentPlan {
  valid: boolean;
  error?: string;
  pointsDelta: number;
  previousAvailablePoints: number;
  newAvailablePoints: number;
  reservedPointsProtected: number;
  copImpact: number;
  requiresReinforcedConfirmation: boolean;
  thresholdPoints: number;
  sanitizedReason: string;
}

export function computeManualPointsAdjustmentPlan(params: {
  account: Pick<LoyaltyAccount, 'availablePoints' | 'reservedPoints' | 'lifetimePointsEarned'>;
  pointsDelta: number;
  reason: string;
  settings?: ProgramSettings;
}): ManualPointsAdjustmentPlan {
  const settings = params.settings ?? DEFAULT_PROGRAM_SETTINGS;
  const threshold = Math.max(50, Math.trunc(settings.highAdjustmentThresholdPoints ?? 200));
  const delta = Math.trunc(Number.isFinite(params.pointsDelta) ? params.pointsDelta : 0);
  const sanitizedReason = sanitizePlainText(params.reason, 280);
  const prevAvailable = Math.max(0, Math.trunc(params.account.availablePoints));
  const reserved = Math.max(0, Math.trunc(params.account.reservedPoints));

  const fail = (error: string): ManualPointsAdjustmentPlan => ({
    valid: false,
    error,
    pointsDelta: delta,
    previousAvailablePoints: prevAvailable,
    newAvailablePoints: prevAvailable,
    reservedPointsProtected: reserved,
    copImpact: 0,
    requiresReinforcedConfirmation: false,
    thresholdPoints: threshold,
    sanitizedReason,
  });

  if (delta === 0) {
    return fail('Ingresa una cantidad entera distinta de cero.');
  }
  if (Math.abs(delta) > 50000) {
    return fail('El ajuste excede el límite máximo permitido por operación (50.000 puntos).');
  }
  if (containsScriptOrHtmlInjection(params.reason)) {
    return fail('El motivo contiene caracteres o etiquetas no permitidas.');
  }
  if (sanitizedReason.length < 6) {
    return fail('El motivo es obligatorio (mínimo 6 caracteres claros para auditoría).');
  }

  // Strictly protect reserved points: discounts can only draw from availablePoints, never reservedPoints
  if (delta < 0 && prevAvailable + delta < 0) {
    const reservedHint =
      reserved > 0
        ? ` (${reserved} puntos adicionales están reservados para un canje activo y están protegidos).`
        : '.';
    return fail(
      `No puedes descontar ${Math.abs(delta)} puntos porque la clienta solo tiene ${prevAvailable} puntos disponibles${reservedHint}`
    );
  }

  const newAvailablePoints = prevAvailable + delta;
  const copImpact = calculatePointsCopValue(Math.abs(delta), settings.copValuePerPoint);
  const requiresReinforcedConfirmation = Math.abs(delta) >= threshold;

  return {
    valid: true,
    pointsDelta: delta,
    previousAvailablePoints: prevAvailable,
    newAvailablePoints,
    reservedPointsProtected: reserved,
    copImpact,
    requiresReinforcedConfirmation,
    thresholdPoints: threshold,
    sanitizedReason,
  };
}

// ============================================================================
// 5. Order Amount Correction Preview Plan (Audit-Preserving)
// ============================================================================

export interface OrderAmountCorrectionPlan {
  valid: boolean;
  error?: string;
  previousSubtotalCop: number;
  newSubtotalCop: number;
  subtotalDiffCop: number;
  previousOrdinaryPoints: number;
  newOrdinaryPoints: number;
  ordinaryPointsDelta: number;
  actualBuyerDelta: number;
  buyerShortfallPoints: number;
  previousBestiePoints: number;
  newBestiePoints: number;
  bestiePointsDelta: number;
  actualBestieDelta: number;
  bestieShortfallPoints: number;
  copImpactDiff: number;
}

export function computeOrderAmountCorrectionPlan(params: {
  order: Pick<
    OrderRecord,
    | 'eligibleSubtotalCop'
    | 'pointsCalculated'
    | 'paymentStatus'
    | 'bestieRecipientUserId'
    | 'bestiePointsCalculated'
  >;
  newEligibleSubtotalCop: number;
  buyerAvailablePoints: number;
  bestieAvailablePoints?: number;
  settings?: ProgramSettings;
}): OrderAmountCorrectionPlan {
  const settings = params.settings ?? DEFAULT_PROGRAM_SETTINGS;
  const prevSub = Math.max(0, Math.trunc(params.order.eligibleSubtotalCop));
  const nextSub = Math.max(0, Math.trunc(params.newEligibleSubtotalCop));
  const prevOrd = Math.max(0, Math.trunc(params.order.pointsCalculated));
  const prevBestie = Math.max(0, Math.trunc(params.order.bestiePointsCalculated ?? 0));

  const fail = (error: string): OrderAmountCorrectionPlan => ({
    valid: false,
    error,
    previousSubtotalCop: prevSub,
    newSubtotalCop: nextSub,
    subtotalDiffCop: 0,
    previousOrdinaryPoints: prevOrd,
    newOrdinaryPoints: prevOrd,
    ordinaryPointsDelta: 0,
    actualBuyerDelta: 0,
    buyerShortfallPoints: 0,
    previousBestiePoints: prevBestie,
    newBestiePoints: prevBestie,
    bestiePointsDelta: 0,
    actualBestieDelta: 0,
    bestieShortfallPoints: 0,
    copImpactDiff: 0,
  });

  if (params.order.paymentStatus !== 'paid') {
    return fail('Solo se pueden corregir facturas en estado pagado.');
  }
  const minFloor = Math.max(100, Math.trunc(settings.minEarnOrderCop ?? settings.copPerPoint ?? 1000));
  if (nextSub < minFloor) {
    return fail(`El nuevo importe elegible debe ser al menos ${formatCop(minFloor, true)} (usa anulación si es $0).`);
  }
  if (nextSub === prevSub) {
    return fail('El nuevo importe es igual al actual.');
  }

  const newOrd = Math.floor(nextSub / Math.max(1, settings.copPerPoint));
  const ordDelta = newOrd - prevOrd;
  let actualBuyerDelta = ordDelta;
  let buyerShortfallPoints = 0;
  if (ordDelta < 0 && params.buyerAvailablePoints + ordDelta < 0) {
    actualBuyerDelta = -Math.max(0, params.buyerAvailablePoints);
    buyerShortfallPoints = Math.abs(ordDelta) - Math.abs(actualBuyerDelta);
  }

  const hasBestie = Boolean(params.order.bestieRecipientUserId && prevBestie > 0);
  const rawNewBestie = Math.floor(nextSub / Math.max(100, settings.bestiesCopPerPoint ?? 2000));
  const bestieCap = Math.max(
    0,
    Math.trunc(settings.bestiesMonthlyPointsCapPerMember ?? settings.bestiesMonthlyPointsCap ?? 0)
  );
  const newBestie = hasBestie
    ? bestieCap > 0
      ? Math.min(bestieCap, rawNewBestie)
      : rawNewBestie
    : 0;
  const bestieDelta = hasBestie ? newBestie - prevBestie : 0;
  let actualBestieDelta = bestieDelta;
  let bestieShortfallPoints = 0;
  const bestieAvail = Math.max(0, params.bestieAvailablePoints ?? 0);
  if (bestieDelta < 0 && bestieAvail + bestieDelta < 0) {
    actualBestieDelta = -bestieAvail;
    bestieShortfallPoints = Math.abs(bestieDelta) - Math.abs(actualBestieDelta);
  }

  const copImpactDiff = calculatePointsCopValue(
    ordDelta + bestieDelta,
    settings.copValuePerPoint
  );

  return {
    valid: true,
    previousSubtotalCop: prevSub,
    newSubtotalCop: nextSub,
    subtotalDiffCop: nextSub - prevSub,
    previousOrdinaryPoints: prevOrd,
    newOrdinaryPoints: newOrd,
    ordinaryPointsDelta: ordDelta,
    actualBuyerDelta,
    buyerShortfallPoints,
    previousBestiePoints: prevBestie,
    newBestiePoints: newBestie,
    bestiePointsDelta: bestieDelta,
    actualBestieDelta,
    bestieShortfallPoints,
    copImpactDiff,
  };
}

export interface ProgramSettingsValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Validates all 6 categories of ProgramSettings strictly before persisting to Firestore.
 */
export function validateProgramSettingsPayload(
  candidate: Partial<ProgramSettings>
): ProgramSettingsValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!candidate || typeof candidate !== 'object') {
    return { valid: false, errors: ['Configuración inválida.'], warnings: [] };
  }

  const brandName = typeof candidate.brandName === 'string' ? candidate.brandName.trim() : '';
  if (brandName.length < 2 || brandName.length > 80 || containsScriptOrHtmlInjection(brandName)) {
    errors.push('El nombre de la marca debe tener entre 2 y 80 caracteres válidos.');
  }

  const storeUrl = typeof candidate.storeUrl === 'string' ? candidate.storeUrl.trim() : '';
  if (!/^https?:\/\/.+/i.test(storeUrl) || storeUrl.length < 8 || storeUrl.length > 240) {
    errors.push('La URL de Dulzara Store debe ser una dirección http:// o https:// válida.');
  }

  const whatsappNumber = typeof candidate.whatsappNumber === 'string' ? candidate.whatsappNumber.trim() : '';
  const waValidation = validateInternationalWhatsapp(whatsappNumber);
  if (!waValidation.valid || containsScriptOrHtmlInjection(whatsappNumber)) {
    errors.push(
      waValidation.error ||
        'El número de WhatsApp oficial debe incluir indicativo internacional (ej. +573001234567).'
    );
  }

  if (candidate.logoUrl && (!isSafeHttpOrAssetUrl(candidate.logoUrl) || candidate.logoUrl.length > 500)) {
    errors.push('La URL del logo oficial debe ser http://, https:// o una ruta local /assets/ válida.');
  }

  if (candidate.faviconUrl && (!isSafeHttpOrAssetUrl(candidate.faviconUrl) || candidate.faviconUrl.length > 500)) {
    errors.push('La URL del favicon debe ser http://, https:// o una ruta local /assets/ válida.');
  }

  const socialUrls: [string | undefined, string][] = [
    [candidate.instagramUrl, 'Instagram'],
    [candidate.tiktokUrl, 'TikTok'],
    [candidate.facebookUrl, 'Facebook'],
  ];
  for (const [url, label] of socialUrls) {
    if (url && url.trim()) {
      const cleanUrl = url.trim();
      if (!/^https?:\/\/.+/i.test(cleanUrl) || cleanUrl.length > 240 || containsScriptOrHtmlInjection(cleanUrl)) {
        errors.push(`El enlace de ${label} debe ser una dirección http:// o https:// válida.`);
      }
    }
  }

  const copPerPoint = Number(candidate.copPerPoint);
  const pointsPerUnit = Number(candidate.pointsPerEarnUnit ?? 1);
  const copValuePerPoint = Number(candidate.copValuePerPoint);
  if (!Number.isInteger(copPerPoint) || copPerPoint < 100 || copPerPoint > 1_000_000) {
    errors.push('COP por unidad de acumulación debe ser un entero entre $100 y $1.000.000.');
  }
  if (!Number.isInteger(pointsPerUnit) || pointsPerUnit < 1 || pointsPerUnit > 100) {
    errors.push('Puntos ganados por unidad debe ser un entero entre 1 y 100.');
  }
  if (!Number.isInteger(copValuePerPoint) || copValuePerPoint < 1 || copValuePerPoint > 100_000) {
    errors.push('El valor en COP de cada punto debe ser un entero entre $1 y $100.000.');
  }

  const expDays = Number(candidate.pointsExpirationDays);
  if (!Number.isInteger(expDays) || expDays < 30 || expDays > 730) {
    errors.push('La vigencia de puntos debe estar entre 30 y 730 días.');
  }

  const globalMult = Number(candidate.pointsGlobalMultiplier ?? 1);
  if (!Number.isFinite(globalMult) || globalMult < 0.25 || globalMult > 10) {
    errors.push('El multiplicador global debe estar entre 0.25x y 10x.');
  }

  const maxRedeemPct = Number(candidate.maxRedeemDiscountPercent);
  if (!Number.isInteger(maxRedeemPct) || maxRedeemPct < 1 || maxRedeemPct > 50) {
    errors.push('El porcentaje máximo de descuento por canje debe estar entre 1% y 50%.');
  }

  const expiryHours = Number(candidate.redemptionExpiryHours ?? 48);
  if (!Number.isInteger(expiryHours) || expiryHours < 1 || expiryHours > 720) {
    errors.push('La vigencia de reserva de canje debe estar entre 1 y 720 horas.');
  }

  const bestieCop = Number(candidate.bestiesCopPerPoint ?? 2000);
  const bestiePts = Number(candidate.bestiesPointsPerUnit ?? 1);
  if (!Number.isInteger(bestieCop) || bestieCop < 100 || bestieCop > 1_000_000) {
    errors.push('COP por unidad Bestie debe estar entre $100 y $1.000.000.');
  }
  if (!Number.isInteger(bestiePts) || bestiePts < 1 || bestiePts > 100) {
    errors.push('Puntos Bestie por unidad debe estar entre 1 y 100.');
  }

  const maxActiveBesties = Number(candidate.bestiesMaxActiveConnections ?? 0);
  if (!Number.isInteger(maxActiveBesties) || maxActiveBesties < 0 || maxActiveBesties > 500) {
    errors.push('El máximo de Besties por clienta debe ser 0 (ilimitadas) o entre 1 y 500.');
  }

  const maxOrderBestiePct = Number(candidate.bestiesMaxOrderRewardPercent ?? 6);
  if (!Number.isFinite(maxOrderBestiePct) || maxOrderBestiePct < 0 || maxOrderBestiePct > 35) {
    errors.push('El tope de recompensas Bestie por compra (%) debe estar entre 0% y 35%.');
  }

  if (candidate.bestiesEligibilityNote && containsScriptOrHtmlInjection(candidate.bestiesEligibilityNote)) {
    errors.push('La nota de elegibilidad de Besties contiene caracteres no permitidos.');
  }
  if (candidate.campaignName && containsScriptOrHtmlInjection(candidate.campaignName)) {
    errors.push('El nombre de la campaña contiene caracteres no permitidos.');
  }

  if (Array.isArray(candidate.bestiesTierBonuses)) {
    if (candidate.bestiesTierBonuses.length > 8) {
      errors.push('La tabla de bonificaciones por cantidad de Besties admite máximo 8 tramos.');
    }
    for (const row of candidate.bestiesTierBonuses) {
      if (!Number.isInteger(row.minBesties) || row.minBesties < 1 || row.minBesties > 500) {
        errors.push('Cada tramo de Besties debe tener una cantidad mínima entera entre 1 y 500.');
      }
      if (!Number.isFinite(row.multiplier) || row.multiplier < 1 || row.multiplier > 5) {
        errors.push('El multiplicador de bonificación Besties debe estar entre 1x y 5x.');
      }
      if (row.bonusPoints !== undefined && (!Number.isInteger(row.bonusPoints) || row.bonusPoints < 0 || row.bonusPoints > 500)) {
        errors.push('Los puntos extra por tramo Besties deben ser un entero entre 0 y 500.');
      }
      if (row.label && containsScriptOrHtmlInjection(row.label)) {
        errors.push('Una etiqueta de tramo Besties contiene caracteres no permitidos.');
      }
    }
  }

  if (Array.isArray(candidate.businessHoursDaily)) {
    if (candidate.businessHoursDaily.length > 7) {
      errors.push('El horario personalizado admite máximo 7 días de la semana.');
    }
    const validDays = new Set([
      'lunes',
      'martes',
      'miercoles',
      'jueves',
      'viernes',
      'sabado',
      'domingo',
    ]);
    const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
    for (const row of candidate.businessHoursDaily) {
      if (!validDays.has(row.day)) {
        errors.push('Se detectó un día inválido en el horario personalizado.');
      }
      if (!timeRegex.test(row.openTime) || !timeRegex.test(row.closeTime)) {
        errors.push(`Formato de hora inválido en el día ${row.day}. Usa formato HH:MM.`);
      } else if (row.enabled && row.openTime === row.closeTime) {
        errors.push(`La hora de apertura y cierre en ${row.day} no pueden ser iguales.`);
      }
    }
  }

  const textFieldsToCheck: [string | undefined, string, number][] = [
    [candidate.storeName, 'Nombre de la tienda', 80],
    [candidate.legalEntityName, 'Razón social / responsable legal', 100],
    [candidate.businessCity, 'Ciudad / ubicación comercial', 100],
    [candidate.businessHours, 'Resumen de horarios de atención', 180],
    [candidate.businessHours24hMessage, 'Mensaje de atención 24 horas', 180],
    [candidate.availabilityMessage, 'Mensaje de disponibilidad de atención', 260],
    [candidate.platformAlwaysAvailableMessage, 'Mensaje de disponibilidad 24/7 de la plataforma', 260],
    [candidate.supportInfoText, 'Información de contacto y soporte', 320],
    [candidate.whatsappDefaultInquiryMessage, 'Mensaje predeterminado de WhatsApp (consulta)', 360],
    [candidate.whatsappDefaultMemberHelpMessage, 'Mensaje predeterminado de WhatsApp (ayuda clienta)', 360],
    [candidate.whatsappDefaultMemberIdMessage, 'Mensaje predeterminado de WhatsApp (ID miembro)', 360],
    [candidate.whatsappDefaultRedemptionMessage, 'Mensaje predeterminado de WhatsApp (canje)', 360],
    [candidate.welcomeTitle, 'Título de bienvenida', 100],
    [candidate.welcomeSubtitle, 'Mensaje de bienvenida', 260],
    [candidate.termsCustomFooter, 'Texto adicional de Términos y Condiciones', 1200],
    [candidate.privacyCustomPolicyNote, 'Texto adicional de Política de Privacidad', 1200],
    [candidate.emailSenderName, 'Nombre remitente de correo', 80],
    [candidate.emailFooterNote, 'Nota de pie de correo', 240],
    [candidate.heroHeadline, 'Titular de portada', 140],
    [candidate.heroSubheadline, 'Subtítulo de portada', 260],
    [candidate.bestiesHeadline, 'Titular de Besties', 140],
    [candidate.publicAnnouncementText, 'Aviso público', 220],
  ];
  for (const [val, label, maxLen] of textFieldsToCheck) {
    if (val && (val.length > maxLen || containsScriptOrHtmlInjection(val))) {
      errors.push(`${label} supera ${maxLen} caracteres o contiene caracteres no permitidos.`);
    }
  }
  const emailFieldsToCheck: [string | undefined, string][] = [
    [candidate.supportEmail, 'Correo de atención al cliente'],
    [candidate.commercialEmail, 'Correo para comunicaciones comerciales'],
    [candidate.emailReplyTo, 'Correo de respuesta (Reply-To)'],
  ];
  for (const [val, label] of emailFieldsToCheck) {
    if (val && val.trim()) {
      const clean = val.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 180) {
        errors.push(`${label} debe tener un formato de correo válido.`);
      }
    }
  }

  if (Array.isArray(candidate.tiersConfig)) {
    if (candidate.tiersConfig.length < 2 || candidate.tiersConfig.length > 5) {
      errors.push('Debe haber entre 2 y 5 niveles de fidelización configurados.');
    }
    for (const tier of candidate.tiersConfig) {
      if (!tier.name || tier.name.trim().length < 2 || containsScriptOrHtmlInjection(tier.name)) {
        errors.push(`Nombre inválido en el nivel ${tier.tierId}.`);
      }
      if (!Number.isInteger(tier.minSpend12mCop) || tier.minSpend12mCop < 0) {
        errors.push(`Umbral inválido en el nivel ${tier.name || tier.tierId}.`);
      }
      if (tier.pointsMultiplier !== undefined && (tier.pointsMultiplier < 0.5 || tier.pointsMultiplier > 5)) {
        errors.push(`Multiplicador fuera de rango (0.5x a 5x) en el nivel ${tier.name || tier.tierId}.`);
      }
    }
  }

  // Economic risk warnings (non-blocking advisory alerts)
  if (copPerPoint > 0 && copValuePerPoint > 0) {
    const ordinaryPct = ((copValuePerPoint * pointsPerUnit * globalMult) / copPerPoint) * 100;
    if (ordinaryPct > 8) {
      warnings.push(
        `La tasa ordinaria equivale al ${ordinaryPct.toFixed(1)}% de cada compra. Verifica que sea sostenible con tu margen.`
      );
    }
    if (candidate.bestiesRecurringEnabled !== false && maxOrderBestiePct === 0 && Number(candidate.bestiesMaxOrderRewardCop ?? 0) === 0 && maxActiveBesties === 0) {
      warnings.push(
        'Tienes Besties ilimitadas sin tope de costo por compra (% o COP). Se recomienda definir un porcentaje máximo por pedido para proteger la rentabilidad.'
      );
    }
    if (ordinaryPct + maxOrderBestiePct > 15) {
      warnings.push(
        `El costo combinado máximo (${(ordinaryPct + maxOrderBestiePct).toFixed(1)}%) supera el 15% por venta.`
      );
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

// ============================================================================
// 6. Smart Repurchase Center Dynamic Groups (Real Purchase History Only)
// ============================================================================

export type SmartCrmGroupId =
  | 'all'
  | 'nuevas'
  | 'sin_segunda_compra'
  | 'frecuentes'
  | 'inactivas_30'
  | 'inactivas_60'
  | 'inactivas_90'
  | 'canje_listo'
  | 'por_vencer'
  | 'vip'
  | 'alto_potencial'
  | 'mejores_referentes';

export function matchSmartCrmGroup(
  member: AdminMemberBundle,
  group: SmartCrmGroupId,
  settings: ProgramSettings = DEFAULT_PROGRAM_SETTINGS,
  nowMs = Date.now()
): boolean {
  const orders = Math.max(0, member.account.ordersCount ?? 0);
  const lastMs = toMillis(member.account.lastOrderAt);
  const daysSinceLast =
    lastMs !== null ? Math.floor((nowMs - lastMs) / (24 * 60 * 60 * 1000)) : null;
  const avgTicket = member.account.averageTicketCop ?? 0;
  const expMs = toMillis(member.account.nextExpirationDate);
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

  switch (group) {
    case 'all':
      return true;
    case 'nuevas':
      return orders <= 1 && (daysSinceLast === null || daysSinceLast <= 30);
    case 'sin_segunda_compra':
      return orders === 1;
    case 'frecuentes':
      return orders >= 4;
    case 'inactivas_30':
      return orders > 0 && daysSinceLast !== null && daysSinceLast >= 30 && daysSinceLast < 60;
    case 'inactivas_60':
      return orders > 0 && daysSinceLast !== null && daysSinceLast >= 60 && daysSinceLast < 90;
    case 'inactivas_90':
      return orders > 0 && daysSinceLast !== null && daysSinceLast >= 90;
    case 'canje_listo':
      return member.account.availablePoints >= settings.minRedeemPoints;
    case 'por_vencer':
      return Boolean(
        (member.account.nextExpiringPoints ?? 0) > 0 &&
          expMs !== null &&
          expMs > nowMs &&
          expMs - nowMs <= thirtyDaysMs
      );
    case 'vip':
      return member.account.tierId === 'vip';
    case 'alto_potencial':
      return (
        orders >= 2 &&
        (avgTicket >= 60000 || member.account.availablePoints >= settings.minRedeemPoints) &&
        (daysSinceLast === null || daysSinceLast <= 60)
      );
    case 'mejores_referentes':
      return (
        member.account.referralsCompletedCount > 0 ||
        (member.bestieProfile?.lifetimeBestiePointsEarned ?? 0) > 0
      );
  }
}

// ============================================================================
// 7. Automatic Admin Task & Alert Center Generator (Deduplicated + Prioritized)
// ============================================================================

export interface AdminOperationalTask {
  taskKey: string;
  taskType:
    | 'pending_redemption'
    | 'expiring_reservation'
    | 'pending_referral'
    | 'pending_bestie_request'
    | 'deletion_request'
    | 'budget_warning'
    | 'balance_inconsistency';
  priority: 'high' | 'medium' | 'low';
  title: string;
  description: string;
  actionLabel: string;
  targetModule: 'canjes' | 'referidos' | 'besties' | 'clientas' | 'seguridad';
  targetId?: string;
}

export function buildAdminOperationalTasks(params: {
  members: AdminMemberBundle[];
  redemptions: RedemptionRecord[];
  referrals: ReferralRecord[];
  bestieRequests: BestieRequestRecord[];
  bestieConnections: BestieConnectionRecord[];
  settings: ProgramSettings;
  resolvedTaskKeys?: ReadonlySet<string>;
  nowMs?: number;
}): AdminOperationalTask[] {
  const now = params.nowMs ?? Date.now();
  const resolved = params.resolvedTaskKeys ?? new Set<string>();
  const tasks: AdminOperationalTask[] = [];
  const seen = new Set<string>();

  const pushUnique = (task: AdminOperationalTask) => {
    if (seen.has(task.taskKey) || resolved.has(task.taskKey)) return;
    seen.add(task.taskKey);
    tasks.push(task);
  };

  // 1. Deletion requests (Ley 1581 compliance — HIGH)
  for (const m of params.members) {
    if (m.profile.status === 'deletion_requested') {
      pushUnique({
        taskKey: `del_${m.profile.uid}`,
        taskType: 'deletion_request',
        priority: 'high',
        title: `Solicitud de eliminación: ${m.profile.displayName}`,
        description: `La clienta (${m.profile.memberCode}) solicitó eliminar o anonimizar su cuenta.`,
        actionLabel: 'Abrir ficha',
        targetModule: 'clientas',
        targetId: m.profile.uid,
      });
    }
    // Balance consistency check
    if (m.account.availablePoints < 0 || m.account.reservedPoints < 0) {
      pushUnique({
        taskKey: `bal_${m.profile.uid}`,
        taskType: 'balance_inconsistency',
        priority: 'high',
        title: `Inconsistencia de saldo: ${m.profile.displayName}`,
        description: `Saldo disponible (${m.account.availablePoints}) o reservado (${m.account.reservedPoints}) requiere revisión.`,
        actionLabel: 'Revisar cuenta',
        targetModule: 'clientas',
        targetId: m.profile.uid,
      });
    }
  }

  // 2. Pending redemptions & expiring reservations
  for (const r of params.redemptions) {
    if (r.status !== 'reserved') continue;
    const expMs = toMillis(r.expiresAt);
    const hoursLeft = expMs !== null ? (expMs - now) / (60 * 60 * 1000) : null;
    if (hoursLeft !== null && hoursLeft <= 24) {
      pushUnique({
        taskKey: `red_exp_${r.code}`,
        taskType: 'expiring_reservation',
        priority: 'high',
        title: `Reserva próxima a vencer: ${r.code}`,
        description: `${r.pointsReserved} puntos (${formatCop(r.copValue, true)}) ${hoursLeft <= 0 ? 'ya venció y debe liberarse' : 'vence en menos de 24 horas'}.`,
        actionLabel: 'Validar o liberar',
        targetModule: 'canjes',
        targetId: r.code,
      });
    } else {
      pushUnique({
        taskKey: `red_pend_${r.code}`,
        taskType: 'pending_redemption',
        priority: 'medium',
        title: `Canje esperando confirmación: ${r.code}`,
        description: `Reserva activa por ${r.pointsReserved} puntos (${formatCop(r.copValue, true)}).`,
        actionLabel: 'Validar canje',
        targetModule: 'canjes',
        targetId: r.code,
      });
    }
  }

  // 3. Pending referrals
  for (const ref of params.referrals) {
    if (ref.status === 'pending_validation') {
      pushUnique({
        taskKey: `ref_${ref.id}`,
        taskType: 'pending_referral',
        priority: 'medium',
        title: `Referido pendiente de validación (${ref.referralCode})`,
        description: `${ref.referredDisplayLabel} está pendiente de verificación para liberar recompensa.`,
        actionLabel: 'Revisar referido',
        targetModule: 'referidos',
        targetId: ref.referredUserId,
      });
    }
  }

  // 4. Pending Bestie link requests
  const pendingBesties = params.bestieRequests.filter((b) => b.status === 'pending');
  if (pendingBesties.length > 0) {
    pushUnique({
      taskKey: `bestie_pending_batch_${pendingBesties.length}`,
      taskType: 'pending_bestie_request',
      priority: 'low',
      title: `${pendingBesties.length} ${pendingBesties.length === 1 ? 'solicitud Bestie pendiente' : 'solicitudes Bestie pendientes'}`,
      description: 'Clientas esperando aceptación mutua para activar su conexión Dulzara Besties 2.0.',
      actionLabel: 'Ver Besties',
      targetModule: 'besties',
    });
  }

  // 5. Promotional budget threshold (>= 80% of monthly Besties budget)
  const monthlyBudget = Math.max(0, params.settings.bestiesMonthlyBudgetCop ?? 300000);
  if (monthlyBudget > 0) {
    const monthlyBestiePts = params.members.reduce(
      (acc, m) => acc + Math.max(0, m.bestieProfile?.currentMonthBestiePointsEarned ?? 0),
      0
    );
    const monthlyCost = calculatePointsCopValue(monthlyBestiePts, params.settings.copValuePerPoint);
    if (monthlyCost >= monthlyBudget * 0.8) {
      pushUnique({
        taskKey: `budget_besties_${Math.floor((monthlyCost / monthlyBudget) * 10)}`,
        taskType: 'budget_warning',
        priority: 'high',
        title: 'Presupuesto mensual de Besties cerca del límite',
        description: `Consumo estimado del mes: ${formatCop(monthlyCost, true)} de ${formatCop(monthlyBudget, true)}.`,
        actionLabel: 'Ajustar reglas',
        targetModule: 'besties',
      });
    }
  }

  const order: Record<'high' | 'medium' | 'low', number> = { high: 0, medium: 1, low: 2 };
  return tasks.sort((a, b) => order[a.priority] - order[b.priority]);
}

// ============================================================================
// 8. Reward Summary Copy Helper for Fast WhatsApp Confirmation
// ============================================================================

export function buildCreditRewardSummaryText(params: {
  memberName: string;
  invoiceDisplayId: string;
  eligibleSubtotalCop: number;
  ordinaryPoints: number;
  totalPointsToBuyer: number;
  newAvailablePoints: number;
  bestiePoints?: number;
  bestieName?: string;
  copValuePerPoint: number;
}): string {
  const firstName = params.memberName.split(' ')[0] || 'hola';
  const copVal = formatCop(
    calculatePointsCopValue(params.totalPointsToBuyer, params.copValuePerPoint),
    true
  );
  const totalCopVal = formatCop(
    calculatePointsCopValue(params.newAvailablePoints, params.copValuePerPoint),
    true
  );
  const bestieLine =
    params.bestiePoints && params.bestiePoints > 0
      ? ` Además, tu Bestie ${params.bestieName || ''} recibió +${params.bestiePoints} ${params.bestiePoints === 1 ? 'punto' : 'puntos'} automáticamente.`
      : '';
  return `¡Hola ${firstName}! Ya acreditamos tu compra Dulzara (Factura #${params.invoiceDisplayId} por ${formatCop(params.eligibleSubtotalCop, true)}). Sumaste +${params.totalPointsToBuyer} DulziPoints (${copVal}) y ahora tienes ${params.newAvailablePoints} puntos disponibles (${totalCopVal}).${bestieLine}`;
}
