import {
  AdminMemberBundle,
  CommunicationCategory,
  ProgramSettings,
  SettingsChangeDiff,
  TierId,
} from '../types/loyalty';
import {
  calculatePointsCopValue,
  DEFAULT_PROGRAM_SETTINGS,
  formatCop,
  getTierLabelFromSettings,
  normalizeProgramSettings,
} from './loyaltyRules';
import { evaluateMemberCommercialFlags, toMillis } from './operationsEngine';
import { getActiveConnectionsCount } from './bestiesEngine';

export interface CommunicationAudienceFilters {
  searchQuery: string;
  purchasesFilter: 'all' | 'zero' | 'one' | 'two_to_three' | 'four_plus';
  tenureFilter: 'all' | 'under_30d' | '30_to_90d' | 'over_90d';
  activityFilter: 'all' | 'active_30d' | 'inactive_30d' | 'inactive_60d' | 'inactive_90d';
  pointsFilter: 'all' | 'can_redeem' | 'has_points' | 'zero_points' | 'expiring_soon';
  tierFilter: 'all' | TierId;
  bestiesFilter: 'all' | 'has_besties' | 'no_besties' | 'power_besties_3plus';
  birthdayFilter: 'all' | 'today' | 'this_month' | 'has_birthdate';
  onlyMarketingOptIn: boolean;
}

export const DEFAULT_COMMUNICATION_FILTERS: CommunicationAudienceFilters = {
  searchQuery: '',
  purchasesFilter: 'all',
  tenureFilter: 'all',
  activityFilter: 'all',
  pointsFilter: 'all',
  tierFilter: 'all',
  bestiesFilter: 'all',
  birthdayFilter: 'all',
  onlyMarketingOptIn: true,
};

export interface CommunicationStarterTemplate {
  id: string;
  name: string;
  category: CommunicationCategory;
  subject: string;
  body: string;
}

export const COMMUNICATION_CATEGORY_LABELS: Record<CommunicationCategory, string> = {
  promocion: 'Promoción comercial',
  novedades: 'Novedades y lanzamientos',
  puntos_disponibles: 'Recordatorio de puntos disponibles',
  puntos_por_vencer: 'Alerta de puntos próximos a vencer',
  recompra: 'Incentivo de recompra',
  besties: 'Beneficios Dulzara Besties',
  cumpleanos: 'Felicitación de cumpleaños',
  cambio_programa: 'Comunicado de cambios en el programa',
  aviso_general: 'Aviso informativo del club',
};

export const PERSONALIZATION_TOKENS = [
  { token: '{{nombre}}', label: 'Primer nombre' },
  { token: '{{nombre_completo}}', label: 'Nombre completo' },
  { token: '{{saldo_puntos}}', label: 'Saldo de puntos' },
  { token: '{{equivalencia_cop}}', label: 'Valor en COP' },
  { token: '{{nivel}}', label: 'Nivel actual' },
  { token: '{{codigo_miembro}}', label: 'Código personal' },
  { token: '{{besties_activas}}', label: 'Besties vinculadas' },
  { token: '{{valor_punto}}', label: 'Valor de 1 punto' },
  { token: '{{tasa_puntos}}', label: 'Regla de acumulación' },
  { token: '{{tasa_besties}}', label: 'Regla Besties' },
  { token: '{{tienda_url}}', label: 'Enlace tienda' },
  { token: '{{marca}}', label: 'Nombre del club' },
] as const;

/**
 * Commercial / promotional categories strictly require marketingOptIn === true.
 * Operational notices (e.g. program changes or expiring points alerts) may reach active members
 * while still honoring marketing opt-in whenever the admin keeps the opt-in filter active.
 */
export function isCommercialCommunicationCategory(category: CommunicationCategory): boolean {
  return (
    category === 'promocion' ||
    category === 'novedades' ||
    category === 'recompra' ||
    category === 'besties' ||
    category === 'cumpleanos'
  );
}

/**
 * Parses a YYYY-MM-DD birthDate safely into { month, day } without timezone shifts.
 */
export function parseBirthMonthDay(birthDate?: string): { month: number; day: number } | null {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate.trim())) return null;
  const parts = birthDate.trim().split('-');
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day };
}

/**
 * Returns Colombia local { month, day } for accurate birthday matching.
 */
export function getColombiaMonthDay(nowMs = Date.now()): { month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  return {
    month: Number(parts.find((p) => p.type === 'month')?.value ?? '1'),
    day: Number(parts.find((p) => p.type === 'day')?.value ?? '1'),
  };
}

/**
 * Strict recipient eligibility check respecting Ley 1581 commercial authorization
 * and voluntary birthday data rules.
 */
