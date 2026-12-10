import { OperationalMode, ProgramSettings, UserProfile, LoyaltyAccount, BestieProfileRecord } from '../types/loyalty';

// ============================================================================
// 1. Service Error Classification (Quota, Rate Limit, Offline, Auth, Permanent)
// ============================================================================

export type ServiceErrorCategory =
  | 'quota_exhausted'
  | 'rate_limited'
  | 'service_unavailable'
  | 'timeout'
  | 'offline'
  | 'permission_denied'
  | 'auth_expired'
  | 'permanent';

export interface ClassifiedServiceError {
  category: ServiceErrorCategory;
  code: string;
  message: string;
  userFriendlyMessage: string;
  retryable: boolean;
  isDailyQuota: boolean;
  retryAfterMs?: number;
}

export function parseRetryAfterMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.min(300_000, Math.trunc(value * 1000));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const asSeconds = Number(trimmed);
    if (Number.isFinite(asSeconds) && asSeconds > 0) {
      return Math.min(300_000, Math.trunc(asSeconds * 1000));
    }
    const asDate = Date.parse(trimmed);
    if (!Number.isNaN(asDate)) {
      const diff = asDate - Date.now();
      if (diff > 0) return Math.min(300_000, diff);
    }
  }
  return undefined;
}

export function classifyServiceError(err: unknown): ClassifiedServiceError {
  const obj = (err && typeof err === 'object' ? err : {}) as {
    code?: unknown;
    status?: unknown;
    message?: unknown;
    retryAfter?: unknown;
    retryAfterMs?: unknown;
  };
  const code = typeof obj.code === 'string' ? obj.code.toLowerCase() : '';
  const status = typeof obj.status === 'number' ? obj.status : 0;
  const rawMessage =
    typeof obj.message === 'string'
      ? obj.message
      : err instanceof Error
        ? err.message
        : String(err ?? '');
  const lower = rawMessage.toLowerCase();
  const retryAfterMs =
    typeof obj.retryAfterMs === 'number' && obj.retryAfterMs > 0
      ? obj.retryAfterMs
      : parseRetryAfterMs(obj.retryAfter);

  const isBrowserOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;

  if (
    isBrowserOffline ||
    code.includes('network-request-failed') ||
    lower.includes('client is offline') ||
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('err_internet_disconnected')
  ) {
    return {
      category: 'offline',
      code: code || 'offline',
      message: rawMessage,
      userFriendlyMessage:
        'Sin conexión a internet. Verifica tu red e intenta de nuevo. Si ya realizaste una operación, no la repitas hasta comprobar su estado.',
      retryable: true,
      isDailyQuota: false,
    };
  }

  if (
    code === 'resource-exhausted' ||
    code === 'auth/quota-exceeded' ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota exceeded') ||
    lower.includes('daily limit exceeded')
  ) {
    return {
      category: 'quota_exhausted',
      code: code || 'resource-exhausted',
      message: rawMessage,
      userFriendlyMessage:
        'El servicio alcanzó temporalmente su límite operativo diario. Tus puntos, compras y datos están seguros; por favor intenta más tarde o contáctanos por WhatsApp.',
      retryable: false,
      isDailyQuota: true,
      retryAfterMs,
    };
  }

  if (
    status === 429 ||
    code === 'auth/too-many-requests' ||
    lower.includes('too many requests') ||
    lower.includes('rate limit')
  ) {
    return {
      category: 'rate_limited',
      code: code || 'http-429',
      message: rawMessage,
      userFriendlyMessage:
        'Recibimos demasiadas solicitudes en poco tiempo. Espera unos segundos antes de volver a intentarlo.',
      retryable: true,
      isDailyQuota: false,
      retryAfterMs: retryAfterMs ?? 5_000,
    };
  }

  if (
    status === 504 ||
    code === 'deadline-exceeded' ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('aborterror')
  ) {
    return {
      category: 'timeout',
      code: code || 'timeout',
      message: rawMessage,
      userFriendlyMessage:
        'La conexión está tardando más de lo normal. Si ya enviaste una operación, verifica su estado antes de repetirla.',
      retryable: true,
      isDailyQuota: false,
    };
  }

  if (
    status === 503 ||
    status === 502 ||
    code === 'unavailable' ||
    code === 'aborted' ||
    code === 'internal' ||
    lower.includes('service unavailable')
  ) {
    return {
      category: 'service_unavailable',
      code: code || `http-${status || 503}`,
      message: rawMessage,
      userFriendlyMessage:
        'El servicio está temporalmente saturado o en recuperación. Intenta nuevamente en unos segundos.',
      retryable: true,
      isDailyQuota: false,
      retryAfterMs,
    };
  }

  if (
    status === 401 ||
    code === 'unauthenticated' ||
    code === 'auth/id-token-expired' ||
    code === 'auth/user-token-expired' ||
    lower.includes('token expired')
  ) {
    return {
      category: 'auth_expired',
      code: code || 'unauthenticated',
      message: rawMessage,
      userFriendlyMessage:
        'Tu sesión venció por seguridad. Inicia sesión nuevamente para continuar.',
      retryable: false,
      isDailyQuota: false,
    };
  }

  if (
    status === 403 ||
    code === 'permission-denied' ||
    lower.includes('missing or insufficient permissions')
  ) {
    return {
      category: 'permission_denied',
      code: code || 'permission-denied',
      message: rawMessage,
      userFriendlyMessage:
        'No tienes permisos suficientes para realizar esta acción o el módulo se encuentra pausado.',
      retryable: false,
      isDailyQuota: false,
    };
  }

  return {
    category: 'permanent',
    code: code || 'unknown',
    message: rawMessage,
    userFriendlyMessage:
      'Estamos teniendo una pequeña dificultad técnica. Si ya realizaste una operación, no la repitas hasta comprobar su estado. Puedes contactar con nosotras por WhatsApp.',
    retryable: false,
    isDailyQuota: false,
  };
}

