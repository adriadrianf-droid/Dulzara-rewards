import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { resolveServerFirebaseProjectId } from './src/utils/firebaseConfigResolver';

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
  process.env.INITIAL_ADMIN_EMAIL || 'rosalessanjuancristian@gmail.com'
)
  .trim()
  .toLowerCase();

/**
 * Verifying Firebase ID tokens via verifyIdToken(token) needs NO IAM roles
 * and works on both AI Studio Starter Tier and user-owned Firebase Standard projects.
 */
const adminApp = FIREBASE_PROJECT_ID
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: FIREBASE_PROJECT_ID })
  : null;

// Simple in-memory rate limiter for auth & integration routes
const rateBucket = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = rateBucket.get(key);
  if (!entry || entry.resetAt <= now) {
    rateBucket.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

// Idempotency guard for future Dulzara Store order sync webhook
const processedWebhookIds = new Set<string>();

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Basic security headers compatible with AI Studio preview iframe
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Public health & architecture metadata (strictly non-sensitive)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'dulzara-rewards',
      phase: 1,
      firebaseProjectConfigured: Boolean(FIREBASE_PROJECT_ID),
      firebaseProjectId: FIREBASE_PROJECT_ID || null,
      storeIntegrationMode: 'manual_phase_1_adapter_ready',
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * Server-side Firebase ID Token verification for administrative access.
   * Rejects forged client flags and unverified emails.
   */
  app.post('/api/auth/verify-admin', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`verify-admin:${clientIp}`, 30, 60_000)) {
      res.status(429).json({ error: 'Demasiadas solicitudes. Intenta en un minuto.' });
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ authorized: false, error: 'Token de autenticación requerido.' });
      return;
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken || !adminApp) {
      res.status(503).json({
        authorized: false,
        error: 'Verificación del servidor no inicializada.',
      });
      return;
    }

    try {
      const decoded = await getAdminAuth(adminApp).verifyIdToken(idToken);
      const email = (decoded.email || '').toLowerCase();
      const emailVerified = Boolean(decoded.email_verified);
      const isBootstrapOwner = emailVerified && email === INITIAL_ADMIN_EMAIL;
      const hasAdminClaim = emailVerified && Boolean(decoded.admin === true || decoded.role === 'super_admin' || decoded.role === 'admin');

      res.json({
        authorized: isBootstrapOwner || hasAdminClaim,
        uid: decoded.uid,
        email,
        emailVerified,
        role: isBootstrapOwner ? 'super_admin' : hasAdminClaim ? (decoded.role || 'admin') : 'member',
        verificationSource: isBootstrapOwner
          ? 'server_bootstrap_owner'
          : hasAdminClaim
            ? 'server_custom_claim'
            : 'client_rbac_check_required',
      });
    } catch {
      res.status(401).json({
        authorized: false,
        error: 'Sesión inválida o expirada. Inicia sesión nuevamente.',
      });
    }
  });

  /**
   * Future integration adapter for Dulzara Store (independent Firebase project #1).
   * Enforces Bearer secret, timing-safe comparison, payload validation, and idempotency.
   * In Phase 1, records are NOT silently credited; it validates the contract and awaits Phase 2 activation.
   */
  app.post('/api/integrations/dulzara-store/order-sync', (req, res) => {
    const expectedSecret = process.env.DULZARA_STORE_WEBHOOK_SECRET?.trim();
    if (!expectedSecret) {
      res.status(503).json({
        status: 'not_configured',
        message: 'La integración automática con Dulzara Store se habilitará en fases posteriores.',
      });
      return;
    }

    const provided = (req.headers['x-dulzara-webhook-secret'] as string | undefined) || '';
    const a = Buffer.from(provided);
    const b = Buffer.from(expectedSecret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(403).json({ error: 'Origen no autorizado.' });
      return;
    }

    const { externalOrderId, eligibleSubtotalCop, memberCode, status } = req.body ?? {};
    if (
      typeof externalOrderId !== 'string' ||
      externalOrderId.trim().length < 2 ||
      typeof eligibleSubtotalCop !== 'number' ||
      !Number.isInteger(eligibleSubtotalCop) ||
      eligibleSubtotalCop < 0 ||
      typeof memberCode !== 'string' ||
      !/^DUL-[A-Z0-9]{6,12}$/.test(memberCode) ||
      typeof status !== 'string'
    ) {
      res.status(400).json({ error: 'Payload inválido para sincronización de pedido.' });
      return;
    }

    if (processedWebhookIds.has(externalOrderId)) {
      res.status(200).json({ status: 'duplicate_ignored', externalOrderId });
      return;
    }

    processedWebhookIds.add(externalOrderId);
    res.status(202).json({
      status: 'accepted_phase_1_stub',
      externalOrderId,
      message: 'Contrato validado e idempotencia verificada. La acreditación automática se activará en Fase 2.',
    });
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
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Dulzara Rewards server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
