import { useMemo } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Mail,
  MessageCircle,
  RotateCcw,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import { BusinessDayKey, BusinessDaySchedule, ProgramSettings } from '../../types/loyalty';
import {
  buildBusinessWhatsappUrl,
  BUSINESS_DAYS,
  createDefaultDailySchedule,
  DEFAULT_24H_SUPPORT_LABEL,
  DEFAULT_OFFICIAL_FAVICON,
  getActiveSocialChannels,
  isSafeHttpOrAssetUrl,
  renderWhatsappMessageTemplate,
  resolvePublicBusinessHours,
  validateInternationalWhatsapp,
} from '../../utils/businessProfile';
import { DEFAULT_PROGRAM_SETTINGS } from '../../utils/loyaltyRules';
import { BrandMark, OFFICIAL_DULZARA_LOGO } from '../BrandMark';

const FIELD_CLASS =
  'w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-medium text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white disabled:opacity-60';

interface AdminBusinessDataSectionProps {
  draft: ProgramSettings;
  original: ProgramSettings;
  canEditSettings: boolean;
  onUpdateField: <K extends keyof ProgramSettings>(
    key: K,
    value: ProgramSettings[K]
  ) => void;
  onJumpToHistory: () => void;
  onJumpToAppearance: () => void;
}

export function AdminBusinessDataSection({
  draft,
  original,
  canEditSettings,
  onUpdateField,
  onJumpToHistory,
  onJumpToAppearance,
}: AdminBusinessDataSectionProps) {
  const waValidation = useMemo(
    () => validateInternationalWhatsapp(draft.whatsappNumber || ''),
    [draft.whatsappNumber]
  );

  const testWhatsappUrl = useMemo(
    () =>
      buildBusinessWhatsappUrl(draft, 'inquiry', {
        displayName: 'Prueba Admin',
      }),
    [draft]
  );

  const previewMemberHelpMessage = useMemo(
    () =>
      renderWhatsappMessageTemplate(
        draft.whatsappDefaultMemberHelpMessage ||
          DEFAULT_PROGRAM_SETTINGS.whatsappDefaultMemberHelpMessage ||
          '',
        {
          marca: draft.brandName,
          tienda: draft.storeName || 'Dulzara Store',
          nombre: 'Camila Torres',
          codigo: 'DUL-482190',
        }
      ),
    [draft.brandName, draft.storeName, draft.whatsappDefaultMemberHelpMessage]
  );

  const previewRedemptionMessage = useMemo(
    () =>
      renderWhatsappMessageTemplate(
        draft.whatsappDefaultRedemptionMessage ||
          DEFAULT_PROGRAM_SETTINGS.whatsappDefaultRedemptionMessage ||
          '',
        {
          marca: draft.brandName,
          tienda: draft.storeName || 'Dulzara Store',
          nombre: 'Camila Torres',
          codigo: 'DUL-482190',
          codigo_canje: 'CANJE-AB12CD',
          puntos: 100,
          descuento: '$3.000 COP',
        }
      ),
    [draft.brandName, draft.storeName, draft.whatsappDefaultRedemptionMessage]
  );

  const previewWelcomeSubtitle = useMemo(
    () =>
      renderWhatsappMessageTemplate(
        draft.welcomeSubtitle || DEFAULT_PROGRAM_SETTINGS.welcomeSubtitle || '',
        {
          marca: draft.brandName,
          tienda: draft.storeName || 'Dulzara Store',
        }
      ),
    [draft.brandName, draft.storeName, draft.welcomeSubtitle]
  );

  const activeSocials = useMemo(() => getActiveSocialChannels(draft), [draft]);
  const hoursPreview = useMemo(() => resolvePublicBusinessHours(draft), [draft]);
  const dailySchedule = useMemo(
    () => createDefaultDailySchedule(draft.businessHoursDaily),
    [draft.businessHoursDaily]
  );

  const handleUpdateDaySchedule = (
    dayKey: BusinessDayKey,
    patch: Partial<BusinessDaySchedule>
  ) => {
    const next = dailySchedule.map((row) =>
      row.day === dayKey ? { ...row, ...patch } : row
    );
    onUpdateField('businessHoursDaily', next);
  };

  const handleApplyMondayToWeekdays = () => {
    const monday = dailySchedule.find((d) => d.day === 'lunes') || {
      openTime: '09:00',
      closeTime: '18:00',
    };
    const weekdays = new Set<BusinessDayKey>([
      'lunes',
      'martes',
      'miercoles',
      'jueves',
      'viernes',
    ]);
    const next = dailySchedule.map((row) =>
      weekdays.has(row.day)
        ? { ...row, enabled: true, openTime: monday.openTime, closeTime: monday.closeTime }
        : row
    );
    onUpdateField('businessHoursDaily', next);
  };

  const handleApplyMondayToAllDays = () => {
    const monday = dailySchedule.find((d) => d.day === 'lunes') || {
      openTime: '09:00',
      closeTime: '18:00',
    };
    const next = dailySchedule.map((row) => ({
      ...row,
      enabled: true,
      openTime: monday.openTime,
      closeTime: monday.closeTime,
    }));
    onUpdateField('businessHoursDaily', next);
  };

  const handleClearDailySchedule = () => {
    const next = dailySchedule.map((row) => ({ ...row, enabled: false }));
    onUpdateField('businessHoursDaily', next);
  };

  const storeUrlValid = /^https?:\/\/.+/i.test((draft.storeUrl || '').trim());
  const instagramUrlValid = /^https?:\/\/.+/i.test((draft.instagramUrl || '').trim());
  const tiktokUrlValid = /^https?:\/\/.+/i.test((draft.tiktokUrl || '').trim());
  const facebookUrlValid = /^https?:\/\/.+/i.test((draft.facebookUrl || '').trim());
  const supportEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((draft.supportEmail || '').trim());

  const resolvedFaviconPreview =
    draft.faviconUrl && isSafeHttpOrAssetUrl(draft.faviconUrl)
      ? draft.faviconUrl.trim()
      : DEFAULT_OFFICIAL_FAVICON;

  return (
    <div className="space-y-5">
      {/* Live Business Preview Banner */}
      <section className="bg-gradient-to-br from-[#FFF5F9] via-[#FFFBF8] to-[#F7FBF8] border border-[#F1D8E4] rounded-[24px] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-2xl bg-white border border-[#F1E3DC] shadow-xs">
              <BrandMark logoUrl={draft.logoUrl} brandName={draft.brandName} compact />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#A43868]">
                  Vista previa en vivo
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-[#ECDBD2] text-[10px] font-semibold text-[#5C3A2E]">
                  <img
                    src={resolvedFaviconPreview}
                    alt="Favicon"
                    className="w-3.5 h-3.5 rounded-xs object-contain"
                  />
                  Favicon
                </span>
              </div>
              <h2 className="font-display text-lg font-semibold text-[#3A1B12] mt-0.5">
                {draft.brandName || 'Dulzara Rewards'}
              </h2>
              <p className="text-xs text-[#765A51]">
                {draft.legalEntityName || 'Dulzara'}
                {draft.businessCity ? ` · ${draft.businessCity}` : ''} ·{' '}
                {hoursPreview.visible
                  ? hoursPreview.summaryText
                  : 'Horario oculto (sin horario público configurado)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onJumpToHistory}
            className="px-3 py-1.5 rounded-full bg-white border border-[#ECDBD2] text-xs font-semibold text-[#5C3A2E] hover:border-[#C8437B] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
            Historial y restauración
          </button>
        </div>

        {/* Active Channels Preview Strip */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {draft.storeLinkEnabled !== false && storeUrlValid && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#C8437B] text-white text-xs font-semibold">
              <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
              {draft.storeName || 'Dulzara Store'}
            </span>
          )}
          {draft.whatsappEnabled !== false && waValidation.valid && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#E9F7EF] border border-[#B9E3CA] text-[#145334] text-xs font-semibold">
              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
              WhatsApp: {waValidation.displayFormatted}
            </span>
          )}
          {draft.supportEmailEnabled && supportEmailValid && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-[#ECDBD2] text-[#3A1B12] text-xs font-semibold">
              <Mail className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
              {draft.supportEmail}
            </span>
          )}
          {activeSocials.map((soc) => (
            <span
              key={soc.id}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white border border-[#ECDBD2] text-[#5C3A2E] text-xs font-semibold"
            >
              <Share2 className="w-3 h-3 text-[#C8437B]" aria-hidden="true" />
              {soc.label}
            </span>
          ))}
          {draft.whatsappEnabled === false && (
            <span className="px-2.5 py-1 rounded-full bg-[#FFF0E4] text-[#9E5A14] text-[11px] font-semibold">
              WhatsApp oculto públicamente
            </span>
          )}
        </div>

        <p className="text-[11px] text-[#765A51] leading-relaxed">
          Al guardar, todos los botones, enlaces, formularios, pie de página, panel de clientas, mensajes de WhatsApp, FAQs, Términos y Política de Privacidad se actualizarán automáticamente en toda la plataforma.
        </p>
      </section>

      {/* 1. WhatsApp Business Oficial + Validación Internacional + Botón de Prueba */}
      <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="w-10 h-10 rounded-2xl bg-[#E9F7EF] text-[#1E754B] flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h3 className="font-display text-lg font-semibold text-[#3A1B12]">
                WhatsApp Business oficial y mensajes predeterminados
              </h3>
              <p className="text-xs text-[#765A51] mt-0.5">
                Fuente única para todos los botones de contacto, envío de ID y códigos de canje en la app.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#FFFBF8] border border-[#ECDBD2] text-xs font-semibold text-[#3A1B12] cursor-pointer">
            <input
              type="checkbox"
              disabled={!canEditSettings}
              checked={draft.whatsappEnabled !== false}
              onChange={(e) => onUpdateField('whatsappEnabled', e.target.checked)}
              className="w-4 h-4 accent-[#1E754B]"
            />
            Canal activo
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
          <label className="md:col-span-7 block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12]">
              Número oficial de WhatsApp Business (con indicativo internacional)
            </span>
            <input
              type="tel"
              disabled={!canEditSettings}
              value={draft.whatsappNumber}
              onChange={(e) => onUpdateField('whatsappNumber', e.target.value)}
              onBlur={() => {
                if (waValidation.valid && waValidation.normalized !== draft.whatsappNumber) {
                  onUpdateField('whatsappNumber', waValidation.normalized);
                }
              }}
              placeholder="+573001234567"
              className={`${FIELD_CLASS} tabular-nums ${
                waValidation.valid ? 'border-[#A9DFBF]' : 'border-[#E6A08C]'
              }`}
            />
            {waValidation.valid ? (
              <p className="text-[11px] font-semibold text-[#1E754B] flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Número válido ({waValidation.displayFormatted}) · Activo actual:{' '}
                <span className="text-[#5C3A2E]">{original.whatsappNumber}</span>
              </p>
            ) : (
              <p className="text-[11px] font-semibold text-[#B93829] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {waValidation.error}
              </p>
            )}
          </label>

          <div className="md:col-span-5 md:pt-6 flex flex-wrap gap-2">
            {waValidation.valid ? (
              <a
                href={testWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1E754B] hover:bg-[#175F3C] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <MessageCircle className="w-4 h-4" aria-hidden="true" />
                Probar conexión con WhatsApp
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#EFE8E4] text-[#9A7E74] text-xs font-bold inline-flex items-center justify-center gap-2 cursor-not-allowed"
              >
                <MessageCircle className="w-4 h-4" aria-hidden="true" />
                Corrige el número para probar
              </button>
            )}
          </div>
        </div>

        {/* Editable WhatsApp Default Message Templates */}
        <div className="pt-2 border-t border-[#F1E3DC] space-y-4">
          <div>
            <p className="text-xs font-bold text-[#3A1B12]">
              Mensajes predeterminados de WhatsApp
            </p>
            <p className="text-[11px] text-[#765A51] mt-0.5">
              Variables disponibles:{' '}
              <code className="px-1.5 py-0.5 rounded bg-[#FFF4F8] text-[#A43868]">{'{{marca}}'}</code>{' '}
              <code className="px-1.5 py-0.5 rounded bg-[#FFF4F8] text-[#A43868]">{'{{tienda}}'}</code>{' '}
              <code className="px-1.5 py-0.5 rounded bg-[#FFF4F8] text-[#A43868]">{'{{nombre}}'}</code>{' '}
              <code className="px-1.5 py-0.5 rounded bg-[#FFF4F8] text-[#A43868]">{'{{codigo}}'}</code>{' '}
              <code className="px-1.5 py-0.5 rounded bg-[#FFF4F8] text-[#A43868]">{'{{codigo_canje}}'}</code>{' '}
              <code className="px-1.5 py-0.5 rounded bg-[#FFF4F8] text-[#A43868]">{'{{puntos}}'}</code>{' '}
              <code className="px-1.5 py-0.5 rounded bg-[#FFF4F8] text-[#A43868]">{'{{descuento}}'}</code>
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                1. Consulta general (página pública)
              </span>
              <textarea
                rows={2}
                maxLength={360}
                disabled={!canEditSettings}
                value={draft.whatsappDefaultInquiryMessage || ''}
                onChange={(e) => onUpdateField('whatsappDefaultInquiryMessage', e.target.value)}
                className={FIELD_CLASS}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                2. Ayuda desde panel de clienta
              </span>
              <textarea
                rows={2}
                maxLength={360}
                disabled={!canEditSettings}
                value={draft.whatsappDefaultMemberHelpMessage || ''}
                onChange={(e) =>
                  onUpdateField('whatsappDefaultMemberHelpMessage', e.target.value)
                }
                className={FIELD_CLASS}
              />
              <p className="text-[11px] text-[#765A51] line-clamp-2">
                Vista previa: <em>{previewMemberHelpMessage}</em>
              </p>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                3. Enviar ID tras registro o compra
              </span>
              <textarea
                rows={2}
                maxLength={360}
                disabled={!canEditSettings}
                value={draft.whatsappDefaultMemberIdMessage || ''}
                onChange={(e) =>
                  onUpdateField('whatsappDefaultMemberIdMessage', e.target.value)
                }
                className={FIELD_CLASS}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                4. Enviar código de canje de puntos
              </span>
              <textarea
                rows={2}
                maxLength={360}
                disabled={!canEditSettings}
                value={draft.whatsappDefaultRedemptionMessage || ''}
                onChange={(e) =>
                  onUpdateField('whatsappDefaultRedemptionMessage', e.target.value)
                }
                className={FIELD_CLASS}
              />
              <p className="text-[11px] text-[#765A51] line-clamp-2">
                Vista previa: <em>{previewRedemptionMessage}</em>
              </p>
            </label>
          </div>
        </div>
      </section>

      {/* 2. Identidad comercial, Logo y Favicon */}
      <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <span className="w-10 h-10 rounded-2xl bg-[#FCE8F1] text-[#C8437B] flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5" aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-display text-lg font-semibold text-[#3A1B12]">
              Identidad comercial, logo y favicon
            </h3>
            <p className="text-xs text-[#765A51] mt-0.5">
              Controla el nombre del club, el nombre de la tienda, el logo visible y el ícono del navegador.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12]">Nombre comercial del programa</span>
            <input
              type="text"
              maxLength={80}
              disabled={!canEditSettings}
              value={draft.brandName}
              onChange={(e) => onUpdateField('brandName', e.target.value)}
              placeholder="Dulzara Rewards"
              className={FIELD_CLASS}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12]">Nombre de la tienda / catálogo</span>
            <input
              type="text"
              maxLength={80}
              disabled={!canEditSettings}
              value={draft.storeName || ''}
              onChange={(e) => onUpdateField('storeName', e.target.value)}
              placeholder="Dulzara Store"
              className={FIELD_CLASS}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12]">
              Razón social o marca responsable (textos legales)
            </span>
            <input
              type="text"
              maxLength={100}
              disabled={!canEditSettings}
              value={draft.legalEntityName || ''}
              onChange={(e) => onUpdateField('legalEntityName', e.target.value)}
              placeholder="Dulzara"
              className={FIELD_CLASS}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12]">Ciudad o país de operación</span>
            <input
              type="text"
              maxLength={100}
              disabled={!canEditSettings}
              value={draft.businessCity || ''}
              onChange={(e) => onUpdateField('businessCity', e.target.value)}
              placeholder="Ej. Ciudad, País"
              className={FIELD_CLASS}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#F1E3DC]">
          <div className="space-y-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12] inline-flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
                URL del logo oficial (opcional)
              </span>
              <input
                type="url"
                maxLength={500}
                disabled={!canEditSettings}
                value={draft.logoUrl || ''}
                onChange={(e) => onUpdateField('logoUrl', e.target.value)}
                placeholder="Vacío = usar logo oficial de Dulzara"
                className={FIELD_CLASS}
              />
            </label>
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#765A51]">
              <span className="inline-flex items-center gap-2">
                <img
                  src={
                    draft.logoUrl && isSafeHttpOrAssetUrl(draft.logoUrl)
                      ? draft.logoUrl
                      : OFFICIAL_DULZARA_LOGO
                  }
                  alt="Vista previa logo"
                  className="h-8 w-auto object-contain rounded bg-[#FFFBF8] border border-[#F1E3DC] px-1.5 py-0.5"
                />
                {draft.logoUrl ? 'Logo personalizado' : 'Logo oficial activo'}
              </span>
              {canEditSettings && draft.logoUrl && (
                <button
                  type="button"
                  onClick={() => onUpdateField('logoUrl', '')}
                  className="text-[#A43868] font-semibold hover:underline cursor-pointer"
                >
                  Restaurar oficial
                </button>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12] inline-flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
                URL del favicon (ícono de pestaña)
              </span>
              <input
                type="url"
                maxLength={500}
                disabled={!canEditSettings}
                value={draft.faviconUrl || ''}
                onChange={(e) => onUpdateField('faviconUrl', e.target.value)}
                placeholder="Vacío = usar imagotipo oficial de Dulzara"
                className={FIELD_CLASS}
              />
            </label>
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#765A51]">
              <span className="inline-flex items-center gap-2">
                <img
                  src={resolvedFaviconPreview}
                  alt="Vista previa favicon"
                  className="w-7 h-7 object-contain rounded-lg bg-[#FFFBF8] border border-[#F1E3DC] p-0.5"
                />
                {draft.faviconUrl ? 'Favicon personalizado' : 'Favicon oficial activo'}
              </span>
              {canEditSettings && draft.faviconUrl && (
                <button
                  type="button"
                  onClick={() => onUpdateField('faviconUrl', '')}
                  className="text-[#A43868] font-semibold hover:underline cursor-pointer"
                >
                  Restaurar oficial
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Tienda, Correos, Horarios y Soporte */}
      <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <span className="w-10 h-10 rounded-2xl bg-[#FFF3EA] text-[#C05D39] flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-display text-lg font-semibold text-[#3A1B12]">
              Tienda online, correos, horarios y soporte
            </h3>
            <p className="text-xs text-[#765A51] mt-0.5">
              Activa o desactiva cada canal de contacto y comprueba los enlaces antes de publicar.
            </p>
          </div>
        </div>

        {/* Store URL + Toggle + Test Link */}
        <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#3A1B12]">Enlace de Dulzara Store</span>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#5C3A2E] cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditSettings}
                checked={draft.storeLinkEnabled !== false}
                onChange={(e) => onUpdateField('storeLinkEnabled', e.target.checked)}
                className="w-4 h-4 accent-[#C8437B]"
              />
              Visible en botones de catálogo
            </label>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              maxLength={240}
              disabled={!canEditSettings}
              value={draft.storeUrl}
              onChange={(e) => onUpdateField('storeUrl', e.target.value)}
              placeholder="https://dulzara.vercel.app/"
              className={FIELD_CLASS}
            />
            {storeUrlValid ? (
              <a
                href={draft.storeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 min-h-[44px] px-4 py-2 rounded-2xl bg-white border border-[#ECDBD2] hover:border-[#C8437B] text-xs font-bold text-[#3A1B12] inline-flex items-center justify-center gap-1.5"
              >
                Comprobar enlace
                <ExternalLink className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
              </a>
            ) : (
              <span className="shrink-0 min-h-[44px] px-4 py-2 rounded-2xl bg-[#FFF0E4] text-xs font-semibold text-[#B93829] inline-flex items-center justify-center">
                URL inválida
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#3A1B12]">
                Correo de atención al cliente
              </span>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#5C3A2E] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={Boolean(draft.supportEmailEnabled)}
                  onChange={(e) => onUpdateField('supportEmailEnabled', e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#C8437B]"
                />
                Mostrar
              </label>
            </div>
            <input
              type="email"
              maxLength={180}
              disabled={!canEditSettings}
              value={draft.supportEmail || ''}
              onChange={(e) => {
                onUpdateField('supportEmail', e.target.value);
                if (e.target.value.trim() && !draft.supportEmailEnabled) {
                  onUpdateField('supportEmailEnabled', true);
                }
              }}
              placeholder="soporte@tudominio.com"
              className={FIELD_CLASS}
            />
            <div className="flex items-center justify-between text-[11px] text-[#765A51]">
              <span>Aparece en ayuda, pie de página y textos legales.</span>
              {supportEmailValid && (
                <a
                  href={`mailto:${draft.supportEmail}`}
                  className="font-semibold text-[#A43868] hover:underline inline-flex items-center gap-1 shrink-0"
                >
                  Probar
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-2.5">
            <span className="text-xs font-bold text-[#3A1B12] block">
              Correo para comunicaciones comerciales
            </span>
            <input
              type="email"
              maxLength={180}
              disabled={!canEditSettings}
              value={draft.commercialEmail || draft.emailReplyTo || ''}
              onChange={(e) => {
                onUpdateField('commercialEmail', e.target.value);
                onUpdateField('emailReplyTo', e.target.value);
              }}
              placeholder="novedades@tudominio.com"
              className={FIELD_CLASS}
            />
            <p className="text-[11px] text-[#765A51]">
              Se sincroniza automáticamente como correo de respuesta en Comunicaciones y campañas.
            </p>
          </div>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-bold text-[#3A1B12]">
            Información general de contacto y soporte
          </span>
          <input
            type="text"
            maxLength={320}
            disabled={!canEditSettings}
            value={draft.supportInfoText || ''}
            onChange={(e) => onUpdateField('supportInfoText', e.target.value)}
            placeholder="Escríbenos por WhatsApp o correo si necesitas ayuda con tus puntos."
            className={FIELD_CLASS}
          />
        </label>

        {/* Horarios y disponibilidad de atención */}
        <div className="pt-4 border-t border-[#F1E3DC] space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <span className="w-9 h-9 rounded-2xl bg-[#FFF0F6] text-[#C8437B] flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" aria-hidden="true" />
              </span>
              <div>
                <h4 className="text-sm font-bold text-[#3A1B12]">
                  Horarios de atención y disponibilidad
                </h4>
                <p className="text-xs text-[#765A51] mt-0.5">
                  Por defecto no se muestra ningún horario en la plataforma hasta que lo configures y actives expresamente aquí.
                </p>
              </div>
            </div>

            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EAF7F0] border border-[#BDE4CD] text-[#145334] text-[11px] font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Dulzara Rewards activo 24 horas
            </span>
          </div>

          <div className="rounded-2xl bg-[#F4FBF7] border border-[#CBEAD7] p-3.5 text-xs text-[#145334] leading-relaxed">
            <strong>Disponibilidad independiente:</strong> la plataforma web{' '}
            <strong>{draft.brandName || 'Dulzara Rewards'}</strong> permanece disponible las 24 horas para que las clientas consulten puntos, niveles, referidos, Besties y canjes, independientemente del horario de atención por WhatsApp.
          </div>

          {/* Toggles principales */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-start justify-between gap-3 p-3.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] cursor-pointer">
              <span className="space-y-0.5">
                <span className="block text-xs font-bold text-[#3A1B12]">
                  Mostrar horario de atención en la plataforma
                </span>
                <span className="block text-[11px] text-[#765A51]">
                  Si está desactivado, no aparecerá ningún horario en portada, pie de página, panel de clientas, FAQ ni términos.
                </span>
              </span>
              <input
                type="checkbox"
                disabled={!canEditSettings}
                checked={Boolean(draft.businessHoursEnabled)}
                onChange={(e) => onUpdateField('businessHoursEnabled', e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-[#C8437B] shrink-0"
              />
            </label>

            <label
              className={`flex items-start justify-between gap-3 p-3.5 rounded-2xl border transition-colors cursor-pointer ${
                draft.businessHours24h
                  ? 'border-[#B9E3CA] bg-[#F2FBF5]'
                  : 'border-[#ECDBD2] bg-[#FFFBF8]'
              }`}
            >
              <span className="space-y-0.5">
                <span className="block text-xs font-bold text-[#3A1B12]">
                  Atención por WhatsApp disponible las 24 horas
                </span>
                <span className="block text-[11px] text-[#765A51]">
                  Actívalo si ofrecen atención continua 24/7 en lugar de horarios por día.
                </span>
              </span>
              <input
                type="checkbox"
                disabled={!canEditSettings}
                checked={Boolean(draft.businessHours24h)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onUpdateField('businessHours24h', checked);
                  if (checked && !draft.businessHoursEnabled) {
                    onUpdateField('businessHoursEnabled', true);
                  }
                }}
                className="w-4 h-4 mt-0.5 accent-[#1E754B] shrink-0"
              />
            </label>
          </div>

          {/* Configuración 24 horas o por día */}
          {draft.businessHours24h ? (
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                Mensaje de disponibilidad 24 horas
              </span>
              <input
                type="text"
                maxLength={180}
                disabled={!canEditSettings}
                value={draft.businessHours24hMessage || ''}
                onChange={(e) => onUpdateField('businessHours24hMessage', e.target.value)}
                placeholder={DEFAULT_24H_SUPPORT_LABEL}
                className={FIELD_CLASS}
              />
              <p className="text-[11px] text-[#765A51]">
                Si lo dejas vacío y el horario está visible, se mostrará: «{DEFAULT_24H_SUPPORT_LABEL}».
              </p>
            </label>
          ) : (
            <div className="rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[#3A1B12]">
                    Horario personalizado por día (Lunes a Domingo)
                  </p>
                  <p className="text-[11px] text-[#765A51]">
                    Activa solo los días en que atienden por WhatsApp y define su hora de inicio y cierre.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canEditSettings}
                    onClick={handleApplyMondayToWeekdays}
                    className="px-2.5 py-1 rounded-full bg-white border border-[#ECDBD2] text-[11px] font-semibold text-[#5C3A2E] hover:border-[#C8437B] disabled:opacity-50 cursor-pointer"
                  >
                    Copiar Lunes a Lun–Vie
                  </button>
                  <button
                    type="button"
                    disabled={!canEditSettings}
                    onClick={handleApplyMondayToAllDays}
                    className="px-2.5 py-1 rounded-full bg-white border border-[#ECDBD2] text-[11px] font-semibold text-[#5C3A2E] hover:border-[#C8437B] disabled:opacity-50 cursor-pointer"
                  >
                    Aplicar a todos los días
                  </button>
                  <button
                    type="button"
                    disabled={!canEditSettings}
                    onClick={handleClearDailySchedule}
                    className="px-2.5 py-1 rounded-full bg-white border border-[#ECDBD2] text-[11px] font-semibold text-[#9B2C4F] hover:border-[#9B2C4F] disabled:opacity-50 cursor-pointer"
                  >
                    Desactivar todos
                  </button>
                </div>
              </div>

              <div className="divide-y divide-[#F1E3DC] rounded-2xl bg-white border border-[#F1E3DC]">
                {BUSINESS_DAYS.map((meta) => {
                  const row = dailySchedule.find((d) => d.day === meta.key) || {
                    day: meta.key,
                    enabled: false,
                    openTime: '09:00',
                    closeTime: '18:00',
                  };
                  return (
                    <div
                      key={meta.key}
                      className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <label className="inline-flex items-center gap-2.5 min-w-[130px] cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={!canEditSettings}
                          checked={row.enabled}
                          onChange={(e) =>
                            handleUpdateDaySchedule(meta.key, { enabled: e.target.checked })
                          }
                          aria-label={`Activar horario para ${meta.label}`}
                          className="w-4 h-4 accent-[#C8437B]"
                        />
                        <span
                          className={`text-xs font-bold ${
                            row.enabled ? 'text-[#3A1B12]' : 'text-[#9E7C70]'
                          }`}
                        >
                          {meta.label}
                        </span>
                      </label>

                      {row.enabled ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#765A51]">
                            <span>Desde</span>
                            <input
                              type="time"
                              disabled={!canEditSettings}
                              value={row.openTime}
                              onChange={(e) =>
                                handleUpdateDaySchedule(meta.key, { openTime: e.target.value })
                              }
                              aria-label={`Hora de apertura ${meta.label}`}
                              className="px-2.5 py-1.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs font-semibold text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#765A51]">
                            <span>Hasta</span>
                            <input
                              type="time"
                              disabled={!canEditSettings}
                              value={row.closeTime}
                              onChange={(e) =>
                                handleUpdateDaySchedule(meta.key, { closeTime: e.target.value })
                              }
                              aria-label={`Hora de cierre ${meta.label}`}
                              className="px-2.5 py-1.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs font-semibold text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
                            />
                          </label>
                        </div>
                      ) : (
                        <span className="text-[11px] italic text-[#9E7C70]">Sin atención</span>
                      )}
                    </div>
                  );
                })}
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-[#5C3A2E]">
                  Texto resumido personalizado del horario (opcional)
                </span>
                <input
                  type="text"
                  maxLength={180}
                  disabled={!canEditSettings}
                  value={draft.businessHours || ''}
                  onChange={(e) => onUpdateField('businessHours', e.target.value)}
                  placeholder="Déjalo vacío para generar el resumen automáticamente desde los días configurados"
                  className={FIELD_CLASS}
                />
              </label>
            </div>
          )}

          {/* Mensajes editables relacionados con la disponibilidad */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                Mensaje de disponibilidad de atención (opcional)
              </span>
              <input
                type="text"
                maxLength={260}
                disabled={!canEditSettings}
                value={draft.availabilityMessage || ''}
                onChange={(e) => onUpdateField('availabilityMessage', e.target.value)}
                placeholder="Ej. Respondemos tus mensajes por WhatsApp en orden de llegada."
                className={FIELD_CLASS}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                Mensaje de disponibilidad 24 horas de {draft.brandName || 'Dulzara Rewards'} (opcional)
              </span>
              <input
                type="text"
                maxLength={260}
                disabled={!canEditSettings}
                value={draft.platformAlwaysAvailableMessage || ''}
                onChange={(e) => onUpdateField('platformAlwaysAvailableMessage', e.target.value)}
                placeholder="Ej. Tu club Dulzara Rewards está disponible las 24 horas del día."
                className={FIELD_CLASS}
              />
            </label>
          </div>

          {/* Vista previa del horario público */}
          <div className="rounded-2xl bg-[#FFF7F3] border border-[#EFE0D8] p-3.5 space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#A43868]">
              Vista previa pública del horario y disponibilidad
            </p>
            {hoursPreview.visible ? (
              <p className="text-xs text-[#3A1B12] font-semibold flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#C8437B] shrink-0" aria-hidden="true" />
                <span>{hoursPreview.summaryText}</span>
              </p>
            ) : (
              <p className="text-xs text-[#765A51]">
                No se mostrará ningún horario público{' '}
                {draft.businessHoursEnabled
                  ? '(activa al menos un día, la opción 24 horas o escribe un texto resumido).'
                  : '(visualización desactivada).'}
              </p>
            )}
            {hoursPreview.availabilityMessage && (
              <p className="text-xs text-[#5C3A2E]">{hoursPreview.availabilityMessage}</p>
            )}
            {hoursPreview.platformAlwaysAvailableMessage && (
              <p className="text-xs text-[#1E754B] font-medium">
                {hoursPreview.platformAlwaysAvailableMessage}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* 4. Redes Sociales (Activar / Desactivar + Comprobar Enlaces) */}
      <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-2.5">
          <span className="w-10 h-10 rounded-2xl bg-[#F4ECFF] text-[#7049A6] flex items-center justify-center shrink-0">
            <Share2 className="w-5 h-5" aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-display text-lg font-semibold text-[#3A1B12]">
              Redes sociales oficiales
            </h3>
            <p className="text-xs text-[#765A51] mt-0.5">
              Activa solo las redes que deseas mostrar en la portada, pie de página y sección de ayuda.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {(
            [
              {
                label: 'Instagram',
                urlKey: 'instagramUrl',
                enabledKey: 'instagramEnabled',
                placeholder: 'https://instagram.com/tu_cuenta',
                valid: instagramUrlValid,
              },
              {
                label: 'TikTok',
                urlKey: 'tiktokUrl',
                enabledKey: 'tiktokEnabled',
                placeholder: 'https://tiktok.com/@tu_cuenta',
                valid: tiktokUrlValid,
              },
              {
                label: 'Facebook',
                urlKey: 'facebookUrl',
                enabledKey: 'facebookEnabled',
                placeholder: 'https://facebook.com/tu_pagina',
                valid: facebookUrlValid,
              },
            ] as const
          ).map((soc) => {
            const urlValue = (draft[soc.urlKey] as string | undefined) || '';
            const enabled = Boolean(draft[soc.enabledKey]);
            return (
              <div
                key={soc.label}
                className="p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#3A1B12]">{soc.label}</span>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#5C3A2E] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canEditSettings}
                      checked={enabled}
                      onChange={(e) => onUpdateField(soc.enabledKey, e.target.checked)}
                      className="w-4 h-4 accent-[#C8437B]"
                    />
                    {enabled ? 'Activa' : 'Desactivada'}
                  </label>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="url"
                    maxLength={240}
                    disabled={!canEditSettings}
                    value={urlValue}
                    onChange={(e) => onUpdateField(soc.urlKey, e.target.value)}
                    placeholder={soc.placeholder}
                    className={FIELD_CLASS}
                  />
                  {soc.valid ? (
                    <a
                      href={urlValue}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 min-h-[44px] px-4 py-2 rounded-2xl bg-white border border-[#ECDBD2] hover:border-[#C8437B] text-xs font-bold text-[#3A1B12] inline-flex items-center justify-center gap-1.5"
                    >
                      Comprobar
                      <ExternalLink className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="shrink-0 min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#F5F0EC] text-[11px] font-semibold text-[#9A7E74] inline-flex items-center justify-center">
                      {urlValue ? 'URL inválida' : 'Sin enlace'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. Textos de Bienvenida + Textos Legales y Políticas */}
      <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <span className="w-10 h-10 rounded-2xl bg-[#FDF8E8] text-[#9E6B18] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <h3 className="font-display text-lg font-semibold text-[#3A1B12]">
                Textos de bienvenida y textos legales del programa
              </h3>
              <p className="text-xs text-[#765A51] mt-0.5">
                Se reflejan en inicio de sesión, bienvenida de nuevas clientas, Términos y Política de Privacidad.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onJumpToAppearance}
            className="text-xs font-semibold text-[#A43868] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            Editar titulares de portada
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12]">
              Saludo de bienvenida (pantalla de ingreso)
            </span>
            <input
              type="text"
              maxLength={100}
              disabled={!canEditSettings}
              value={draft.welcomeTitle || ''}
              onChange={(e) => onUpdateField('welcomeTitle', e.target.value)}
              placeholder="¡Holiii de nuevo!"
              className={FIELD_CLASS}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12]">
              Versión vigente de términos y políticas
            </span>
            <input
              type="text"
              maxLength={32}
              disabled={!canEditSettings}
              value={draft.termsVersion || ''}
              onChange={(e) => onUpdateField('termsVersion', e.target.value)}
              placeholder="2026.2"
              className={FIELD_CLASS}
            />
          </label>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-bold text-[#3A1B12]">
            Mensaje de bienvenida tras registrarse (admite {'{{marca}}'})
          </span>
          <textarea
            rows={2}
            maxLength={260}
            disabled={!canEditSettings}
            value={draft.welcomeSubtitle || ''}
            onChange={(e) => onUpdateField('welcomeSubtitle', e.target.value)}
            className={FIELD_CLASS}
          />
          <p className="text-[11px] text-[#765A51]">
            Vista previa: <em>{previewWelcomeSubtitle}</em>
          </p>
        </label>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#F1E3DC]">
          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
              Cláusula o nota adicional en Términos y Condiciones
            </span>
            <textarea
              rows={4}
              maxLength={1200}
              disabled={!canEditSettings}
              value={draft.termsCustomFooter || ''}
              onChange={(e) => onUpdateField('termsCustomFooter', e.target.value)}
              placeholder="Ej. Condiciones de envío, garantía comercial, canales oficiales de reclamaciones o notas legales adicionales..."
              className={FIELD_CLASS}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[#3A1B12] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
              Nota adicional en Política de Privacidad (Ley 1581)
            </span>
            <textarea
              rows={4}
              maxLength={1200}
              disabled={!canEditSettings}
              value={draft.privacyCustomPolicyNote || ''}
              onChange={(e) => onUpdateField('privacyCustomPolicyNote', e.target.value)}
              placeholder="Ej. Responsable de tratamiento de datos, NIT/dirección comercial o procedimiento específico para peticiones y reclamos..."
              className={FIELD_CLASS}
            />
          </label>
        </div>
      </section>
    </div>
  );
}
