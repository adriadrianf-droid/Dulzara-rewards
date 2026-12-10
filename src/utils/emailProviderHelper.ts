import crypto from 'node:crypto';

export type SupportedEmailProvider = 'brevo' | 'resend' | 'none';

export interface EmailProviderRuntimeStatus {
  configured: boolean;
  provider: SupportedEmailProvider;
  providerLabel: string;
  fromAddress: string;
  fromName: string;
  replyTo: string;
  freeTierSummary: string;
  missingEnvVars: string[];
}

export interface UnsubscribeTokenPayload {
  uid: string;
  email: string;
  exp: number;
}

/**
 * Inspects server environment variables to determine whether a real external
 * email provider (Brevo or Resend) is properly configured. Never exposes secrets.
 */
export function resolveEmailProviderStatus(
  env: Record<string, string | undefined>
): EmailProviderRuntimeStatus {
  const requested = (env.EMAIL_PROVIDER || '').trim().toLowerCase();
  const brevoKey = (env.BREVO_API_KEY || '').trim();
  const resendKey = (env.RESEND_API_KEY || '').trim();
  const fromAddress = (env.EMAIL_FROM_ADDRESS || '').trim();
  const fromName = (env.EMAIL_FROM_NAME || 'Dulzara Rewards').trim();
  const replyTo = (env.EMAIL_REPLY_TO || '').trim();

  let provider: SupportedEmailProvider = 'none';
  if (requested === 'brevo' || (!requested && brevoKey)) {
    provider = 'brevo';
  } else if (requested === 'resend' || (!requested && resendKey)) {
    provider = 'resend';
  }

  const missingEnvVars: string[] = [];
  if (provider === 'none') {
    missingEnvVars.push('EMAIL_PROVIDER (brevo o resend)', 'BREVO_API_KEY o RESEND_API_KEY', 'EMAIL_FROM_ADDRESS');
  } else if (provider === 'brevo') {
    if (!brevoKey) missingEnvVars.push('BREVO_API_KEY');
    if (!fromAddress) missingEnvVars.push('EMAIL_FROM_ADDRESS');
  } else if (provider === 'resend') {
    if (!resendKey) missingEnvVars.push('RESEND_API_KEY');
    if (!fromAddress) missingEnvVars.push('EMAIL_FROM_ADDRESS');
  }

  const configured =
    provider !== 'none' &&
    missingEnvVars.length === 0 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fromAddress);

  return {
    configured,
    provider: configured ? provider : 'none',
    providerLabel:
      provider === 'brevo'
        ? 'Brevo (Plan gratuito: hasta 300 correos/día)'
        : provider === 'resend'
          ? 'Resend (Plan gratuito: hasta 3.000 correos/mes)'
          : 'Sin proveedor conectado',
    fromAddress: configured ? fromAddress : '',
    fromName,
    replyTo,
    freeTierSummary:
      'Alternativas gratuitas compatibles sin activar facturación: Brevo (300 correos/día gratis con remitente verificado) o Resend (3.000 correos/mes gratis con dominio verificado).',
    missingEnvVars,
  };
}

/**
 * Escapes arbitrary plain text safely for HTML email rendering.
 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Masks an email address (e.g. ca***@gmail.com) for privacy-safe unsubscribe confirmation.
 */
export function maskEmailAddress(email: string): string {
  const clean = email.trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

/**
 * Signs an expiring HMAC-SHA256 unsubscribe token for 1-click marketing opt-out.
 */
export function createUnsubscribeToken(params: {
  uid: string;
  email: string;
  secret: string;
  ttlDays?: number;
  nowMs?: number;
}): string {
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = Math.max(1, params.ttlDays ?? 90) * 24 * 60 * 60 * 1000;
  const payload: UnsubscribeTokenPayload = {
    uid: params.uid,
    email: params.email.trim().toLowerCase(),
    exp: Math.floor((nowMs + ttlMs) / 1000),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', params.secret)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

/**
 * Verifies an HMAC-SHA256 unsubscribe token using constant-time comparison.
 */
export function verifyUnsubscribeToken(
  token: string,
  secret: string,
  nowMs = Date.now()
): { valid: boolean; uid?: string; emailMasked?: string; reason?: string } {
  if (!token || typeof token !== 'string' || !secret) {
    return { valid: false, reason: 'Enlace inválido o incompleto.' };
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'Formato de token inválido.' };
  }
  const [encodedPayload, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');

  const bufA = Buffer.from(providedSig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return { valid: false, reason: 'La firma del enlace no es válida.' };
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as UnsubscribeTokenPayload;
    if (!parsed.uid || !parsed.email || typeof parsed.exp !== 'number') {
      return { valid: false, reason: 'Datos del enlace incompletos.' };
    }
    if (parsed.exp < Math.floor(nowMs / 1000)) {
      return { valid: false, reason: 'Este enlace de baja ya expiró. Puedes actualizar tus preferencias desde tu perfil.' };
    }
    return {
      valid: true,
      uid: parsed.uid,
      emailMasked: maskEmailAddress(parsed.email),
    };
  } catch {
    return { valid: false, reason: 'No se pudo leer el enlace de baja.' };
  }
}

/**
 * Renders a clean, warm Dulzara editorial HTML email with mandatory unsubscribe link.
 */
export function buildBrandedEmailHtml(params: {
  brandName: string;
  subject: string;
  bodyText: string;
  footerNote: string;
  unsubscribeUrl: string;
  storeUrl?: string;
  storeName?: string;
}): string {
  const safeBrand = escapeHtml(params.brandName || 'Dulzara Rewards');
  const safeStoreName = escapeHtml(params.storeName || 'Dulzara Store');
  const safeSubject = escapeHtml(params.subject);
  const safeFooter = escapeHtml(
    params.footerNote ||
      'Recibes este mensaje porque formas parte de Dulzara Rewards.'
  );
  const safeUnsubUrl = escapeHtml(params.unsubscribeUrl);
  const paragraphsHtml = params.bodyText
    .split(/\n{2,}/)
    .map((para) => `<p style="margin:0 0 14px;line-height:1.6;color:#2a1f1d;font-size:15px;">${escapeHtml(para).replace(/\n/g, '<br/>')}</p>`)
    .join('');

  const storeButton = params.storeUrl
    ? `<div style="margin:22px 0 8px;"><a href="${escapeHtml(params.storeUrl)}" style="display:inline-block;background:#8c3d4d;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px;">Visitar ${safeStoreName}</a></div>`
    : '';

  return `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeSubject}</title></head>
<body style="margin:0;padding:24px 12px;background:#faf6f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #efe3df;border-radius:20px;overflow:hidden;">
    <div style="background:#8c3d4d;padding:22px 28px;color:#ffffff;">
      <div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;opacity:0.9;">${safeBrand}</div>
      <h1 style="margin:6px 0 0;font-size:20px;font-weight:600;line-height:1.3;">${safeSubject}</h1>
    </div>
    <div style="padding:26px 28px;">
      ${paragraphsHtml}
      ${storeButton}
    </div>
    <div style="padding:18px 28px;background:#fdfaf9;border-top:1px solid #f0e4e0;font-size:12px;color:#6e5a57;line-height:1.5;">
      <p style="margin:0 0 8px;">${safeFooter}</p>
      <p style="margin:0;">Si no deseas recibir más correos comerciales, puedes <a href="${safeUnsubUrl}" style="color:#8c3d4d;text-decoration:underline;">cancelar tu suscripción aquí</a> en cualquier momento.</p>
    </div>
  </div>
</body>
</html>`;
}
