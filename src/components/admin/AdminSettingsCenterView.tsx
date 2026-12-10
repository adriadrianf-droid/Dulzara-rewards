import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  Calculator,
  CheckCircle2,
  ClipboardList,
  Coins,
  Gem,
  Gift,
  HeartHandshake,
  History,
  Info,
  Mail,
  MessageCircle,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { auth, formatFriendlyFirebaseError } from '../../lib/firebase';
import {
  dispatchInAppAnnouncementNotifications,
  fetchEmailProviderStatus,
  logCommunicationDispatch,
  sendRealEmailsViaServer,
} from '../../services/communicationsService';
import {
  fetchSettingsHistory,
  saveProgramSettingsWithAudit,
} from '../../services/firestoreService';
import {
  AdminMemberBundle,
  AdminRole,
  AuditLog,
  BestieCountBonusTier,
  CommunicationChannel,
  LoyaltyTier,
  NewCustomerReferralBenefitMode,
  ProgramSettings,
  RoundingMode,
  SettingsHistoryRecord,
} from '../../types/loyalty';
import { simulateMultiBestiesEconomicCost } from '../../utils/bestiesEngine';
import {
  buildProgramChangesAnnouncementDraft,
  renderCommunicationMessage,
} from '../../utils/communicationsEngine';
import {
  formatPercentEs,
  getBestiesRateSummary,
  getEarnRateSummary,
} from '../../utils/dynamicProgramCopy';
import { EmailProviderRuntimeStatus } from '../../utils/emailProviderHelper';
import {
  buildWhatsappContactUrl,
  formatCop,
  formatPointsWord,
  getEffectiveTiers,
  normalizeProgramSettings,
} from '../../utils/loyaltyRules';
import { formatInternationalWhatsappDisplay } from '../../utils/businessProfile';
import { computeSettingsDiff } from '../../utils/operationsEngine';
import { validateProgramSettingsPayload } from '../../utils/securityGuard';
import { AdminBusinessDataSection } from './AdminBusinessDataSection';
import { CommunicationInitialDraft } from './AdminCommunicationsView';

type SettingsSectionId =
  | 'negocio'
  | 'dulzipoints'
  | 'besties'
  | 'referidos'
  | 'canjes'
  | 'niveles'
  | 'promociones'
  | 'comunicaciones'
  | 'apariencia'
  | 'general';

type SaveAnnouncementChoice = 'none' | 'prepare' | 'send_now';

interface SettingsSectionMeta {
  id: SettingsSectionId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SETTINGS_SECTIONS: SettingsSectionMeta[] = [
  {
    id: 'negocio',
    label: 'Datos del negocio',
    description: 'Marca, logo, favicon, WhatsApp, correos, tienda, redes sociales, horarios y textos legales.',
    icon: Building2,
  },
  {
    id: 'dulzipoints',
    label: 'DulziPoints',
    description: 'Acumulación, valor en pesos, bienvenida y vigencia.',
    icon: Coins,
  },
  {
    id: 'besties',
    label: 'Besties',
    description: 'Tasa por compras de amigas, topes, bonos por cantidad y simulador.',
    icon: HeartHandshake,
  },
  {
    id: 'referidos',
    label: 'Referidos',
    description: 'Bonos por primera compra de amigas nuevas invitadas.',
    icon: Users,
  },
  {
    id: 'canjes',
    label: 'Canjes',
    description: 'Mínimos, descuento máximo por factura y vencimiento de códigos.',
    icon: Gift,
  },
  {
    id: 'niveles',
    label: 'Niveles',
    description: 'Nombres, metas de gasto, multiplicadores y beneficios del club.',
    icon: Gem,
  },
  {
    id: 'promociones',
    label: 'Promociones',
    description: 'Campañas de puntos extra, fechas y control de margen mínimo.',
    icon: Sparkles,
  },
  {
    id: 'comunicaciones',
    label: 'Comunicaciones',
    description: 'Remitente de correos, estado del proveedor y preferencias de avisos.',
    icon: Mail,
  },
  {
    id: 'apariencia',
    label: 'Apariencia y textos',
    description: 'Titulares visibles de portada, Besties y aviso superior público.',
    icon: Palette,
  },
  {
    id: 'general',
    label: 'Configuración general',
    description: 'Términos legales, umbrales, historial de versiones y restauración.',
    icon: Settings,
  },
];

interface SearchableParamItem {
  label: string;
  keywords: string;
  section: SettingsSectionId;
  sectionLabel: string;
  hint: string;
}

const SEARCHABLE_PARAMS: SearchableParamItem[] = [
  { label: 'WhatsApp oficial y mensajes predeterminados', keywords: 'whatsapp telefono numero indicativo celular contacto mensaje soporte probar', section: 'negocio', sectionLabel: 'Datos del negocio', hint: 'Número oficial con indicativo, prueba de conexión y plantillas.' },
  { label: 'Nombre comercial, tienda, logo y favicon', keywords: 'nombre marca tienda logo favicon icono negocio razon social ciudad', section: 'negocio', sectionLabel: 'Datos del negocio', hint: 'Identidad corporativa, logotipo y pestaña del navegador.' },
  { label: 'Correos de atención y comerciales', keywords: 'correo email atencion soporte comercial contacto', section: 'negocio', sectionLabel: 'Datos del negocio', hint: 'Correo de soporte al cliente y correo comercial.' },
  { label: 'Tienda y redes sociales (Instagram, TikTok, Facebook)', keywords: 'tienda catalogo store url enlace instagram tiktok facebook redes sociales activar desactivar', section: 'negocio', sectionLabel: 'Datos del negocio', hint: 'Enlaces oficiales con botones de prueba y control de visibilidad.' },
  { label: 'Horarios de atención, soporte, bienvenida y textos legales', keywords: 'horario horarios soporte bienvenida terminos privacidad politicas legales', section: 'negocio', sectionLabel: 'Datos del negocio', hint: 'Horarios, mensajes de bienvenida y políticas del programa.' },
  { label: 'Valor de 1 DulziPoint (COP)', keywords: 'valor punto cop descuento equivalente', section: 'dulzipoints', sectionLabel: 'DulziPoints', hint: 'Define cuánto descuenta cada punto al canjear.' },
  { label: 'Puntos por compra y COP por unidad', keywords: 'acumulacion tasa ganar puntos cada mil cop', section: 'dulzipoints', sectionLabel: 'DulziPoints', hint: 'Regla principal de acumulación por compras.' },
  { label: 'Bono de bienvenida y vigencia', keywords: 'bienvenida vencimiento caducidad dias expiracion', section: 'dulzipoints', sectionLabel: 'DulziPoints', hint: 'Puntos iniciales y duración en días.' },
  { label: 'Puntos y COP por unidad Besties', keywords: 'besties amigas puntos importe recurrente tasa', section: 'besties', sectionLabel: 'Besties', hint: 'Cuántos puntos gana una clienta cuando compra su Bestie.' },
  { label: 'Máximo de Besties y límites mensuales/por compra', keywords: 'besties ilimitadas tope presupuesto limite porcentaje', section: 'besties', sectionLabel: 'Besties', hint: 'Control de rentabilidad y distribución proporcional.' },
  { label: 'Tabla de bonificaciones por cantidad de Besties', keywords: 'bono cantidad 5 10 20 besties multiplicador tabla', section: 'besties', sectionLabel: 'Besties', hint: 'Escala opcional adicional según cuántas Besties activas tiene.' },
  { label: 'Bono referido y compra mínima referido', keywords: 'referidos invitar amiga primera compra descuento', section: 'referidos', sectionLabel: 'Referidos', hint: 'Premio de entrada para nuevas clientas invitadas.' },
  { label: 'Mínimo para canjear y descuento máximo %', keywords: 'canje canjear minimo compra porcentaje limite', section: 'canjes', sectionLabel: 'Canjes', hint: 'Reglas tanto para códigos como para canje directo en tienda.' },
  { label: 'Niveles del club (Sweet, Glow, VIP)', keywords: 'niveles tier sweet glow vip umbral beneficios', section: 'niveles', sectionLabel: 'Niveles', hint: 'Nombres, metas de gasto y beneficios por nivel.' },
  { label: 'Campaña promocional y margen mínimo', keywords: 'promociones campana multiplicador bono margen', section: 'promociones', sectionLabel: 'Promociones', hint: 'Multiplicadores temporales y alerta de rentabilidad.' },
  { label: 'Remitente de correo y avisos de cambios', keywords: 'comunicaciones correo brevo resend remitente comunicado', section: 'comunicaciones', sectionLabel: 'Comunicaciones', hint: 'Datos de envío y conexión de correo real.' },
  { label: 'Titulares de portada, Besties y aviso público', keywords: 'apariencia textos portada titular subtitulo aviso banner', section: 'apariencia', sectionLabel: 'Apariencia y textos', hint: 'Titulares de portada y barra de aviso superior.' },
  { label: 'Versión legal, re-aceptación e historial de versiones', keywords: 'general terminos version restaurar historial auditoria', section: 'general', sectionLabel: 'Configuración general', hint: 'Términos legales y restauración segura en 1 clic.' },
];

const QUICK_ECONOMIC_SHORTCUTS: {
  label: string;
  section: SettingsSectionId;
  valueGetter: (s: ProgramSettings) => string;
}[] = [
  {
    label: 'WhatsApp oficial',
    section: 'negocio',
    valueGetter: (s) =>
      s.whatsappEnabled === false
        ? 'Desactivado'
        : formatInternationalWhatsappDisplay(s.whatsappNumber) || 'Sin configurar',
  },
  {
    label: 'Valor del punto',
    section: 'dulzipoints',
    valueGetter: (s) => formatCop(s.copValuePerPoint, true),
  },
  {
    label: 'Acumulación',
    section: 'dulzipoints',
    valueGetter: (s) => `${s.pointsPerEarnUnit ?? 1} pt / ${formatCop(s.copPerPoint)}`,
  },
  {
    label: 'Tasa Besties',
    section: 'besties',
    valueGetter: (s) => `${s.bestiesPointsPerUnit ?? 1} pt / ${formatCop(s.bestiesCopPerPoint ?? 2000)}`,
  },
  {
    label: 'Tope Besties/compra',
    section: 'besties',
    valueGetter: (s) =>
      (s.bestiesMaxOrderRewardPercent ?? 6) > 0 ? `${s.bestiesMaxOrderRewardPercent ?? 6}%` : 'Sin tope',
  },
  {
    label: 'Descuento máx. canje',
    section: 'canjes',
    valueGetter: (s) => `${s.maxRedeemDiscountPercent}%`,
  },
  {
    label: 'Campaña activa',
    section: 'promociones',
    valueGetter: (s) => (s.campaignActive ? `Sí (${s.campaignMultiplier ?? 1}x)` : 'Inactiva'),
  },
];

const SIM_ORDER_PRESETS = [30000, 50000, 80000, 120000];
const SIM_BESTIE_COUNTS = [1, 5, 10, 20, 50];

function formatDateTime(value: unknown): string {
  if (!value) return '—';
  let d: Date | null = null;
  if (value instanceof Date) d = value;
  else if (typeof value === 'number') d = new Date(value);
  else if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    d = (value as { toDate: () => Date }).toDate();
  }
  if (!d || Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

const FIELD_CLASS =
  'w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold text-[#3A1B12] tabular-nums focus:outline-none focus:border-[#C8437B] focus:bg-white disabled:opacity-60';

function ParamMetaHint({
  explanation,
  currentSaved,
  consequence,
}: {
  explanation: string;
  currentSaved: string;
  consequence: string;
}) {
  return (
    <div className="space-y-0.5 text-[11px] leading-snug pt-0.5">
      <p className="text-[#765A51]">{explanation}</p>
      <p className="text-[#9A7E74]">
        Activo: <strong className="text-[#5C3A2E]">{currentSaved}</strong> · Efecto:{' '}
        <span className="text-[#A43868] font-medium">{consequence}</span>
      </p>
    </div>
  );
}

export function AdminSettingsCenterView({
  settings,
  members = [],
  canEditSettings,
  canSendCommunications = false,
  adminRole,
  actorUid,
  actorEmail,
  auditLogs,
  auditHasMore,
  moduleLoading,
  onLoadMoreAudit,
  onRefreshAudit,
  onOpenCommunications,
  onPrepareCommunicationFromSettings,
  onSettingsUpdated,
}: {
  settings: ProgramSettings;
  members?: AdminMemberBundle[];
  canEditSettings: boolean;
  canSendCommunications?: boolean;
  adminRole: AdminRole | null;
  actorUid: string;
  actorEmail: string;
  auditLogs: AuditLog[];
  auditHasMore: boolean;
  moduleLoading: boolean;
  onLoadMoreAudit: () => void;
  onRefreshAudit: () => void;
  onOpenCommunications?: () => void;
  onPrepareCommunicationFromSettings?: (draft: CommunicationInitialDraft) => void;
  onSettingsUpdated: (summary: string) => Promise<void>;
}) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>('negocio');
  const [paramSearch, setParamSearch] = useState('');
  const [draft, setDraft] = useState<ProgramSettings>(() => normalizeProgramSettings(settings));

  // Simulator controls (supports custom test rate + Besties count + order amount)
  const [simOrderCop, setSimOrderCop] = useState<number>(80000);
  const [simBestiesCount, setSimBestiesCount] = useState<number>(10);
  const [simGrossMargin, setSimGrossMargin] = useState<number>(45);
  const [simUseCustomRate, setSimUseCustomRate] = useState<boolean>(false);
  const [simCustomBestiesPoints, setSimCustomBestiesPoints] = useState<number>(
    settings.bestiesPointsPerUnit ?? 1
  );
  const [simCustomBestiesCop, setSimCustomBestiesCop] = useState<number>(
    settings.bestiesCopPerPoint ?? 2000
  );

  // Email provider status (honest server report)
  const [providerStatus, setProviderStatus] = useState<EmailProviderRuntimeStatus | null>(null);

  // Version history state
  const [history, setHistory] = useState<SettingsHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  // Save / Restore Confirmation Modal + 3 Explicit Announcement Choices
  const [confirmMode, setConfirmMode] = useState<
    null | { kind: 'save' } | { kind: 'restore'; record: SettingsHistoryRecord }
  >(null);
  const [auditReason, setAuditReason] = useState('');
  const [confirmNonRetroactive, setConfirmNonRetroactive] = useState(false);
  const [announcementChoice, setAnnouncementChoice] = useState<SaveAnnouncementChoice>('none');
  const [announceChannel, setAnnounceChannel] = useState<CommunicationChannel>('in_app');
  const [announceAudience, setAnnounceAudience] = useState<'all_active' | 'marketing_opt_in'>(
    'all_active'
  );
  const [announceSubject, setAnnounceSubject] = useState('');
  const [announceBody, setAnnounceBody] = useState('');
  const [whatsappAnnouncementLinks, setWhatsappAnnouncementLinks] = useState<
    { name: string; url: string }[]
  >([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    setDraft(normalizeProgramSettings(settings));
  }, [settings]);

  useEffect(() => {
    let active = true;
    const loadProvider = async () => {
      try {
        const token = await auth.currentUser?.getIdToken();
        if (!token) return;
        const st = await fetchEmailProviderStatus(token);
        if (active) setProviderStatus(st);
      } catch {
        // non-blocking
      }
    };
    void loadProvider();
    return () => {
      active = false;
    };
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const items = await fetchSettingsHistory(25);
      setHistory(items);
      setHistoryLoaded(true);
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeSection === 'general' && !historyLoaded) {
      void loadHistory();
    }
  }, [activeSection, historyLoaded, loadHistory]);