export function isRecipientEligibleForCommunication(
  member: AdminMemberBundle,
  category: CommunicationCategory
): { eligible: boolean; reason?: string } {
  if (member.profile.status !== 'active') {
    return { eligible: false, reason: 'Cuenta suspendida o con solicitud de eliminación.' };
  }
  if (isCommercialCommunicationCategory(category) && member.profile.marketingOptIn !== true) {
    return {
      eligible: false,
      reason: 'La clienta no autorizó comunicaciones comerciales (marketingOptIn = false).',
    };
  }
  if (category === 'cumpleanos' && !parseBirthMonthDay(member.profile.birthDate)) {
    return {
      eligible: false,
      reason: 'La clienta no registró fecha de cumpleaños voluntariamente.',
    };
  }
  return { eligible: true };
}

/**
 * Filters members across purchases, tenure, activity, points, tier, Besties,
 * birthday, search query, and commercial opt-in authorization.
 */
export function filterCommunicationRecipients(params: {
  members: AdminMemberBundle[];
  category: CommunicationCategory;
  filters: CommunicationAudienceFilters;
  settings?: ProgramSettings;
  nowMs?: number;
}): {
  eligible: AdminMemberBundle[];
  excludedByConsentCount: number;
  excludedByBirthdayCount: number;
} {
  const settings = normalizeProgramSettings(params.settings ?? DEFAULT_PROGRAM_SETTINGS);
  const nowMs = params.nowMs ?? Date.now();
  const today = getColombiaMonthDay(nowMs);
  const dayMs = 24 * 60 * 60 * 1000;
  const q = params.filters.searchQuery.trim().toLowerCase();

  let excludedByConsentCount = 0;
  let excludedByBirthdayCount = 0;
  const eligible: AdminMemberBundle[] = [];

  for (const m of params.members) {
    if (m.profile.status !== 'active') continue;

    // Search filter
    if (q) {
      const matches =
        m.profile.displayName.toLowerCase().includes(q) ||
        m.profile.email.toLowerCase().includes(q) ||
        m.profile.memberCode.toLowerCase().includes(q) ||
        m.profile.whatsapp.toLowerCase().includes(q);
      if (!matches) continue;
    }

    // Purchases filter
    const orders = Math.max(0, Math.trunc(m.account.ordersCount ?? 0));
    if (params.filters.purchasesFilter === 'zero' && orders !== 0) continue;
    if (params.filters.purchasesFilter === 'one' && orders !== 1) continue;
    if (params.filters.purchasesFilter === 'two_to_three' && (orders < 2 || orders > 3)) continue;
    if (params.filters.purchasesFilter === 'four_plus' && orders < 4) continue;

    // Tenure (antigüedad) filter
    const createdMs = toMillis(m.profile.createdAt);
    const tenureDays = createdMs !== null ? Math.floor((nowMs - createdMs) / dayMs) : null;
    if (params.filters.tenureFilter === 'under_30d' && (tenureDays === null || tenureDays > 30)) continue;
    if (params.filters.tenureFilter === '30_to_90d' && (tenureDays === null || tenureDays <= 30 || tenureDays > 90)) continue;
    if (params.filters.tenureFilter === 'over_90d' && (tenureDays === null || tenureDays <= 90)) continue;

    // Activity filter
    const lastOrderMs = toMillis(m.account.lastOrderAt);
    const daysSinceOrder = lastOrderMs !== null ? Math.floor((nowMs - lastOrderMs) / dayMs) : null;
    if (params.filters.activityFilter === 'active_30d' && (daysSinceOrder === null || daysSinceOrder > 30)) continue;
    if (params.filters.activityFilter === 'inactive_30d' && (orders === 0 || daysSinceOrder === null || daysSinceOrder < 30)) continue;
    if (params.filters.activityFilter === 'inactive_60d' && (orders === 0 || daysSinceOrder === null || daysSinceOrder < 60)) continue;
    if (params.filters.activityFilter === 'inactive_90d' && (orders === 0 || daysSinceOrder === null || daysSinceOrder < 90)) continue;

    // Points filter
    const flags = evaluateMemberCommercialFlags(m.account, settings, nowMs);
    if (params.filters.pointsFilter === 'can_redeem' && !flags.hasRedeemablePoints) continue;
    if (params.filters.pointsFilter === 'has_points' && m.account.availablePoints <= 0) continue;
    if (params.filters.pointsFilter === 'zero_points' && m.account.availablePoints > 0) continue;
    if (params.filters.pointsFilter === 'expiring_soon' && !flags.hasExpiringPointsSoon) continue;

    // Tier filter
    if (params.filters.tierFilter !== 'all' && m.account.tierId !== params.filters.tierFilter) continue;

    // Besties filter
    const bestiesCount = getActiveConnectionsCount(m.bestieProfile);
    if (params.filters.bestiesFilter === 'has_besties' && bestiesCount <= 0) continue;
    if (params.filters.bestiesFilter === 'no_besties' && bestiesCount > 0) continue;
    if (params.filters.bestiesFilter === 'power_besties_3plus' && bestiesCount < 3) continue;

    // Birthday filter
    const bday = parseBirthMonthDay(m.profile.birthDate);
    if (params.filters.birthdayFilter === 'has_birthdate' && !bday) continue;
    if (params.filters.birthdayFilter === 'this_month' && (!bday || bday.month !== today.month)) continue;
    if (params.filters.birthdayFilter === 'today' && (!bday || bday.month !== today.month || bday.day !== today.day)) continue;

    // Strict commercial consent & birthday rules
    const mustRequireConsent =
      isCommercialCommunicationCategory(params.category) || params.filters.onlyMarketingOptIn;
    if (mustRequireConsent && m.profile.marketingOptIn !== true) {
      excludedByConsentCount += 1;
      continue;
    }

    if (params.category === 'cumpleanos' && !bday) {
      excludedByBirthdayCount += 1;
      continue;
    }

    eligible.push(m);
  }

  return { eligible, excludedByConsentCount, excludedByBirthdayCount };
}

