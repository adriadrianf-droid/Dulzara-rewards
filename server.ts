import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { resolveServerFirebaseProjectId } from './src/utils/firebaseConfigResolver';
import {
  computeDirectAdminRedemptionPlan,
  computePurchaseCreditPlan,
  computeSettingsDiff,
} from './src/utils/operationsEngine';
import {
  validateBestieRequestAcceptance,
  validateBestieRequestCreation,
} from './src/utils/bestiesEngine';
import {
  checkOperationAllowedByEmergencyControls,
  computeManualPointsAdjustmentPlan,
  computeOrderAmountCorrectionPlan,
  hasAdminCapability,
  sanitizePlainText,
  validateProgramSettingsPayload,
  validateStrictObjectKeys,
} from './src/utils/securityGuard';
import {
  buildBrandedEmailHtml,
  createUnsubscribeToken,
  resolveEmailProviderStatus,
  verifyUnsubscribeToken,
} from './src/utils/emailProviderHelper';
import { DEFAULT_PROGRAM_SETTINGS, normalizeProgramSettings } from './src/utils/loyaltyRules';
import { AdminRole } from './src/types/loyalty';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Load project ID aligned with client Firebase config resolution
function resolveFirebaseProjectId(): string {
  let bundledProjectId = '';
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        bundledProjectId = String(parsed.projectId);
      }
    } catch {
      // Ignore malformed local file
    }
  }
  return resolveServerFirebaseProjectId(process.env, bundledProjectId);
}

const FIREBASE_PROJECT_ID = resolveFirebaseProjectId();
const INITIAL_ADMIN_EMAIL = (
  process.env.INITIAL_ADMIN_EMAIL || 'dulzara.bq@gmail.com'
)
  .trim()
  .toLowerCase();

const BOOTSTRAP_OWNER_EMAILS = new Set(
  [
    INITIAL_ADMIN_EMAIL,
    'dulzara.bq@gmail.com',
    'rosalessanjuancristian@gmail.com',
  ].filter(Boolean)
);

/**
 * Verifying Firebase ID tokens via verifyIdToken(token) needs NO IAM roles
 * and works on both AI Studio Starter Tier and user-owned Firebase Standard projects.
 */
const adminApp = FIREBASE_PROJECT_ID
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: FIREBASE_PROJECT_ID })
  : null;

function resolveFirestoreDatabaseId(): string {
  if (process.env.VITE_FIREBASE_DATABASE_ID) {
    return process.env.VITE_FIREBASE_DATABASE_ID.trim();
  }
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (parsed.firestoreDatabaseId) {
        return String(parsed.firestoreDatabaseId);
      }
    } catch {
      // ignore
    }
  }
  return '(default)';
}

const FIRESTORE_DATABASE_ID = resolveFirestoreDatabaseId();
const MAX_CONCURRENT_COMM_DISPATCHES = 2;
let activeCommDispatches = 0;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 12_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// Sliding-window rate limiter keyed by BOTH IP and Account UID (prevents single-account abuse without penalizing shared Wi-Fi)
const rateBucket = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (rateBucket.size > 5000) {
    for (const [k, v] of rateBucket.entries()) {
      if (v.resetAt <= now) rateBucket.delete(k);
    }
  }
  const entry = rateBucket.get(key);
  if (!entry || entry.resetAt <= now) {
    rateBucket.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  entry.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function sendRateLimited(
  res: express.Response,
  retryAfterSec: number,
  message: string
): void {
  res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
  res.status(429).json({ error: message, retryAfterSec: Math.max(1, retryAfterSec) });
}

const VALID_ADMIN_ROLES = new Set<AdminRole>(['super_admin', 'admin', 'operator', 'viewer']);

async function verifyBearerUser(authHeader?: string) {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !adminApp) {
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 8192) return null;

  const decoded = await getAdminAuth(adminApp).verifyIdToken(idToken);
  const email = (decoded.email || '').toLowerCase();
  const emailVerified = Boolean(decoded.email_verified);
  const authTimeSec = typeof decoded.auth_time === 'number' ? decoded.auth_time : 0;
  const recentAuthSecondsAgo = Math.max(0, Math.floor(Date.now() / 1000) - authTimeSec);

  const isBootstrapOwner = emailVerified && BOOTSTRAP_OWNER_EMAILS.has(email);
  const claimRoleRaw = typeof decoded.role === 'string' ? decoded.role : '';
  const claimRole = VALID_ADMIN_ROLES.has(claimRoleRaw as AdminRole)
    ? (claimRoleRaw as AdminRole)
    : decoded.admin === true
      ? 'admin'
      : null;

  const resolvedRole: AdminRole | null = isBootstrapOwner
    ? 'super_admin'
    : emailVerified && claimRole
      ? claimRole
      : null;

  return {
    authorized: Boolean(resolvedRole),
    uid: decoded.uid,
    email,
    emailVerified,
    role: resolvedRole ?? ('member' as const),
    adminRole: resolvedRole,
    recentAuthSecondsAgo,
    verificationSource: isBootstrapOwner
      ? 'server_bootstrap_owner'
      : resolvedRole
        ? 'server_custom_claim'
        : 'firestore_rbac_doc_check',
  };
}

