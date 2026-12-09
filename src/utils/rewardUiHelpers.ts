import { ProgramSettings } from '../types/loyalty';
import { calculatePointsCopValue, formatCop } from './loyaltyRules';

export interface RewardMilestoneState {
  progressPercent: number;
  pointsRemaining: number;
  isUnlocked: boolean;
  headline: string;
  subline: string;
}

/**
 * Computes friendly, human-readable progress toward the next redeemable reward threshold.
 */
export function computeRewardMilestone(
  availablePoints: number,
  settings: Pick<ProgramSettings, 'minRedeemPoints' | 'copValuePerPoint'>
): RewardMilestoneState {
  const safePoints = Math.max(0, Math.trunc(availablePoints));
  const target = Math.max(1, Math.trunc(settings.minRedeemPoints));
  const progressPercent = Math.min(100, Math.floor((safePoints * 100) / target));
  const pointsRemaining = Math.max(0, target - safePoints);
  const targetValueCop = calculatePointsCopValue(target, settings.copValuePerPoint);

  if (safePoints >= target) {
    const unlockedValueCop = calculatePointsCopValue(safePoints, settings.copValuePerPoint);
    return {
      progressPercent: 100,
      pointsRemaining: 0,
      isUnlocked: true,
      headline: 'Ya tienes puntos listos para usar',
      subline: `Equivalen a ${formatCop(unlockedValueCop, true)} en tu próxima compra elegible.`,
    };
  }

  if (safePoints === 0) {
    return {
      progressPercent: 0,
      pointsRemaining: target,
      isUnlocked: false,
      headline: `Tu primera recompensa desde ${target} DulziPoints`,
      subline: `Al reunir ${target} puntos obtienes ${formatCop(targetValueCop)} de descuento en Dulzara.`,
    };
  }

  return {
    progressPercent,
    pointsRemaining,
    isUnlocked: false,
    headline: `Te faltan ${pointsRemaining} ${pointsRemaining === 1 ? 'punto' : 'puntos'} para tu próxima recompensa`,
    subline: `Al llegar a ${target} puntos desbloqueas ${formatCop(targetValueCop)} de descuento.`,
  };
}

/**
 * Generates a warm, natural greeting based on time of day and first name.
 */
export function getFriendlyGreeting(firstName: string, hour = new Date().getHours()): string {
  const clean = firstName.trim() || 'bienvenida';
  if (hour >= 5 && hour < 12) {
    return `¡Buenos días, ${clean}!`;
  }
  if (hour >= 12 && hour < 19) {
    return `¡Hola, ${clean}!`;
  }
  return `¡Buenas noches, ${clean}!`;
}

/**
 * Builds a warm WhatsApp share URL for inviting a friend to Dulzara Besties.
 */
export function buildBestiesShareUrl(params: {
  referralCode?: string;
  memberCode: string;
  appOrigin: string;
  discountCop: number;
}): string {
  const inviteCode = params.referralCode || params.memberCode;
  const inviteLink = params.referralCode
    ? `${params.appOrigin}/registro?ref=${encodeURIComponent(params.referralCode)}`
    : `${params.appOrigin}/registro`;

  const message = params.referralCode
    ? `Hola, te invito a unirte a Dulzara Rewards. Regístrate con mi código ${inviteCode} y recibe ${formatCop(params.discountCop, true)} de descuento en tu primera compra elegible de maquillaje y skincare: ${inviteLink}`
    : `Hola, te comparto Dulzara Rewards para acumular puntos en maquillaje y skincare de Dulzara. Puedes unirte gratis aquí: ${inviteLink}`;

  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}