// ============================================================================
// 2. Exponential Backoff with Jitter + Circuit Breaker
// ============================================================================

export type CircuitBreakerStatus = 'closed' | 'open' | 'half_open';

export interface CircuitBreakerSnapshot {
  status: CircuitBreakerStatus;
  reason: string | null;
  category: ServiceErrorCategory | null;
  openedAtMs: number | null;
  retryAfterMs: number;
  consecutiveFailures: number;
}

export class QuotaCircuitBreaker {
  private status: CircuitBreakerStatus = 'closed';
  private reason: string | null = null;
  private category: ServiceErrorCategory | null = null;
  private openedAtMs: number | null = null;
  private cooldownMs = 60_000;
  private consecutiveFailures = 0;
  private listeners = new Set<(snap: CircuitBreakerSnapshot) => void>();

  constructor(private readonly defaultCooldownMs = 60_000) {
    this.cooldownMs = defaultCooldownMs;
  }

  getSnapshot(nowMs = Date.now()): CircuitBreakerSnapshot {
    let effectiveStatus = this.status;
    if (
      this.status === 'open' &&
      this.openedAtMs !== null &&
      nowMs - this.openedAtMs >= this.cooldownMs
    ) {
      effectiveStatus = 'half_open';
    }
    const remaining =
      this.openedAtMs !== null && effectiveStatus === 'open'
        ? Math.max(0, this.cooldownMs - (nowMs - this.openedAtMs))
        : 0;
    return {
      status: effectiveStatus,
      reason: this.reason,
      category: this.category,
      openedAtMs: this.openedAtMs,
      retryAfterMs: remaining,
      consecutiveFailures: this.consecutiveFailures,
    };
  }

  canAttempt(nowMs = Date.now()): boolean {
    const snap = this.getSnapshot(nowMs);
    return snap.status !== 'open';
  }

  trip(
    category: ServiceErrorCategory,
    reason: string,
    cooldownMs?: number,
    nowMs = Date.now()
  ): void {
    this.status = 'open';
    this.category = category;
    this.reason = reason;
    this.openedAtMs = nowMs;
    this.cooldownMs = Math.max(5_000, cooldownMs ?? this.defaultCooldownMs);
    this.consecutiveFailures += 1;
    this.emit(nowMs);
  }

