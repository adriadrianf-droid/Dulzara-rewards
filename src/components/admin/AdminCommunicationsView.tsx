import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Filter,
  History,
  Mail,
  MessageCircle,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  AdminMemberBundle,
  CommunicationCategory,
  CommunicationChannel,
  CommunicationLogRecord,
  CommunicationTemplateRecord,
  ProgramSettings,
  TierId,
} from '../../types/loyalty';
import { EmailProviderRuntimeStatus } from '../../utils/emailProviderHelper';
import {
  COMMUNICATION_CATEGORY_LABELS,
  CommunicationAudienceFilters,
  DEFAULT_COMMUNICATION_FILTERS,
  filterCommunicationRecipients,
  getDefaultCommunicationTemplates,
  isCommercialCommunicationCategory,
  PERSONALIZATION_TOKENS,
  renderCommunicationMessage,
} from '../../utils/communicationsEngine';
import {
  deleteCommunicationTemplate,
  dispatchInAppAnnouncementNotifications,
  fetchCommunicationLogs,
  fetchCommunicationTemplates,
  fetchEmailProviderStatus,
  logCommunicationDispatch,
  saveCommunicationTemplate,
  sendRealEmailsViaServer,
} from '../../services/communicationsService';
import { buildWhatsappContactUrl, formatCop, getTierLabelFromSettings } from '../../utils/loyaltyRules';
import { getActiveConnectionsCount } from '../../utils/bestiesEngine';
import { toMillis } from '../../utils/operationsEngine';
import { checkOperationAllowedByEmergencyControls } from '../../utils/securityGuard';
import { auth, formatFriendlyFirebaseError } from '../../lib/firebase';

export interface CommunicationInitialDraft {
  category: CommunicationCategory;
  subject: string;
  body: string;
  audienceNote?: string;
}

interface AdminCommunicationsViewProps {
  members: AdminMemberBundle[];
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
  canSend: boolean;
  initialDraft?: CommunicationInitialDraft | null;
  onClearInitialDraft?: () => void;
  onToast: (msg: string) => void;
}

function formatDateTime(ts: unknown): string {
  const ms = toMillis(ts);
  if (!ms) return 'Reciente';
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ms));
}