  const normalizedOriginal = useMemo(() => normalizeProgramSettings(settings), [settings]);
  const normalizedDraft = useMemo(() => normalizeProgramSettings(draft), [draft]);

  const diffs = useMemo(
    () => computeSettingsDiff(normalizedOriginal, normalizedDraft),
    [normalizedOriginal, normalizedDraft]
  );

  const validation = useMemo(
    () => validateProgramSettingsPayload(normalizedDraft),
    [normalizedDraft]
  );

  const earnSummary = useMemo(() => getEarnRateSummary(normalizedDraft), [normalizedDraft]);
  const bestiesSummary = useMemo(
    () => getBestiesRateSummary(normalizedDraft),
    [normalizedDraft]
  );

  const simResult = useMemo(
    () =>
      simulateMultiBestiesEconomicCost(
        normalizedDraft,
        simOrderCop,
        simBestiesCount,
        simGrossMargin,
        {
          overrideBestiesPointsPerUnit: simUseCustomRate ? simCustomBestiesPoints : undefined,
          overrideBestiesCopPerPoint: simUseCustomRate ? simCustomBestiesCop : undefined,
          recipientBestiesCount: simBestiesCount,
        }
      ),
    [
      normalizedDraft,
      simOrderCop,
      simBestiesCount,
      simGrossMargin,
      simUseCustomRate,
      simCustomBestiesPoints,
      simCustomBestiesCop,
    ]
  );

  const draftTiers = useMemo(() => getEffectiveTiers(normalizedDraft), [normalizedDraft]);
  const draftBonusTiers = normalizedDraft.bestiesTierBonuses ?? [];

  const searchMatches = useMemo(() => {
    const q = paramSearch.trim().toLowerCase();
    if (!q) return [];
    return SEARCHABLE_PARAMS.filter(
      (p) =>
        p.label.toLowerCase().includes(q) ||
        p.keywords.toLowerCase().includes(q) ||
        p.sectionLabel.toLowerCase().includes(q) ||
        p.hint.toLowerCase().includes(q)
    );
  }, [paramSearch]);

  const activeMembers = useMemo(
    () => members.filter((m) => m.profile.status !== 'deletion_requested'),
    [members]
  );
  const optInMembers = useMemo(
    () => activeMembers.filter((m) => m.profile.marketingOptIn === true),
    [activeMembers]
  );
  const announcementTargets = useMemo(
    () => (announceAudience === 'marketing_opt_in' ? optInMembers : activeMembers),
    [announceAudience, activeMembers, optInMembers]
  );

  const announcementPreviewSample = useMemo(() => {
    const sample = announcementTargets[0];
    if (!sample) return null;
    return {
      subject: renderCommunicationMessage(announceSubject, sample, normalizedDraft),
      body: renderCommunicationMessage(announceBody, sample, normalizedDraft),
    };
  }, [announcementTargets, announceSubject, announceBody, normalizedDraft]);

  const updateField = <K extends keyof ProgramSettings>(
    key: K,
    value: ProgramSettings[K]
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setError('');
    setSuccessMsg('');
  };

  const updateTier = (tierId: LoyaltyTier['tierId'], patch: Partial<LoyaltyTier>) => {
    setDraft((prev) => {
      const current = getEffectiveTiers(prev);
      const nextTiers = current.map((t) =>
        t.tierId === tierId ? { ...t, ...patch } : t
      );
      return { ...prev, tiersConfig: nextTiers };
    });
    setError('');
    setSuccessMsg('');
  };

  const updateBonusTierRow = (index: number, patch: Partial<BestieCountBonusTier>) => {
    setDraft((prev) => {
      const current = [...(normalizeProgramSettings(prev).bestiesTierBonuses ?? [])];
      if (!current[index]) return prev;
      current[index] = { ...current[index], ...patch };
      return { ...prev, bestiesTierBonuses: current };
    });
    setError('');
    setSuccessMsg('');
  };

  const addBonusTierRow = () => {
    setDraft((prev) => {
      const current = [...(normalizeProgramSettings(prev).bestiesTierBonuses ?? [])];
      if (current.length >= 8) return prev;
      const maxMin = current.reduce((acc, r) => Math.max(acc, r.minBesties), 0);
      const nextMin = maxMin === 0 ? 1 : maxMin < 5 ? 5 : maxMin + 5;
      current.push({
        minBesties: nextMin,
        multiplier: 1.1,
        bonusPoints: 0,
        label: `Desde ${nextMin} Besties`,
      });
      return { ...prev, bestiesTierBonuses: current };
    });
  };

  const removeBonusTierRow = (index: number) => {
    setDraft((prev) => {
      const current = [...(normalizeProgramSettings(prev).bestiesTierBonuses ?? [])];
      current.splice(index, 1);
      return { ...prev, bestiesTierBonuses: current };
    });
  };

  const handleOpenSaveConfirm = () => {
    setError('');
    setSuccessMsg('');
    setWhatsappAnnouncementLinks([]);
    if (!validation.valid) {
      setError(validation.errors[0] || 'Corrige los errores antes de guardar.');
      return;
    }
    if (diffs.length === 0) {
      setError('No hay cambios pendientes respecto a la configuración activa.');
      return;
    }
    const generated = buildProgramChangesAnnouncementDraft(
      diffs,
      normalizedDraft,
      'Actualización de condiciones del programa'
    );
    setAuditReason('');
    setConfirmNonRetroactive(false);
    // Default is ALWAYS "Guardar cambios sin enviar comunicado" unless admin explicitly switches it
    setAnnouncementChoice(normalizedDraft.defaultAnnouncementOnSettingsSave ? 'prepare' : 'none');
    setAnnounceChannel('in_app');
    setAnnounceAudience('all_active');
    setAnnounceSubject(generated.subject);
    setAnnounceBody(generated.body);
    setConfirmMode({ kind: 'save' });
  };

  const handleOpenRestoreConfirm = (record: SettingsHistoryRecord) => {
    setError('');
    setSuccessMsg('');
    setWhatsappAnnouncementLinks([]);
    setAuditReason(`Restauración segura a la versión v${record.version}`);
    setConfirmNonRetroactive(false);
    setAnnouncementChoice('none');
    setConfirmMode({ kind: 'restore', record });
  };

