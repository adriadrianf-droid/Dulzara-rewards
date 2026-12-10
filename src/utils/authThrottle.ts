// ============================================================================
// Auth Email Cooldowns, Anti-Enumeration & Anti-Bot Protection
// Protects Firebase Auth Spark daily quotas:
// - Verification emails: 1,000/day
// - Password reset emails: 150/day
// - Account creations: 100/hour/IP
// ============================================================================

export type AuthThrottleAction =
  | 'verify_email'
  | 'password_reset'
  | 'register_submit';

export const AUTH_COOLDOWN_MS: Record<AuthThrottleAction, number> = {
  verify_email: 60_000, // 60 seconds between verification resends
  password_reset: 90_000, // 90 seconds between password reset emails (150/day Spark quota!)
  register_submit: 6_000, // 6 seconds debounce between registration attempts
};

const THROTTLE_PREFIX = 'dulzara_auth_throttle_v1:';

export const ANTI_ENUMERATION_PASSWORD_RESET_MESSAGE =
  'Si el correo ingresado está registrado en Dulzara Rewards, recibirás un enlace seguro para restablecer tu contraseña en los próximos minutos. Revisa también tu carpeta de spam o promociones.';

export function getThrottleKey(
  action: AuthThrottleAction,
  scope = 'global'
): string {
  const normalizedScope = scope.trim().toLowerCase().slice(0, 80) || 'global';
  return `${THROTTLE_PREFIX}${action}:${normalizedScope}`;
}

export function getRemainingCooldownSeconds(
  action: AuthThrottleAction,
  scope = 'global',
  nowMs = Date.now(),
  storage?: Pick<Storage, 'getItem'> | null
): number {
  try {
    const store =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return 0;
    const raw = store.getItem(getThrottleKey(action, scope));
    if (!raw) return 0;
    const lastMs = Number(raw);
    if (!Number.isFinite(lastMs)) return 0;
    const elapsed = nowMs - lastMs;
    const cooldown = AUTH_COOLDOWN_MS[action];
    if (elapsed >= cooldown) return 0;
    return Math.ceil((cooldown - elapsed) / 1000);
  } catch {
    return 0;
  }
}

export function recordAuthThrottleAttempt(
  action: AuthThrottleAction,
  scope = 'global',
  nowMs = Date.now(),
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(getThrottleKey(action, scope), String(nowMs));
  } catch {
    // Ignore storage unavailable
  }
}

export function checkAuthThrottle(
  action: AuthThrottleAction,
  scope = 'global',
  nowMs = Date.now(),
  storage?: Pick<Storage, 'getItem'> | null
): { allowed: boolean; remainingSeconds: number; message?: string } {
  const remaining = getRemainingCooldownSeconds(action, scope, nowMs, storage);
  if (remaining > 0) {
    const label =
      action === 'password_reset'
        ? 'otro correo de recuperación'
        : action === 'verify_email'
          ? 'otro correo de verificación'
          : 'un nuevo intento';
    return {
      allowed: false,
      remainingSeconds: remaining,
      message: `Por seguridad y cuidado de las cuotas del servicio, podrás solicitar ${label} en ${remaining} segundos.`,
    };
  }
  return { allowed: true, remainingSeconds: 0 };
}

/**
 * Lightweight frictionless anti-bot check for public registration/recovery forms.
 * Uses a hidden honeypot field + minimum form dwell check (650ms) so automated
 * scripts are rejected without adding CAPTCHAs that hurt mobile shoppers.
 */
export function evaluateAntiBotCheck(params: {
  honeypotValue?: string;
  formMountedAtMs?: number;
  submittedAtMs?: number;
}): { allowed: boolean; reason?: string } {
  if (params.honeypotValue && params.honeypotValue.trim().length > 0) {
    return {
      allowed: false,
      reason: 'Solicitud bloqueada por validación de seguridad.',
    };
  }
  if (
    typeof params.formMountedAtMs === 'number' &&
    typeof params.submittedAtMs === 'number'
  ) {
    const dwellMs = params.submittedAtMs - params.formMountedAtMs;
    if (dwellMs >= 0 && dwellMs < 650) {
      return {
        allowed: false,
        reason: 'Espera un momento y vuelve a enviar el formulario.',
      };
    }
  }
  return { allowed: true };
}