export function AdminCommunicationsView({
  members,
  settings,
  actorUid,
  actorEmail,
  canSend,
  initialDraft,
  onClearInitialDraft,
  onToast,
}: AdminCommunicationsViewProps) {
  const [activeTab, setActiveTab] = useState<'composer' | 'history'>('composer');

  // External email provider runtime status (honest server report, never mocked)
  const [providerStatus, setProviderStatus] = useState<EmailProviderRuntimeStatus | null>(null);
  const [loadingProvider, setLoadingProvider] = useState(true);
  const [showSetupGuide, setShowSetupGuide] = useState(false);

  // Audience mode & filters
  const [audienceMode, setAudienceMode] = useState<'segment' | 'individual'>('segment');
  const [selectedIndividualUid, setSelectedIndividualUid] = useState('');
  const [filters, setFilters] = useState<CommunicationAudienceFilters>(
    DEFAULT_COMMUNICATION_FILTERS
  );

  // Composer state
  const [category, setCategory] = useState<CommunicationCategory>('promocion');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [channelInApp, setChannelInApp] = useState(true);
  const [channelEmail, setChannelEmail] = useState(false);
  const [channelWhatsapp, setChannelWhatsapp] = useState(false);
  const [previewMemberUid, setPreviewMemberUid] = useState('');

  // Saved templates & delivery logs
  const [savedTemplates, setSavedTemplates] = useState<CommunicationTemplateRecord[]>([]);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [logs, setLogs] = useState<CommunicationLogRecord[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Dispatch state
  const [sending, setSending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [dispatchError, setDispatchError] = useState('');
  const [emailBatchSize, setEmailBatchSize] = useState<10 | 25 | 50>(25);
  const [dispatchProgress, setDispatchProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [dispatchPausedByAdmin, setDispatchPausedByAdmin] = useState(false);
  const pauseDispatchRef = useRef(false);
  const [lastResult, setLastResult] = useState<{
    inAppSent: number;
    emailSent: number;
    emailFailed: number;
    whatsappLinks: { name: string; phone: string; url: string }[];
    emailErrors: string[];
  } | null>(null);

  const campaignModeCheck = checkOperationAllowedByEmergencyControls(settings, 'campaign');

  const starterTemplates = useMemo(
    () => getDefaultCommunicationTemplates(settings),
    [settings]
  );

  // Apply initial draft if navigated from Settings ("Guardar y preparar comunicado")
  useEffect(() => {
    if (initialDraft) {
      setCategory(initialDraft.category);
      setSubject(initialDraft.subject);
      setBody(initialDraft.body);
      setActiveTab('composer');
      setFilters((prev) => ({
        ...prev,
        onlyMarketingOptIn: isCommercialCommunicationCategory(initialDraft.category),
      }));
      onClearInitialDraft?.();
    } else if (!subject && !body && starterTemplates[0]) {
      setSubject(starterTemplates[0].subject);
      setBody(starterTemplates[0].body);
    }
  }, [initialDraft, onClearInitialDraft, starterTemplates, subject, body]);

  // Fetch honest email provider status + saved templates + logs
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoadingProvider(true);
      setLoadingLogs(true);
      try {
        const token = await auth.currentUser?.getIdToken();
        if (token) {
          const status = await fetchEmailProviderStatus(token);
          if (mounted) {
            setProviderStatus(status);
            if (status.configured) setChannelEmail(true);
          }
        }
      } catch {
        if (mounted) setProviderStatus(null);
      } finally {
        if (mounted) setLoadingProvider(false);
      }

      try {
        const [tpls, logList] = await Promise.all([
          fetchCommunicationTemplates(),
          fetchCommunicationLogs(35),
        ]);
        if (mounted) {
          setSavedTemplates(tpls);
          setLogs(logList);
        }
      } catch {
        // Ignore initial load errors gracefully
      } finally {
        if (mounted) setLoadingLogs(false);
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, []);

  const isCommercial = isCommercialCommunicationCategory(category);

  const filteredAudience = useMemo(
    () =>
      filterCommunicationRecipients({
        members,
        category,
        filters: {
          ...filters,
          onlyMarketingOptIn: isCommercial ? true : filters.onlyMarketingOptIn,
        },
        settings,
      }),
    [members, category, filters, isCommercial, settings]
  );

  const targetRecipients = useMemo(() => {
    if (audienceMode === 'individual') {
      const found = filteredAudience.eligible.find(
        (m) => m.profile.uid === selectedIndividualUid
      );
      return found ? [found] : [];
    }
    return filteredAudience.eligible;
  }, [audienceMode, filteredAudience.eligible, selectedIndividualUid]);

  const previewMember = useMemo(() => {
    if (previewMemberUid) {
      const found = targetRecipients.find((m) => m.profile.uid === previewMemberUid);
      if (found) return found;
    }
    return targetRecipients[0] ?? members[0] ?? null;
  }, [previewMemberUid, targetRecipients, members]);

  const previewRenderedSubject = useMemo(() => {
    if (!previewMember) return subject;
    return renderCommunicationMessage(subject, previewMember, settings);
  }, [subject, previewMember, settings]);

  const previewRenderedBody = useMemo(() => {
    if (!previewMember) return body;
    return renderCommunicationMessage(body, previewMember, settings);
  }, [body, previewMember, settings]);

  const marketingOptInStats = useMemo(() => {
    const activeMembers = members.filter((m) => m.profile.status === 'active');
    const optedIn = activeMembers.filter((m) => m.profile.marketingOptIn === true).length;
    const withBirthday = activeMembers.filter((m) => Boolean(m.profile.birthDate)).length;
    return { total: activeMembers.length, optedIn, withBirthday };
  }, [members]);

  const selectedChannels: CommunicationChannel[] = useMemo(() => {
    const list: CommunicationChannel[] = [];
    if (channelInApp) list.push('in_app');
    if (channelEmail && providerStatus?.configured) list.push('email');
    if (channelWhatsapp) list.push('whatsapp');
    return list;
  }, [channelInApp, channelEmail, channelWhatsapp, providerStatus?.configured]);

  const applyTemplate = (tpl: {
    category: CommunicationCategory;
    subject: string;
    body: string;
  }) => {
    setCategory(tpl.category);
    setSubject(tpl.subject);
    setBody(tpl.body);
    if (tpl.category === 'cumpleanos') {
      setFilters((prev) => ({ ...prev, birthdayFilter: 'this_month' }));
    }
    onToast('Plantilla cargada en el editor.');
  };

  const insertToken = (token: string) => {
    setBody((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${token}`);
  };

  const handleSaveCustomTemplate = async () => {
    if (!canSend) return;
    if (newTemplateName.trim().length < 2) {
      onToast('Escribe un nombre corto para guardar la plantilla.');
      return;
    }
    setSavingTemplate(true);
    try {
      await saveCommunicationTemplate({
        name: newTemplateName,
        category,
        subject,
        body,
        actorUid,
        actorEmail,
      });
      setNewTemplateName('');
      const refreshed = await fetchCommunicationTemplates();
      setSavedTemplates(refreshed);
      onToast('Plantilla personalizada guardada correctamente.');
    } catch (err) {
      onToast(formatFriendlyFirebaseError(err));
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    if (!canSend) return;
    try {
      await deleteCommunicationTemplate(id);
      setSavedTemplates((prev) => prev.filter((t) => t.id !== id));
      onToast('Plantilla eliminada.');
    } catch (err) {
      onToast(formatFriendlyFirebaseError(err));
    }
  };

  const handleExecuteDispatch = async () => {
    if (!canSend) return;
    if (targetRecipients.length === 0) {
      setDispatchError('No hay clientas elegibles en el segmento seleccionado.');
      return;
    }
    if (selectedChannels.length === 0) {
      setDispatchError('Selecciona al menos un canal disponible para enviar o preparar el mensaje.');
      return;
    }
    if (subject.trim().length < 2 || body.trim().length < 4) {
      setDispatchError('Completa el asunto y el contenido del mensaje.');
      return;
    }

    if (isCommercial && !campaignModeCheck.allowed) {
      setDispatchError(
        campaignModeCheck.reason ||
          'Los envíos comerciales están diferidos por el modo operativo actual.'
      );
      return;
    }

    setSending(true);
    setDispatchError('');
    setConfirmOpen(false);
    setDispatchPausedByAdmin(false);
    pauseDispatchRef.current = false;
    setDispatchProgress({ done: 0, total: targetRecipients.length });

    let inAppSent = 0;
    let emailSent = 0;
    let emailFailed = 0;
    let emailProviderUsed: string | undefined;
    const emailErrors: string[] = [];
    const whatsappLinks: { name: string; phone: string; url: string }[] = [];

    try {
      // 1. In-app notifications
      if (selectedChannels.includes('in_app')) {
        const res = await dispatchInAppAnnouncementNotifications({
          recipients: targetRecipients,
          category,
          subjectTemplate: subject,
          bodyTemplate: body,
          settings,
        });
        inAppSent = res.deliveredCount;
      }

      // 2. Real external email provider (ONLY if genuinely configured on server) in controlled batches
      if (selectedChannels.includes('email') && providerStatus?.configured) {
        const token = await auth.currentUser?.getIdToken(true);
        if (!token) throw new Error('Sesión expirada. Recarga e intenta de nuevo.');

        const safeChunk = Math.max(10, Math.min(50, emailBatchSize));
        for (let i = 0; i < targetRecipients.length; i += safeChunk) {
          if (pauseDispatchRef.current) {
            setDispatchPausedByAdmin(true);
            emailErrors.push(
              `Envío pausado manualmente tras procesar ${i} de ${targetRecipients.length} destinatarias.`
            );
            break;
          }

          const batchRecipients = targetRecipients.slice(i, i + safeChunk).map((m) => ({
            uid: m.profile.uid,
            email: m.profile.email,
            name: m.profile.displayName,
            subject: renderCommunicationMessage(subject, m, settings),
            body: renderCommunicationMessage(body, m, settings),
          }));

          const emailResp = await sendRealEmailsViaServer(token, {
            category,
            brandName: settings.brandName,
            senderName: settings.emailSenderName || settings.brandName,
            replyTo: settings.commercialEmail || settings.emailReplyTo || undefined,
            footerNote: settings.emailFooterNote || undefined,
            storeUrl: settings.storeLinkEnabled !== false ? settings.storeUrl : undefined,
            recipients: batchRecipients,
          });
          emailProviderUsed = emailResp.provider;
          emailSent += emailResp.sentCount;
          emailFailed += emailResp.failedCount;
          if (emailResp.error) emailErrors.push(emailResp.error);
          for (const r of emailResp.results) {
            if (r.status === 'failed' && r.error) {
              emailErrors.push(`${r.email}: ${r.error}`);
            }
          }
          setDispatchProgress({
            done: Math.min(targetRecipients.length, i + batchRecipients.length),
            total: targetRecipients.length,
          });
        }
      }

      // 3. WhatsApp prepared links
      if (selectedChannels.includes('whatsapp')) {
        for (const m of targetRecipients) {
          const personalized = renderCommunicationMessage(body, m, settings);
          whatsappLinks.push({
            name: m.profile.displayName,
            phone: m.profile.whatsapp,
            url: buildWhatsappContactUrl(m.profile.whatsapp, personalized),
          });
        }
      }

      // Determine honest delivery status
      const finalStatus =
        selectedChannels.includes('email')
          ? emailSent > 0 && emailFailed === 0
            ? 'sent_confirmed'
            : emailSent > 0 && emailFailed > 0
              ? 'partial'
              : inAppSent > 0
                ? 'partial'
                : 'failed'
          : inAppSent > 0
            ? 'in_app_delivered'
            : 'whatsapp_prepared';

      const audienceSummary =
        audienceMode === 'individual' && targetRecipients[0]
          ? `Individual: ${targetRecipients[0].profile.displayName} (${targetRecipients[0].profile.memberCode})`
          : `Segmento (${targetRecipients.length} clientas · ${COMMUNICATION_CATEGORY_LABELS[category]})`;

      await logCommunicationDispatch({
        category,
        channels: selectedChannels,
        subject,
        bodyPreview: body.slice(0, 460),
        audienceSummary,
        targetCount: targetRecipients.length,
        inAppSentCount: inAppSent,
        emailSentCount: emailSent,
        emailFailedCount: emailFailed,
        whatsappPreparedCount: whatsappLinks.length,
        emailProvider: emailProviderUsed,
        status: finalStatus,
        errorSummary: emailErrors.slice(0, 3).join(' | ') || undefined,
        actorUid,
        actorEmail,
      });

      setLastResult({
        inAppSent,
        emailSent,
        emailFailed,
        whatsappLinks,
        emailErrors,
      });

      const refreshedLogs = await fetchCommunicationLogs(35);
      setLogs(refreshedLogs);
      onToast(
        emailSent > 0
          ? `Comunicación procesada: ${emailSent} correos confirmados por ${emailProviderUsed}${inAppSent > 0 ? ` y ${inAppSent} notificaciones internas` : ''}.`
          : inAppSent > 0
            ? `${inAppSent} notificaciones internas entregadas en Dulzara Rewards.`
            : `${whatsappLinks.length} mensajes preparados para WhatsApp.`
      );
    } catch (err) {
      setDispatchError(formatFriendlyFirebaseError(err));
    } finally {
      setSending(false);
      setDispatchProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#2F1D19]">
            Centro de Comunicaciones
          </h2>
          <p className="text-sm text-[#7A594E]">
            Envía avisos internos, correos reales (cuando haya proveedor conectado) o mensajes personalizados para WhatsApp respetando siempre la autorización comercial.
          </p>
        </div>
        <div className="inline-flex rounded-2xl bg-[#F7ECE6] p-1 border border-[#EBD8CE] self-start">
          <button
            type="button"
            onClick={() => setActiveTab('composer')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'composer'
                ? 'bg-white text-[#8C3D4D] shadow-xs'
                : 'text-[#6E544C] hover:text-[#2F1D19]'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            Redactar comunicado
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'history'
                ? 'bg-white text-[#8C3D4D] shadow-xs'
                : 'text-[#6E544C] hover:text-[#2F1D19]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Historial real ({logs.length})
          </button>
        </div>
      </div>

      {/* KPI Strip: Real Commercial Data & Consent */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="rounded-2xl bg-white border border-[#EFE1D8] p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#ECFDF3] text-[#1E7E4E] flex items-center justify-center shrink-0">
            <UserCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-semibold text-[#7A594E]">
              Autorizan comunicaciones comerciales
            </p>
            <p className="text-lg font-bold text-[#2F1D19]">
              {marketingOptInStats.optedIn}{' '}
              <span className="text-xs font-medium text-[#8C6D63]">
                de {marketingOptInStats.total} clientas activas
              </span>
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-[#EFE1D8] p-4 flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#FFF0EC] text-[#8C3D4D] flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs font-semibold text-[#7A594E]">
              Con cumpleaños registrado voluntariamente
            </p>
            <p className="text-lg font-bold text-[#2F1D19]">
              {marketingOptInStats.withBirthday}{' '}
              <span className="text-xs font-medium text-[#8C6D63]">clientas</span>
            </p>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-[#EFE1D8] p-4 flex items-center gap-3.5">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              providerStatus?.configured
                ? 'bg-[#ECFDF3] text-[#1E7E4E]'
                : 'bg-[#FFF7E6] text-[#B45309]'
            }`}
          >
            <Mail className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#7A594E]">
              Proveedor de correo electrónico
            </p>
            <p className="text-sm font-bold text-[#2F1D19] truncate">
              {loadingProvider
                ? 'Verificando servidor...'
                : providerStatus?.configured
                  ? `Conectado: ${providerStatus.provider.toUpperCase()}`
                  : 'No configurado (sin envíos simulados)'}
            </p>
          </div>
        </div>
      </div>

      {/* Honest Email Provider Banner & Free Setup Instructions */}
      {!loadingProvider && !providerStatus?.configured && (
        <div className="rounded-2xl bg-[#FFF9EC] border border-[#F3D79B] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
              <div className="text-xs sm:text-sm text-[#6E470A] space-y-1">
                <p className="font-bold text-[#4A2E04]">
                  El envío real de correos masivos aún requiere conectar un proveedor gratuito
                </p>
                <p>
                  Actualmente puedes enviar <strong>Notificaciones internas</strong> en Dulzara Rewards y preparar <strong>mensajes personalizados para WhatsApp</strong>. Nunca simulamos correos ni los marcamos como entregados sin confirmación real.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowSetupGuide((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-[#E7C67A] px-3.5 py-2 text-xs font-bold text-[#6E470A] hover:bg-[#FFF5DC] shrink-0 cursor-pointer"
            >
              {showSetupGuide ? 'Ocultar guía' : 'Ver cómo conectar gratis'}
              {showSetupGuide ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {showSetupGuide && (
            <div className="rounded-xl bg-white border border-[#F3DFB0] p-4 text-xs text-[#4A3832] space-y-2.5">
              <p className="font-bold text-[#2F1D19]">
                Opciones gratuitas compatibles sin activar facturación:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Opción A — Brevo (Recomendada si aún no tienes dominio propio):</strong> Plan gratuito de hasta <strong>300 correos al día</strong>. Crea una cuenta gratuita en Brevo, valida tu correo remitente, genera una API Key y agrega en las variables de entorno del servidor: <code className="bg-[#F7EFEA] px-1.5 py-0.5 rounded">EMAIL_PROVIDER=brevo</code>, <code className="bg-[#F7EFEA] px-1.5 py-0.5 rounded">BREVO_API_KEY=...</code> y <code className="bg-[#F7EFEA] px-1.5 py-0.5 rounded">EMAIL_FROM_ADDRESS=tu-correo-verificado</code>.
                </li>
                <li>
                  <strong>Opción B — Resend (Recomendada con dominio propio verificado):</strong> Plan gratuito de hasta <strong>3.000 correos al mes</strong>. Agrega en el servidor: <code className="bg-[#F7EFEA] px-1.5 py-0.5 rounded">EMAIL_PROVIDER=resend</code>, <code className="bg-[#F7EFEA] px-1.5 py-0.5 rounded">RESEND_API_KEY=...</code> y <code className="bg-[#F7EFEA] px-1.5 py-0.5 rounded">EMAIL_FROM_ADDRESS=club@tudominio.com</code>.
                </li>
                <li>
                  <strong>Seguridad:</strong> Define también <code className="bg-[#F7EFEA] px-1.5 py-0.5 rounded">UNSUBSCRIBE_SIGNING_SECRET</code> (texto aleatorio largo) para firmar los enlaces de cancelación de suscripción. Nunca pongas claves API con prefijo <code className="bg-[#F7EFEA] px-1.5 py-0.5 rounded">VITE_</code>.
                </li>
              </ul>
            </div>
          )}
        </div>
      )}

      {activeTab === 'composer' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* LEFT: Audience & Segmentation (5 cols) */}
          <div className="xl:col-span-5 space-y-4">
            <div className="rounded-3xl bg-white border border-[#EFE1D8] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Filter className="w-4 h-4 text-[#8C3D4D]" />
                  <h3 className="text-sm font-bold text-[#2F1D19]">
                    1. Selecciona destinatarias
                  </h3>
                </div>
                <div className="inline-flex rounded-xl bg-[#F7ECE6] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setAudienceMode('segment')}
                    className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                      audienceMode === 'segment' ? 'bg-white text-[#8C3D4D] shadow-2xs' : 'text-[#7A594E]'
                    }`}
                  >
                    Por segmento
                  </button>
                  <button
                    type="button"
                    onClick={() => setAudienceMode('individual')}
                    className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer ${
                      audienceMode === 'individual' ? 'bg-white text-[#8C3D4D] shadow-2xs' : 'text-[#7A594E]'
                    }`}
                  >
                    Individual
                  </button>
                </div>
              </div>

              {/* Search */}
              <div className="relative">
                <Search className="w-4 h-4 text-[#9C7B70] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={filters.searchQuery}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))
                  }
                  placeholder="Buscar por nombre, correo, WhatsApp o código..."
                  className="w-full rounded-xl border border-[#E6D5CC] bg-[#FFFDFB] pl-10 pr-3.5 py-2 text-xs text-[#2F1D19] focus:outline-none focus:border-[#8C3D4D]"
                />
              </div>

              {/* Filter Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-[#7A594E]">Compras</span>
                  <select
                    value={filters.purchasesFilter}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        purchasesFilter: e.target.value as CommunicationAudienceFilters['purchasesFilter'],
                      }))
                    }
                    className="w-full rounded-xl border border-[#E6D5CC] bg-white px-2.5 py-1.5 text-xs text-[#2F1D19]"
                  >
                    <option value="all">Todas</option>
                    <option value="zero">Sin compras (0)</option>
                    <option value="one">1 compra</option>
                    <option value="two_to_three">2 a 3 compras</option>
                    <option value="four_plus">4+ compras (frecuentes)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-[#7A594E]">Antigüedad</span>
                  <select
                    value={filters.tenureFilter}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        tenureFilter: e.target.value as CommunicationAudienceFilters['tenureFilter'],
                      }))
                    }
                    className="w-full rounded-xl border border-[#E6D5CC] bg-white px-2.5 py-1.5 text-xs text-[#2F1D19]"
                  >
                    <option value="all">Cualquiera</option>
                    <option value="under_30d">Nuevas (&lt; 30 días)</option>
                    <option value="30_to_90d">30 a 90 días</option>
                    <option value="over_90d">Más de 90 días</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-[#7A594E]">Actividad</span>
                  <select
                    value={filters.activityFilter}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        activityFilter: e.target.value as CommunicationAudienceFilters['activityFilter'],
                      }))
                    }
                    className="w-full rounded-xl border border-[#E6D5CC] bg-white px-2.5 py-1.5 text-xs text-[#2F1D19]"
                  >
                    <option value="all">Todas</option>
                    <option value="active_30d">Activas (últimos 30d)</option>
                    <option value="inactive_30d">Inactivas +30 días</option>
                    <option value="inactive_60d">Inactivas +60 días</option>
                    <option value="inactive_90d">Inactivas +90 días</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-[#7A594E]">Puntos</span>
                  <select
                    value={filters.pointsFilter}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        pointsFilter: e.target.value as CommunicationAudienceFilters['pointsFilter'],
                      }))
                    }
                    className="w-full rounded-xl border border-[#E6D5CC] bg-white px-2.5 py-1.5 text-xs text-[#2F1D19]"
                  >
                    <option value="all">Cualquier saldo</option>
                    <option value="can_redeem">Con saldo canjeable</option>
                    <option value="has_points">Con puntos (&gt; 0)</option>
                    <option value="zero_points">Sin puntos (0)</option>
                    <option value="expiring_soon">Próximos a vencer</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-[#7A594E]">Nivel</span>
                  <select
                    value={filters.tierFilter}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        tierFilter: e.target.value as 'all' | TierId,
                      }))
                    }
                    className="w-full rounded-xl border border-[#E6D5CC] bg-white px-2.5 py-1.5 text-xs text-[#2F1D19]"
                  >
                    <option value="all">Todos los niveles</option>
                    <option value="sweet">{getTierLabelFromSettings('sweet', settings)}</option>
                    <option value="glow">{getTierLabelFromSettings('glow', settings)}</option>
                    <option value="vip">{getTierLabelFromSettings('vip', settings)}</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-[#7A594E]">Dulzara Besties</span>
                  <select
                    value={filters.bestiesFilter}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        bestiesFilter: e.target.value as CommunicationAudienceFilters['bestiesFilter'],
                      }))
                    }
                    className="w-full rounded-xl border border-[#E6D5CC] bg-white px-2.5 py-1.5 text-xs text-[#2F1D19]"
                  >
                    <option value="all">Todas</option>
                    <option value="has_besties">Con Besties activas</option>
                    <option value="no_besties">Sin Besties aún</option>
                    <option value="power_besties_3plus">3 o más Besties</option>
                  </select>
                </label>

                <label className="space-y-1 col-span-2">
                  <span className="text-[11px] font-semibold text-[#7A594E]">Cumpleaños (dato voluntario)</span>
                  <select
                    value={filters.birthdayFilter}
                    onChange={(e) =>
                      setFilters((prev) => ({
                        ...prev,
                        birthdayFilter: e.target.value as CommunicationAudienceFilters['birthdayFilter'],
                      }))
                    }
                    className="w-full rounded-xl border border-[#E6D5CC] bg-white px-2.5 py-1.5 text-xs text-[#2F1D19]"
                  >
                    <option value="all">Sin filtro de cumpleaños</option>
                    <option value="today">Cumplen años hoy</option>
                    <option value="this_month">Cumplen años este mes</option>
                    <option value="has_birthdate">Registraron fecha voluntariamente</option>
                  </select>
                </label>
              </div>

              {/* Consent Protection Banner */}
              <div className="rounded-2xl bg-[#FFF8F5] border border-[#EFE1D8] p-3.5 space-y-2">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#1E7E4E] shrink-0 mt-0.5" />
                  <div className="text-xs text-[#5E423A]">
                    {isCommercial ? (
                      <p>
                        <strong>Protección comercial activa:</strong> Esta categoría solo envía a clientas que autorizaron comunicaciones comerciales.
                      </p>
                    ) : (
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={filters.onlyMarketingOptIn}
                          onChange={(e) =>
                            setFilters((prev) => ({
                              ...prev,
                              onlyMarketingOptIn: e.target.checked,
                            }))
                          }
                          className="rounded border-[#C8AEA3] text-[#8C3D4D]"
                        />
                        <span>Limitar también este aviso informativo a quienes autorizaron marketing</span>
                      </label>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-[#F0E1D8]">
                  <span className="font-bold text-[#2F1D19]">
                    Elegibles: {filteredAudience.eligible.length}
                  </span>
                  <div className="flex items-center gap-3 text-[11px] text-[#7A594E]">
                    {filteredAudience.excludedByConsentCount > 0 && (
                      <span>{filteredAudience.excludedByConsentCount} excluidas sin autorización</span>
                    )}
                    {filteredAudience.excludedByBirthdayCount > 0 && (
                      <span>{filteredAudience.excludedByBirthdayCount} sin cumpleaños</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Individual Picker or Segment Preview List */}
              {audienceMode === 'individual' ? (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[#5E423A]">
                    Elige una clienta específica
                  </label>
                  <select
                    value={selectedIndividualUid}
                    onChange={(e) => {
                      setSelectedIndividualUid(e.target.value);
                      setPreviewMemberUid(e.target.value);
                    }}
                    className="w-full rounded-xl border border-[#E6D5CC] bg-white px-3 py-2 text-xs text-[#2F1D19]"
                  >
                    <option value="">Selecciona una clienta...</option>
                    {filteredAudience.eligible.map((m) => (
                      <option key={m.profile.uid} value={m.profile.uid}>
                        {m.profile.displayName} ({m.profile.memberCode}) · {m.account.availablePoints} pts
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="max-h-52 overflow-y-auto rounded-2xl border border-[#F0E3DC] divide-y divide-[#F6ECE6]">
                  {filteredAudience.eligible.length === 0 ? (
                    <p className="p-4 text-xs text-[#7A594E] text-center">
                      Ninguna clienta coincide con los filtros y permisos actuales.
                    </p>
                  ) : (
                    filteredAudience.eligible.slice(0, 30).map((m) => (
                      <button
                        type="button"
                        key={m.profile.uid}
                        onClick={() => setPreviewMemberUid(m.profile.uid)}
                        className={`w-full px-3.5 py-2.5 flex items-center justify-between text-left hover:bg-[#FFF9F6] transition-colors cursor-pointer ${
                          previewMember?.profile.uid === m.profile.uid ? 'bg-[#FFF3EE]' : ''
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#2F1D19] truncate">
                            {m.profile.displayName}
                          </p>
                          <p className="text-[11px] text-[#7A594E] truncate">
                            {m.profile.email} · {getActiveConnectionsCount(m.bestieProfile)} Besties
                          </p>
                        </div>
                        <div className="text-right shrink-0 ml-2">
                          <p className="text-xs font-bold text-[#8C3D4D]">
                            {m.account.availablePoints} pts
                          </p>
                          <p className="text-[10px] text-[#7A594E]">
                            {getTierLabelFromSettings(m.account.tierId, settings)}
                          </p>
                        </div>
                      </button>
                    ))
                  )}
                  {filteredAudience.eligible.length > 30 && (
                    <p className="p-2 text-[11px] text-center text-[#7A594E] bg-[#FFFBF9]">
                      Mostrando 30 de {filteredAudience.eligible.length} clientas elegibles.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Composer, Templates, Preview & Dispatch (7 cols) */}
          <div className="xl:col-span-7 space-y-4">
            <div className="rounded-3xl bg-white border border-[#EFE1D8] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#2F1D19]">
                  2. Plantilla, canales y mensaje
                </h3>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as CommunicationCategory)}
                  aria-label="Tipo de comunicación"
                  className="rounded-xl border border-[#E6D5CC] bg-[#FFFDFB] px-3 py-1.5 text-xs font-semibold text-[#2F1D19]"
                >
                  {(Object.keys(COMMUNICATION_CATEGORY_LABELS) as CommunicationCategory[]).map(
                    (cat) => (
                      <option key={cat} value={cat}>
                        {COMMUNICATION_CATEGORY_LABELS[cat]}
                      </option>
                    )
                  )}
                </select>
              </div>

              {/* Starter & Saved Templates */}
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#9A6E62]">
                  Plantillas rápidas
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {starterTemplates.map((tpl) => (
                    <button
                      type="button"
                      key={tpl.id}
                      onClick={() => applyTemplate(tpl)}
                      className="rounded-xl border border-[#E8D7CE] bg-[#FFFBF9] px-2.5 py-1 text-[11px] font-semibold text-[#5E423A] hover:border-[#8C3D4D] hover:text-[#8C3D4D] transition-colors cursor-pointer"
                    >
                      {tpl.name}
                    </button>
                  ))}
                  {savedTemplates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="inline-flex items-center rounded-xl border border-[#E3C1C8] bg-[#FFF4F6] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => applyTemplate(tpl)}
                        className="px-2.5 py-1 text-[11px] font-bold text-[#8C3D4D] hover:bg-[#FCE8EC] cursor-pointer"
                      >
                        {tpl.name}
                      </button>
                      {canSend && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteTemplate(tpl.id)}
                          aria-label={`Eliminar plantilla ${tpl.name}`}
                          className="px-1.5 py-1 text-[#8C3D4D] hover:bg-[#F8D4DC] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Channels */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="flex items-start gap-2.5 rounded-2xl border border-[#EBDAD1] p-3 cursor-pointer hover:bg-[#FFFBF9]">
                  <input
                    type="checkbox"
                    checked={channelInApp}
                    onChange={(e) => setChannelInApp(e.target.checked)}
                    className="mt-0.5 rounded border-[#C8AEA3] text-[#8C3D4D]"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-[#2F1D19] flex items-center gap-1">
                      <Bell className="w-3.5 h-3.5 text-[#8C3D4D]" />
                      Notificación interna
                    </p>
                    <p className="text-[11px] text-[#7A594E]">
                      Aparece al instante en Mi Dulzara.
                    </p>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-2.5 rounded-2xl border p-3 ${
                    providerStatus?.configured
                      ? 'border-[#EBDAD1] cursor-pointer hover:bg-[#FFFBF9]'
                      : 'border-[#EFE5E0] bg-[#FAF7F5] opacity-70 cursor-not-allowed'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={!providerStatus?.configured}
                    checked={channelEmail && Boolean(providerStatus?.configured)}
                    onChange={(e) => setChannelEmail(e.target.checked)}
                    className="mt-0.5 rounded border-[#C8AEA3] text-[#8C3D4D]"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-[#2F1D19] flex items-center gap-1">
                      <Mail className="w-3.5 h-3.5 text-[#8C3D4D]" />
                      Correo electrónico
                    </p>
                    <p className="text-[11px] text-[#7A594E]">
                      {providerStatus?.configured
                        ? `Real vía ${providerStatus.provider.toUpperCase()}`
                        : 'Conecta Brevo o Resend'}
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 rounded-2xl border border-[#EBDAD1] p-3 cursor-pointer hover:bg-[#FFFBF9]">
                  <input
                    type="checkbox"
                    checked={channelWhatsapp}
                    onChange={(e) => setChannelWhatsapp(e.target.checked)}
                    className="mt-0.5 rounded border-[#C8AEA3] text-[#1E7E4E]"
                  />
                  <div className="text-xs">
                    <p className="font-bold text-[#2F1D19] flex items-center gap-1">
                      <MessageCircle className="w-3.5 h-3.5 text-[#1E7E4E]" />
                      WhatsApp preparado
                    </p>
                    <p className="text-[11px] text-[#7A594E]">
                      Genera enlaces listos por clienta.
                    </p>
                  </div>
                </label>
              </div>

              {/* Subject & Body */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-[#5E423A] mb-1">
                    Asunto / Título del comunicado
                  </label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    maxLength={160}
                    placeholder="Ej. {{nombre}}, tienes {{saldo_puntos}} DulziPoints listos para usar"
                    className="w-full rounded-xl border border-[#E6D5CC] bg-[#FFFDFB] px-3.5 py-2 text-sm text-[#2F1D19] focus:outline-none focus:border-[#8C3D4D]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-[#5E423A]">
                      Mensaje personalizado
                    </label>
                    <span className="text-[11px] text-[#8C6D63]">
                      {body.length}/4000 caracteres
                    </span>
                  </div>
                  <textarea
                    rows={5}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    maxLength={4000}
                    placeholder="Escribe el mensaje o usa las variables de personalización..."
                    className="w-full rounded-xl border border-[#E6D5CC] bg-[#FFFDFB] px-3.5 py-2.5 text-sm text-[#2F1D19] focus:outline-none focus:border-[#8C3D4D]"
                  />
                </div>

                {/* Personalization Token Chips */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#7A594E]">
                    Insertar variable dinámica:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {PERSONALIZATION_TOKENS.map((item) => (
                      <button
                        type="button"
                        key={item.token}
                        onClick={() => insertToken(item.token)}
                        title={item.label}
                        className="rounded-lg bg-[#F8EFEA] hover:bg-[#EFE0D8] px-2 py-1 text-[11px] font-mono text-[#6E3B46] cursor-pointer"
                      >
                        {item.token}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Save Custom Template Bar */}
                {canSend && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#F4E7E0]">
                    <input
                      type="text"
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      maxLength={80}
                      placeholder="Nombre para guardar como plantilla reutilizable..."
                      className="flex-1 rounded-xl border border-[#E6D5CC] px-3 py-1.5 text-xs text-[#2F1D19]"
                    />
                    <button
                      type="button"
                      disabled={savingTemplate}
                      onClick={() => void handleSaveCustomTemplate()}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#8C3D4D] px-3.5 py-1.5 text-xs font-bold text-[#8C3D4D] hover:bg-[#FFF2F4] disabled:opacity-60 cursor-pointer"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      {savingTemplate ? 'Guardando...' : 'Guardar plantilla'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Live Preview Card */}
            <div className="rounded-3xl bg-[#FFFDFB] border border-[#EFE1D8] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Eye className="w-4 h-4 text-[#8C3D4D]" />
                  <h3 className="text-sm font-bold text-[#2F1D19]">
                    3. Vista previa antes de enviar
                  </h3>
                </div>
                {previewMember && (
                  <span className="text-[11px] font-semibold text-[#7A594E]">
                    Simulando para: <strong className="text-[#2F1D19]">{previewMember.profile.displayName}</strong> ({previewMember.account.availablePoints} pts · {formatCop(previewMember.account.availablePoints * settings.copValuePerPoint, true)})
                  </span>
                )}
              </div>

              <div className="rounded-2xl bg-white border border-[#EDE0D8] overflow-hidden">
                <div className="bg-[#8C3D4D] px-4 py-3 text-white">
                  <p className="text-[10px] uppercase tracking-widest opacity-85">
                    {settings.emailSenderName || settings.brandName}
                  </p>
                  <p className="text-sm font-bold mt-0.5">
                    {previewRenderedSubject || '(Sin asunto)'}
                  </p>
                </div>
                <div className="p-4 text-xs sm:text-sm text-[#2F1D19] whitespace-pre-line leading-relaxed">
                  {previewRenderedBody || '(Escribe el cuerpo del mensaje para ver la vista previa)'}
                </div>
                <div className="px-4 py-2.5 bg-[#FAF6F4] border-t border-[#F0E4DF] text-[11px] text-[#7A594E]">
                  {settings.emailFooterNote || 'Recibes este mensaje porque autorizaste comunicaciones de Dulzara Rewards.'} · Incluye enlace real para cancelar suscripción.
                </div>
              </div>

              {/* Operational Mode Guard & Batch Control */}
              {isCommercial && !campaignModeCheck.allowed && (
                <div className="rounded-xl bg-[#FFF7E6] border border-[#F3D79B] p-3 text-xs font-semibold text-[#7A4A07]">
                  {campaignModeCheck.reason} Los avisos operativos (cambios del programa o avisos generales) siguen disponibles.
                </div>
              )}

              {selectedChannels.includes('email') && providerStatus?.configured && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FFF8F4] border border-[#EFE1D8] px-3.5 py-2.5 text-xs">
                  <span className="text-[#5E423A] font-semibold">
                    Tamaño de lote por envío (protege cuota de {providerStatus.provider.toUpperCase()}):
                  </span>
                  <div className="inline-flex items-center gap-1.5">
                    {([10, 25, 50] as const).map((size) => (
                      <button
                        key={size}
                        type="button"
                        disabled={sending}
                        onClick={() => setEmailBatchSize(size)}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                          emailBatchSize === size
                            ? 'bg-[#8C3D4D] text-white'
                            : 'bg-white border border-[#E6D5CC] text-[#5E423A]'
                        }`}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {dispatchError && (
                <div className="rounded-xl bg-[#FFF4F2] border border-[#F5C2C0] p-3 text-xs font-semibold text-[#8C2B32]">
                  {dispatchError}
                </div>
              )}

              {dispatchPausedByAdmin && (
                <div className="rounded-xl bg-[#FFF7E6] border border-[#F3D79B] p-3 text-xs font-semibold text-[#7A4A07]">
                  Envío pausado de forma segura. Solo se registraron como enviados los correos confirmados antes de la pausa.
                </div>
              )}

              {/* Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-[#6E544C]">
                  Destinatarias listas: <strong className="text-[#2F1D19]">{targetRecipients.length}</strong> · Canales:{' '}
                  <strong className="text-[#2F1D19]">
                    {selectedChannels.length > 0 ? selectedChannels.join(', ') : 'Ninguno'}
                  </strong>
                  {sending && dispatchProgress && (
                    <span className="ml-2 font-bold text-[#8C3D4D] tabular-nums">
                      · Procesando {dispatchProgress.done}/{dispatchProgress.total}
                    </span>
                  )}
                </p>

                {sending ? (
                  <button
                    type="button"
                    onClick={() => {
                      pauseDispatchRef.current = true;
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#B45309] px-4 py-2 text-xs font-bold text-white hover:bg-[#92400E] cursor-pointer"
                  >
                    Pausar envío tras lote actual
                  </button>
                ) : !confirmOpen ? (
                  <button
                    type="button"
                    disabled={
                      !canSend ||
                      sending ||
                      targetRecipients.length === 0 ||
                      selectedChannels.length === 0 ||
                      (isCommercial && !campaignModeCheck.allowed)
                    }
                    onClick={() => setConfirmOpen(true)}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#8C3D4D] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#732F3D] disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    Revisar y enviar
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmOpen(false)}
                      className="rounded-xl border border-[#DFCFC6] px-3.5 py-2 text-xs font-semibold text-[#5E423A] cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleExecuteDispatch()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E7E4E] px-4 py-2 text-xs font-bold text-white hover:bg-[#16653E] cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Confirmar envío a {targetRecipients.length}
                    </button>
                  </div>
                )}
              </div>

              {/* Dispatch Outcome & WhatsApp Links */}
              {lastResult && (
                <div className="rounded-2xl bg-[#F4FBF7] border border-[#BCE8CE] p-4 space-y-3">
                  <p className="text-xs font-bold text-[#14532D]">
                    Resultado real de la operación:
                  </p>
                  <div className="flex flex-wrap gap-3 text-xs text-[#1F5135]">
                    {lastResult.inAppSent > 0 && (
                      <span>• Notificaciones internas entregadas: <strong>{lastResult.inAppSent}</strong></span>
                    )}
                    {lastResult.emailSent > 0 && (
                      <span>• Correos confirmados por proveedor: <strong>{lastResult.emailSent}</strong></span>
                    )}
                    {lastResult.emailFailed > 0 && (
                      <span className="text-[#9B2C2C]">
                        • Correos fallidos: <strong>{lastResult.emailFailed}</strong>
                      </span>
                    )}
                    {lastResult.whatsappLinks.length > 0 && (
                      <span>• Mensajes WhatsApp listos: <strong>{lastResult.whatsappLinks.length}</strong></span>
                    )}
                  </div>
                  {lastResult.emailErrors.length > 0 && (
                    <div className="rounded-xl bg-[#FFF4F2] border border-[#F5C2C0] p-2.5 text-[11px] text-[#8C2B32] space-y-1">
                      {lastResult.emailErrors.slice(0, 5).map((e, idx) => (
                        <p key={idx}>{e}</p>
                      ))}
                    </div>
                  )}
                  {lastResult.whatsappLinks.length > 0 && (
                    <div className="max-h-40 overflow-y-auto space-y-1.5 pt-1">
                      {lastResult.whatsappLinks.map((w, idx) => (
                        <div
                          key={`${w.phone}-${idx}`}
                          className="flex items-center justify-between gap-2 rounded-xl bg-white border border-[#DCEFE4] px-3 py-2 text-xs"
                        >
                          <span className="font-semibold text-[#2F1D19] truncate">
                            {w.name} ({w.phone})
                          </span>
                          <a
                            href={w.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg bg-[#25D366] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#1FB658] shrink-0"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Abrir WhatsApp
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Real History Tab */
        <div className="rounded-3xl bg-white border border-[#EFE1D8] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#F0E2DA] flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#2F1D19]">
              Historial real de comunicados y entregas
            </h3>
            <span className="text-xs text-[#7A594E]">
              Solo refleja entregas reales confirmadas
            </span>
          </div>
          {loadingLogs ? (
            <p className="p-6 text-sm text-[#7A594E]">Cargando historial...</p>
          ) : logs.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <Users className="w-8 h-8 text-[#C8AEA3] mx-auto" />
              <p className="text-sm font-semibold text-[#5E423A]">
                Aún no se han enviado comunicados desde este centro.
              </p>
              <p className="text-xs text-[#7A594E]">
                Cada comunicado que envíes quedará auditado aquí con su estado real por canal.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#F5EAE4]">
              {logs.map((log) => (
                <div key={log.id} className="p-4 sm:p-5 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[#2F1D19]">{log.subject}</p>
                      <p className="text-xs text-[#7A594E]">
                        {COMMUNICATION_CATEGORY_LABELS[log.category] || log.category} · {log.audienceSummary}
                      </p>
                    </div>
                    <span
                      className={`rounded-xl px-2.5 py-1 text-[11px] font-bold ${
                        log.status === 'sent_confirmed' || log.status === 'in_app_delivered'
                          ? 'bg-[#ECFDF3] text-[#14532D]'
                          : log.status === 'failed'
                            ? 'bg-[#FFF4F2] text-[#8C2B32]'
                            : 'bg-[#FFF8E6] text-[#92400E]'
                      }`}
                    >
                      {log.status === 'sent_confirmed'
                        ? 'Confirmado por proveedor'
                        : log.status === 'in_app_delivered'
                          ? 'Entregado en app'
                          : log.status === 'whatsapp_prepared'
                            ? 'WhatsApp preparado'
                            : log.status === 'partial'
                              ? 'Entrega parcial'
                              : 'Fallido'}
                    </span>
                  </div>
                  <p className="text-xs text-[#5E423A] line-clamp-2">{log.bodyPreview}</p>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#7A594E]">
                    <span>Fecha: {formatDateTime(log.createdAt)}</span>
                    <span>In-App: <strong>{log.inAppSentCount}</strong></span>
                    <span>Correos OK: <strong>{log.emailSentCount}</strong></span>
                    {log.emailFailedCount > 0 && (
                      <span className="text-[#8C2B32]">
                        Correos fallidos: <strong>{log.emailFailedCount}</strong>
                      </span>
                    )}
                    {log.whatsappPreparedCount > 0 && (
                      <span>WhatsApp: <strong>{log.whatsappPreparedCount}</strong></span>
                    )}
                    {log.emailProvider && <span>Proveedor: {log.emailProvider}</span>}
                    <span>Por: {log.actorEmail}</span>
                  </div>
                  {log.errorSummary && (
                    <p className="text-[11px] text-[#8C2B32] bg-[#FFF4F2] rounded-lg px-2.5 py-1.5">
                      Detalle de error: {log.errorSummary}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
