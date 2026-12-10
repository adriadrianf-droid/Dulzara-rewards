import { BusinessDayKey, BusinessDaySchedule, ProgramSettings } from '../types/loyalty';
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
 * Returns true if the WhatsApp number is empty or still the unconfigured default placeholder (+573000000000).
 */
export function isPlaceholderWhatsappNumber(raw: string | undefined): boolean {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return true;
  return digits === '573000000000' || /^0+$/.test(digits);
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

export interface BusinessDayMeta {
  key: BusinessDayKey;
  label: string;
  shortLabel: string;
}

export const BUSINESS_DAYS: BusinessDayMeta[] = [
  { key: 'lunes', label: 'Lunes', shortLabel: 'Lun' },
  { key: 'martes', label: 'Martes', shortLabel: 'Mar' },
  { key: 'miercoles', label: 'Miércoles', shortLabel: 'Mié' },
  { key: 'jueves', label: 'Jueves', shortLabel: 'Jue' },
  { key: 'viernes', label: 'Viernes', shortLabel: 'Vie' },
  { key: 'sabado', label: 'Sábado', shortLabel: 'Sáb' },
  { key: 'domingo', label: 'Domingo', shortLabel: 'Dom' },
];

/**
 * Creates a neutral editable 7-day schedule template (all days disabled by default
 * so no hours are shown until explicitly activated by an administrator).
 */
export function createDefaultDailySchedule(
  existing?: BusinessDaySchedule[]
): BusinessDaySchedule[] {
  const byDay = new Map<BusinessDayKey, BusinessDaySchedule>();
  if (Array.isArray(existing)) {
    for (const item of existing) {
      if (item?.day) byDay.set(item.day, item);
    }
  }
  return BUSINESS_DAYS.map((meta) => {
    const found = byDay.get(meta.key);
    return {
      day: meta.key,
      enabled: Boolean(found?.enabled),
      openTime: found?.openTime || '09:00',
      closeTime: found?.closeTime || '18:00',
    };
  });
}

/**
 * Formats a 24-hour HH:MM string (e.g. "14:30") into clean Spanish 12-hour format ("2:30 p.m.").
 */
export function formatTime12hEs(hhmm: string): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((hhmm || '').trim());
  if (!match) return hhmm;
  const hour24 = Number(match[1]);
  const minutes = match[2];
  const period = hour24 >= 12 ? 'p.m.' : 'a.m.';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minutes} ${period}`;
}

/**
 * Groups consecutive enabled days with identical open/close times into a clean human-readable summary.
 * Example: "Lunes a viernes: 9:00 a.m. – 6:00 p.m. · Sábado: 10:00 a.m. – 2:00 p.m."
 */
export function formatDailyScheduleSummary(days: BusinessDaySchedule[]): string {
  const full = createDefaultDailySchedule(days);
  const enabledDays = full.filter((d) => d.enabled);
  if (enabledDays.length === 0) return '';

  interface ScheduleGroup {
    startIdx: number;
    endIdx: number;
    range: string;
  }

  const groups: ScheduleGroup[] = [];
  for (let i = 0; i < full.length; i++) {
    const item = full[i];
    if (!item.enabled) continue;
    const range = `${formatTime12hEs(item.openTime)} – ${formatTime12hEs(item.closeTime)}`;
    const prev = groups[groups.length - 1];
    if (prev && prev.endIdx === i - 1 && prev.range === range) {
      prev.endIdx = i;
    } else {
      groups.push({ startIdx: i, endIdx: i, range });
    }
  }

  return groups
    .map((g) => {
      const startLabel = BUSINESS_DAYS[g.startIdx].label;
      const endLabel = BUSINESS_DAYS[g.endIdx].label;
      if (g.startIdx === 0 && g.endIdx === 6) {
        return `Todos los días: ${g.range}`;
      }
      if (g.startIdx === g.endIdx) {
        return `${startLabel}: ${g.range}`;
      }
      if (g.endIdx === g.startIdx + 1) {
        return `${startLabel} y ${endLabel.toLowerCase()}: ${g.range}`;
      }
      return `${startLabel} a ${endLabel.toLowerCase()}: ${g.range}`;
    })
    .join(' · ');
}

export interface PublicBusinessHoursDisplay {
  /** Strictly false by default until enabled and configured by an administrator */
  visible: boolean;
  is24h: boolean;
  /** Compact one-line summary for footers, FAQ, and Terms (empty when visible === false) */
  summaryText: string;
  /** Detailed day-by-day rows when custom per-day schedule is active */
  dailyLines: { day: BusinessDayKey; label: string; value: string; enabled: boolean }[];
  /** Optional admin-configured support availability note */
  availabilityMessage: string;
  /** Optional admin-configured message confirming 24/7 availability of Dulzara Rewards */
  platformAlwaysAvailableMessage: string;
}

export const DEFAULT_24H_SUPPORT_LABEL = 'Atención por WhatsApp disponible las 24 horas';

/**
 * Single source of truth for displaying business hours & availability across the entire app.
 * Guarantees that NO schedule is shown publicly unless explicitly enabled and configured.
 */
export function resolvePublicBusinessHours(
  rawSettings: Partial<ProgramSettings> | null | undefined
): PublicBusinessHoursDisplay {
  const s = normalizeProgramSettings(rawSettings ?? DEFAULT_PROGRAM_SETTINGS);
  const availabilityMessage = (s.availabilityMessage || '').trim();
  const platformAlwaysAvailableMessage = (s.platformAlwaysAvailableMessage || '').trim();

  if (!s.businessHoursEnabled) {
    return {
      visible: false,
      is24h: false,
      summaryText: '',
      dailyLines: [],
      availabilityMessage,
      platformAlwaysAvailableMessage,
    };
  }

  if (s.businessHours24h) {
    const custom24h = (s.businessHours24hMessage || '').trim();
    return {
      visible: true,
      is24h: true,
      summaryText: custom24h || DEFAULT_24H_SUPPORT_LABEL,
      dailyLines: [],
      availabilityMessage,
      platformAlwaysAvailableMessage,
    };
  }

  const normalizedDaily = createDefaultDailySchedule(s.businessHoursDaily);
  const hasEnabledDays = normalizedDaily.some((d) => d.enabled);
  const customFreeText = (s.businessHours || '').trim();

  if (hasEnabledDays) {
    const autoSummary = formatDailyScheduleSummary(normalizedDaily);
    return {
      visible: true,
      is24h: false,
      summaryText: customFreeText || autoSummary,
      dailyLines: normalizedDaily.map((d, idx) => ({
        day: d.day,
        label: BUSINESS_DAYS[idx].label,
        enabled: d.enabled,
        value: d.enabled
          ? `${formatTime12hEs(d.openTime)} – ${formatTime12hEs(d.closeTime)}`
          : 'Sin atención',
      })),
      availabilityMessage,
      platformAlwaysAvailableMessage,
    };
  }

  if (customFreeText) {
    return {
      visible: true,
      is24h: false,
      summaryText: customFreeText,
      dailyLines: [],
      availabilityMessage,
      platformAlwaysAvailableMessage,
    };
  }

  return {
    visible: false,
    is24h: false,
    summaryText: '',
    dailyLines: [],
    availabilityMessage,
    platformAlwaysAvailableMessage,
  };
}
