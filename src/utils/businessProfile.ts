import { ProgramSettings } from '../types/loyalty';
import {
  buildWhatsappContactUrl,
  DEFAULT_PROGRAM_SETTINGS,
  formatCop,
  normalizeProgramSettings,
} from './loyaltyRules';

export const DEFAULT_OFFICIAL_FAVICON =
  '/assets/aistudio/Imagotipo_wBackground_0bc4ca85.png';

export interface InternationalWhatsappValidation {
  valid: boolean;
  normalized: string;
  digitsOnly: string;
  displayFormatted: string;
  error?: string;
}

/**
 * Validates and normalizes an international WhatsApp Business number (E.164 format, e.g. +573001234567).
 * Strictly requires international calling prefix (+ followed by 10 to 15 digits, never starting with 0).
 */
export function validateInternationalWhatsapp(raw: string): InternationalWhatsappValidation {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalized: '',
      digitsOnly: '',
      displayFormatted: '',
      error: 'Ingresa el número oficial de WhatsApp con indicativo internacional (ej. +573001234567).',
    };
  }

  if (!trimmed.startsWith('+')) {
    const digits = trimmed.replace(/\D/g, '');
    return {
      valid: false,
      normalized: digits ? `+${digits}` : '',
      digitsOnly: digits,
      displayFormatted: trimmed,
      error: 'El número de WhatsApp debe iniciar con el indicativo internacional usando "+" (ej. +57 para Colombia).',
    };
  }

  // Allow spaces, hyphens, parentheses for typing ergonomics, reject letters/scripts
  if (!/^\+[\d\s()-]+$/.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      digitsOnly: '',
      displayFormatted: trimmed,
      error: 'El número de WhatsApp solo puede contener "+", dígitos y separadores básicos.',
    };
  }

  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.startsWith('0')) {
    return {
      valid: false,
      normalized: '',
      digitsOnly,
      displayFormatted: trimmed,
      error: 'El indicativo internacional de WhatsApp no puede empezar por 0 (usa +57 para Colombia).',
    };
  }

  if (digitsOnly.length < 10 || digitsOnly.length > 15) {
    return {
      valid: false,
      normalized: `+${digitsOnly}`,
      digitsOnly,
      displayFormatted: trimmed,
      error: 'El número internacional de WhatsApp debe tener entre 10 y 15 dígitos incluyendo el indicativo (ej. +573001234567).',
    };
  }

  const normalized = `+${digitsOnly}`;
  return {
    valid: true,
    normalized,
    digitsOnly,
    displayFormatted: formatInternationalWhatsappDisplay(normalized),
  };
}

/**
 * Formats an E.164 WhatsApp number into an easy-to-scan display string (e.g. +57 300 123 4567).
 */
export function formatInternationalWhatsappDisplay(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('57') && digits.length === 12) {
    return `+57 ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
  }
  if (digits.length >= 11) {
    const cc = digits.slice(0, digits.length - 10);
    const local = digits.slice(-10);
    return `+${cc} ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
  }
  return `+${digits}`;
}

/**
 * Allows empty strings, valid http(s) URLs, or local /assets/ static paths while blocking javascript:/data: URLs.
 */