/**
 * Renders dynamic personalization placeholders for a specific member using live ProgramSettings.
 */
export function renderCommunicationMessage(
  templateText: string,
  member: Pick<AdminMemberBundle, 'profile' | 'account' | 'bestieProfile'>,
  rawSettings?: Partial<ProgramSettings> | null
): string {
  const settings = normalizeProgramSettings(rawSettings ?? DEFAULT_PROGRAM_SETTINGS);
  const fullName = member.profile.displayName.trim() || 'Clienta Dulzara';
  const firstName = fullName.split(/\s+/)[0] || fullName;
  const availablePts = Math.max(0, Math.trunc(member.account.availablePoints));
  const copEq = calculatePointsCopValue(availablePts, settings.copValuePerPoint);
  const tierName = getTierLabelFromSettings(member.account.tierId, settings);
  const bestiesCount = getActiveConnectionsCount(member.bestieProfile);
  const ptsUnit = Math.max(1, settings.pointsPerEarnUnit ?? 1);
  const bestiePtsUnit = Math.max(1, settings.bestiesPointsPerUnit ?? 1);
  const bestieCopUnit = Math.max(100, settings.bestiesCopPerPoint ?? 2000);

  const replacements: Record<string, string> = {
    '{{nombre}}': firstName,
    '{{nombre_completo}}': fullName,
    '{{saldo_puntos}}': String(availablePts),
    '{{equivalencia_cop}}': formatCop(copEq, true),
    '{{nivel}}': tierName,
    '{{codigo_miembro}}': member.profile.memberCode,
    '{{besties_activas}}': String(bestiesCount),
    '{{valor_punto}}': formatCop(settings.copValuePerPoint, true),
    '{{tasa_puntos}}': `${ptsUnit} ${ptsUnit === 1 ? 'punto' : 'puntos'} por cada ${formatCop(settings.copPerPoint, true)}`,
    '{{tasa_besties}}': `${bestiePtsUnit} ${bestiePtsUnit === 1 ? 'punto' : 'puntos'} por cada ${formatCop(bestieCopUnit, true)}`,
    '{{tienda_url}}': settings.storeUrl,
    '{{marca}}': settings.brandName,
  };

  let rendered = templateText;
  for (const [token, value] of Object.entries(replacements)) {
    rendered = rendered.split(token).join(value);
  }
  return rendered;
}

/**
 * Built-in starter templates dynamically hydrated from live ProgramSettings (zero hardcoded numbers).
 */