  const executeConfirmedSave = async () => {
    if (!confirmMode) return;
    if (auditReason.trim().length < 5) {
      setError('Ingresa un motivo claro para auditoría (mínimo 5 caracteres).');
      return;
    }
    if (!confirmNonRetroactive) {
      setError('Confirma que los cambios aplicarán únicamente a futuras operaciones.');
      return;
    }
    if (confirmMode.kind === 'save' && announcementChoice === 'send_now') {
      if (!announceSubject.trim() || !announceBody.trim()) {
        setError('Completa el asunto y mensaje del comunicado antes de enviar.');
        return;
      }
      if (announceChannel === 'email' && !providerStatus?.configured) {
        setError(
          'No hay un proveedor de correo configurado en el servidor. Elige Notificación interna, WhatsApp preparado, o configura Brevo/Resend primero.'
        );
        return;
      }
      if (announcementTargets.length === 0) {
        setError('No hay clientas elegibles cargadas para enviar este comunicado.');
        return;
      }
    }

    setSaving(true);
    setError('');
    try {
      const isRestore = confirmMode.kind === 'restore';
      const targetSettings = isRestore
        ? normalizeProgramSettings({
            ...normalizedOriginal,
            ...confirmMode.record.snapshot,
            version: (normalizedOriginal.version || 1) + 1,
          })
        : {
            ...normalizedDraft,
            version: (normalizedOriginal.version || 1) + 1,
          };

      const saved = await saveProgramSettingsWithAudit({
        settings: targetSettings,
        previousSettings: normalizedOriginal,
        actorUid,
        actorEmail,
        reason: auditReason.trim(),
        restoredFromVersion: isRestore ? confirmMode.record.version : undefined,
      });

      const baseMsg = isRestore
        ? `Configuración restaurada desde v${confirmMode.record.version} como versión v${saved.version}.`
        : `Configuración global actualizada a versión v${saved.version} (${diffs.length} ${diffs.length === 1 ? 'cambio' : 'cambios'}).`;

      let finalMsg = baseMsg;

      // Handle optional announcement choice ONLY when saving changes
      if (!isRestore && announcementChoice === 'prepare' && onPrepareCommunicationFromSettings) {
        const draftPayload = buildProgramChangesAnnouncementDraft(
          diffs,
          targetSettings,
          auditReason.trim()
        );
        setConfirmMode(null);
        setAuditReason('');
        setConfirmNonRetroactive(false);
        setHistoryLoaded(false);
        await onSettingsUpdated(`${baseMsg} Abriendo borrador en Comunicaciones...`);
        onPrepareCommunicationFromSettings({
          category: 'cambio_programa',
          subject: draftPayload.subject,
          body: draftPayload.body,
          audienceNote: `Cambios publicados en v${saved.version}`,
        });
        return;
      }

      if (!isRestore && announcementChoice === 'send_now' && canSendCommunications) {
        const audienceLabel =
          announceAudience === 'marketing_opt_in'
            ? 'Solo clientas con autorización comercial'
            : 'Todas las clientas activas (aviso de condiciones)';

        if (announceChannel === 'in_app') {
          const sentRes = await dispatchInAppAnnouncementNotifications({
            recipients: announcementTargets,
            category: 'cambio_programa',
            subjectTemplate: announceSubject.trim(),
            bodyTemplate: announceBody.trim(),
            settings: targetSettings,
          });
          await logCommunicationDispatch({
            category: 'cambio_programa',
            channels: ['in_app'],
            subject: announceSubject.trim(),
            bodyPreview: announceBody.trim().slice(0, 240),
            audienceSummary: audienceLabel,
            targetCount: announcementTargets.length,
            inAppSentCount: sentRes.deliveredCount,
            emailSentCount: 0,
            emailFailedCount: 0,
            whatsappPreparedCount: 0,
            status: sentRes.deliveredCount > 0 ? 'in_app_delivered' : 'failed',
            actorUid,
            actorEmail,
          });
          finalMsg = `${baseMsg} Comunicado enviado en la app a ${sentRes.deliveredCount} clientas.`;
        } else if (announceChannel === 'email') {
          const idToken = await auth.currentUser?.getIdToken();
          if (!idToken) {
            throw new Error('Tu sesión administrativa expiró. Vuelve a iniciar sesión para enviar correos.');
          }
          const recipientsPayload = announcementTargets
            .filter((m) => Boolean(m.profile.email))
            .map((m) => ({
              uid: m.profile.uid,
              email: m.profile.email,
              name: m.profile.displayName,
              subject: renderCommunicationMessage(announceSubject.trim(), m, targetSettings),
              body: renderCommunicationMessage(announceBody.trim(), m, targetSettings),
            }));
          const emailRes = await sendRealEmailsViaServer(idToken, {
            category: 'cambio_programa',
            brandName: targetSettings.brandName,
            senderName: targetSettings.emailSenderName,
            replyTo: targetSettings.commercialEmail || targetSettings.emailReplyTo || undefined,
            footerNote: targetSettings.emailFooterNote,
            storeUrl: targetSettings.storeLinkEnabled !== false ? targetSettings.storeUrl : undefined,
            recipients: recipientsPayload,
          });
          await logCommunicationDispatch({
            category: 'cambio_programa',
            channels: ['email'],
            subject: announceSubject.trim(),
            bodyPreview: announceBody.trim().slice(0, 240),
            audienceSummary: audienceLabel,
            targetCount: recipientsPayload.length,
            inAppSentCount: 0,
            emailSentCount: emailRes.sentCount,
            emailFailedCount: emailRes.failedCount,
            whatsappPreparedCount: 0,
            emailProvider: emailRes.provider,
            status:
              emailRes.sentCount > 0 && emailRes.failedCount === 0
                ? 'sent_confirmed'
                : emailRes.sentCount > 0
                  ? 'partial'
                  : 'failed',
            errorSummary:
              emailRes.error || emailRes.results.find((r) => r.status === 'failed')?.error,
            actorUid,
            actorEmail,
          });
          finalMsg = `${baseMsg} Correos enviados por ${emailRes.provider}: ${emailRes.sentCount} confirmados, ${emailRes.failedCount} con error.`;
        } else if (announceChannel === 'whatsapp') {
          const links = announcementTargets
            .filter((m) => m.profile.whatsapp)
            .slice(0, 12)
            .map((m) => {
              const renderedSubject = renderCommunicationMessage(
                announceSubject.trim(),
                m,
                targetSettings
              );
              const renderedBody = renderCommunicationMessage(
                announceBody.trim(),
                m,
                targetSettings
              );
              return {
                name: m.profile.displayName,
                url: buildWhatsappContactUrl(
                  m.profile.whatsapp,
                  `${renderedSubject}\n\n${renderedBody}`
                ),
              };
            });
          setWhatsappAnnouncementLinks(links);
          await logCommunicationDispatch({
            category: 'cambio_programa',
            channels: ['whatsapp'],
            subject: announceSubject.trim(),
            bodyPreview: announceBody.trim().slice(0, 240),
            audienceSummary: audienceLabel,
            targetCount: links.length,
            inAppSentCount: 0,
            emailSentCount: 0,
            emailFailedCount: 0,
            whatsappPreparedCount: links.length,
            status: 'whatsapp_prepared',
            actorUid,
            actorEmail,
          });
          finalMsg = `${baseMsg} Se prepararon ${links.length} enlaces de WhatsApp listos para abrir manualmente.`;
        }
      }

      setConfirmMode(null);
      setAuditReason('');
      setConfirmNonRetroactive(false);
      setSuccessMsg(finalMsg);
      setHistoryLoaded(false);
      await onSettingsUpdated(finalMsg);
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  const restoreDiffs = useMemo(() => {
    if (!confirmMode || confirmMode.kind !== 'restore') return [];
    const target = normalizeProgramSettings({
      ...normalizedOriginal,
      ...confirmMode.record.snapshot,
    });
    return computeSettingsDiff(normalizedOriginal, target);
  }, [confirmMode, normalizedOriginal]);

  const activeSectionMeta =
    SETTINGS_SECTIONS.find((s) => s.id === activeSection) || SETTINGS_SECTIONS[0];

  return (
    <div className="space-y-6">
      {/* Header + Unsaved Indicator + Primary Save Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="text-xs font-bold text-[#A43868]">
              Configuración global dinámica · v{normalizedOriginal.version} · Términos{' '}
              {normalizedOriginal.termsVersion || '2026.2'}
            </span>
            {diffs.length > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#FFF5DE] border border-[#F3D79B] text-[11px] font-bold text-[#8A5207]">
                {diffs.length} {diffs.length === 1 ? 'cambio sin guardar' : 'cambios sin guardar'}
              </span>
            )}
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
            Centro de configuración del club
          </h1>
          <p className="text-sm text-[#765A51] mt-1">
            Encuentra y edita cualquier regla económica o visual desde un solo lugar. Cada parámetro muestra su valor activo y el efecto inmediato de tus cambios.
          </p>
        </div>

        {canEditSettings && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {diffs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDraft(normalizedOriginal);
                  setError('');
                }}
                className="dulzara-btn-outline min-h-[42px] px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Descartar ({diffs.length})
              </button>
            )}
            <button
              type="button"
              disabled={!validation.valid || diffs.length === 0}
              onClick={handleOpenSaveConfirm}
              className="dulzara-btn-berry dulzara-cta-shine min-h-[42px] px-5 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              Guardar cambios {diffs.length > 0 ? `(${diffs.length})` : ''}
            </button>
          </div>
        )}
      </div>

      {/* Search Bar + Quick Economic Shortcuts */}
      <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-4 sm:p-5 space-y-3.5">
        <div className="relative">
          <Search className="w-4 h-4 text-[#A43868] absolute left-3.5 top-3" aria-hidden="true" />
          <input
            type="search"
            value={paramSearch}
            onChange={(e) => setParamSearch(e.target.value)}
            placeholder="Buscar cualquier dato o regla (ej. WhatsApp, redes, horarios, logo, valor del punto, Besties, canje)..."
            className="w-full pl-10 pr-4 py-2.5 rounded-full border border-[#ECDBD2] bg-[#FFFBF8] text-sm text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
          />
        </div>

        {searchMatches.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
            {searchMatches.map((item) => (
              <button
                key={`${item.section}_${item.label}`}
                type="button"
                onClick={() => {
                  setActiveSection(item.section);
                  setParamSearch('');
                }}
                className="text-left p-3 rounded-2xl bg-[#FFF7F3] border border-[#F1E3DC] hover:border-[#C8437B] transition-colors cursor-pointer"
              >
                <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#A43868]">
                  {item.sectionLabel}
                </span>
                <p className="text-xs font-bold text-[#3A1B12] mt-0.5">{item.label}</p>
                <p className="text-[11px] text-[#765A51] line-clamp-1">{item.hint}</p>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#9A7E74] mr-1">
            Accesos rápidos:
          </span>
          {QUICK_ECONOMIC_SHORTCUTS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => setActiveSection(chip.section)}
              className="px-3 py-1.5 rounded-full bg-[#FFFBF8] border border-[#ECDBD2] hover:border-[#C8437B] text-xs transition-colors cursor-pointer inline-flex items-center gap-1.5 tabular-nums"
            >
              <span className="text-[#765A51]">{chip.label}:</span>
              <strong className="text-[#3A1B12]">{chip.valueGetter(normalizedDraft)}</strong>
            </button>
          ))}
        </div>
      </div>

      {!canEditSettings && (
        <div className="p-4 rounded-2xl bg-[#FFF8EE] border border-[#F5D9B5] text-xs font-semibold text-[#9E5A14]">
          Tu rol actual ({adminRole || 'viewer'}) tiene acceso de solo lectura. Solo Propietario o Administrador pueden modificar la configuración global.
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="p-4 rounded-2xl dulzara-mint-card text-xs sm:text-sm font-semibold text-[#1E754B] space-y-2.5"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{successMsg}</span>
          </div>
          {whatsappAnnouncementLinks.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {whatsappAnnouncementLinks.map((item) => (
                <a
                  key={`${item.name}_${item.url}`}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 rounded-full bg-white border border-[#BFE6D1] text-[11px] font-semibold text-[#1E754B] hover:border-[#1E754B] inline-flex items-center gap-1"
                >
                  <MessageCircle className="w-3 h-3" aria-hidden="true" />
                  WhatsApp: {item.name}
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {error && !confirmMode && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14]"
        >
          {error}
        </div>
      )}

      {/* 9-Section Navigation Bar */}
      <div
        role="tablist"
        aria-label="Secciones de configuración"
        className="flex flex-wrap gap-2"
      >
        {SETTINGS_SECTIONS.map((sec) => {
          const Icon = sec.icon;
          const active = activeSection === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSection(sec.id)}
              className={`min-h-[40px] px-3.5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#3A1B12] text-white'
                  : 'bg-white border border-[#F1E3DC] text-[#765A51] hover:border-[#C8437B]/50 hover:text-[#3A1B12]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{sec.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Grid: Editor Left + Simulator & Diff Right */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 space-y-5">
          {/* ==================== 0. DATOS DEL NEGOCIO ==================== */}
          {activeSection === 'negocio' && (
            <AdminBusinessDataSection
              draft={normalizedDraft}
              original={normalizedOriginal}
              canEditSettings={canEditSettings}
              onUpdateField={updateField}
              onJumpToHistory={() => setActiveSection('general')}
              onJumpToAppearance={() => setActiveSection('apariencia')}
            />
          )}

          {/* ==================== 1. DULZIPOINTS ==================== */}
          {activeSection === 'dulzipoints' && (
            <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                  {activeSectionMeta.label}
                </h2>
                <p className="text-xs text-[#765A51] mt-1">
                  Tasa en borrador: <strong className="text-[#3A1B12]">{earnSummary.label}</strong> ·
                  Valor de 1 punto:{' '}
                  <strong className="text-[#3A1B12]">{formatCop(normalizedDraft.copValuePerPoint, true)}</strong> ·
                  Retorno efectivo:{' '}
                  <strong className="text-[#C8437B]">{formatPercentEs(earnSummary.cashbackPercent)}</strong>.
                </p>
              </div>

              <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
                <div>
                  <p className="text-sm font-bold text-[#3A1B12]">Módulo de DulziPoints activo</p>
                  <p className="text-xs text-[#765A51]">
                    Permite acumular y canjear puntos en todo el programa. Activo:{' '}
                    <strong>{normalizedOriginal.pointsModuleEnabled ? 'Sí' : 'No'}</strong>.
                  </p>
                </div>
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={draft.pointsModuleEnabled}
                  onChange={(e) => updateField('pointsModuleEnabled', e.target.checked)}
                  className="w-5 h-5 accent-[#C8437B]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Puntos otorgados por unidad
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    disabled={!canEditSettings}
                    value={draft.pointsPerEarnUnit ?? 1}
                    onChange={(e) =>
                      updateField('pointsPerEarnUnit', Math.max(1, parseInt(e.target.value, 10) || 1))
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Cantidad de DulziPoints ganados cada vez que la clienta completa el importe base."
                    currentSaved={`${normalizedOriginal.pointsPerEarnUnit ?? 1} ${formatPointsWord(normalizedOriginal.pointsPerEarnUnit ?? 1)}`}
                    consequence={`Compra de $100.000 = ${Math.floor(100000 / Math.max(100, normalizedDraft.copPerPoint)) * (normalizedDraft.pointsPerEarnUnit ?? 1)} puntos`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    COP elegibles por unidad
                  </span>
                  <input
                    type="number"
                    min={100}
                    max={1000000}
                    step={100}
                    disabled={!canEditSettings}
                    value={draft.copPerPoint}
                    onChange={(e) =>
                      updateField('copPerPoint', Math.max(100, parseInt(e.target.value, 10) || 1000))
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Monto en productos que necesita comprar para ganar la unidad de puntos."
                    currentSaved={formatCop(normalizedOriginal.copPerPoint, true)}
                    consequence={earnSummary.label}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Valor monetario por 1 punto (COP)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    disabled={!canEditSettings}
                    value={draft.copValuePerPoint}
                    onChange={(e) =>
                      updateField('copValuePerPoint', Math.max(1, parseInt(e.target.value, 10) || 30))
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Valor en pesos colombianos que descuenta cada DulziPoint al redimir."
                    currentSaved={formatCop(normalizedOriginal.copValuePerPoint, true)}
                    consequence={`100 puntos = ${formatCop(100 * normalizedDraft.copValuePerPoint, true)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">Regla de redondeo</span>
                  <select
                    disabled={!canEditSettings}
                    value={draft.pointsRoundingMode || 'floor'}
                    onChange={(e) =>
                      updateField('pointsRoundingMode', e.target.value as RoundingMode)
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="floor">Hacia abajo (recomendado)</option>
                    <option value="round">Al entero más cercano</option>
                    <option value="ceil">Hacia arriba</option>
                  </select>
                  <ParamMetaHint
                    explanation="Define cómo se redondean fracciones al calcular puntos de una factura."
                    currentSaved={normalizedOriginal.pointsRoundingMode || 'floor'}
                    consequence={`Aplica a futuras acreditaciones (${normalizedDraft.pointsRoundingMode || 'floor'})`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Multiplicador global base (1 = normal)
                  </span>
                  <input
                    type="number"
                    min={0.1}
                    max={10}
                    step={0.1}
                    disabled={!canEditSettings}
                    value={draft.pointsGlobalMultiplier ?? 1}
                    onChange={(e) =>
                      updateField('pointsGlobalMultiplier', Number(e.target.value) || 1)
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Multiplica todos los puntos ordinarios por compras (útil para eventos especiales)."
                    currentSaved={`${normalizedOriginal.pointsGlobalMultiplier ?? 1}x`}
                    consequence={`Retorno actual: ${formatPercentEs(earnSummary.cashbackPercent)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Compra mínima para acumular (COP)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    disabled={!canEditSettings}
                    value={draft.minEarnOrderCop ?? 1000}
                    onChange={(e) =>
                      updateField('minEarnOrderCop', Math.max(0, parseInt(e.target.value, 10) || 0))
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Compras por debajo de este valor no acumulan DulziPoints."
                    currentSaved={formatCop(normalizedOriginal.minEarnOrderCop ?? 1000, true)}
                    consequence={`Exige mínimo ${formatCop(normalizedDraft.minEarnOrderCop ?? 1000, true)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Bono de bienvenida (puntos)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    disabled={!canEditSettings}
                    value={draft.welcomeBonusPoints}
                    onChange={(e) =>
                      updateField('welcomeBonusPoints', Math.max(0, parseInt(e.target.value, 10) || 0))
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Puntos regalados automáticamente al crear cuenta por primera vez."
                    currentSaved={`${normalizedOriginal.welcomeBonusPoints} pts`}
                    consequence={`Equivale a ${formatCop(normalizedDraft.welcomeBonusPoints * normalizedDraft.copValuePerPoint, true)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Vigencia de los puntos (días)
                  </span>
                  <input
                    type="number"
                    min={30}
                    max={730}
                    disabled={!canEditSettings}
                    value={draft.pointsExpirationDays}
                    onChange={(e) =>
                      updateField(
                        'pointsExpirationDays',
                        Math.max(30, parseInt(e.target.value, 10) || 180)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Tiempo que permanecen activos los lotes de puntos antes de vencer."
                    currentSaved={`${normalizedOriginal.pointsExpirationDays} días`}
                    consequence={`Nuevos puntos durarán ${normalizedDraft.pointsExpirationDays} días`}
                  />
                </label>
              </div>
            </section>
          )}

          {/* ==================== 2. BESTIES (ACUMULACIÓN + TABLA DE BONOS) ==================== */}
          {activeSection === 'besties' && (
            <div className="space-y-5">
              {/* Part A: Base Multi-Bestie Purchase Accumulation */}
              <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#A43868]">
                    Parte A · Acumulación por compras de múltiples Besties
                  </span>
                  <h2 className="font-display text-xl font-semibold text-[#3A1B12] mt-0.5">
                    Recompensas recurrentes cuando compran sus Besties
                  </h2>
                  <p className="text-xs text-[#765A51] mt-1">
                    Regla en borrador:{' '}
                    <strong className="text-[#3A1B12]">{bestiesSummary.maxConnectionsLabel}</strong> ·{' '}
                    <strong className="text-[#C8437B]">{bestiesSummary.label}</strong> (
                    {formatPercentEs(bestiesSummary.cashbackPercent)} por cada Bestie).
                  </p>
                </div>

                <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-[#3A1B12]">
                      Activar recompensas recurrentes Besties
                    </p>
                    <p className="text-xs text-[#765A51]">
                      Cada vez que una Bestie realiza una compra elegible, sus amigas vinculadas acumulan puntos.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!canEditSettings}
                    checked={draft.bestiesRecurringEnabled !== false}
                    onChange={(e) => updateField('bestiesRecurringEnabled', e.target.checked)}
                    className="w-5 h-5 accent-[#C8437B]"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Puntos Bestie generados por unidad
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      disabled={!canEditSettings}
                      value={draft.bestiesPointsPerUnit ?? 1}
                      onChange={(e) =>
                        updateField(
                          'bestiesPointsPerUnit',
                          Math.max(1, parseInt(e.target.value, 10) || 1)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Puntos que recibe la amiga cada vez que su Bestie completa el importe base."
                      currentSaved={`${normalizedOriginal.bestiesPointsPerUnit ?? 1} pt`}
                      consequence={bestiesSummary.label}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Importe comprado por la Bestie para generar esos puntos (COP)
                    </span>
                    <input
                      type="number"
                      min={100}
                      max={1000000}
                      step={100}
                      disabled={!canEditSettings}
                      value={draft.bestiesCopPerPoint ?? 2000}
                      onChange={(e) =>
                        updateField(
                          'bestiesCopPerPoint',
                          Math.max(100, parseInt(e.target.value, 10) || 2000)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Cada cuánto dinero comprado por una Bestie se otorgan los puntos indicados."
                      currentSaved={formatCop(normalizedOriginal.bestiesCopPerPoint ?? 2000, true)}
                      consequence={`En compra de $80.000 = ${Math.floor(80000 / Math.max(100, normalizedDraft.bestiesCopPerPoint ?? 2000)) * (normalizedDraft.bestiesPointsPerUnit ?? 1)} pts (${formatPercentEs(bestiesSummary.cashbackPercent)})`}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Cantidad máxima de Besties activas (0 = ilimitadas)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      disabled={!canEditSettings}
                      value={draft.bestiesMaxActiveConnections ?? 0}
                      onChange={(e) =>
                        updateField(
                          'bestiesMaxActiveConnections',
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Cuántas amigas vinculadas simultáneas puede tener una clienta."
                      currentSaved={
                        (normalizedOriginal.bestiesMaxActiveConnections ?? 0) === 0
                          ? 'Ilimitadas'
                          : `${normalizedOriginal.bestiesMaxActiveConnections}`
                      }
                      consequence={bestiesSummary.maxConnectionsLabel}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Tope máximo de recompensas Bestie por compra (%)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={35}
                      step={0.5}
                      disabled={!canEditSettings}
                      value={draft.bestiesMaxOrderRewardPercent ?? 6}
                      onChange={(e) =>
                        updateField(
                          'bestiesMaxOrderRewardPercent',
                          Math.max(0, Number(e.target.value) || 0)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Protege tu margen si una compradora tiene muchas Besties; distribuye proporcionalmente."
                      currentSaved={`${normalizedOriginal.bestiesMaxOrderRewardPercent ?? 6}%`}
                      consequence={
                        (normalizedDraft.bestiesMaxOrderRewardPercent ?? 0) > 0
                          ? `Máx. ${formatCop(Math.round((80000 * (normalizedDraft.bestiesMaxOrderRewardPercent ?? 0)) / 100), true)} en compra de $80.000`
                          : 'Sin tope porcentual por compra'
                      }
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Tope fijo por compra en COP (0 = sin tope)
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      disabled={!canEditSettings}
                      value={draft.bestiesMaxOrderRewardCop ?? 0}
                      onChange={(e) =>
                        updateField(
                          'bestiesMaxOrderRewardCop',
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Tope absoluto en pesos colombianos para recompensas Bestie en una misma factura."
                      currentSaved={
                        (normalizedOriginal.bestiesMaxOrderRewardCop ?? 0) > 0
                          ? formatCop(normalizedOriginal.bestiesMaxOrderRewardCop ?? 0, true)
                          : 'Sin tope fijo'
                      }
                      consequence={
                        (normalizedDraft.bestiesMaxOrderRewardCop ?? 0) > 0
                          ? `Nunca supera ${formatCop(normalizedDraft.bestiesMaxOrderRewardCop ?? 0, true)}/compra`
                          : 'Controlado por % por compra'
                      }
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Límite mensual por cada vinculación (0 = sin límite)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      disabled={!canEditSettings}
                      value={draft.bestiesMonthlyPointsCapPerConnection ?? 0}
                      onChange={(e) =>
                        updateField(
                          'bestiesMonthlyPointsCapPerConnection',
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Máximo de puntos al mes que puede generar una misma amistad."
                      currentSaved={
                        (normalizedOriginal.bestiesMonthlyPointsCapPerConnection ?? 0) === 0
                          ? 'Sin límite'
                          : `${normalizedOriginal.bestiesMonthlyPointsCapPerConnection} pts/mes`
                      }
                      consequence={
                        (normalizedDraft.bestiesMonthlyPointsCapPerConnection ?? 0) === 0
                          ? 'Sin tope individual'
                          : `Tope de ${normalizedDraft.bestiesMonthlyPointsCapPerConnection} pts por amiga`
                      }
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Límite mensual global por clienta (0 = sin límite)
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      disabled={!canEditSettings}
                      value={draft.bestiesMonthlyPointsCapPerMember ?? 0}
                      onChange={(e) => {
                        const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                        setDraft((prev) => ({
                          ...prev,
                          bestiesMonthlyPointsCapPerMember: val,
                          bestiesMonthlyPointsCap: val,
                        }));
                      }}
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Máximo de puntos Bestie mensuales sumando todas las amigas de una clienta."
                      currentSaved={
                        (normalizedOriginal.bestiesMonthlyPointsCapPerMember ?? 0) === 0
                          ? 'Sin límite'
                          : `${normalizedOriginal.bestiesMonthlyPointsCapPerMember} pts/mes`
                      }
                      consequence={
                        (normalizedDraft.bestiesMonthlyPointsCapPerMember ?? 0) === 0
                          ? 'Crecimiento libre entre múltiples Besties'
                          : `Máx. ${normalizedDraft.bestiesMonthlyPointsCapPerMember} pts/mes por clienta`
                      }
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Compra mínima elegible Besties (COP)
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      disabled={!canEditSettings}
                      value={draft.bestiesMinOrderCop ?? 0}
                      onChange={(e) =>
                        updateField(
                          'bestiesMinOrderCop',
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Monto mínimo que debe comprar la Bestie para generar puntos a sus amigas."
                      currentSaved={
                        (normalizedOriginal.bestiesMinOrderCop ?? 0) === 0
                          ? 'Sin mínimo'
                          : formatCop(normalizedOriginal.bestiesMinOrderCop ?? 0, true)
                      }
                      consequence={
                        (normalizedDraft.bestiesMinOrderCop ?? 0) === 0
                          ? 'Aplica desde cualquier compra elegible'
                          : `Desde ${formatCop(normalizedDraft.bestiesMinOrderCop ?? 0, true)}`
                      }
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Presupuesto mensual referencial Besties (COP)
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={10000}
                      disabled={!canEditSettings}
                      value={draft.bestiesMonthlyBudgetCop ?? 500000}
                      onChange={(e) =>
                        updateField(
                          'bestiesMonthlyBudgetCop',
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Referencia de control presupuestal mensual en estadísticas y alertas."
                      currentSaved={formatCop(normalizedOriginal.bestiesMonthlyBudgetCop ?? 500000, true)}
                      consequence={`Alerta visual al acercarse a ${formatCop(normalizedDraft.bestiesMonthlyBudgetCop ?? 500000, true)}`}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Días de espera tras desvincular
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      disabled={!canEditSettings}
                      value={draft.bestiesChangeCooldownDays ?? 30}
                      onChange={(e) =>
                        updateField(
                          'bestiesChangeCooldownDays',
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Evita rotar amistades continuamente para abusar de beneficios."
                      currentSaved={`${normalizedOriginal.bestiesChangeCooldownDays ?? 30} días`}
                      consequence={`Espera de ${normalizedDraft.bestiesChangeCooldownDays ?? 30} días al desvincular`}
                    />
                  </label>
                </div>

                <div className="space-y-2.5 pt-2">
                  <label className="flex items-center gap-2.5 text-xs font-semibold text-[#3A1B12] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canEditSettings}
                      checked={draft.bestiesCompatibleWithPromos !== false}
                      onChange={(e) => updateField('bestiesCompatibleWithPromos', e.target.checked)}
                      className="w-4 h-4 accent-[#C8437B]"
                    />
                    Compatible con compras promocionales (sobre valor neto elegible)
                  </label>

                  <label className="flex items-center gap-2.5 text-xs font-semibold text-[#3A1B12] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canEditSettings}
                      checked={Boolean(draft.bestiesCompatibleWithReferrals)}
                      onChange={(e) =>
                        updateField('bestiesCompatibleWithReferrals', e.target.checked)
                      }
                      className="w-4 h-4 accent-[#C8437B]"
                    />
                    Permitir sumar recompensa Bestie en la misma factura que otorga bono de referido inicial
                  </label>
                </div>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Nota transparente de elegibilidad Besties
                  </span>
                  <input
                    type="text"
                    maxLength={240}
                    disabled={!canEditSettings}
                    value={draft.bestiesEligibilityNote ?? ''}
                    onChange={(e) => updateField('bestiesEligibilityNote', e.target.value)}
                    className={FIELD_CLASS}
                  />
                </label>
              </section>

              {/* Part B: Optional Editable Bonus Tiers by Number of Besties */}
              <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7049A6]">
                      Parte B · Escala opcional por cantidad de Besties
                    </span>
                    <h3 className="font-display text-lg font-semibold text-[#3A1B12] mt-0.5">
                      Bonificaciones adicionales según cuántas Besties activas tenga
                    </h3>
                  </div>
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#FFFBF8] border border-[#ECDBD2] text-xs font-bold text-[#3A1B12] cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!canEditSettings}
                      checked={Boolean(draft.bestiesTierBonusesEnabled)}
                      onChange={(e) => updateField('bestiesTierBonusesEnabled', e.target.checked)}
                      className="w-4 h-4 accent-[#C8437B]"
                    />
                    {draft.bestiesTierBonusesEnabled ? 'Escala activa' : 'Desactivada (predeterminado)'}
                  </label>
                </div>

                <div className="p-3.5 rounded-2xl bg-[#F8F5FF] border border-[#E5DBFA] text-xs text-[#4C2E83] flex items-start gap-2.5">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">
                    <strong>Diferencia importante:</strong> sin esta tabla, una clienta con 10 o 20 Besties ya acumula recompensas por cada compra de todas ellas con la tasa base de la Parte A. Activar esta tabla añade un{' '}
                    <strong>multiplicador o bono extra</strong> cuando la clienta alcanza cierta cantidad de Besties activas (respetando siempre el tope de rentabilidad por compra).
                  </p>
                </div>

                <div className="space-y-2.5">
                  {draftBonusTiers.map((row, idx) => (
                    <div
                      key={`${row.minBesties}_${idx}`}
                      className={`grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end p-3 rounded-2xl border ${
                        draft.bestiesTierBonusesEnabled
                          ? 'bg-[#FFFBF8] border-[#F1E3DC]'
                          : 'bg-[#FAF7F5] border-[#EFE6E0] opacity-75'
                      }`}
                    >
                      <label className="sm:col-span-3 block space-y-1">
                        <span className="text-[11px] font-bold text-[#765A51]">
                          Desde X Besties
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={500}
                          disabled={!canEditSettings}
                          value={row.minBesties}
                          onChange={(e) =>
                            updateBonusTierRow(idx, {
                              minBesties: Math.max(1, parseInt(e.target.value, 10) || 1),
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs font-semibold tabular-nums text-[#3A1B12]"
                        />
                      </label>
                      <label className="sm:col-span-2 block space-y-1">
                        <span className="text-[11px] font-bold text-[#765A51]">
                          Multiplicador
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={5}
                          step={0.05}
                          disabled={!canEditSettings}
                          value={row.multiplier}
                          onChange={(e) =>
                            updateBonusTierRow(idx, {
                              multiplier: Math.max(1, Math.min(5, Number(e.target.value) || 1)),
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs font-semibold tabular-nums text-[#3A1B12]"
                        />
                      </label>
                      <label className="sm:col-span-2 block space-y-1">
                        <span className="text-[11px] font-bold text-[#765A51]">
                          Pts extra
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={500}
                          disabled={!canEditSettings}
                          value={row.bonusPoints ?? 0}
                          onChange={(e) =>
                            updateBonusTierRow(idx, {
                              bonusPoints: Math.max(0, parseInt(e.target.value, 10) || 0),
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs font-semibold tabular-nums text-[#3A1B12]"
                        />
                      </label>
                      <label className="sm:col-span-4 block space-y-1">
                        <span className="text-[11px] font-bold text-[#765A51]">
                          Nombre visible del tramo
                        </span>
                        <input
                          type="text"
                          maxLength={60}
                          disabled={!canEditSettings}
                          value={row.label}
                          onChange={(e) => updateBonusTierRow(idx, { label: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
                        />
                      </label>
                      <div className="sm:col-span-1 flex justify-end">
                        {canEditSettings && draftBonusTiers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeBonusTierRow(idx)}
                            aria-label={`Eliminar tramo ${row.label}`}
                            className="p-2 rounded-xl text-[#B93829] hover:bg-[#FFF0EB] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {canEditSettings && draftBonusTiers.length < 8 && (
                  <button
                    type="button"
                    onClick={addBonusTierRow}
                    className="dulzara-btn-outline px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Agregar tramo (hasta 8)
                  </button>
                )}
              </section>
            </div>
          )}

          {/* ==================== 3. REFERIDOS ==================== */}
          {activeSection === 'referidos' && (
            <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                  {activeSectionMeta.label}
                </h2>
                <p className="text-xs text-[#765A51] mt-1">
                  Premia únicamente la primera compra de amigas nuevas invitadas (independiente de Besties recurrentes).
                </p>
              </div>

              <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
                <div>
                  <p className="text-sm font-bold text-[#3A1B12]">Programa de referidos activo</p>
                  <p className="text-xs text-[#765A51]">
                    Permite registrar códigos de referido y otorgar bonos de bienvenida a nuevas clientas.
                  </p>
                </div>
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={draft.referralsModuleEnabled}
                  onChange={(e) => updateField('referralsModuleEnabled', e.target.checked)}
                  className="w-5 h-5 accent-[#C8437B]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Puntos para quien invita
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    disabled={!canEditSettings}
                    value={draft.referralReferrerPoints}
                    onChange={(e) =>
                      updateField(
                        'referralReferrerPoints',
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Puntos que gana la clienta que invitó cuando su amiga hace su primera compra."
                    currentSaved={`${normalizedOriginal.referralReferrerPoints} pts`}
                    consequence={`Costo: ${formatCop(normalizedDraft.referralReferrerPoints * normalizedDraft.copValuePerPoint, true)} por referido`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Beneficio nueva clienta (COP)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    disabled={!canEditSettings}
                    value={draft.referralNewCustomerDiscountCop}
                    onChange={(e) =>
                      updateField(
                        'referralNewCustomerDiscountCop',
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Descuento o valor equivalente para la amiga nueva invitada."
                    currentSaved={formatCop(normalizedOriginal.referralNewCustomerDiscountCop, true)}
                    consequence={`Recibe ${formatCop(normalizedDraft.referralNewCustomerDiscountCop, true)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Compra mínima elegible (COP)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    disabled={!canEditSettings}
                    value={draft.referralMinOrderCop}
                    onChange={(e) =>
                      updateField(
                        'referralMinOrderCop',
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Valor mínimo de la primera compra de la amiga para activar ambos bonos."
                    currentSaved={formatCop(normalizedOriginal.referralMinOrderCop, true)}
                    consequence={`Aplica desde ${formatCop(normalizedDraft.referralMinOrderCop, true)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Máximo de referidos premiados al mes
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    disabled={!canEditSettings}
                    value={draft.referralMonthlyCap}
                    onChange={(e) =>
                      updateField(
                        'referralMonthlyCap',
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Tope mensual de bonos de referido que puede recibir una misma clienta."
                    currentSaved={`${normalizedOriginal.referralMonthlyCap}/mes`}
                    consequence={`Hasta ${normalizedDraft.referralMonthlyCap} referidos premiados/mes`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Vigencia del beneficio nueva clienta (días)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={730}
                    disabled={!canEditSettings}
                    value={draft.referralBenefitExpiryDays ?? 90}
                    onChange={(e) =>
                      updateField(
                        'referralBenefitExpiryDays',
                        Math.max(1, parseInt(e.target.value, 10) || 90)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Plazo máximo para usar el beneficio tras registrarse con código."
                    currentSaved={`${normalizedOriginal.referralBenefitExpiryDays ?? 90} días`}
                    consequence={`Vence en ${normalizedDraft.referralBenefitExpiryDays ?? 90} días`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Modo de entrega a la nueva clienta
                  </span>
                  <select
                    disabled={!canEditSettings}
                    value={draft.referralNewCustomerBenefitMode || 'pre_payment_discount'}
                    onChange={(e) =>
                      updateField(
                        'referralNewCustomerBenefitMode',
                        e.target.value as NewCustomerReferralBenefitMode
                      )
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="pre_payment_discount">
                      Descuento previo al pago en WhatsApp
                    </option>
                    <option value="next_purchase_reward">
                      Puntos automáticos para su próxima compra
                    </option>
                  </select>
                </label>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-[#3A1B12] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={draft.referralFirstPurchaseOnly !== false}
                  onChange={(e) => updateField('referralFirstPurchaseOnly', e.target.checked)}
                  className="w-4 h-4 accent-[#C8437B]"
                />
                Restringir bono de referido exclusivamente a la primera compra elegible
              </label>
            </section>
          )}

          {/* ==================== 4. CANJES ==================== */}
          {activeSection === 'canjes' && (
            <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                  {activeSectionMeta.label}
                </h2>
                <p className="text-xs text-[#765A51] mt-1">
                  Estas reglas aplican tanto a códigos generados por la clienta como al botón directo{' '}
                  <strong>Usar puntos en una compra</strong> desde administración.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Mínimo de puntos para canjear
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    disabled={!canEditSettings}
                    value={draft.minRedeemPoints}
                    onChange={(e) =>
                      updateField('minRedeemPoints', Math.max(1, parseInt(e.target.value, 10) || 50))
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Saldo mínimo que debe tener y redimir en cada canje."
                    currentSaved={`${normalizedOriginal.minRedeemPoints} pts`}
                    consequence={`Descuento mínimo: ${formatCop(normalizedDraft.minRedeemPoints * normalizedDraft.copValuePerPoint, true)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Compra mínima para canjear (COP)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    disabled={!canEditSettings}
                    value={draft.minRedeemOrderCop}
                    onChange={(e) =>
                      updateField('minRedeemOrderCop', Math.max(0, parseInt(e.target.value, 10) || 0))
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Subtotal mínimo en productos para poder aplicar un descuento con puntos."
                    currentSaved={formatCop(normalizedOriginal.minRedeemOrderCop, true)}
                    consequence={`Exige compra desde ${formatCop(normalizedDraft.minRedeemOrderCop, true)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Descuento máximo por compra (%)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    disabled={!canEditSettings}
                    value={draft.maxRedeemDiscountPercent}
                    onChange={(e) =>
                      updateField(
                        'maxRedeemDiscountPercent',
                        Math.min(50, Math.max(1, parseInt(e.target.value, 10) || 10))
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Porcentaje máximo de una factura que puede cubrirse con DulziPoints."
                    currentSaved={`${normalizedOriginal.maxRedeemDiscountPercent}%`}
                    consequence={`En compra de $100.000 = máx. ${formatCop(Math.round(100000 * (normalizedDraft.maxRedeemDiscountPercent / 100)), true)}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Vigencia del código reservado (horas)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    disabled={!canEditSettings}
                    value={draft.redemptionExpiryHours ?? 48}
                    onChange={(e) =>
                      updateField(
                        'redemptionExpiryHours',
                        Math.max(1, parseInt(e.target.value, 10) || 48)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Horas antes de liberar automáticamente un código de canje no usado."
                    currentSaved={`${normalizedOriginal.redemptionExpiryHours ?? 48} h`}
                    consequence={`Expira tras ${normalizedDraft.redemptionExpiryHours ?? 48} horas`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Máximo de canjes por mes (0 = ilimitado)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    disabled={!canEditSettings}
                    value={draft.maxRedemptionsPerMonth ?? 0}
                    onChange={(e) =>
                      updateField(
                        'maxRedemptionsPerMonth',
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Limita cuántas veces al mes puede canjear puntos la misma clienta."
                    currentSaved={
                      (normalizedOriginal.maxRedemptionsPerMonth ?? 0) === 0
                        ? 'Ilimitado'
                        : `${normalizedOriginal.maxRedemptionsPerMonth}/mes`
                    }
                    consequence={
                      (normalizedDraft.maxRedemptionsPerMonth ?? 0) === 0
                        ? 'Sin límite mensual'
                        : `Máx. ${normalizedDraft.maxRedemptionsPerMonth} canjes/mes`
                    }
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Política de reversión si el saldo ya fue usado
                  </span>
                  <select
                    disabled={!canEditSettings}
                    value={draft.redemptionReversalPolicy || 'clamp_and_track_debt'}
                    onChange={(e) =>
                      updateField(
                        'redemptionReversalPolicy',
                        e.target.value as 'clamp_only' | 'clamp_and_track_debt'
                      )
                    }
                    className={FIELD_CLASS}
                  >
                    <option value="clamp_and_track_debt">
                      Ajustar a 0 y registrar diferencia en auditoría
                    </option>
                    <option value="clamp_only">Solo ajustar saldo a 0</option>
                  </select>
                </label>
              </div>

              <label className="flex items-center gap-2.5 text-xs font-semibold text-[#3A1B12] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={draft.redemptionCompatibleWithPromos !== false}
                  onChange={(e) => updateField('redemptionCompatibleWithPromos', e.target.checked)}
                  className="w-4 h-4 accent-[#C8437B]"
                />
                Permitir canje de puntos en pedidos con promociones vigentes
              </label>
            </section>
          )}

          {/* ==================== 5. NIVELES ==================== */}
          {activeSection === 'niveles' && (
            <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                  {activeSectionMeta.label}
                </h2>
                <p className="text-xs text-[#765A51] mt-1">
                  Personaliza nombres, umbrales de gasto, multiplicadores y beneficios visibles en toda la plataforma.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
                  <span className="text-xs font-bold text-[#3A1B12]">Mostrar niveles activos</span>
                  <input
                    type="checkbox"
                    disabled={!canEditSettings}
                    checked={draft.tiersEnabled}
                    onChange={(e) => updateField('tiersEnabled', e.target.checked)}
                    className="w-5 h-5 accent-[#C8437B]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Periodo de evaluación (meses)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={36}
                    disabled={!canEditSettings}
                    value={draft.tierEvaluationMonths ?? 12}
                    onChange={(e) =>
                      updateField(
                        'tierEvaluationMonths',
                        Math.max(1, parseInt(e.target.value, 10) || 12)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                </label>
              </div>

              <div className="space-y-4">
                {draftTiers.map((tier) => (
                  <div
                    key={tier.tierId}
                    className="rounded-2xl border border-[#F1E3DC] bg-[#FFFBF8] p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold text-[#765A51]">
                          Nombre ({tier.tierId})
                        </span>
                        <input
                          type="text"
                          disabled={!canEditSettings}
                          value={tier.name}
                          onChange={(e) => updateTier(tier.tierId, { name: e.target.value })}
                          className={FIELD_CLASS}
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold text-[#765A51]">
                          Umbral mínimo (COP)
                        </span>
                        <input
                          type="number"
                          min={0}
                          step={10000}
                          disabled={!canEditSettings || tier.tierId === 'sweet'}
                          value={tier.minSpend12mCop}
                          onChange={(e) =>
                            updateTier(tier.tierId, {
                              minSpend12mCop: Math.max(0, parseInt(e.target.value, 10) || 0),
                            })
                          }
                          className={FIELD_CLASS}
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold text-[#765A51]">
                          Multiplicador (1 = base)
                        </span>
                        <input
                          type="number"
                          min={0.5}
                          max={5}
                          step={0.1}
                          disabled={!canEditSettings}
                          value={tier.pointsMultiplier ?? 1}
                          onChange={(e) =>
                            updateTier(tier.tierId, {
                              pointsMultiplier: Math.max(0.5, Number(e.target.value) || 1),
                            })
                          }
                          className={FIELD_CLASS}
                        />
                      </label>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[11px] font-bold text-[#765A51]">
                        Beneficios (uno por línea)
                      </span>
                      <textarea
                        rows={3}
                        disabled={!canEditSettings}
                        value={tier.benefits.join('\n')}
                        onChange={(e) =>
                          updateTier(tier.tierId, {
                            benefits: e.target.value
                              .split('\n')
                              .map((line) => line.trim())
                              .filter(Boolean),
                          })
                        }
                        className="w-full px-3.5 py-2 rounded-2xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12] focus:outline-none focus:border-[#C8437B] disabled:opacity-60"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-[11px] font-bold text-[#765A51]">
                        Nota de mantenimiento del nivel
                      </span>
                      <input
                        type="text"
                        maxLength={200}
                        disabled={!canEditSettings}
                        value={tier.maintenanceNote || ''}
                        onChange={(e) =>
                          updateTier(tier.tierId, { maintenanceNote: e.target.value })
                        }
                        placeholder="Ej. Se mantiene con compras acumuladas en el periodo vigente."
                        className="w-full px-3.5 py-2 rounded-2xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12] disabled:opacity-60"
                      />
                    </label>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ==================== 6. PROMOCIONES ==================== */}
          {activeSection === 'promociones' && (
            <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                  {activeSectionMeta.label}
                </h2>
                <p className="text-xs text-[#765A51] mt-1">
                  Configura campañas temporales de puntos extra y el margen mínimo para alertarte antes de perder rentabilidad.
                </p>
              </div>

              <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
                <div>
                  <p className="text-sm font-bold text-[#3A1B12]">Activar campaña promocional</p>
                  <p className="text-xs text-[#765A51]">
                    Aplica el multiplicador o bono de campaña automáticamente al acreditar facturas dentro de fechas.
                  </p>
                </div>
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={Boolean(draft.campaignActive)}
                  onChange={(e) => updateField('campaignActive', e.target.checked)}
                  className="w-5 h-5 accent-[#C8437B]"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-xs font-bold text-[#3A1B12]">Nombre de la campaña</span>
                  <input
                    type="text"
                    maxLength={100}
                    disabled={!canEditSettings}
                    value={draft.campaignName ?? ''}
                    onChange={(e) => updateField('campaignName', e.target.value)}
                    placeholder="Ej. Semana Glow Dulzara (puntos x1.5)"
                    className={FIELD_CLASS}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Multiplicador de campaña (1 = normal)
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    step={0.1}
                    disabled={!canEditSettings}
                    value={draft.campaignMultiplier ?? 1}
                    onChange={(e) =>
                      updateField('campaignMultiplier', Math.max(1, Number(e.target.value) || 1))
                    }
                    className={FIELD_CLASS}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Bono extra fijo por compra (puntos)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    disabled={!canEditSettings}
                    value={draft.campaignBonusPoints ?? 0}
                    onChange={(e) =>
                      updateField(
                        'campaignBonusPoints',
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">Fecha inicio</span>
                  <input
                    type="date"
                    disabled={!canEditSettings}
                    value={draft.campaignStartsAt ?? ''}
                    onChange={(e) => updateField('campaignStartsAt', e.target.value)}
                    className={FIELD_CLASS}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">Fecha fin</span>
                  <input
                    type="date"
                    disabled={!canEditSettings}
                    value={draft.campaignEndsAt ?? ''}
                    onChange={(e) => updateField('campaignEndsAt', e.target.value)}
                    className={FIELD_CLASS}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Presupuesto referencial de campaña (COP)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    disabled={!canEditSettings}
                    value={draft.campaignBudgetCop ?? 0}
                    onChange={(e) =>
                      updateField(
                        'campaignBudgetCop',
                        Math.max(0, parseInt(e.target.value, 10) || 0)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Margen neto mínimo objetivo (%)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    disabled={!canEditSettings}
                    value={draft.minProfitMarginPercent ?? 25}
                    onChange={(e) =>
                      updateField(
                        'minProfitMarginPercent',
                        Math.max(0, Number(e.target.value) || 0)
                      )
                    }
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="El simulador te avisará en rojo si el costo combinado baja de este margen."
                    currentSaved={`${normalizedOriginal.minProfitMarginPercent ?? 25}%`}
                    consequence={`Alerta si el margen neto baja de ${normalizedDraft.minProfitMarginPercent ?? 25}%`}
                  />
                </label>
              </div>
            </section>
          )}

          {/* ==================== 7. COMUNICACIONES ==================== */}
          {activeSection === 'comunicaciones' && (
            <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                    {activeSectionMeta.label}
                  </h2>
                  <p className="text-xs text-[#765A51] mt-1">
                    Define la firma de tus correos comerciales y cómo prefieres gestionar avisos al actualizar reglas.
                  </p>
                </div>
                {onOpenCommunications && (
                  <button
                    type="button"
                    onClick={onOpenCommunications}
                    className="dulzara-btn-outline px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    Abrir Centro de Comunicaciones
                  </button>
                )}
              </div>

              {/* Honest Email Provider Runtime Status */}
              <div
                className={`p-4 rounded-2xl border text-xs space-y-1.5 ${
                  providerStatus?.configured
                    ? 'dulzara-mint-card text-[#1E754B]'
                    : 'bg-[#FFF8EE] border-[#F5D9B5] text-[#7A4A10]'
                }`}
              >
                <p className="font-bold">
                  {providerStatus?.configured
                    ? `Proveedor de correo real conectado: ${providerStatus.providerLabel} (${providerStatus.fromAddress})`
                    : 'Envío real de correo pendiente de configuración en variables de entorno'}
                </p>
                <p className="leading-relaxed">
                  {providerStatus?.configured
                    ? 'Tus correos se envían de forma real a través del proveedor configurado y cada envío incluye enlace automático de baja.'
                    : 'Las notificaciones internas en Mi Dulzara y los mensajes preparados de WhatsApp ya funcionan. Para correos reales gratuitos (Brevo 300/día o Resend 3.000/mes), agrega las variables documentadas en .env.example.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Nombre remitente de correos
                  </span>
                  <input
                    type="text"
                    maxLength={80}
                    disabled={!canEditSettings}
                    value={draft.emailSenderName ?? draft.brandName}
                    onChange={(e) => updateField('emailSenderName', e.target.value)}
                    placeholder="Dulzara Rewards"
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Nombre que verán las clientas en su bandeja de entrada."
                    currentSaved={normalizedOriginal.emailSenderName || normalizedOriginal.brandName}
                    consequence={`Remitente visible: ${normalizedDraft.emailSenderName || normalizedDraft.brandName}`}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Correo de respuesta (Reply-To)
                  </span>
                  <input
                    type="email"
                    maxLength={180}
                    disabled={!canEditSettings}
                    value={draft.emailReplyTo ?? ''}
                    onChange={(e) => updateField('emailReplyTo', e.target.value)}
                    placeholder="contacto@dulzara.com"
                    className={FIELD_CLASS}
                  />
                  <ParamMetaHint
                    explanation="Correo donde llegan las respuestas si una clienta contesta un comunicado."
                    currentSaved={normalizedOriginal.emailReplyTo || 'Sin definir'}
                    consequence={normalizedDraft.emailReplyTo || 'Usa el correo remitente configurado'}
                  />
                </label>

                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Nota en el pie de cada correo
                  </span>
                  <input
                    type="text"
                    maxLength={240}
                    disabled={!canEditSettings}
                    value={draft.emailFooterNote ?? ''}
                    onChange={(e) => updateField('emailFooterNote', e.target.value)}
                    placeholder="Recibes este correo como parte de tu cuenta en Dulzara Rewards."
                    className={FIELD_CLASS}
                  />
                </label>
              </div>

              <label className="flex items-start justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
                <div>
                  <p className="text-sm font-bold text-[#3A1B12]">
                    Sugerir preparar comunicado al guardar cambios
                  </p>
                  <p className="text-xs text-[#765A51] mt-0.5">
                    Desactivado por defecto: al guardar cambios, la opción predeterminada siempre será{' '}
                    <strong>Guardar cambios sin enviar comunicado</strong> para que nunca se envíen avisos involuntarios.
                  </p>
                </div>
                <input
                  type="checkbox"
                  disabled={!canEditSettings}
                  checked={Boolean(draft.defaultAnnouncementOnSettingsSave)}
                  onChange={(e) =>
                    updateField('defaultAnnouncementOnSettingsSave', e.target.checked)
                  }
                  className="w-5 h-5 accent-[#C8437B] mt-0.5 shrink-0"
                />
              </label>
            </section>
          )}

          {/* ==================== 8. APARIENCIA Y TEXTOS ==================== */}
          {activeSection === 'apariencia' && (
            <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                    {activeSectionMeta.label}
                  </h2>
                  <p className="text-xs text-[#765A51] mt-1">
                    Personaliza titulares principales de portada, sección Besties y barra de aviso superior.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSection('negocio')}
                  className="px-3.5 py-2 rounded-full bg-[#FFF7F3] border border-[#ECDBD2] text-xs font-bold text-[#A43868] hover:border-[#C8437B] transition-colors cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Editar marca, logo y WhatsApp
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Titular principal en portada (opcional)
                  </span>
                  <input
                    type="text"
                    maxLength={140}
                    disabled={!canEditSettings}
                    value={draft.heroHeadline ?? ''}
                    onChange={(e) => updateField('heroHeadline', e.target.value)}
                    placeholder="Vacío = usar titular elegante predeterminado"
                    className={FIELD_CLASS}
                  />
                </label>

                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Subtítulo de portada (opcional)
                  </span>
                  <textarea
                    rows={2}
                    maxLength={260}
                    disabled={!canEditSettings}
                    value={draft.heroSubheadline ?? ''}
                    onChange={(e) => updateField('heroSubheadline', e.target.value)}
                    placeholder="Vacío = mostrar explicación dinámica automática con tus tasas vigentes"
                    className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white disabled:opacity-60"
                  />
                </label>

                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="text-xs font-bold text-[#3A1B12]">
                    Titular en sección Dulzara Besties (opcional)
                  </span>
                  <input
                    type="text"
                    maxLength={140}
                    disabled={!canEditSettings}
                    value={draft.bestiesHeadline ?? ''}
                    onChange={(e) => updateField('bestiesHeadline', e.target.value)}
                    placeholder="Vacío = usar titular dinámico predeterminado de Besties"
                    className={FIELD_CLASS}
                  />
                </label>
              </div>

              <div className="pt-3 border-t border-[#F1E3DC] space-y-3">
                <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-[#3A1B12]">
                      Mostrar barra de aviso público en portada y Mi Dulzara
                    </p>
                    <p className="text-xs text-[#765A51]">
                      Útil para destacar lanzamientos, promociones activas o avisos temporales.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!canEditSettings}
                    checked={Boolean(draft.publicAnnouncementActive)}
                    onChange={(e) => updateField('publicAnnouncementActive', e.target.checked)}
                    className="w-5 h-5 accent-[#C8437B]"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-bold text-[#3A1B12]">Texto del aviso público</span>
                  <input
                    type="text"
                    maxLength={220}
                    disabled={!canEditSettings}
                    value={draft.publicAnnouncementText ?? ''}
                    onChange={(e) => updateField('publicAnnouncementText', e.target.value)}
                    placeholder="Ej. Esta semana tus compras suman puntos extra en Dulzara Rewards."
                    className={FIELD_CLASS}
                  />
                </label>
              </div>
            </section>
          )}

          {/* ==================== 9. CONFIGURACIÓN GENERAL + HISTORIAL ==================== */}
          {activeSection === 'general' && (
            <div className="space-y-5">
              <section className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                    {activeSectionMeta.label}
                  </h2>
                  <p className="text-xs text-[#765A51] mt-1">
                    Vigencia legal de términos, umbrales de seguridad y control de versiones con restauración segura.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Versión de términos y condiciones
                    </span>
                    <input
                      type="text"
                      maxLength={32}
                      disabled={!canEditSettings}
                      value={draft.termsVersion ?? '2026.2'}
                      onChange={(e) => updateField('termsVersion', e.target.value)}
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Identificador visible en el documento legal y registros de consentimiento."
                      currentSaved={normalizedOriginal.termsVersion || '2026.2'}
                      consequence={`Versión publicada: ${normalizedDraft.termsVersion || '2026.2'}`}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-bold text-[#3A1B12]">
                      Umbral de alerta en ajustes manuales (puntos)
                    </span>
                    <input
                      type="number"
                      min={50}
                      max={50000}
                      disabled={!canEditSettings}
                      value={draft.highAdjustmentThresholdPoints ?? 200}
                      onChange={(e) =>
                        updateField(
                          'highAdjustmentThresholdPoints',
                          Math.max(50, parseInt(e.target.value, 10) || 200)
                        )
                      }
                      className={FIELD_CLASS}
                    />
                    <ParamMetaHint
                      explanation="Exige doble confirmación al realizar ajustes manuales iguales o mayores a esta cifra."
                      currentSaved={`${normalizedOriginal.highAdjustmentThresholdPoints ?? 200} pts`}
                      consequence={`Protege ajustes >= ${normalizedDraft.highAdjustmentThresholdPoints ?? 200} pts`}
                    />
                  </label>
                </div>

                <label className="flex items-start justify-between gap-4 p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-[#3A1B12]">
                      Solicitar confirmación de nuevos términos en Mi Dulzara
                    </p>
                    <p className="text-xs text-[#765A51] leading-relaxed">
                      <strong>Qué hace exactamente:</strong> muestra un banner discreto dentro de Mi Dulzara a las clientas que aún no han confirmado la versión{' '}
                      <strong>{normalizedDraft.termsVersion || '2026.2'}</strong>.{' '}
                      <strong>No envía correos ni notificaciones automáticas</strong>; si deseas anunciar un cambio, lo decides explícitamente al guardar o desde Comunicaciones.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    disabled={!canEditSettings}
                    checked={Boolean(draft.requireTermsReacceptance)}
                    onChange={(e) => updateField('requireTermsReacceptance', e.target.checked)}
                    className="w-5 h-5 accent-[#C8437B] mt-0.5 shrink-0"
                  />
                </label>
              </section>

              {/* Version History & 1-Click Safe Restore */}
              <section className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[#3A1B12] flex items-center gap-2">
                      <History className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                      Historial de versiones y restauración segura
                    </h3>
                    <p className="text-xs text-[#765A51]">
                      Cada cambio guarda una instantánea completa para volver a un estado anterior en un clic.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadHistory()}
                    className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                  >
                    Actualizar
                  </button>
                </div>

                {historyLoading ? (
                  <p className="p-8 text-center text-xs text-[#765A51]">
                    Cargando historial de versiones...
                  </p>
                ) : history.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#765A51]">
                    Aún no hay versiones históricas guardadas. Al guardar tu próximo cambio aparecerá aquí con opción de restauración.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F1E3DC]">
                    {history.map((item) => {
                      const isExpanded = expandedHistoryId === item.id;
                      return (
                        <div key={item.id} className="p-5 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="text-sm font-bold text-[#3A1B12]">
                                Versión v{item.version}{' '}
                                {item.restoredFromVersion
                                  ? `(restaurada desde v${item.restoredFromVersion})`
                                  : ''}{' '}
                                · {item.changesCount}{' '}
                                {item.changesCount === 1 ? 'cambio' : 'cambios'}
                              </p>
                              <p className="text-xs text-[#765A51] mt-0.5">
                                {item.actorEmail} · {formatDateTime(item.createdAt)}
                              </p>
                              <p className="text-xs text-[#5C3A2E] mt-1">Motivo: {item.reason}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedHistoryId(isExpanded ? null : item.id)
                                }
                                className="px-3 py-1.5 rounded-full border border-[#ECDBD2] text-xs font-semibold text-[#3A1B12] hover:border-[#C8437B] cursor-pointer"
                              >
                                {isExpanded ? 'Ocultar cambios' : 'Ver cambios'}
                              </button>
                              {canEditSettings && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenRestoreConfirm(item)}
                                  className="px-3.5 py-1.5 rounded-full bg-[#FCE8F1] text-[#A43868] text-xs font-semibold hover:bg-[#F9D6E6] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                                  Restaurar
                                </button>
                              )}
                            </div>
                          </div>

                          {isExpanded && item.changes && item.changes.length > 0 && (
                            <div className="rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] p-3.5 space-y-1.5 text-xs">
                              {item.changes.map((ch, idx) => (
                                <div
                                  key={`${ch.field}_${idx}`}
                                  className="flex flex-wrap items-baseline justify-between gap-2 py-1 border-b border-[#F1E3DC] last:border-b-0"
                                >
                                  <span className="font-semibold text-[#3A1B12]">{ch.label}</span>
                                  <span className="text-[#765A51] tabular-nums">
                                    {ch.previousValue}{' '}
                                    <span className="text-[#C8437B] font-bold">→</span>{' '}
                                    <strong className="text-[#3A1B12]">{ch.nextValue}</strong>
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* General Audit Log */}
              <section className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center justify-between">
                  <h3 className="font-display text-lg font-semibold text-[#3A1B12] flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                    Bitácora general de auditoría
                  </h3>
                  <button
                    type="button"
                    onClick={onRefreshAudit}
                    className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                  >
                    Actualizar
                  </button>
                </div>
                {auditLogs.length === 0 ? (
                  <p className="p-6 text-center text-xs text-[#765A51]">
                    Sin registros de auditoría aún.
                  </p>
                ) : (
                  <div className="divide-y divide-[#F1E3DC]">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="px-5 py-3.5 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-[#3A1B12]">{log.summary}</span>
                          <span className="font-mono text-[11px] text-[#765A51]">
                            {log.actorEmail}
                          </span>
                        </div>
                        <p className="text-[#765A51]">Motivo: {log.reason}</p>
                      </div>
                    ))}
                  </div>
                )}
                {auditHasMore && (
                  <div className="p-4 border-t border-[#F1E3DC] text-center">
                    <button
                      type="button"
                      disabled={moduleLoading}
                      onClick={onLoadMoreAudit}
                      className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                    >
                      Cargar más registros
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        {/* ==================== RIGHT SIDEBAR: INTERACTIVE SIMULATOR & DIFF ==================== */}
        <aside className="xl:col-span-5 space-y-5">
          {/* Validation Errors / Economic Warnings */}
          {(!validation.valid || validation.warnings.length > 0) && (
            <div className="bg-[#FFF8EE] border border-[#F5D9B5] rounded-[24px] p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-[#9E5A14]">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <h3 className="text-xs font-bold uppercase tracking-[0.1em]">
                  Alertas de validación y rentabilidad
                </h3>
              </div>
              {validation.errors.map((err) => (
                <p key={err} className="text-xs font-bold text-[#8A2E14]">
                  · Error: {err}
                </p>
              ))}
              {validation.warnings.map((warn) => (
                <p key={warn} className="text-xs text-[#7A4A10] leading-relaxed">
                  · Aviso: {warn}
                </p>
              ))}
            </div>
          )}

          {/* Interactive Profitability & Besties Simulator */}
          <div className="dulzara-points-card rounded-[24px] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#A43868]">
                <Calculator className="w-4 h-4" aria-hidden="true" />
                <h3 className="text-xs font-bold uppercase tracking-[0.12em]">
                  Simulador de impacto y Besties
                </h3>
              </div>
              <span className="text-[11px] font-semibold text-[#765A51]">En vivo</span>
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-semibold text-[#3A1B12]">
                    Valor de compra simulada
                  </span>
                  <input
                    type="number"
                    min={1000}
                    step={5000}
                    aria-label="Valor de compra simulada en COP"
                    value={simOrderCop}
                    onChange={(e) => setSimOrderCop(Math.max(1000, parseInt(e.target.value, 10) || 1000))}
                    className="w-28 px-2.5 py-1 rounded-xl border border-[#ECDBD2] bg-white text-xs font-bold text-right tabular-nums text-[#3A1B12]"
                  />
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {SIM_ORDER_PRESETS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setSimOrderCop(amt)}
                      className={`py-1.5 px-2 rounded-full text-[11px] font-semibold tabular-nums cursor-pointer ${
                        simOrderCop === amt
                          ? 'bg-[#C8437B] text-white'
                          : 'bg-white/90 text-[#3A1B12]'
                      }`}
                    >
                      {formatCop(amt)}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-[#3A1B12] mb-1.5">
                  Cantidad de Besties activas
                </span>
                <div className="grid grid-cols-5 gap-1.5">
                  {SIM_BESTIE_COUNTS.map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setSimBestiesCount(cnt)}
                      className={`py-1.5 px-2 rounded-full text-[11px] font-semibold tabular-nums cursor-pointer ${
                        simBestiesCount === cnt
                          ? 'bg-[#3A1B12] text-white'
                          : 'bg-white/90 text-[#3A1B12]'
                      }`}
                    >
                      {cnt}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-[#3A1B12] cursor-pointer">
                <input
                  type="checkbox"
                  checked={simUseCustomRate}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setSimUseCustomRate(checked);
                    if (checked) {
                      setSimCustomBestiesPoints(normalizedDraft.bestiesPointsPerUnit ?? 1);
                      setSimCustomBestiesCop(normalizedDraft.bestiesCopPerPoint ?? 2000);
                    }
                  }}
                  className="w-4 h-4 accent-[#C8437B]"
                />
                Probar otra tasa Bestie temporalmente (sin editar borrador)
              </label>

              {simUseCustomRate && (
                <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-white/80 border border-[#F1E3DC]">
                  <label className="block space-y-1">
                    <span className="text-[10px] font-bold text-[#765A51]">Pts Bestie prueba</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={simCustomBestiesPoints}
                      onChange={(e) =>
                        setSimCustomBestiesPoints(Math.max(1, parseInt(e.target.value, 10) || 1))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#ECDBD2] bg-white text-xs font-semibold tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] font-bold text-[#765A51]">Cada COP prueba</span>
                    <input
                      type="number"
                      min={100}
                      step={500}
                      value={simCustomBestiesCop}
                      onChange={(e) =>
                        setSimCustomBestiesCop(Math.max(100, parseInt(e.target.value, 10) || 1000))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-[#ECDBD2] bg-white text-xs font-semibold tabular-nums"
                    />
                  </label>
                </div>
              )}

              <label className="flex items-center justify-between gap-3 text-xs font-semibold text-[#3A1B12]">
                <span>Margen bruto estimado del pedido (%)</span>
                <input
                  type="number"
                  min={10}
                  max={90}
                  value={simGrossMargin}
                  onChange={(e) => setSimGrossMargin(Math.max(10, Number(e.target.value) || 45))}
                  className="w-20 px-2.5 py-1.5 rounded-xl border border-[#ECDBD2] bg-white text-right tabular-nums"
                />
              </label>
            </div>

            <div className="bg-white/94 rounded-2xl p-4 space-y-2 text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-[#765A51]">Puntos compradora</span>
                <strong className="text-[#3A1B12]">
                  {simResult.buyerPoints} {formatPointsWord(simResult.buyerPoints)} (
                  {formatCop(simResult.buyerCostCop)})
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#765A51]">
                  Total Besties ({simResult.bestiesCount}{' '}
                  {simResult.bestiesCount === 1 ? 'amiga' : 'amigas'})
                </span>
                <strong className="text-[#C8437B]">
                  {simResult.totalBestiePointsAwarded}{' '}
                  {formatPointsWord(simResult.totalBestiePointsAwarded)} (
                  {formatCop(simResult.totalBestieCostCop)})
                </strong>
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#765A51]">
                <span>Promedio por cada Bestie</span>
                <span>
                  {simResult.effectivePointsPerBestieAvg} pts
                  {simResult.proportionalCapTriggered ? ' (tope proporcional activo)' : ''}
                </span>
              </div>
              {simResult.bonusTierLabel && (
                <div className="flex items-center justify-between text-[11px] text-[#7049A6] font-semibold">
                  <span>Bono escala Besties aplicado</span>
                  <span>
                    {simResult.bonusTierLabel} ({simResult.bonusMultiplierApplied}x)
                  </span>
                </div>
              )}

              <div className="pt-2 border-t border-[#F1E3DC] flex items-center justify-between">
                <span className="font-bold text-[#3A1B12]">Costo total fidelización</span>
                <strong className="text-sm text-[#3A1B12]">
                  {formatCop(simResult.totalLoyaltyCostCop)} ({simResult.totalLoyaltyPercentOfSale}%)
                </strong>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[#765A51]">Margen neto estimado</span>
                <strong
                  className={
                    simResult.marginWarning ? 'text-[#C05D39]' : 'text-[#1E754B]'
                  }
                >
                  {simResult.estimatedNetMarginPercent}%
                </strong>
              </div>

              {simResult.marginWarning && (
                <p className="pt-2 border-t border-[#F1E3DC] text-[11px] font-semibold text-[#9E5A14] leading-relaxed">
                  {simResult.marginWarning}
                </p>
              )}
            </div>
          </div>

          {/* Live Pending Diff Summary (Before vs After) */}
          <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                <h3 className="text-sm font-bold text-[#3A1B12]">
                  Antes vs. Después ({diffs.length})
                </h3>
              </div>
            </div>

            {diffs.length === 0 ? (
              <p className="text-xs text-[#765A51]">
                Modifica cualquier parámetro para ver aquí la comparación exacta antes de guardar.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1 text-xs">
                {diffs.map((d) => (
                  <div
                    key={d.field}
                    className="rounded-xl bg-[#FFFBF8] border border-[#F1E3DC] p-2.5 space-y-0.5"
                  >
                    <p className="font-bold text-[#3A1B12]">{d.label}</p>
                    <p className="text-[#765A51] tabular-nums">
                      {d.previousValue} <span className="text-[#C8437B] font-bold">→</span>{' '}
                      <strong className="text-[#3A1B12]">{d.nextValue}</strong>
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Save / Restore Confirmation Modal with 3 Explicit Announcement Choices */}
      {confirmMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-settings-title"
          className="fixed inset-0 z-50 bg-[#3A1B12]/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#F1E3DC] rounded-[28px] max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-10 h-10 rounded-2xl bg-[#FCE8F1] text-[#C8437B] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                </span>
                <div>
                  <h2
                    id="confirm-settings-title"
                    className="font-display text-xl font-semibold text-[#3A1B12]"
                  >
                    {confirmMode.kind === 'restore'
                      ? `Restaurar versión v${confirmMode.record.version}`
                      : 'Confirmar publicación de cambios'}
                  </h2>
                  <p className="text-xs text-[#765A51]">
                    Se guardará en auditoría y en el historial inmutable de versiones.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar confirmación"
                onClick={() => setConfirmMode(null)}
                className="p-1.5 text-[#765A51] hover:text-[#3A1B12] cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* Diff Table */}
            <div className="rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] p-3.5 space-y-1.5 max-h-44 overflow-y-auto text-xs">
              {(confirmMode.kind === 'restore' ? restoreDiffs : diffs).map((d) => (
                <div
                  key={d.field}
                  className="flex flex-wrap items-baseline justify-between gap-2 py-1 border-b border-[#F1E3DC] last:border-b-0"
                >
                  <span className="font-semibold text-[#3A1B12]">{d.label}</span>
                  <span className="text-[#765A51] tabular-nums">
                    {d.previousValue} → <strong className="text-[#C8437B]">{d.nextValue}</strong>
                  </span>
                </div>
              ))}
            </div>

            {/* Audit Reason */}
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                Motivo del cambio (obligatorio para auditoría)
              </span>
              <input
                type="text"
                required
                value={auditReason}
                onChange={(e) => setAuditReason(e.target.value)}
                placeholder="Ej. Ajuste de tasa Besties y campaña mensual"
                className={FIELD_CLASS}
              />
            </label>

            {/* 3 Explicit Announcement Choices (Save mode only) */}
            {confirmMode.kind === 'save' && (
              <div className="space-y-2.5 pt-1">
                <p className="text-xs font-bold text-[#3A1B12]">
                  ¿Deseas comunicar este cambio a las clientas? (Opcional)
                </p>

                <div className="grid grid-cols-1 gap-2">
                  <label
                    className={`flex items-start gap-2.5 p-3 rounded-2xl border cursor-pointer text-xs ${
                      announcementChoice === 'none'
                        ? 'bg-[#FFF3F8] border-[#C8437B]'
                        : 'bg-[#FFFBF8] border-[#ECDBD2]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="save-announce-choice"
                      checked={announcementChoice === 'none'}
                      onChange={() => setAnnouncementChoice('none')}
                      className="mt-0.5 accent-[#C8437B]"
                    />
                    <div>
                      <p className="font-bold text-[#3A1B12]">
                        Guardar cambios sin enviar comunicado (recomendado por defecto)
                      </p>
                      <p className="text-[#765A51]">
                        Actualiza toda la plataforma inmediatamente sin enviar ningún mensaje ni correo.
                      </p>
                    </div>
                  </label>

                  {onPrepareCommunicationFromSettings && canSendCommunications && (
                    <label
                      className={`flex items-start gap-2.5 p-3 rounded-2xl border cursor-pointer text-xs ${
                        announcementChoice === 'prepare'
                          ? 'bg-[#FFF3F8] border-[#C8437B]'
                          : 'bg-[#FFFBF8] border-[#ECDBD2]'
                      }`}
                    >
                      <input
                        type="radio"
                        name="save-announce-choice"
                        checked={announcementChoice === 'prepare'}
                        onChange={() => setAnnouncementChoice('prepare')}
                        className="mt-0.5 accent-[#C8437B]"
                      />
                      <div>
                        <p className="font-bold text-[#3A1B12]">
                          Guardar y preparar un comunicado
                        </p>
                        <p className="text-[#765A51]">
                          Guarda los cambios y abre el Centro de Comunicaciones con un borrador ya redactado para revisar, segmentar y enviar cuando quieras.
                        </p>
                      </div>
                    </label>
                  )}

                  {canSendCommunications && (
                    <label
                      className={`flex items-start gap-2.5 p-3 rounded-2xl border cursor-pointer text-xs ${
                        announcementChoice === 'send_now'
                          ? 'bg-[#FFF3F8] border-[#C8437B]'
                          : 'bg-[#FFFBF8] border-[#ECDBD2]'
                      }`}
                    >
                      <input
                        type="radio"
                        name="save-announce-choice"
                        checked={announcementChoice === 'send_now'}
                        onChange={() => setAnnouncementChoice('send_now')}
                        className="mt-0.5 accent-[#C8437B]"
                      />
                      <div>
                        <p className="font-bold text-[#3A1B12]">
                          Guardar y enviar un comunicado ahora
                        </p>
                        <p className="text-[#765A51]">
                          Elige el canal real, revisa la vista previa y envía el aviso justo al guardar.
                        </p>
                      </div>
                    </label>
                  )}
                </div>

                {/* Inline Composer when "Guardar y enviar un comunicado ahora" is chosen */}
                {announcementChoice === 'send_now' && canSendCommunications && (
                  <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setAnnounceChannel('in_app')}
                        className={`p-2.5 rounded-xl border font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          announceChannel === 'in_app'
                            ? 'bg-[#3A1B12] text-white border-[#3A1B12]'
                            : 'bg-white text-[#3A1B12] border-[#ECDBD2]'
                        }`}
                      >
                        <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                        Notificación interna
                      </button>
                      <button
                        type="button"
                        disabled={!providerStatus?.configured}
                        onClick={() => setAnnounceChannel('email')}
                        className={`p-2.5 rounded-xl border font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                          announceChannel === 'email'
                            ? 'bg-[#3A1B12] text-white border-[#3A1B12]'
                            : 'bg-white text-[#3A1B12] border-[#ECDBD2]'
                        }`}
                      >
                        <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                        {providerStatus?.configured ? 'Correo real' : 'Correo (sin configurar)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAnnounceChannel('whatsapp')}
                        className={`p-2.5 rounded-xl border font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          announceChannel === 'whatsapp'
                            ? 'bg-[#1E754B] text-white border-[#1E754B]'
                            : 'bg-white text-[#3A1B12] border-[#ECDBD2]'
                        }`}
                      >
                        <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        WhatsApp preparado
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-3">
                      <label className="inline-flex items-center gap-1.5 font-semibold text-[#3A1B12] cursor-pointer">
                        <input
                          type="radio"
                          name="announce-audience"
                          checked={announceAudience === 'all_active'}
                          onChange={() => setAnnounceAudience('all_active')}
                          className="accent-[#C8437B]"
                        />
                        Todas las clientas activas ({activeMembers.length})
                      </label>
                      <label className="inline-flex items-center gap-1.5 font-semibold text-[#3A1B12] cursor-pointer">
                        <input
                          type="radio"
                          name="announce-audience"
                          checked={announceAudience === 'marketing_opt_in'}
                          onChange={() => setAnnounceAudience('marketing_opt_in')}
                          className="accent-[#C8437B]"
                        />
                        Solo con opt-in comercial ({optInMembers.length})
                      </label>
                    </div>

                    <input
                      type="text"
                      value={announceSubject}
                      onChange={(e) => setAnnounceSubject(e.target.value)}
                      placeholder="Asunto del comunicado"
                      className="w-full px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs font-semibold text-[#3A1B12]"
                    />
                    <textarea
                      rows={4}
                      value={announceBody}
                      onChange={(e) => setAnnounceBody(e.target.value)}
                      placeholder="Mensaje del comunicado (admite {{nombre}}, {{puntos}}, {{nivel}}...)"
                      className="w-full px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
                    />

                    {announcementPreviewSample && (
                      <div className="p-3 rounded-xl bg-white border border-[#E7DDD8] space-y-1">
                        <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#A43868]">
                          Vista previa ({announcementTargets[0]?.profile.displayName})
                        </p>
                        <p className="font-bold text-[#3A1B12]">{announcementPreviewSample.subject}</p>
                        <p className="text-[#5C3A2E] whitespace-pre-line leading-relaxed">
                          {announcementPreviewSample.body}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <label className="flex items-start gap-2.5 text-xs text-[#3A1B12] cursor-pointer">
              <input
                type="checkbox"
                checked={confirmNonRetroactive}
                onChange={(e) => setConfirmNonRetroactive(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#C8437B]"
              />
              <span className="leading-relaxed">
                Confirmo que estos cambios se propagarán a toda la aplicación y aplicarán{' '}
                <strong>exclusivamente a compras y operaciones futuras</strong>, preservando el historial ya registrado.
              </span>
            </label>

            {error && (
              <p
                role="alert"
                className="p-3 rounded-xl bg-[#FFF0E4] text-xs font-semibold text-[#8A2E14]"
              >
                {error}
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void executeConfirmedSave()}
                className="dulzara-btn-berry dulzara-cta-shine flex-1 min-h-[46px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {announcementChoice === 'send_now' && confirmMode.kind === 'save' ? (
                  <Send className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Save className="w-4 h-4" aria-hidden="true" />
                )}
                {saving
                  ? 'Procesando...'
                  : confirmMode.kind === 'restore'
                    ? 'Confirmar restauración'
                    : announcementChoice === 'prepare'
                      ? 'Guardar y preparar comunicado'
                      : announcementChoice === 'send_now'
                        ? 'Guardar y enviar comunicado'
                        : 'Guardar cambios'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmMode(null)}
                className="dulzara-btn-outline min-h-[46px] px-5 py-2.5 rounded-full text-sm font-semibold cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