  recordFailure(err: unknown, nowMs = Date.now()): ClassifiedServiceError {
    const classified = classifyServiceError(err);
    if (classified.category === 'quota_exhausted') {
      // Long cooldown (3 minutes) to prevent thousands of browsers hammering exhausted daily quota
      this.trip(
        'quota_exhausted',
        classified.userFriendlyMessage,
        classified.retryAfterMs ?? 180_000,
        nowMs
      );
    } else if (
      classified.category === 'rate_limited' ||
      classified.category === 'service_unavailable'
    ) {
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures >= 3) {
        this.trip(
          classified.category,
          classified.userFriendlyMessage,
          classified.retryAfterMs ?? 30_000,
          nowMs
        );
      } else {
        this.emit(nowMs);
      }
    }
    return classified;
  }

  recordSuccess(nowMs = Date.now()): void {
    const changed =
      this.status !== 'closed' ||
      this.consecutiveFailures > 0 ||
      this.reason !== null;
    this.status = 'closed';
    this.reason = null;
    this.category = null;
    this.openedAtMs = null;
    this.consecutiveFailures = 0;
    if (changed) this.emit(nowMs);
  }

  reset(nowMs = Date.now()): void {
    this.recordSuccess(nowMs);
  }

  subscribe(listener: (snap: CircuitBreakerSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(nowMs = Date.now()): void {
    const snap = this.getSnapshot(nowMs);
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch {
        // Ignore subscriber error
      }
    }
  }
}

export const firestoreQuotaBreaker = new QuotaCircuitBreaker(180_000);

export interface BackoffOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  breaker?: QuotaCircuitBreaker;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export async function withExponentialBackoff<T>(
  operation: (attempt: number) => Promise<T>,
  options: BackoffOptions = {}
): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(5, options.maxAttempts ?? 3));
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? 350);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 6_000);
  const jitterRatio = Math.min(0.5, Math.max(0, options.jitterRatio ?? 0.25));
  const breaker = options.breaker;
  const sleepFn = options.sleep ?? defaultSleep;
  const rand = options.random ?? Math.random;

  if (breaker && !breaker.canAttempt()) {
    const snap = breaker.getSnapshot();
    const err = new Error(
      snap.reason ||
        'El servicio está en pausa breve de recuperación por límite de cuota.'
    ) as Error & { code?: string; retryAfterMs?: number };
    err.code =
      snap.category === 'quota_exhausted'
        ? 'resource-exhausted'
        : 'unavailable';
    err.retryAfterMs = snap.retryAfterMs;
    throw err;
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const result = await operation(attempt);
      breaker?.recordSuccess();
      return result;
    } catch (err) {
      lastError = err;
      const classified = breaker
        ? breaker.recordFailure(err)
        : classifyServiceError(err);

      // Never retry daily quota exhaustion, auth expiry, permission denied, or permanent errors
      if (!classified.retryable || classified.isDailyQuota || attempt >= maxAttempts) {
        throw err;
      }

      const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));
      const jitterOffset = expDelay * jitterRatio * (rand() * 2 - 1);
      const computedDelay = Math.max(50, Math.round(expDelay + jitterOffset));
      const waitMs = classified.retryAfterMs
        ? Math.min(maxDelayMs, Math.max(computedDelay, classified.retryAfterMs))
        : computedDelay;

      await sleepFn(waitMs);
    }
  }

  throw lastError;
}

// ============================================================================
// 3. Versioned Public Settings Cache (TTL adapts to OperationalMode)
// ============================================================================

const PUBLIC_SETTINGS_CACHE_KEY = 'dulzara_public_settings_cache_v2';

export interface CachedPublicSettingsEntry {
  settings: ProgramSettings;
  version: number;
  cachedAtMs: number;
}

export function getSettingsCacheTtlMs(mode?: OperationalMode): number {
  switch (mode) {
    case 'emergency':
      return 60 * 60 * 1000; // 60 min
    case 'high_capacity':
      return 45 * 60 * 1000; // 45 min
    case 'optimized':
      return 30 * 60 * 1000; // 30 min
    default:
      return 10 * 60 * 1000; // 10 min (drastically reduces reads vs permanent onSnapshot)
  }
}

export function isPublicSettingsCacheFresh(
  entry: CachedPublicSettingsEntry | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!entry || !entry.settings || !Number.isFinite(entry.cachedAtMs)) return false;
  const ttl = getSettingsCacheTtlMs(entry.settings.operationalMode);
  return nowMs - entry.cachedAtMs < ttl;
}