// Strict allowlists for POST payloads (prevents mass assignment, prototype pollution, and NoSQL operator injection)
const VALIDATE_CREDIT_KEYS = new Set([
  'invoiceNumber',
  'eligibleSubtotalCop',
  'buyerUserId',
  'buyerAccount',
  'pendingReferral',
  'referrerMonthlyRewardedCount',
  'buyerBestieProfile',
  'recipientBestieProfile',
  'activeBestieConnection',
  'activeBestieConnections',
  'bestieProfilesByUid',
  'isPromotionalOrder',
  'orderDateMs',
  'settings',
  'idempotencyKey',
]);

const VALIDATE_ADJUSTMENT_KEYS = new Set([
  'userId',
  'pointsDelta',
  'reason',
  'account',
  'settings',
  'reinforcedConfirmed',
]);

const VALIDATE_CORRECTION_KEYS = new Set([
  'order',
  'newEligibleSubtotalCop',
  'buyerAvailablePoints',
  'bestieAvailablePoints',
  'reason',
  'settings',
]);

const VALIDATE_BESTIE_KEYS = new Set([
  'action',
  'targetUid',
  'fromBestieProfile',
  'toBestieProfile',
  'existingPendingRequests',
  'existingActiveConnections',
  'fromActiveConnectionsCount',
  'toActiveConnectionsCount',
  'requestRecord',
  'settings',
]);

const VALIDATE_SETTINGS_KEYS = new Set([
  'previousSettings',
  'nextSettings',
  'reason',
  'restoredFromVersion',
]);

const VALIDATE_DIRECT_REDEEM_KEYS = new Set([
  'userId',
  'invoiceNumber',
  'orderSubtotalCop',
  'pointsToUse',
  'customerAuthorized',
  'isPromotionalOrder',
  'redemptionsThisMonth',
  'account',
  'settings',
]);

const SEND_EMAIL_COMM_KEYS = new Set([
  'category',
  'brandName',
  'senderName',
  'replyTo',
  'footerNote',
  'storeUrl',
  'recipients',
]);

const UNSUBSCRIBE_SECRET =
  (process.env.UNSUBSCRIBE_SIGNING_SECRET || '').trim() ||
  `dulzara-unsub-${FIREBASE_PROJECT_ID || 'local'}-v1`;

// Idempotency memory cache (10 minutes) preventing accidental double-click / retry duplicates
const processedCreditIdempotencyKeys = new Map<string, number>();