export function getDefaultCommunicationTemplates(
  rawSettings?: Partial<ProgramSettings> | null
): CommunicationStarterTemplate[] {
  const s = normalizeProgramSettings(rawSettings ?? DEFAULT_PROGRAM_SETTINGS);
  return [
    {
      id: 'tpl_promo',
      name: 'Promoción y novedades',
      category: 'promocion',
      subject: 'Novedades exclusivas en {{marca}} para ti, {{nombre}}',
      body: `¡Hola {{nombre}}! Como parte de {{marca}} en nivel {{nivel}}, queremos contarte nuestras novedades disponibles en {{tienda_url}}.\n\nRecuerda que hoy tienes {{saldo_puntos}} DulziPoints ({{equivalencia_cop}}) y sigues sumando {{tasa_puntos}} en cada compra elegible.`,
    },
    {
      id: 'tpl_points_available',
      name: 'Recordatorio de puntos disponibles',
      category: 'puntos_disponibles',
      subject: '{{nombre}}, tienes {{saldo_puntos}} DulziPoints ({{equivalencia_cop}}) listos para usar',
      body: `¡Hola {{nombre}}! Te recordamos que actualmente cuentas con {{saldo_puntos}} DulziPoints disponibles equivalentes a {{equivalencia_cop}} de descuento en {{marca}}.\n\nPuedes usarlos a partir de ${s.minRedeemPoints} puntos en compras desde ${formatCop(s.minRedeemOrderCop, true)} (hasta el ${s.maxRedeemDiscountPercent}% de descuento). Descubre nuestros productos en {{tienda_url}}.`,
    },
    {
      id: 'tpl_points_expiring',
      name: 'Alerta de puntos próximos a vencer',
      category: 'puntos_por_vencer',
      subject: 'Tus DulziPoints están próximos a vencer, {{nombre}}',
      body: `¡Hola {{nombre}}! Queremos avisarte a tiempo que tienes DulziPoints próximos a vencer en {{marca}}. Hoy cuentas con {{saldo_puntos}} puntos disponibles ({{equivalencia_cop}}).\n\nAprovéchalos en tu próximo pedido antes de su fecha de vencimiento visitando {{tienda_url}}.`,
    },
    {
      id: 'tpl_repurchase',
      name: 'Incentivo de recompra',
      category: 'recompra',
      subject: 'Te extrañamos en {{marca}}, {{nombre}}',
      body: `¡Hola {{nombre}}! Hace un tiempo no nos visitas en {{marca}} y queremos consentirte. Tu nivel actual es {{nivel}} y tienes {{saldo_puntos}} puntos ({{equivalencia_cop}}) esperando por ti.\n\nEn tu próxima compra acumulas {{tasa_puntos}}. Mira las novedades en {{tienda_url}}.`,
    },
    {
      id: 'tpl_besties',
      name: 'Beneficios Dulzara Besties',
      category: 'besties',
      subject: 'Multiplica tus puntos con Dulzara Besties, {{nombre}}',
      body: `¡Hola {{nombre}}! ¿Sabías que puedes vincular amigas con tu código {{codigo_miembro}} en Dulzara Besties? Actualmente tienes {{besties_activas}} Besties activas.\n\nCada vez que alguna de tus Besties realiza una compra elegible, recibes {{tasa_besties}} (cada punto vale {{valor_punto}}). Comparte tu código desde tu cuenta en {{marca}}.`,
    },
    {
      id: 'tpl_birthday',
      name: 'Felicitación de cumpleaños',
      category: 'cumpleanos',
      subject: '¡Feliz cumpleaños {{nombre}}! Un abrazo desde {{marca}}',
      body: `¡Feliz cumpleaños, {{nombre}}! Todo el equipo de {{marca}} te desea un día hermoso lleno de alegría.\n\nRecuerda que como miembro {{nivel}} tienes {{saldo_puntos}} DulziPoints ({{equivalencia_cop}}) disponibles para consentirte en {{tienda_url}}.`,
    },
    {
      id: 'tpl_program_update',
      name: 'Comunicado de actualización del programa',
      category: 'cambio_programa',
      subject: 'Actualización de condiciones en {{marca}}',
      body: `¡Hola {{nombre}}! Queremos informarte de manera transparente que hemos actualizado las condiciones vigentes de {{marca}}.\n\nTus {{saldo_puntos}} DulziPoints actuales ({{equivalencia_cop}}) se conservan intactos y las nuevas reglas aplican únicamente hacia adelante. Consulta siempre los detalles actualizados en tu cuenta.`,
    },
  ];
}

/**
 * Generates an editable Spanish announcement draft summarizing real settings diffs.
 */
export function buildProgramChangesAnnouncementDraft(
  diffs: SettingsChangeDiff[],
  rawSettings: ProgramSettings,
  reason: string
): { subject: string; body: string; category: CommunicationCategory } {
  const s = normalizeProgramSettings(rawSettings);
  const highlights = diffs
    .slice(0, 6)
    .map((d) => `• ${d.label}: ahora ${d.nextValue}`)
    .join('\n');

  const body = `¡Hola {{nombre}}!\n\nTe compartimos las novedades y ajustes más recientes en ${s.brandName}:\n\n${highlights || `• ${reason || 'Actualización general de beneficios del club.'}`}\n\nTus puntos actuales ({{saldo_puntos}} DulziPoints, equivalentes a {{equivalencia_cop}}) y recompensas anteriores se mantienen respetando sus condiciones originales. Gracias por ser parte de ${s.brandName}.`;

  return {
    category: 'cambio_programa',
    subject: `Actualización en ${s.brandName} — Lo que debes saber`,
    body,
  };
}