export function readCachedPublicSettings(
  storage?: Pick<Storage, 'getItem'> | null
): CachedPublicSettingsEntry | null {
  try {
    const store =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return null;
    const raw = store.getItem(PUBLIC_SETTINGS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPublicSettingsEntry;
    if (!parsed || typeof parsed !== 'object' || !parsed.settings) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedPublicSettings(
  settings: ProgramSettings,
  nowMs = Date.now(),
  storage?: Pick<Storage, 'setItem'> | null
): CachedPublicSettingsEntry {
  const entry: CachedPublicSettingsEntry = {
    settings,
    version: settings.version ?? 1,
    cachedAtMs: nowMs,
  };
  try {
    const store =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(PUBLIC_SETTINGS_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Storage quota full or unavailable
  }
  return entry;
}

export function invalidateCachedPublicSettings(
  storage?: Pick<Storage, 'removeItem'> | null
): void {
  try {
    const store =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.removeItem(PUBLIC_SETTINGS_CACHE_KEY);
  } catch {
    // Ignore
  }
}

// ============================================================================
// 4. Isolated Per-UID Read-Only Offline Snapshot Cache (Cleared on Sign Out)
// ============================================================================

const MEMBER_SNAPSHOT_PREFIX = 'dulzara_member_snapshot_v1:';
const ADMIN_ROLE_CACHE_PREFIX = 'dulzara_admin_check_v1:';

export interface MemberOfflineSnapshot {
  uid: string;
  cachedAtMs: number;
  profile: UserProfile;
  loyaltyAccount: LoyaltyAccount;
  bestieSummary?: Pick<
    BestieProfileRecord,
    | 'personalCode'
    | 'activeConnectionsCount'
    | 'lifetimeBestiePointsEarned'
    | 'currentMonthBestiePointsEarned'
  > | null;
}

export function saveMemberOfflineSnapshot(
  snapshot: Omit<MemberOfflineSnapshot, 'cachedAtMs'>,
  nowMs = Date.now(),
  storage?: Pick<Storage, 'setItem'> | null
): MemberOfflineSnapshot {
  const payload: MemberOfflineSnapshot = {
    ...snapshot,
    cachedAtMs: nowMs,
  };
  try {
    const store =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    store?.setItem(
      `${MEMBER_SNAPSHOT_PREFIX}${snapshot.uid}`,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage errors
  }
  return payload;
}

export function loadMemberOfflineSnapshot(
  uid: string,
  storage?: Pick<Storage, 'getItem'> | null
): MemberOfflineSnapshot | null {
  if (!uid) return null;
  try {
    const store =
      storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return null;
    const raw = store.getItem(`${MEMBER_SNAPSHOT_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MemberOfflineSnapshot;
    if (!parsed || parsed.uid !== uid || !parsed.profile || !parsed.loyaltyAccount) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearAllPrivateMemberCaches(
  localStore?: Pick<Storage, 'length' | 'key' | 'removeItem'> | null,
  sessionStore?: Pick<Storage, 'length' | 'key' | 'removeItem'> | null
): void {
  const cleanStore = (
    store: Pick<Storage, 'length' | 'key' | 'removeItem'> | null | undefined,
    prefix: string
  ) => {
    if (!store) return;
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const k = store.key(i);
        if (k && k.startsWith(prefix)) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        store.removeItem(k);
      }
    } catch {
      // Ignore
    }
  };

  const lStore =
    localStore ?? (typeof window !== 'undefined' ? window.localStorage : null);
  const sStore =
    sessionStore ?? (typeof window !== 'undefined' ? window.sessionStorage : null);

  cleanStore(lStore, MEMBER_SNAPSHOT_PREFIX);
  cleanStore(sStore, ADMIN_ROLE_CACHE_PREFIX);
}

export function readCachedNonAdminFlag(
  uid: string,
  nowMs = Date.now(),
  sessionStore?: Pick<Storage, 'getItem'> | null
): boolean {
  if (!uid) return false;
  try {
    const store =
      sessionStore ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    const raw = store?.getItem(`${ADMIN_ROLE_CACHE_PREFIX}${uid}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { isAdmin: boolean; checkedAtMs: number };
    // Cache negative admin check for 30 minutes per session tab to avoid burning 1 read per reload for regular members
    return parsed.isAdmin === false && nowMs - parsed.checkedAtMs < 30 * 60 * 1000;
  } catch {
    return false;
  }
}

export function writeCachedAdminCheckResult(
  uid: string,
  isAdmin: boolean,
  nowMs = Date.now(),
  sessionStore?: Pick<Storage, 'setItem'> | null
): void {
  if (!uid) return;
  try {
    const store =
      sessionStore ?? (typeof window !== 'undefined' ? window.sessionStorage : null);
    store?.setItem(
      `${ADMIN_ROLE_CACHE_PREFIX}${uid}`,
      JSON.stringify({ isAdmin, checkedAtMs: nowMs })
    );
  } catch {
    // Ignore
  }
}

// ============================================================================
// 5. In-Memory Client Session Telemetry (ZERO Firestore writes)
// ============================================================================

export interface SessionTelemetrySnapshot {
  startedAtMs: number;
  readsEstimated: number;
  writesEstimated: number;
  realtimeEvents: number;
  cacheHits: number;
  errorsByCategory: Record<string, number>;
  recentOps: {
    atMs: number;
    kind: 'read' | 'write' | 'realtime' | 'cache_hit' | 'error';
    count: number;
    source: string;
  }[];
}

let sessionTelemetry: SessionTelemetrySnapshot = {
  startedAtMs: Date.now(),
  readsEstimated: 0,
  writesEstimated: 0,
  realtimeEvents: 0,
  cacheHits: 0,
  errorsByCategory: {},
  recentOps: [],
};

const telemetrySubscribers = new Set<(snap: SessionTelemetrySnapshot) => void>();

function notifyTelemetry(): void {
  const copy: SessionTelemetrySnapshot = {
    ...sessionTelemetry,
    errorsByCategory: { ...sessionTelemetry.errorsByCategory },
    recentOps: [...sessionTelemetry.recentOps],
  };
  for (const cb of telemetrySubscribers) {
    try {
      cb(copy);
    } catch {
      // Ignore
    }
  }
}

function pushOp(
  kind: 'read' | 'write' | 'realtime' | 'cache_hit' | 'error',
  count: number,
  source: string
): void {
  sessionTelemetry.recentOps = [
    { atMs: Date.now(), kind, count, source },
    ...sessionTelemetry.recentOps.slice(0, 39),
  ];
}

export function recordClientRead(count: number, source: string): void {
  const safe = Math.max(0, Math.trunc(count));
  if (safe <= 0) return;
  sessionTelemetry.readsEstimated += safe;
  pushOp('read', safe, source);
  notifyTelemetry();
}

export function recordClientWrite(count: number, source: string): void {
  const safe = Math.max(0, Math.trunc(count));
  if (safe <= 0) return;
  sessionTelemetry.writesEstimated += safe;
  pushOp('write', safe, source);
  notifyTelemetry();
}

export function recordClientCacheHit(source: string): void {
  sessionTelemetry.cacheHits += 1;
  pushOp('cache_hit', 1, source);
  notifyTelemetry();
}

export function recordClientError(category: ServiceErrorCategory, source: string): void {
  sessionTelemetry.errorsByCategory[category] =
    (sessionTelemetry.errorsByCategory[category] ?? 0) + 1;
  pushOp('error', 1, `${source} (${category})`);
  notifyTelemetry();
}

export function getSessionTelemetrySnapshot(): SessionTelemetrySnapshot {
  return {
    ...sessionTelemetry,
    errorsByCategory: { ...sessionTelemetry.errorsByCategory },
    recentOps: [...sessionTelemetry.recentOps],
  };
}

export function resetSessionTelemetry(): void {
  sessionTelemetry = {
    startedAtMs: Date.now(),
    readsEstimated: 0,
    writesEstimated: 0,
    realtimeEvents: 0,
    cacheHits: 0,
    errorsByCategory: {},
    recentOps: [],
  };
  notifyTelemetry();
}

export function subscribeSessionTelemetry(
  listener: (snap: SessionTelemetrySnapshot) => void
): () => void {
  telemetrySubscribers.add(listener);
  listener(getSessionTelemetrySnapshot());
  return () => {
    telemetrySubscribers.delete(listener);
  };
}
