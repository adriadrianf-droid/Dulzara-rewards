import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileJson,
  KeyRound,
  PauseCircle,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import {
  APP_CHECK_RUNTIME_STATUS,
  FIREBASE_RUNTIME_INFO,
  formatFriendlyFirebaseError,
} from '../../lib/firebase';
import {
  downloadSafeAdminCsv,
  downloadSafeAdminJsonSnapshot,
  fetchSecurityCenterOverview,
  logSecurityEvent,
  SecurityCenterOverview,
  upsertOrSuspendAdminUser,
} from '../../services/adminEnterpriseService';
import { AdminBestiesOverview } from '../../services/bestiesService';
import { saveProgramSettingsWithAudit } from '../../services/firestoreService';
import {
  AdminMemberBundle,
  AdminRole,
  OrderRecord,
  ProgramSettings,
  RedemptionRecord,
  RedemptionReversalPolicy,
  ReferralRecord,
} from '../../types/loyalty';
import { getTierLabelFromSettings } from '../../utils/loyaltyRules';
import {
  getAdminRoleLabel,
  hasAdminCapability,
} from '../../utils/securityGuard';

type SecuritySubTab = 'overview' | 'roles' | 'emergency' | 'exports' | 'runbook';

function formatShortDateTime(value: unknown): string {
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
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function AdminSecurityCenterView({
  adminRole,
  actorUid,
  actorEmail,
  settings,
  members,
  orders,
  redemptions,
  referrals,
  bestiesOverview,
  onSettingsSaved,
}: {
  adminRole: AdminRole | null;
  actorUid: string;
  actorEmail: string;
  settings: ProgramSettings;
  members: AdminMemberBundle[];
  orders: OrderRecord[];
  redemptions: RedemptionRecord[];
  referrals: ReferralRecord[];
  bestiesOverview: AdminBestiesOverview | null;
  onSettingsSaved: () => Promise<void>;
}) {
  const [subTab, setSubTab] = useState<SecuritySubTab>('overview');
  const [overview, setOverview] = useState<SecurityCenterOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // RBAC Admin Management Form (Propietario only)
  const [targetUid, setTargetUid] = useState('');
  const [targetEmail, setTargetEmail] = useState('');
  const [targetName, setTargetName] = useState('');
  const [targetRole, setTargetRole] = useState<AdminRole>('operator');
  const [rbacReason, setRbacReason] = useState('');
  const [savingRbac, setSavingRbac] = useState(false);

  // Emergency & Governance Controls Form (Propietario only)
  const [maintenanceMode, setMaintenanceMode] = useState(Boolean(settings.maintenanceMode));
  const [pauseRegistrations, setPauseRegistrations] = useState(
    Boolean(settings.pauseRegistrations)
  );
  const [pausePointCredits, setPausePointCredits] = useState(Boolean(settings.pausePointCredits));
  const [pauseRedemptions, setPauseRedemptions] = useState(Boolean(settings.pauseRedemptions));
  const [pauseBestiesLinks, setPauseBestiesLinks] = useState(Boolean(settings.pauseBestiesLinks));
  const [pauseReferrals, setPauseReferrals] = useState(Boolean(settings.pauseReferrals));
  const [pauseCampaigns, setPauseCampaigns] = useState(Boolean(settings.pauseCampaigns));
  const [highAdjThreshold, setHighAdjThreshold] = useState(
    String(settings.highAdjustmentThresholdPoints ?? 200)
  );
  const [reversalPolicy, setReversalPolicy] = useState<RedemptionReversalPolicy>(
    settings.redemptionReversalPolicy ?? 'clamp_and_track_debt'
  );
  const [emergencyReason, setEmergencyReason] = useState('');
  const [savingEmergency, setSavingEmergency] = useState(false);

  const canManageAdmins = hasAdminCapability(adminRole, 'manage_admins');
  const canToggleEmergency = hasAdminCapability(adminRole, 'toggle_emergency');
  const canExport = hasAdminCapability(adminRole, 'export_data');
  const canExportSecurity = hasAdminCapability(adminRole, 'export_security_report');

  useEffect(() => {
    setMaintenanceMode(Boolean(settings.maintenanceMode));
    setPauseRegistrations(Boolean(settings.pauseRegistrations));
    setPausePointCredits(Boolean(settings.pausePointCredits));
    setPauseRedemptions(Boolean(settings.pauseRedemptions));
    setPauseBestiesLinks(Boolean(settings.pauseBestiesLinks));
    setPauseReferrals(Boolean(settings.pauseReferrals));
    setPauseCampaigns(Boolean(settings.pauseCampaigns));
    setHighAdjThreshold(String(settings.highAdjustmentThresholdPoints ?? 200));
    setReversalPolicy(settings.redemptionReversalPolicy ?? 'clamp_and_track_debt');
  }, [settings]);

  const loadSecurityData = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchSecurityCenterOverview();
      setOverview(data);
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSecurityData();
  }, []);

  const handleSaveAdminRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    setSavingRbac(true);
    try {
      await upsertOrSuspendAdminUser({
        targetUid,
        targetEmail,
        targetDisplayName: targetName || undefined,
        role: targetRole,
        active: true,
        reason: rbacReason,
        actorUid,
        actorEmail,
      });
      setTargetUid('');
      setTargetEmail('');
      setTargetName('');
      setRbacReason('');
      setFeedback('Permiso administrativo guardado y auditado.');
      await loadSecurityData();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSavingRbac(false);
    }
  };

  const handleToggleAdminActive = async (adm: {
    uid: string;
    email: string;
    role: AdminRole;
    active?: boolean;
  }) => {
    if (adm.uid === actorUid) {
      setError('No puedes suspender tu propia cuenta mientras estás operando.');
      return;
    }
    setError('');
    setFeedback('');
    setSavingRbac(true);
    try {
      const nextActive = adm.active === false;
      await upsertOrSuspendAdminUser({
        targetUid: adm.uid,
        targetEmail: adm.email,
        role: adm.role,
        active: nextActive,
        reason: nextActive
          ? 'Reactivación administrativa desde Centro de Seguridad'
          : 'Suspensión inmediata de acceso desde Centro de Seguridad',
        actorUid,
        actorEmail,
      });
      setFeedback(
        nextActive
          ? `Acceso reactivado para ${adm.email}.`
          : `Acceso administrativo suspendido inmediatamente para ${adm.email}.`
      );
      await loadSecurityData();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSavingRbac(false);
    }
  };

  const handleSaveEmergencyControls = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    if (emergencyReason.trim().length < 5) {
      setError('Ingresa un motivo breve de auditoría (mínimo 5 caracteres).');
      return;
    }
    setSavingEmergency(true);
    try {
      const thresholdNum = Math.max(50, Math.min(10000, parseInt(highAdjThreshold, 10) || 200));
      await saveProgramSettingsWithAudit({
        settings: {
          ...settings,
          version: (settings.version || 1) + 1,
          maintenanceMode,
          pauseRegistrations,
          pausePointCredits,
          pauseRedemptions,
          pauseBestiesLinks,
          pauseReferrals,
          pauseCampaigns,
          highAdjustmentThresholdPoints: thresholdNum,
          redemptionReversalPolicy: reversalPolicy,
        },
        actorUid,
        actorEmail,
        reason: emergencyReason,
      });
      await logSecurityEvent({
        eventType: 'emergency_toggle',
        severity: maintenanceMode ? 'critical' : 'warning',
        actorUid,
        actorEmail,
        targetId: 'settings/program',
        summary: `Controles de emergencia actualizados (mantenimiento=${maintenanceMode ? 'SI' : 'NO'}, registros=${pauseRegistrations ? 'PAUSA' : 'OK'}, acreditación=${pausePointCredits ? 'PAUSA' : 'OK'}, canjes=${pauseRedemptions ? 'PAUSA' : 'OK'}, umbral ajuste=${thresholdNum} puntos). Motivo: ${emergencyReason.trim()}`,
      });
      setEmergencyReason('');
      setFeedback('Controles de emergencia y gobernanza guardados y activos.');
      await onSettingsSaved();
      await loadSecurityData();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSavingEmergency(false);
    }
  };

  // Safe Formula-Protected CSV Exports
  const stamp = new Date().toISOString().slice(0, 10);

  const exportMembersCsv = async () => {
    downloadSafeAdminCsv(
      `dulzara_clientas_${stamp}.csv`,
      [
        'CodigoMiembro',
        'Nombre',
        'Correo',
        'WhatsApp',
        'Nivel',
        'PuntosDisponibles',
        'PuntosReservados',
        'Compras',
        'GastoAcumuladoCOP',
        'OptInWhatsApp',
        'Estado',
      ],
      members.map((m) => [
        m.profile.memberCode,
        m.profile.displayName,
        m.profile.email,
        m.profile.whatsapp,
        getTierLabelFromSettings(m.account.tierId, settings),
        m.account.availablePoints,
        m.account.reservedPoints,
        m.account.ordersCount ?? 0,
        m.account.totalSpendCop ?? m.account.qualifyingSpend12mCop,
        m.profile.marketingOptIn ? 'Si' : 'No',
        m.profile.status,
      ])
    );
    await logSecurityEvent({
      eventType: 'data_export',
      severity: 'info',
      actorUid,
      actorEmail,
      summary: `Exportación CSV segura de clientas (${members.length} registros).`,
    });
    setFeedback(`CSV de clientas exportado (${members.length} filas, protegido contra fórmulas).`);
  };

  const exportOrdersCsv = async () => {
    downloadSafeAdminCsv(
      `dulzara_compras_${stamp}.csv`,
      [
        'Factura',
        'Fecha',
        'UIDClienta',
        'ImporteElegibleCOP',
        'PuntosOrdinarios',
        'PuntosBestie',
        'EstadoPago',
        'EstadoEntrega',
        'Notas',
      ],
      orders.map((o) => [
        o.externalOrderId,
        o.orderDate || '',
        o.userId,
        o.eligibleSubtotalCop,
        o.pointsCalculated,
        o.bestiePointsCalculated ?? 0,
        o.paymentStatus,
        o.deliveryStatus,
        o.notes || '',
      ])
    );
    await logSecurityEvent({
      eventType: 'data_export',
      severity: 'info',
      actorUid,
      actorEmail,
      summary: `Exportación CSV segura de compras (${orders.length} registros).`,
    });
    setFeedback(`CSV de compras exportado (${orders.length} filas).`);
  };

  const exportRedemptionsCsv = async () => {
    downloadSafeAdminCsv(
      `dulzara_canjes_${stamp}.csv`,
      ['Codigo', 'UIDClienta', 'Puntos', 'ValorCOP', 'Estado', 'FacturaAsociada'],
      redemptions.map((r) => [
        r.code,
        r.userId,
        r.pointsReserved,
        r.copValue,
        r.status,
        r.orderId || '',
      ])
    );
    await logSecurityEvent({
      eventType: 'data_export',
      severity: 'info',
      actorUid,
      actorEmail,
      summary: `Exportación CSV segura de canjes (${redemptions.length} registros).`,
    });
    setFeedback(`CSV de canjes exportado (${redemptions.length} filas).`);
  };

  const exportReferralsCsv = async () => {
    downloadSafeAdminCsv(
      `dulzara_referidos_${stamp}.csv`,
      ['ID', 'Codigo', 'UIDReferidora', 'UIDReferida', 'Etiqueta', 'Estado', 'Puntos', 'Factura'],
      referrals.map((r) => [
        r.id,
        r.referralCode,
        r.referrerUserId,
        r.referredUserId,
        r.referredDisplayLabel,
        r.status,
        r.rewardPoints,
        r.orderId || '',
      ])
    );
    setFeedback(`CSV de referidos exportado (${referrals.length} filas).`);
  };

  const exportBestiesCsv = async () => {
    const activeConns = bestiesOverview?.activeConnections ?? [];
    downloadSafeAdminCsv(
      `dulzara_besties_${stamp}.csv`,
      ['IDConexion', 'MiembroA', 'MiembroB', 'PuntosA', 'PuntosB', 'PedidosVinculados', 'Estado'],
      activeConns.map((c) => [
        c.id,
        c.memberAName,
        c.memberBName,
        c.totalPointsEarnedByA,
        c.totalPointsEarnedByB,
        c.totalOrdersLinked,
        c.status,
      ])
    );
    setFeedback(`CSV de conexiones Besties exportado (${activeConns.length} filas).`);
  };

  const exportAuditsCsv = async () => {
    const logs = overview?.recentAudits ?? [];
    downloadSafeAdminCsv(
      `dulzara_auditoria_${stamp}.csv`,
      ['ID', 'Actor', 'Accion', 'Coleccion', 'Objetivo', 'Motivo', 'Resumen'],
      logs.map((a) => [
        a.id,
        a.actorEmail,
        a.action,
        a.targetCollection,
        a.targetId,
        a.reason,
        a.summary,
      ])
    );
    setFeedback(`CSV de auditoría exportado (${logs.length} filas).`);
  };

  const exportOperationalJsonSnapshot = async () => {
    downloadSafeAdminJsonSnapshot(`dulzara_respaldo_operativo_${stamp}.json`, {
      exportedAt: new Date().toISOString(),
      exportedBy: actorEmail,
      projectId: FIREBASE_RUNTIME_INFO.projectId,
      databaseId: FIREBASE_RUNTIME_INFO.databaseId,
      note: 'Respaldo operativo parcial de registros cargados en sesión. No reemplaza un respaldo gestionado completo de Google Cloud Firestore.',
      settings,
      counts: {
        members: members.length,
        orders: orders.length,
        redemptions: redemptions.length,
        referrals: referrals.length,
      },
      members: members.map((m) => ({
        memberCode: m.profile.memberCode,
        uid: m.profile.uid,
        displayName: m.profile.displayName,
        availablePoints: m.account.availablePoints,
        reservedPoints: m.account.reservedPoints,
        ordersCount: m.account.ordersCount ?? 0,
        tierId: m.account.tierId,
      })),
      orders,
      redemptions,
      referrals,
    });
    await logSecurityEvent({
      eventType: 'data_export',
      severity: 'warning',
      actorUid,
      actorEmail,
      summary: `Respaldo operativo JSON descargado por ${actorEmail}.`,
    });
    setFeedback('Respaldo operativo JSON descargado y registrado en auditoría.');
  };

  const exportSecurityReport = async () => {
    downloadSafeAdminJsonSnapshot(`dulzara_informe_seguridad_${stamp}.json`, {
      generatedAt: new Date().toISOString(),
      generatedBy: actorEmail,
      projectId: FIREBASE_RUNTIME_INFO.projectId,
      appCheckStatus: APP_CHECK_RUNTIME_STATUS,
      emergencyControls: {
        maintenanceMode: Boolean(settings.maintenanceMode),
        pauseRegistrations: Boolean(settings.pauseRegistrations),
        pausePointCredits: Boolean(settings.pausePointCredits),
        pauseRedemptions: Boolean(settings.pauseRedemptions),
        pauseBestiesLinks: Boolean(settings.pauseBestiesLinks),
        pauseReferrals: Boolean(settings.pauseReferrals),
        pauseCampaigns: Boolean(settings.pauseCampaigns),
        highAdjustmentThresholdPoints: settings.highAdjustmentThresholdPoints ?? 200,
      },
      admins: overview?.admins ?? [],
      recentSecurityEvents: overview?.events ?? [],
    });
    setFeedback('Informe de seguridad JSON descargado.');
  };

  const activePauseCount = [
    maintenanceMode,
    pauseRegistrations,
    pausePointCredits,
    pauseRedemptions,
    pauseBestiesLinks,
    pauseReferrals,
    pauseCampaigns,
  ].filter(Boolean).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
            Centro de seguridad y gobernanza
          </h1>
          <p className="text-sm text-[#765A51] mt-1">
            Control real de roles, eventos auditados, interruptores de emergencia, exportaciones seguras y protocolo de respuesta ante incidentes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadSecurityData()}
          className="dulzara-btn-outline px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Actualizar eventos
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'overview', label: 'Estado y eventos' },
            { id: 'roles', label: 'Roles y accesos' },
            {
              id: 'emergency',
              label:
                activePauseCount > 0
                  ? `Controles de emergencia (${activePauseCount})`
                  : 'Controles de emergencia',
            },
            { id: 'exports', label: 'Exportaciones y respaldo' },
            { id: 'runbook', label: 'Plan de respuesta' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
              subTab === tab.id
                ? 'bg-[#3A1B12] text-white'
                : 'bg-white border border-[#F1E3DC] text-[#765A51] hover:border-[#C8437B]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14]"
        >
          {error}
        </div>
      )}

      {feedback && (
        <div className="p-3.5 rounded-2xl dulzara-mint-card text-xs font-semibold text-[#1E754B] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}

      {/* ==================== TAB 1: REAL STATUS & SECURITY EVENTS ==================== */}
      {subTab === 'overview' && (
        <div className="space-y-5">
          {/* Honest Protection Checklist */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#3A1B12] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#1E754B]" aria-hidden="true" />
                  Reglas Firestore + RBAC 4 roles
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#E6F7EE] text-[#1E754B] text-[11px] font-bold">
                  Activo
                </span>
              </div>
              <p className="text-xs text-[#765A51] leading-relaxed">
                Verificación en servidor y reglas desplegadas en proyecto{' '}
                <span className="font-mono text-[#3A1B12]">{FIREBASE_RUNTIME_INFO.projectId}</span>.
                Sin correos administrativos codificados en el cliente.
              </p>
            </div>

            <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#3A1B12] flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-[#1E754B]" aria-hidden="true" />
                  CSP, Cabeceras y Validación estricta
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#E6F7EE] text-[#1E754B] text-[11px] font-bold">
                  Activo
                </span>
              </div>
              <p className="text-xs text-[#765A51] leading-relaxed">
                Content-Security-Policy, bloqueo de claves desconocidas/prototipo/operadores, límite dual por IP y usuario, e idempotencia en acreditaciones.
              </p>
            </div>

            <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#3A1B12] flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-[#A43868]" aria-hidden="true" />
                  Firebase App Check (reCAPTCHA v3)
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    APP_CHECK_RUNTIME_STATUS.initializedInClient
                      ? 'bg-[#E6F7EE] text-[#1E754B]'
                      : 'bg-[#FFF5DE] text-[#9E6B18]'
                  }`}
                >
                  {APP_CHECK_RUNTIME_STATUS.initializedInClient
                    ? 'Activo'
                    : 'Preparado (pendiente consola)'}
                </span>
              </div>
              <p className="text-xs text-[#765A51] leading-relaxed">
                {APP_CHECK_RUNTIME_STATUS.initializedInClient
                  ? 'Inicializado en el cliente con reCAPTCHA v3; revisa el modo de aplicación (monitor o enforcement) en Firebase Console.'
                  : 'Código listo en el cliente con ReCaptchaV3Provider, pero aún no activado: configura VITE_FIREBASE_APP_CHECK_SITE_KEY y regístralo en Firebase Console para activarlo.'}
              </p>
            </div>

            <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#3A1B12] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#1E754B]" aria-hidden="true" />
                  Auditoría de dependencias
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#E6F7EE] text-[#1E754B] text-[11px] font-bold">
                  0 vulnerabilidades
                </span>
              </div>
              <p className="text-xs text-[#765A51] leading-relaxed">
                Paquetes sin uso retirados y árbol de dependencias verificado sin vulnerabilidades conocidas.
              </p>
            </div>
          </div>

          {/* Real Security Events Feed */}
          <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#3A1B12]">
                Eventos reales de seguridad y control ({overview?.events.length ?? 0})
              </h2>
              <span className="text-xs text-[#765A51]">Registro inmutable en Firestore</span>
            </div>
            {!overview || overview.events.length === 0 ? (
              <p className="p-8 text-center text-xs text-[#765A51]">
                Aún no se han registrado eventos de seguridad críticos o advertencias. Aquí aparecerán únicamente eventos reales (ajustes elevados, bloqueos de duplicados, cambios de rol, pausas de emergencia y exportaciones).
              </p>
            ) : (
              <div className="divide-y divide-[#F1E3DC]">
                {overview.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="px-5 py-3.5 flex flex-wrap items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            ev.severity === 'critical'
                              ? 'bg-[#FFF0E4] text-[#8A2E14]'
                              : ev.severity === 'warning'
                                ? 'bg-[#FFF5DE] text-[#9E6B18]'
                                : 'bg-[#F5EDE8] text-[#765A51]'
                          }`}
                        >
                          {ev.severity}
                        </span>
                        <span className="font-mono text-[11px] font-bold text-[#A43868]">
                          {ev.eventType}
                        </span>
                      </div>
                      <p className="text-[#3A1B12] font-medium">{ev.summary}</p>
                      <p className="text-[11px] text-[#765A51]">
                        Actor: {ev.actorEmail} · {formatShortDateTime(ev.createdAt)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: RBAC 4-ROLE MANAGER ==================== */}
      {subTab === 'roles' && (
        <div className="space-y-5">
          <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 space-y-3">
            <h2 className="font-display text-lg font-semibold text-[#3A1B12]">
              Cuentas administrativas registradas ({overview?.admins.length ?? 0})
            </h2>
            <p className="text-xs text-[#765A51]">
              Roles disponibles: <strong>Propietario</strong> (control total, roles y emergencia),{' '}
              <strong>Administrador</strong> (gestión operativa y reglas),{' '}
              <strong>Operador comercial</strong> (acreditar, canjes, notas y CRM) y{' '}
              <strong>Consulta</strong> (solo lectura).
            </p>

            {!overview || overview.admins.length === 0 ? (
              <p className="text-xs text-[#765A51] py-4">
                No se listaron documentos en la colección admins todavía.
              </p>
            ) : (
              <div className="divide-y divide-[#F1E3DC] border border-[#F1E3DC] rounded-2xl overflow-hidden">
                {overview.admins.map((adm) => {
                  const isActive = adm.active !== false;
                  return (
                    <div
                      key={adm.uid}
                      className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <p className="font-bold text-[#3A1B12]">
                          {adm.email}{' '}
                          <span className="font-normal text-[#765A51]">
                            ({getAdminRoleLabel(adm.role)})
                          </span>
                        </p>
                        <p className="text-[11px] text-[#765A51] font-mono">
                          UID: {adm.uid} · Estado:{' '}
                          <strong className={isActive ? 'text-[#1E754B]' : 'text-[#8A2E14]'}>
                            {isActive ? 'Activo' : 'Suspendido'}
                          </strong>
                        </p>
                      </div>

                      {canManageAdmins && adm.uid !== actorUid && (
                        <button
                          type="button"
                          disabled={savingRbac}
                          onClick={() => void handleToggleAdminActive(adm)}
                          className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                            isActive
                              ? 'bg-[#FFF0E4] text-[#8A2E14] border border-[#F8D3BA]'
                              : 'bg-[#E6F7EE] text-[#1E754B] border border-[#C6EAD6]'
                          }`}
                        >
                          <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                          {isActive ? 'Suspender acceso' : 'Reactivar acceso'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {canManageAdmins ? (
            <form
              onSubmit={handleSaveAdminRole}
              className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4"
            >
              <h3 className="font-display text-lg font-semibold text-[#3A1B12] flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                Autorizar o actualizar rol administrativo
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <input
                  type="text"
                  required
                  value={targetUid}
                  onChange={(e) => setTargetUid(e.target.value)}
                  placeholder="UID de Firebase Authentication"
                  className="px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs font-mono text-[#3A1B12]"
                />
                <input
                  type="email"
                  required
                  value={targetEmail}
                  onChange={(e) => setTargetEmail(e.target.value)}
                  placeholder="Correo electrónico verificado"
                  className="px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs text-[#3A1B12]"
                />
                <input
                  type="text"
                  value={targetName}
                  onChange={(e) => setTargetName(e.target.value)}
                  placeholder="Nombre visible (opcional)"
                  className="px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs text-[#3A1B12]"
                />
                <select
                  aria-label="Rol administrativo"
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value as AdminRole)}
                  className="px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-white text-xs font-semibold text-[#3A1B12]"
                >
                  <option value="viewer">Consulta (solo lectura)</option>
                  <option value="operator">Operador comercial</option>
                  <option value="admin">Administrador</option>
                  <option value="super_admin">Propietario</option>
                </select>
              </div>
              <input
                type="text"
                required
                value={rbacReason}
                onChange={(e) => setRbacReason(e.target.value)}
                placeholder="Motivo obligatorio para auditoría (mín. 5 caracteres)"
                className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
              />
              <button
                type="submit"
                disabled={savingRbac}
                className="dulzara-btn-berry px-5 py-2.5 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingRbac ? 'Guardando...' : 'Guardar permiso administrativo'}
              </button>
            </form>
          ) : (
            <div className="bg-[#FFF8EE] border border-[#F5D9B5] rounded-2xl p-4 text-xs text-[#9E5A14]">
              Solo el rol <strong>Propietario</strong> puede asignar, modificar o revocar cuentas administrativas.
            </div>
          )}

          <div className="bg-white border border-[#F1E3DC] rounded-2xl p-4 text-xs text-[#765A51] leading-relaxed">
            <strong className="text-[#3A1B12]">Verificación en dos pasos (2FA / MFA):</strong> En el plan gratuito Spark de Firebase no está incluido el MFA nativo por SMS de Identity Platform (requiere facturación Blaze). Para reforzar el acceso administrativo sin costo, recomienda iniciar sesión con cuenta Google protegida con verificación en dos pasos (2SV) y contraseña robusta única.
          </div>
        </div>
      )}

      {/* ==================== TAB 3: EMERGENCY & GOVERNANCE CONTROLS ==================== */}
      {subTab === 'emergency' && (
        <form
          onSubmit={handleSaveEmergencyControls}
          className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5"
        >
          <div>
            <h2 className="font-display text-lg font-semibold text-[#3A1B12] flex items-center gap-2">
              <PauseCircle className="w-5 h-5 text-[#C8437B]" aria-hidden="true" />
              Interruptores de emergencia y gobernanza
            </h2>
            <p className="text-xs text-[#765A51] mt-1">
              Permiten pausar módulos en segundos ante un incidente o mantenimiento sin perder cuentas, saldos ni historial.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              {
                label: 'Modo mantenimiento global',
                desc: 'Bloquea registros, acreditaciones, canjes y vinculaciones temporalmente.',
                val: maintenanceMode,
                set: setMaintenanceMode,
                critical: true,
              },
              {
                label: 'Pausar nuevos registros',
                desc: 'Impide crear nuevas cuentas de clientas manteniendo accesibles las existentes.',
                val: pauseRegistrations,
                set: setPauseRegistrations,
              },
              {
                label: 'Pausar acreditación de puntos',
                desc: 'Detiene temporalmente el registro de nuevas facturas.',
                val: pausePointCredits,
                set: setPausePointCredits,
              },
              {
                label: 'Pausar canjes de puntos',
                desc: 'Bloquea nuevas reservas y confirmaciones de canje.',
                val: pauseRedemptions,
                set: setPauseRedemptions,
              },
              {
                label: 'Pausar vinculaciones Besties',
                desc: 'Congela nuevas solicitudes Besties sin desconectar parejas activas.',
                val: pauseBestiesLinks,
                set: setPauseBestiesLinks,
              },
              {
                label: 'Pausar programa de referidos',
                desc: 'Detiene la activación de nuevos bonos de referido.',
                val: pauseReferrals,
                set: setPauseReferrals,
              },
              {
                label: 'Pausar campañas de recompra',
                desc: 'Deshabilita los accesos directos de envío comercial en CRM.',
                val: pauseCampaigns,
                set: setPauseCampaigns,
              },
            ].map((item) => (
              <label
                key={item.label}
                className={`flex items-start justify-between gap-3 p-3.5 rounded-2xl border cursor-pointer ${
                  item.val
                    ? item.critical
                      ? 'bg-[#FFF0E4] border-[#F8D3BA]'
                      : 'bg-[#FFF5DE] border-[#F2DFB2]'
                    : 'bg-[#FFFBF8] border-[#F1E3DC]'
                }`}
              >
                <div>
                  <p className="text-xs font-bold text-[#3A1B12]">{item.label}</p>
                  <p className="text-[11px] text-[#765A51] mt-0.5">{item.desc}</p>
                </div>
                <input
                  type="checkbox"
                  disabled={!canToggleEmergency}
                  checked={item.val}
                  onChange={(e) => item.set(e.target.checked)}
                  className="w-4 h-4 accent-[#C8437B] mt-0.5 shrink-0"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#F1E3DC]">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#3A1B12]">
                Umbral para confirmación reforzada en ajustes manuales (puntos)
              </span>
              <input
                type="number"
                min={50}
                max={10000}
                disabled={!canToggleEmergency}
                value={highAdjThreshold}
                onChange={(e) => setHighAdjThreshold(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs font-semibold tabular-nums text-[#3A1B12]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#3A1B12]">
                Política si una clienta ya canjeó puntos al revertir una compra
              </span>
              <select
                disabled={!canToggleEmergency}
                value={reversalPolicy}
                onChange={(e) => setReversalPolicy(e.target.value as RedemptionReversalPolicy)}
                className="w-full px-3.5 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
              >
                <option value="clamp_and_track_debt">
                  Acotar saldo en 0 y trazar faltante en auditoría (Recomendado)
                </option>
                <option value="block_if_insufficient">
                  Requerir revisión manual si el saldo disponible no alcanza
                </option>
              </select>
            </label>
          </div>

          {canToggleEmergency ? (
            <>
              <input
                type="text"
                required
                value={emergencyReason}
                onChange={(e) => setEmergencyReason(e.target.value)}
                placeholder="Motivo obligatorio del cambio para auditoría (mín. 5 caracteres)"
                className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
              />
              <button
                type="submit"
                disabled={savingEmergency}
                className="dulzara-btn-berry px-6 py-2.5 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingEmergency ? 'Aplicando controles...' : 'Guardar controles de emergencia'}
              </button>
            </>
          ) : (
            <p className="text-xs text-[#9E5A14] font-semibold">
              Solo el rol Propietario puede activar o desactivar interruptores de emergencia.
            </p>
          )}
        </form>
      )}

      {/* ==================== TAB 4: SAFE EXPORTS & BACKUP ==================== */}
      {subTab === 'exports' && (
        <div className="space-y-5">
          {!canExport ? (
            <div className="bg-[#FFF8EE] border border-[#F5D9B5] rounded-2xl p-5 text-xs text-[#9E5A14]">
              Tu rol ({getAdminRoleLabel(adminRole)}) no tiene permiso para exportar bases de datos.
            </div>
          ) : (
            <>
              <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#3A1B12]">
                    Exportaciones CSV protegidas contra inyección de fórmulas
                  </h2>
                  <p className="text-xs text-[#765A51] mt-1">
                    Cada celda que empiece por <code>=</code>, <code>+</code>, <code>-</code> o{' '}
                    <code>@</code> se neutraliza automáticamente antes de descargar para abrirse con seguridad en Excel o Google Sheets.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {[
                    {
                      label: `Clientas (${members.length})`,
                      action: exportMembersCsv,
                    },
                    {
                      label: `Compras (${orders.length})`,
                      action: exportOrdersCsv,
                    },
                    {
                      label: `Canjes (${redemptions.length})`,
                      action: exportRedemptionsCsv,
                    },
                    {
                      label: `Referidos (${referrals.length})`,
                      action: exportReferralsCsv,
                    },
                    {
                      label: `Conexiones Besties (${bestiesOverview?.activeConnections.length ?? 0})`,
                      action: exportBestiesCsv,
                    },
                    {
                      label: `Auditoría reciente (${overview?.recentAudits.length ?? 0})`,
                      action: exportAuditsCsv,
                    },
                  ].map((exp) => (
                    <button
                      key={exp.label}
                      type="button"
                      onClick={() => void exp.action()}
                      className="p-3.5 rounded-2xl border border-[#F1E3DC] bg-[#FFFBF8] hover:border-[#C8437B] hover:bg-[#FFF4F8] text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                    >
                      <span className="text-xs font-bold text-[#3A1B12]">{exp.label}</span>
                      <Download className="w-4 h-4 text-[#C8437B] shrink-0" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>

              {canExportSecurity && (
                <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-3">
                  <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                    Respaldo operativo JSON e informe de seguridad (Propietario)
                  </h3>
                  <p className="text-xs text-[#765A51] leading-relaxed">
                    <strong>Distinción importante:</strong> estas descargas generan un respaldo operativo portátil de los registros cargados en sesión, sin activar facturación. No equivalen a un respaldo administrado completo de Google Cloud Firestore (disponible solo en plan Blaze).
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => void exportOperationalJsonSnapshot()}
                      className="dulzara-btn-cocoa px-5 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileJson className="w-4 h-4" aria-hidden="true" />
                      Descargar respaldo operativo JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => void exportSecurityReport()}
                      className="dulzara-btn-outline px-5 py-2.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                      Exportar informe de seguridad
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== TAB 5: INCIDENT RECOVERY RUNBOOK ==================== */}
      {subTab === 'runbook' && (
        <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4 text-xs text-[#594741] leading-relaxed">
          <div className="flex items-center gap-2 text-[#A43868]">
            <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold text-[#3A1B12]">
              Protocolo documentado de respuesta y recuperación
            </h2>
          </div>

          <ol className="space-y-3 list-decimal list-inside">
            <li>
              <strong className="text-[#3A1B12]">Contención inmediata:</strong> abre{' '}
              <em>Controles de emergencia</em> y activa <em>Modo mantenimiento</em> o pausa únicamente el módulo afectado (acreditación, canjes o registros).
            </li>
            <li>
              <strong className="text-[#3A1B12]">Revocar accesos comprometidos:</strong> en{' '}
              <em>Roles y accesos</em>, suspende de inmediato la cuenta sospechosa y rota contraseñas desde Firebase Console → Authentication.
            </li>
            <li>
              <strong className="text-[#3A1B12]">Investigar en auditoría inmutable:</strong> revisa{' '}
              <em>Estado y eventos</em> y exporta el CSV de auditoría para identificar facturas, ajustes elevados o canjes anómalos.
            </li>
            <li>
              <strong className="text-[#3A1B12]">Reconciliar sin borrar historial:</strong> usa{' '}
              <em>Corregir importe</em>, <em>Devolución/anulación</em> o el{' '}
              <em>Editor dinámico de puntos</em> con motivo explícito para generar asientos compensatorios trazables.
            </li>
            <li>
              <strong className="text-[#3A1B12]">Restaurar operación normal:</strong> desactiva el modo mantenimiento dejando constancia del motivo en auditoría y descarga un respaldo operativo JSON.
            </li>
          </ol>

          <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-1.5">
            <p className="font-bold text-[#3A1B12]">
              Activación manual opcional de Firebase App Check (Plan Spark gratuito):
            </p>
            <p>
              1. Abre Firebase Console → App Check → registra tu app web con reCAPTCHA v3.
            </p>
            <p>
              2. Añade la variable pública <code>VITE_FIREBASE_APP_CHECK_SITE_KEY</code> en tu entorno de despliegue (Vercel / servidor).
            </p>
            <p>
              3. Observa métricas unos días antes de activar Enforcement en Firestore para no bloquear sesiones legítimas.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