export function buildSecurityCspHeader(): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com https://www.google.com https://www.recaptcha.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://www.google.com https://www.recaptcha.net wss://*.firebaseio.com",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://www.google.com https://www.recaptcha.net",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb', strict: true }));

  // Hardened HTTP security headers compatible with Firebase Auth, Google Sign-In & AI Studio iframe
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Content-Security-Policy', buildSecurityCspHeader());
    if (IS_PROD) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // Strict origin check on mutating API requests (never wildcard CORS on authenticated APIs)
    if (req.path.startsWith('/api/') && req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      if (origin && host) {
        try {
          const parsedOrigin = new URL(origin);
          const expectedHost = String(host).split(',')[0].trim();
          if (parsedOrigin.host !== expectedHost) {
            res.status(403).json({ error: 'Origen no autorizado para esta operación.' });
            return;
          }
        } catch {
          res.status(403).json({ error: 'Encabezado Origin inválido.' });
          return;
        }
      }
    }
    next();
  });

  // Public health & non-sensitive runtime security status
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'dulzara-rewards',
      operatingModel: 'independent_whatsapp_manual',
      firebaseProjectConfigured: Boolean(FIREBASE_PROJECT_ID),
      firebaseProjectId: FIREBASE_PROJECT_ID || null,
      securityHeadersEnabled: true,
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * Server-side Firebase ID Token verification for administrative access.
   */
  app.post('/api/auth/verify-admin', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    const rl = checkRateLimit(`verify-admin:${clientIp}`, 35, 60_000);
    if (!rl.allowed) {
      sendRateLimited(res, rl.retryAfterSec, 'Demasiadas solicitudes. Intenta en un minuto.');
      return;
    }

    if (!req.headers.authorization?.startsWith('Bearer ')) {
      res.status(401).json({ authorized: false, error: 'Token de autenticación requerido.' });
      return;
    }

    if (!adminApp) {
      res.status(503).json({
        authorized: false,
        error: 'Verificación del servidor no inicializada.',
      });
      return;
    }

    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified) {
        res.status(401).json({ authorized: false, error: 'Token inválido.' });
        return;
      }
      res.json(verified);
    } catch {
      res.status(401).json({
        authorized: false,
        error: 'Sesión inválida o expirada. Inicia sesión nuevamente.',
      });
    }
  });

  /**
   * Server-side authoritative validation for purchase crediting.
   */
  app.post('/api/operations/validate-credit', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    const ipRl = checkRateLimit(`validate-credit-ip:${clientIp}`, 80, 60_000);
    if (!ipRl.allowed) {
      sendRateLimited(res, ipRl.retryAfterSec, 'Demasiadas solicitudes. Intenta en un minuto.');
      return;
    }

    const keyCheck = validateStrictObjectKeys(req.body, VALIDATE_CREDIT_KEYS);
    if (!keyCheck.valid) {
      res.status(400).json({
        error: 'Solicitud rechazada: contiene campos desconocidos o no permitidos.',
      });
      return;
    }

    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified || !hasAdminCapability(verified.adminRole, 'credit_purchase')) {
        res.status(403).json({ error: 'Tu rol no tiene permisos para acreditar compras.' });
        return;
      }

      const uidRl = checkRateLimit(`validate-credit-uid:${verified.uid}`, 40, 60_000);
      if (!uidRl.allowed) {
        sendRateLimited(
          res,
          uidRl.retryAfterSec,
          'Límite de frecuencia alcanzado para tu cuenta. Espera un minuto.'
        );
        return;
      }

      const {
        invoiceNumber,
        eligibleSubtotalCop,
        buyerUserId,
        buyerAccount,
        pendingReferral,
        referrerMonthlyRewardedCount,
        buyerBestieProfile,
        recipientBestieProfile,
        activeBestieConnection,
        activeBestieConnections,
        bestieProfilesByUid,
        isPromotionalOrder,
        orderDateMs,
        settings,
        idempotencyKey,
      } = req.body ?? {};

      if (typeof idempotencyKey === 'string' && idempotencyKey.trim()) {
        const cleanIdem = idempotencyKey.trim().slice(0, 120);
        const now = Date.now();
        const prevTs = processedCreditIdempotencyKeys.get(cleanIdem);
        if (prevTs && now - prevTs < 10 * 60 * 1000) {
          res.status(409).json({
            error: 'Esta solicitud de acreditación ya fue procesada recientemente (protección contra duplicación).',
          });
          return;
        }
        processedCreditIdempotencyKeys.set(cleanIdem, now);
      }

      const mergedSettings = normalizeProgramSettings({ ...DEFAULT_PROGRAM_SETTINGS, ...(settings || {}) });
      const emergencyCheck = checkOperationAllowedByEmergencyControls(
        mergedSettings,
        'credit_purchase'
      );
      if (!emergencyCheck.allowed) {
        res.status(423).json({ error: emergencyCheck.reason });
        return;
      }

      if (
        typeof invoiceNumber !== 'string' ||
        typeof eligibleSubtotalCop !== 'number' ||
        !Number.isFinite(eligibleSubtotalCop) ||
        eligibleSubtotalCop <= 0 ||
        eligibleSubtotalCop > 50_000_000 ||
        typeof buyerUserId !== 'string' ||
        buyerUserId.length < 4 ||
        buyerUserId.length > 128 ||
        !buyerAccount ||
        typeof buyerAccount.availablePoints !== 'number'
      ) {
        res.status(400).json({ error: 'Datos de acreditación incompletos o fuera de rango.' });
        return;
      }

      const plan = computePurchaseCreditPlan({
        invoiceNumber,
        eligibleSubtotalCop: Math.trunc(eligibleSubtotalCop),
        buyerUserId,
        buyerAccount,
        pendingReferral: pendingReferral ?? null,
        referrerMonthlyRewardedCount: Number(referrerMonthlyRewardedCount || 0),
        buyerBestieProfile: buyerBestieProfile ?? null,
        recipientBestieProfile: recipientBestieProfile ?? null,
        activeBestieConnection: activeBestieConnection ?? null,
        activeBestieConnections: Array.isArray(activeBestieConnections)
          ? activeBestieConnections
          : undefined,
        bestieProfilesByUid:
          bestieProfilesByUid && typeof bestieProfilesByUid === 'object'
            ? bestieProfilesByUid
            : undefined,
        isPromotionalOrder: Boolean(isPromotionalOrder),
        orderDateMs: typeof orderDateMs === 'number' ? orderDateMs : Date.now(),
        settings: mergedSettings,
      });

      if (!plan.valid) {
        res.status(400).json({ error: plan.error || 'Datos de compra inválidos.', plan });
        return;
      }

      res.json({
        validatedBy: verified.email,
        role: verified.role,
        plan,
      });
    } catch {
      res.status(401).json({ error: 'Sesión administrativa inválida o expirada.' });
    }
  });

  /**
   * Server-side validation for manual DulziPoints adjustments (blocks operators/viewers, enforces reserved-points & high threshold).
   */
  app.post('/api/operations/validate-adjustment', async (req, res) => {
    const keyCheck = validateStrictObjectKeys(req.body, VALIDATE_ADJUSTMENT_KEYS);
    if (!keyCheck.valid) {
      res.status(400).json({ error: 'Solicitud con campos no permitidos.' });
      return;
    }

    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified || !hasAdminCapability(verified.adminRole, 'adjust_points')) {
        res.status(403).json({
          error: 'Solo Propietarios o Administradores pueden realizar ajustes manuales de puntos.',
        });
        return;
      }

      const adjRl = checkRateLimit(`validate-adj-uid:${verified.uid}`, 25, 60_000);
      if (!adjRl.allowed) {
        sendRateLimited(
          res,
          adjRl.retryAfterSec,
          'Demasiados ajustes en un minuto. Espera un momento.'
        );
        return;
      }

      const { userId, pointsDelta, reason, account, settings, reinforcedConfirmed } = req.body ?? {};
      if (
        typeof userId !== 'string' ||
        typeof pointsDelta !== 'number' ||
        typeof reason !== 'string' ||
        !account ||
        typeof account.availablePoints !== 'number'
      ) {
        res.status(400).json({ error: 'Datos de ajuste inválidos.' });
        return;
      }

      const mergedSettings = { ...DEFAULT_PROGRAM_SETTINGS, ...(settings || {}) };
      const plan = computeManualPointsAdjustmentPlan({
        account,
        pointsDelta,
        reason,
        settings: mergedSettings,
      });

      if (!plan.valid) {
        res.status(400).json({ error: plan.error, plan });
        return;
      }

      if (plan.requiresReinforcedConfirmation && !reinforcedConfirmed) {
        res.status(400).json({
          error: `Ajuste elevado (>= ${plan.thresholdPoints} puntos): requiere confirmación reforzada explícita.`,
          requiresReinforcedConfirmation: true,
        });
        return;
      }

      res.json({
        validatedBy: verified.email,
        role: verified.role,
        plan,
      });
    } catch {
      res.status(401).json({ error: 'Sesión administrativa inválida o expirada.' });
    }
  });

  /**
   * Server-side validation for order amount corrections.
   */
  app.post('/api/operations/validate-order-correction', async (req, res) => {
    const keyCheck = validateStrictObjectKeys(req.body, VALIDATE_CORRECTION_KEYS);
    if (!keyCheck.valid) {
      res.status(400).json({ error: 'Solicitud con campos no permitidos.' });
      return;
    }

    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified || !hasAdminCapability(verified.adminRole, 'reverse_or_correct_order')) {
        res.status(403).json({ error: 'Tu rol no tiene permisos para corregir facturas.' });
        return;
      }

      const {
        order,
        newEligibleSubtotalCop,
        buyerAvailablePoints,
        bestieAvailablePoints,
        reason,
        settings,
      } = req.body ?? {};

      if (
        !order ||
        typeof newEligibleSubtotalCop !== 'number' ||
        typeof buyerAvailablePoints !== 'number' ||
        typeof reason !== 'string' ||
        reason.trim().length < 6
      ) {
        res.status(400).json({ error: 'Datos de corrección incompletos o motivo muy corto.' });
        return;
      }

      const plan = computeOrderAmountCorrectionPlan({
        order,
        newEligibleSubtotalCop,
        buyerAvailablePoints,
        bestieAvailablePoints:
          typeof bestieAvailablePoints === 'number' ? bestieAvailablePoints : 0,
        settings: { ...DEFAULT_PROGRAM_SETTINGS, ...(settings || {}) },
      });

      if (!plan.valid) {
        res.status(400).json({ error: plan.error, plan });
        return;
      }

      res.json({ validatedBy: verified.email, plan });
    } catch {
      res.status(401).json({ error: 'Sesión inválida o expirada.' });
    }
  });

  /**
   * Server-side validation for Dulzara Besties 2.0 member actions.
   */
  app.post('/api/besties/validate-action', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    const bestiesIpRl = checkRateLimit(`besties-ip:${clientIp}`, 60, 60_000);
    if (!bestiesIpRl.allowed) {
      sendRateLimited(res, bestiesIpRl.retryAfterSec, 'Demasiadas solicitudes. Intenta en un minuto.');
      return;
    }

    const keyCheck = validateStrictObjectKeys(req.body, VALIDATE_BESTIE_KEYS);
    if (!keyCheck.valid) {
      res.status(400).json({ valid: false, error: 'Solicitud con campos no permitidos.' });
      return;
    }

    if (!req.headers.authorization?.startsWith('Bearer ') || !adminApp) {
      res.status(401).json({ error: 'Debes iniciar sesión para gestionar tu conexión Bestie.' });
      return;
    }

    try {
      const idToken = req.headers.authorization.slice(7).trim();
      const decoded = await getAdminAuth(adminApp).verifyIdToken(idToken);
      const actorUid = decoded.uid;

      const bestiesUidRl = checkRateLimit(`besties-uid:${actorUid}`, 15, 60_000);
      if (!bestiesUidRl.allowed) {
        res.setHeader('Retry-After', String(bestiesUidRl.retryAfterSec));
        res.status(429).json({
          valid: false,
          error: 'Has realizado varias solicitudes Bestie seguidas. Espera un minuto.',
          retryAfterSec: bestiesUidRl.retryAfterSec,
        });
        return;
      }

      const {
        action,
        targetUid,
        fromBestieProfile,
        toBestieProfile,
        existingPendingRequests,
        existingActiveConnections,
        fromActiveConnectionsCount,
        toActiveConnectionsCount,
        requestRecord,
        settings,
      } = req.body ?? {};

      const mergedSettings = normalizeProgramSettings({ ...DEFAULT_PROGRAM_SETTINGS, ...(settings || {}) });
      const emergencyCheck = checkOperationAllowedByEmergencyControls(
        mergedSettings,
        'besties_link'
      );
      if (!emergencyCheck.allowed) {
        res.status(423).json({ valid: false, error: emergencyCheck.reason });
        return;
      }

      if (action === 'send_request') {
        if (typeof targetUid !== 'string' || !targetUid || targetUid.length > 128) {
          res.status(400).json({ valid: false, error: 'Destinataria inválida.' });
          return;
        }
        const check = validateBestieRequestCreation({
          fromUid: actorUid,
          toUid: targetUid,
          fromBestieProfile: fromBestieProfile ?? null,
          toBestieProfile: toBestieProfile ?? null,
          existingPendingRequests: Array.isArray(existingPendingRequests)
            ? existingPendingRequests
            : [],
          existingActiveConnections: Array.isArray(existingActiveConnections)
            ? existingActiveConnections
            : [],
          fromActiveConnectionsCount:
            typeof fromActiveConnectionsCount === 'number' ? fromActiveConnectionsCount : undefined,
          toActiveConnectionsCount:
            typeof toActiveConnectionsCount === 'number' ? toActiveConnectionsCount : undefined,
          settings: mergedSettings,
        });
        if (!check.valid) {
          res.status(400).json(check);
          return;
        }
        res.json({ valid: true, actorUid });
        return;
      }

      if (action === 'accept_request') {
        if (!requestRecord || typeof requestRecord.fromUserId !== 'string') {
          res.status(400).json({ valid: false, error: 'Solicitud inválida.' });
          return;
        }
        const check = validateBestieRequestAcceptance({
          actorUid,
          request: requestRecord,
          fromBestieProfile: fromBestieProfile ?? null,
          toBestieProfile: toBestieProfile ?? null,
          existingActiveConnections: Array.isArray(existingActiveConnections)
            ? existingActiveConnections
            : [],
          fromActiveConnectionsCount:
            typeof fromActiveConnectionsCount === 'number' ? fromActiveConnectionsCount : undefined,
          toActiveConnectionsCount:
            typeof toActiveConnectionsCount === 'number' ? toActiveConnectionsCount : undefined,
          settings: mergedSettings,
        });
        if (!check.valid) {
          res.status(400).json(check);
          return;
        }
        res.json({ valid: true, actorUid });
        return;
      }

      res.status(400).json({ valid: false, error: 'Acción Besties no reconocida.' });
    } catch {
      res.status(401).json({ valid: false, error: 'Sesión inválida o expirada.' });
    }
  });

  /**
   * Server-side authoritative validation for global economic settings changes.
   * Strictly restricted to Propietario / Administrador (edit_program_settings).
   */
  app.post('/api/settings/validate-update', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    const settingsRl = checkRateLimit(`settings-ip:${clientIp}`, 30, 60_000);
    if (!settingsRl.allowed) {
      sendRateLimited(res, settingsRl.retryAfterSec, 'Demasiadas solicitudes. Intenta en un minuto.');
      return;
    }

    const keyCheck = validateStrictObjectKeys(req.body, VALIDATE_SETTINGS_KEYS);
    if (!keyCheck.valid) {
      res.status(400).json({ error: 'Solicitud de configuración con campos no permitidos.' });
      return;
    }

    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified || !hasAdminCapability(verified.adminRole, 'edit_program_settings')) {
        res.status(403).json({
          error: 'Solo Propietarios o Administradores autorizados pueden modificar las reglas económicas.',
        });
        return;
      }

      const { previousSettings, nextSettings, reason } = req.body ?? {};
      if (!nextSettings || typeof nextSettings !== 'object') {
        res.status(400).json({ error: 'Configuración nueva requerida.' });
        return;
      }
      if (typeof reason !== 'string' || reason.trim().length < 5) {
        res.status(400).json({
          error: 'Ingresa un motivo claro del cambio para el historial de versiones (mínimo 5 caracteres).',
        });
        return;
      }

      const validation = validateProgramSettingsPayload(nextSettings);
      if (!validation.valid) {
        res.status(400).json({
          error: validation.errors[0] || 'La configuración contiene valores fuera de rango.',
          errors: validation.errors,
          warnings: validation.warnings,
        });
        return;
      }

      const prevNormalized = normalizeProgramSettings(previousSettings || DEFAULT_PROGRAM_SETTINGS);
      const nextNormalized = normalizeProgramSettings(nextSettings);
      const diffs = computeSettingsDiff(prevNormalized, nextNormalized);

      res.json({
        validatedBy: verified.email,
        role: verified.role,
        diffs,
        warnings: validation.warnings,
      });
    } catch {
      res.status(401).json({ error: 'Sesión administrativa inválida o expirada.' });
    }
  });

  /**
   * Server-side authoritative validation for direct admin point redemptions (without prior member code).
   */
  app.post('/api/operations/validate-direct-redeem', async (req, res) => {
    const keyCheck = validateStrictObjectKeys(req.body, VALIDATE_DIRECT_REDEEM_KEYS);
    if (!keyCheck.valid) {
      res.status(400).json({ error: 'Solicitud de canje directo con campos no permitidos.' });
      return;
    }

    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified || !hasAdminCapability(verified.adminRole, 'direct_redeem')) {
        res.status(403).json({
          error: 'Tu rol no tiene permisos para aplicar canjes directos de puntos.',
        });
        return;
      }

      const directRl = checkRateLimit(`direct-redeem-uid:${verified.uid}`, 40, 60_000);
      if (!directRl.allowed) {
        sendRateLimited(
          res,
          directRl.retryAfterSec,
          'Demasiadas operaciones de canje. Espera un minuto.'
        );
        return;
      }

      const {
        userId,
        invoiceNumber,
        orderSubtotalCop,
        pointsToUse,
        customerAuthorized,
        isPromotionalOrder,
        redemptionsThisMonth,
        account,
        settings,
      } = req.body ?? {};

      if (
        typeof userId !== 'string' ||
        userId.length < 4 ||
        typeof invoiceNumber !== 'string' ||
        typeof orderSubtotalCop !== 'number' ||
        typeof pointsToUse !== 'number' ||
        !account ||
        typeof account.availablePoints !== 'number'
      ) {
        res.status(400).json({ error: 'Datos incompletos para aplicar el canje de puntos.' });
        return;
      }

      const mergedSettings = normalizeProgramSettings({
        ...DEFAULT_PROGRAM_SETTINGS,
        ...(settings || {}),
      });
      const plan = computeDirectAdminRedemptionPlan({
        invoiceNumber,
        orderSubtotalCop,
        pointsToUse,
        customerAuthorized: Boolean(customerAuthorized),
        isPromotionalOrder: Boolean(isPromotionalOrder),
        redemptionsThisMonth:
          typeof redemptionsThisMonth === 'number' ? redemptionsThisMonth : 0,
        account,
        settings: mergedSettings,
      });

      if (!plan.valid) {
        res.status(400).json({ error: plan.error || 'No se puede aplicar el canje.', plan });
        return;
      }

      res.json({
        validatedBy: verified.email,
        role: verified.role,
        plan,
      });
    } catch {
      res.status(401).json({ error: 'Sesión administrativa inválida o expirada.' });
    }
  });

  /**
   * Honest external email provider configuration status (admin-only, never exposes API keys).
   */
  app.get('/api/communications/status', async (req, res) => {
    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified || !hasAdminCapability(verified.adminRole, 'view_dashboard')) {
        res.status(403).json({ error: 'Acceso restringido a administradores autorizados.' });
        return;
      }
      const status = resolveEmailProviderStatus(process.env);
      res.json(status);
    } catch {
      res.status(401).json({ error: 'Sesión administrativa inválida o expirada.' });
    }
  });

  /**
   * Admin-only real runtime diagnostics (Node memory, uptime, Firebase target, email provider, concurrency).
   * Strictly reports real measured server state — zero simulated or invented numbers.
   */
  app.get('/api/system/runtime-status', async (req, res) => {
    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified || !hasAdminCapability(verified.adminRole, 'view_dashboard')) {
        res.status(403).json({ error: 'Acceso restringido a administradores autorizados.' });
        return;
      }
      const mem = process.memoryUsage();
      const emailStatus = resolveEmailProviderStatus(process.env);
      const emailFreeLimits =
        emailStatus.provider === 'brevo'
          ? { dailyLimit: 300, monthlyLimit: null, label: '300 correos/día (Brevo Free)' }
          : emailStatus.provider === 'resend'
            ? { dailyLimit: 100, monthlyLimit: 3000, label: '100/día · 3.000/mes (Resend Free)' }
            : { dailyLimit: 0, monthlyLimit: 0, label: 'Sin proveedor conectado' };

      res.json({
        status: 'ok',
        environment: IS_PROD ? 'production' : 'development',
        nodeVersion: process.version,
        uptimeSeconds: Math.floor(process.uptime()),
        memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        memoryHeapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
        firebaseProjectId: FIREBASE_PROJECT_ID || null,
        firestoreDatabaseId: FIRESTORE_DATABASE_ID,
        adminSdkMode: 'token_verification_only',
        emailProvider: {
          configured: emailStatus.configured,
          provider: emailStatus.provider,
          fromAddress: emailStatus.fromAddress || null,
          limits: emailFreeLimits,
        },
        concurrency: {
          activeCommDispatches,
          maxConcurrentCommDispatches: MAX_CONCURRENT_COMM_DISPATCHES,
          rateLimitBucketsActive: rateBucket.size,
        },
        measuredAt: new Date().toISOString(),
      });
    } catch {
      res.status(401).json({ error: 'Sesión administrativa inválida o expirada.' });
    }
  });

  /**
   * Real external email dispatch via Brevo or Resend API.
   * NEVER simulates or marks emails as sent without real provider HTTP 2xx confirmation.
   */
  app.post('/api/communications/send', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    const commRl = checkRateLimit(`comm-send-ip:${clientIp}`, 12, 60_000);
    if (!commRl.allowed) {
      sendRateLimited(
        res,
        commRl.retryAfterSec,
        'Límite de frecuencia de envíos alcanzado. Espera un minuto.'
      );
      return;
    }

    const keyCheck = validateStrictObjectKeys(req.body, SEND_EMAIL_COMM_KEYS);
    if (!keyCheck.valid) {
      res.status(400).json({ error: 'Solicitud de envío con campos no permitidos.' });
      return;
    }

    if (activeCommDispatches >= MAX_CONCURRENT_COMM_DISPATCHES) {
      res.setHeader('Retry-After', '10');
      res.status(503).json({
        error:
          'Ya hay otros envíos de correo en progreso. Espera unos segundos para no saturar el servidor ni el proveedor.',
      });
      return;
    }

    activeCommDispatches += 1;
    try {
      const verified = await verifyBearerUser(req.headers.authorization);
      if (!verified || !hasAdminCapability(verified.adminRole, 'send_communications')) {
        res.status(403).json({
          error: 'Solo Propietarios o Administradores pueden enviar correos masivos o comunicados.',
        });
        return;
      }

      const providerStatus = resolveEmailProviderStatus(process.env);
      if (!providerStatus.configured) {
        res.status(503).json({
          configured: false,
          provider: 'none',
          error:
            'No hay ningún proveedor real de correo electrónico configurado en el servidor (Brevo o Resend). No se simuló ni registró ningún envío como entregado.',
          missingEnvVars: providerStatus.missingEnvVars,
        });
        return;
      }

      const {
        brandName,
        senderName,
        replyTo,
        footerNote,
        storeUrl,
        recipients,
      } = req.body ?? {};

      if (!Array.isArray(recipients) || recipients.length === 0 || recipients.length > 100) {
        res.status(400).json({
          error: 'Debes enviar entre 1 y 100 destinatarias por lote.',
        });
        return;
      }

      const appBaseUrl = (
        process.env.APP_URL ||
        `${req.protocol}://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'}`
      ).replace(/\/$/, '');

      const effectiveBrand = sanitizePlainText(brandName || 'Dulzara Rewards', 80) || 'Dulzara Rewards';
      const effectiveSenderName =
        sanitizePlainText(senderName || providerStatus.fromName || effectiveBrand, 80) || effectiveBrand;
      const effectiveReplyTo =
        typeof replyTo === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo.trim())
          ? replyTo.trim()
          : providerStatus.replyTo || undefined;
      const effectiveFooter = sanitizePlainText(footerNote || '', 240);
      const effectiveStoreUrl =
        typeof storeUrl === 'string' && /^https?:\/\//i.test(storeUrl.trim())
          ? storeUrl.trim().slice(0, 240)
          : undefined;

      const results: {
        uid: string;
        email: string;
        status: 'sent' | 'failed';
        providerMessageId?: string;
        error?: string;
      }[] = [];

      for (const item of recipients) {
        const uid = sanitizePlainText(item?.uid, 128);
        const email = typeof item?.email === 'string' ? item.email.trim().toLowerCase() : '';
        const name = sanitizePlainText(item?.name || 'Clienta Dulzara', 100);
        const subject = sanitizePlainText(item?.subject, 160);
        const body = sanitizePlainText(item?.body, 4000);

        if (!uid || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || subject.length < 2 || body.length < 4) {
          results.push({
            uid: uid || 'unknown',
            email,
            status: 'failed',
            error: 'Datos de destinataria o contenido incompletos.',
          });
          continue;
        }

        const unsubToken = createUnsubscribeToken({
          uid,
          email,
          secret: UNSUBSCRIBE_SECRET,
        });
        const unsubscribeUrl = `${appBaseUrl}/comunicaciones/baja?token=${encodeURIComponent(unsubToken)}`;
        const htmlContent = buildBrandedEmailHtml({
          brandName: effectiveBrand,
          subject,
          bodyText: body,
          footerNote: effectiveFooter,
          unsubscribeUrl,
          storeUrl: effectiveStoreUrl,
        });
        const textContent = `${body}\n\n---\n${effectiveFooter}\nCancelar suscripción: ${unsubscribeUrl}`;

        try {
          if (providerStatus.provider === 'brevo') {
            const brevoPayload: Record<string, unknown> = {
              sender: { name: effectiveSenderName, email: providerStatus.fromAddress },
              to: [{ email, name }],
              subject,
              htmlContent,
              textContent,
              headers: {
                'List-Unsubscribe': `<${unsubscribeUrl}>`,
              },
            };
            if (effectiveReplyTo) {
              brevoPayload.replyTo = { email: effectiveReplyTo, name: effectiveSenderName };
            }
            const resp = await fetchWithTimeout('https://api.brevo.com/v3/smtp/email', {
              method: 'POST',
              headers: {
                'api-key': process.env.BREVO_API_KEY || '',
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify(brevoPayload),
            });
            const data = (await resp.json().catch(() => ({}))) as { messageId?: string; message?: string };
            if (!resp.ok) {
              results.push({
                uid,
                email,
                status: 'failed',
                error: data.message || `Brevo respondió HTTP ${resp.status}.`,
              });
            } else {
              results.push({
                uid,
                email,
                status: 'sent',
                providerMessageId: data.messageId || undefined,
              });
            }
          } else if (providerStatus.provider === 'resend') {
            const resendPayload: Record<string, unknown> = {
              from: `${effectiveSenderName} <${providerStatus.fromAddress}>`,
              to: [email],
              subject,
              html: htmlContent,
              text: textContent,
              headers: {
                'List-Unsubscribe': `<${unsubscribeUrl}>`,
              },
            };
            if (effectiveReplyTo) {
              resendPayload.reply_to = effectiveReplyTo;
            }
            const resp = await fetchWithTimeout('https://api.resend.com/emails', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${process.env.RESEND_API_KEY || ''}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(resendPayload),
            });
            const data = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
            if (!resp.ok) {
              results.push({
                uid,
                email,
                status: 'failed',
                error: data.message || `Resend respondió HTTP ${resp.status}.`,
              });
            } else {
              results.push({
                uid,
                email,
                status: 'sent',
                providerMessageId: data.id || undefined,
              });
            }
          }
        } catch (err) {
          const isTimeout = err instanceof Error && err.name === 'AbortError';
          results.push({
            uid,
            email,
            status: 'failed',
            error: isTimeout
              ? 'El proveedor de correo tardó más de 12 s en responder (tiempo agotado).'
              : err instanceof Error
                ? err.message
                : 'Error de red al conectar con el proveedor.',
          });
        }
      }

      const sentCount = results.filter((r) => r.status === 'sent').length;
      const failedCount = results.length - sentCount;

      res.json({
        configured: true,
        provider: providerStatus.provider,
        sentCount,
        failedCount,
        results,
      });
    } catch {
      res.status(401).json({ error: 'Sesión administrativa inválida o expirada.' });
    } finally {
      activeCommDispatches = Math.max(0, activeCommDispatches - 1);
    }
  });

  /**
   * Public verification of HMAC-signed 1-click unsubscribe links (returns masked email only, zero PII leak).
   */
  app.get('/api/communications/verify-unsubscribe', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const verified = verifyUnsubscribeToken(token, UNSUBSCRIBE_SECRET);
    if (!verified.valid) {
      res.status(400).json(verified);
      return;
    }
    res.json(verified);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Dulzara Rewards server listening on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.DULZARA_SKIP_SERVER_LISTEN !== '1') {
  void startServer();
}