export function isSafeHttpOrAssetUrl(raw: string | undefined): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/assets/') && !trimmed.includes('..') && !/[<>"'`]/.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export interface WhatsappTemplateVariables {
  marca?: string;
  tienda?: string;
  nombre?: string;
  codigo?: string;
  codigo_canje?: string;
  puntos?: string | number;
  descuento?: string;
}

/**
 * Replaces supported {{variable}} placeholders in WhatsApp default messages cleanly.
 */
export function renderWhatsappMessageTemplate(
  template: string,
  vars: WhatsappTemplateVariables
): string {
  const map: Record<string, string> = {
    '{{marca}}': vars.marca ?? DEFAULT_PROGRAM_SETTINGS.brandName,
    '{{tienda}}': vars.tienda ?? DEFAULT_PROGRAM_SETTINGS.storeName ?? 'Dulzara Store',
    '{{nombre}}': vars.nombre ?? '',
    '{{codigo}}': vars.codigo ?? '',
    '{{codigo_canje}}': vars.codigo_canje ?? '',
    '{{puntos}}': vars.puntos !== undefined ? String(vars.puntos) : '',
    '{{descuento}}': vars.descuento ?? '',
  };

  let out = template;
  for (const [token, value] of Object.entries(map)) {
    out = out.split(token).join(value);
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

export type BusinessWhatsappKind = 'inquiry' | 'member_help' | 'member_id' | 'redemption';

/**
 * Single centralized builder for ALL WhatsApp Business links across the entire platform.
 * Always reads settings.whatsappNumber and settings' configurable message templates.
 */
export function buildBusinessWhatsappUrl(
  rawSettings: Partial<ProgramSettings> | null | undefined,
  kind: BusinessWhatsappKind,
  vars?: {
    displayName?: string;
    memberCode?: string;
    redemptionCode?: string;
    pointsReserved?: number;
    copValue?: number;
    customMessageOverride?: string;
  }
): string {
  const s = normalizeProgramSettings(rawSettings ?? DEFAULT_PROGRAM_SETTINGS);
  const storeName = s.storeName || 'Dulzara Store';
  let template = '';

  if (vars?.customMessageOverride?.trim()) {
    template = vars.customMessageOverride.trim();
  } else {
    switch (kind) {
      case 'inquiry':
        template =
          s.whatsappDefaultInquiryMessage ||
          DEFAULT_PROGRAM_SETTINGS.whatsappDefaultInquiryMessage ||
          'Hola, quiero conocer más sobre {{marca}}.';
        break;
      case 'member_help':
        template =
          s.whatsappDefaultMemberHelpMessage ||
          DEFAULT_PROGRAM_SETTINGS.whatsappDefaultMemberHelpMessage ||
          'Hola, soy {{nombre}} (Miembro {{codigo}}) y quiero ayuda con {{marca}}.';
        break;
      case 'member_id':
        template =
          s.whatsappDefaultMemberIdMessage ||
          DEFAULT_PROGRAM_SETTINGS.whatsappDefaultMemberIdMessage ||
          '¡Hola! Acabo de crear mi tarjeta en {{marca}}. Mi nombre es {{nombre}} y mi ID de miembro es {{codigo}} para sumar mis puntos.';
        break;
      case 'redemption':
        template =
          s.whatsappDefaultRedemptionMessage ||
          DEFAULT_PROGRAM_SETTINGS.whatsappDefaultRedemptionMessage ||
          '¡Hola! Soy {{nombre}} ({{codigo}}) y quiero usar mi código de canje {{codigo_canje}} por {{puntos}} DulziPoints ({{descuento}} de descuento) en mi pedido.';
        break;
    }
  }

  const rendered = renderWhatsappMessageTemplate(template, {
    marca: s.brandName,
    tienda: storeName,
    nombre: vars?.displayName || 'Clienta',
    codigo: vars?.memberCode || '',
    codigo_canje: vars?.redemptionCode || '',
    puntos: vars?.pointsReserved ?? '',
    descuento: vars?.copValue !== undefined ? formatCop(vars.copValue, true) : '',
  });

  return buildWhatsappContactUrl(s.whatsappNumber, rendered);
}

export interface ActiveSocialChannel {
  id: 'instagram' | 'tiktok' | 'facebook';
  label: string;
  url: string;
}

/**
 * Returns only enabled social media channels that have a valid HTTP(S) URL.
 */
export function getActiveSocialChannels(
  rawSettings: Partial<ProgramSettings> | null | undefined
): ActiveSocialChannel[] {
  const s = normalizeProgramSettings(rawSettings ?? DEFAULT_PROGRAM_SETTINGS);
  const channels: ActiveSocialChannel[] = [];

  if (s.instagramEnabled && s.instagramUrl && /^https?:\/\/.+/i.test(s.instagramUrl)) {
    channels.push({ id: 'instagram', label: 'Instagram', url: s.instagramUrl });
  }
  if (s.tiktokEnabled && s.tiktokUrl && /^https?:\/\/.+/i.test(s.tiktokUrl)) {
    channels.push({ id: 'tiktok', label: 'TikTok', url: s.tiktokUrl });
  }
  if (s.facebookEnabled && s.facebookUrl && /^https?:\/\/.+/i.test(s.facebookUrl)) {
    channels.push({ id: 'facebook', label: 'Facebook', url: s.facebookUrl });
  }

  return channels;
}

/**
 * Synchronizes document title and favicon links dynamically in the browser
 * whenever business branding settings change in Firestore.
 */
export function syncDocumentBrandMetadata(
  rawSettings: Partial<ProgramSettings> | null | undefined
): void {
  if (typeof document === 'undefined') return;
  const s = normalizeProgramSettings(rawSettings ?? DEFAULT_PROGRAM_SETTINGS);

  const nextTitle = `${s.brandName} — Club Oficial de Belleza y Fidelización`;
  if (document.title !== nextTitle) {
    document.title = nextTitle;
  }

  const desiredFavicon =
    s.faviconUrl && isSafeHttpOrAssetUrl(s.faviconUrl)
      ? s.faviconUrl.trim()
      : DEFAULT_OFFICIAL_FAVICON;

  const selectors = [
    'link[rel="icon"]',
    'link[rel="shortcut icon"]',
    'link[rel="apple-touch-icon"]',
  ];
  for (const sel of selectors) {
    const linkEl = document.querySelector<HTMLLinkElement>(sel);
    if (linkEl && linkEl.getAttribute('href') !== desiredFavicon) {
      linkEl.setAttribute('href', desiredFavicon);
    }
  }
}
