import {
  LoyaltyTier,
  ProgramSettings,
  SCHEMA_LIMITS,
  TierId,
} from '../types/loyalty';

export const DEFAULT_PROGRAM_SETTINGS: ProgramSettings = {
  version: 1,
  brandName: 'Dulzara Rewards',
  logoUrl: '',
  storeUrl: 'https://dulzara.vercel.app/',
  whatsappNumber: '+573000000000',
  copPerPoint: 1000,
  copValuePerPoint: 30,
  welcomeBonusPoints: 20,
  minRedeemPoints: 50,
  minRedeemOrderCop: 30000,
  maxRedeemDiscountPercent: 10,
  pointsExpirationDays: 180,
  referralReferrerPoints: 100,
  referralNewCustomerDiscountCop: 2000,
  referralMinOrderCop: 40000,
  referralMonthlyCap: 5,
  tiersEnabled: false,
  pointsModuleEnabled: false,
  referralsModuleEnabled: false,
  updatedBy: 'sistema-inicial',
};

export const DEFAULT_TIERS: LoyaltyTier[] = [
  {
    tierId: 'sweet',
    name: 'Dulzara Sweet',
    minSpend12mCop: 0,
    benefits: [
      'Inscripción gratuita al club Dulzara Rewards',
      'Acumulación de 1 DulziPoint por cada $1.000 COP en compras elegibles',
      'Participación en el programa Dulzara Besties al completar tu primera compra',
      'Acceso a promociones exclusivas para miembros',
    ],
    active: true,
    sortOrder: 1,
  },
  {
    tierId: 'glow',
    name: 'Dulzara Glow',
    minSpend12mCop: 200000,
    benefits: [
      'Todos los beneficios del nivel Dulzara Sweet',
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

export const LEGAL_DOC_VERSION = '2026.1-borrador';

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

/**
 * Pure integer DulziPoints calculation: floor(eligibleSubtotalCop / copPerPoint).
 * Zero floating-point arithmetic on currency.
 */
export function calculateEarnedPoints(
  eligibleSubtotalCop: number,
  copPerPoint = DEFAULT_PROGRAM_SETTINGS.copPerPoint
): number {
  if (!Number.isInteger(eligibleSubtotalCop) || eligibleSubtotalCop <= 0) {
    return 0;
  }
  if (!Number.isInteger(copPerPoint) || copPerPoint <= 0) {
    return 0;
  }
  return Math.floor(eligibleSubtotalCop / copPerPoint);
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
  settings?: Pick<
    ProgramSettings,
    | 'copValuePerPoint'
    | 'minRedeemPoints'
    | 'minRedeemOrderCop'
    | 'maxRedeemDiscountPercent'
  >;
}): RedemptionEvaluation {
  const settings = params.settings ?? DEFAULT_PROGRAM_SETTINGS;
  const available = Math.max(0, Math.trunc(params.availablePoints));
  const subtotal = Math.max(0, Math.trunc(params.orderSubtotalCop));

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
 * Computes current tier and progress to next tier from 12-month eligible spend.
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
  const digits = whatsappNumber.replace(/[^\d]/g, '') || '573000000000';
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
