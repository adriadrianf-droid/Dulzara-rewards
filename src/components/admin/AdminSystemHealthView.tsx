import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  Gauge,
  HardDrive,
  Layers,
  Mail,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shield,
  ShieldAlert,
  Sliders,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  APP_CHECK_RUNTIME_STATUS,
  FIREBASE_RUNTIME_INFO,
  auth,
  formatFriendlyFirebaseError,
} from '../../lib/firebase';
import {
  AdminCountsSummary,
  saveProgramSettingsWithAudit,
} from '../../services/firestoreService';
import {
  checkOrderIdempotencyByInvoice,
  fetchBestieRewardJobsPage,
  processBestieRewardJobChunk,
  updateBestieRewardJobStatus,
} from '../../services/operationsService';
import {
  BestieRewardJobRecord,
  OperationalMode,
  OrderRecord,
  ProgramSettings,
} from '../../types/loyalty';
import {
  CAPACITY_PRESETS,
  CapacitySimulationInputs,
  DEFAULT_ALERT_THRESHOLDS,
  EMAIL_PROVIDER_DAILY_LIMITS,
  EmailProviderProfileId,
  INFRA_PROFILES,
  InfraProfileId,
  projectStorageByMemberScale,
  runCapacitySimulation,
} from '../../utils/capacitySimulator';
import { formatCop } from '../../utils/loyaltyRules';
import {
  SessionTelemetrySnapshot,
  getSettingsCacheTtlMs,
  resetSessionTelemetry,
  subscribeSessionTelemetry,
} from '../../utils/resilienceEngine';

interface AdminSystemHealthViewProps {
  settings: ProgramSettings;
  counts: AdminCountsSummary | null;
  canEditSettings: boolean;
  actorUid: string;
  actorEmail: string;
  onSettingsUpdated: (summary: string) => Promise<void>;
  onOpenSecurityExports: () => void;
}

type SystemSubTab = 'estado' | 'modos' | 'simulador' | 'cola' | 'plan';

interface RuntimeStatusResponse {
  status: string;
  environment: string;
  nodeVersion: string;
  uptimeSeconds: number;
  memoryRssMb: number;
  memoryHeapUsedMb: number;
  firebaseProjectId: string | null;
  firestoreDatabaseId: string;
  adminSdkMode: string;
  emailProvider: {
    configured: boolean;
    provider: string;
    fromAddress: string | null;
    limits: {
      dailyLimit: number;
      monthlyLimit: number | null;
      label: string;
    };
  };
  concurrency: {
    activeCommDispatches: number;
    maxConcurrentCommDispatches: number;
    rateLimitBucketsActive: number;
  };
  measuredAt: string;
}

const MODE_DEFINITIONS: {
  id: OperationalMode;
  title: string;
  badge: string;
  summary: string;
  effects: string[];
}[] = [
  {
    id: 'normal',
    title: 'Modo normal',
    badge: 'Operación estándar',
    summary: 'Todas las funcionalidades activas con caché balanceada de 10 minutos.',
    effects: [
      'Configuración pública en caché local durante 10 min.',
      'Campañas comerciales, estadísticas y exportaciones disponibles.',
      'Acreditaciones, canjes y Besties funcionando sin restricciones.',
    ],
  },
  {
    id: 'optimized',
    title: 'Modo optimizado',
    badge: 'Ahorro preventivo',
    summary: 'Amplía la reutilización de caché y reduce consultas secundarias en picos moderados.',
    effects: [
      'Caché de configuración pública ampliada a 30 min.',
      'Ideal cuando el consumo supera el 60%–70% de lecturas diarias.',
      'Mantiene campañas, compras, canjes y registros habilitados.',
    ],
  },
  {
    id: 'high_capacity',
    title: 'Modo capacidad elevada',
    badge: 'Contención de picos',
    summary: 'Pospone campañas comerciales masivas y prioriza saldo, compras y canjes.',
    effects: [
      'Caché de configuración pública ampliada a 45 min.',
      'Pospone envíos de campañas comerciales no urgentes (mantiene avisos operativos).',
      'Evita sobrecargar cuotas durante lanzamientos o fechas especiales.',
    ],
  },
  {
    id: 'emergency',
    title: 'Modo emergencia',
    badge: 'Protección máxima',
    summary: 'Protege integridad financiera, consulta de saldo, compras y contacto de soporte.',
    effects: [
      'Caché de configuración ampliada a 60 min y aviso global visible.',
      'Bloquea campañas comerciales y procesos no esenciales.',
      'Nunca relaja reglas de seguridad ni confirma operaciones sin persistencia real.',
    ],
  },
];

function MetricBadge({ kind }: { kind: 'official' | 'estimated' | 'unavailable' }) {
  if (kind === 'official') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#E8F6EE] text-[#1E754B] border border-[#C6E8D5]">
        Oficial
      </span>
    );
  }
  if (kind === 'estimated') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FEF5E7] text-[#9A5B13] border border-[#F5D9A6]">
        Estimado
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#F5EDE8] text-[#765A51] border border-[#E6D5CC]">
      No disponible en app
    </span>
  );
}

function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function AdminSystemHealthView({
  settings,
  counts,
  canEditSettings,
  actorUid,
  actorEmail,
  onSettingsUpdated,
  onOpenSecurityExports,
}: AdminSystemHealthViewProps) {
  const [subTab, setSubTab] = useState<SystemSubTab>('estado');

  // 1. Live Backend Runtime Status
  const [runtime, setRuntime] = useState<RuntimeStatusResponse | null>(null);
  const [runtimeLoading, setRuntimeLoading] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  // 2. Session Telemetry (zero Firestore writes)
  const [telemetry, setTelemetry] = useState<SessionTelemetrySnapshot | null>(null);

  // 3. Operational Mode & Thresholds editor
  const [selectedMode, setSelectedMode] = useState<OperationalMode>(
    settings.operationalMode ?? 'normal'
  );
  const [trackingPct, setTrackingPct] = useState(
    settings.capacityAlertTrackingPct ?? DEFAULT_ALERT_THRESHOLDS.trackingPct
  );
  const [warningPct, setWarningPct] = useState(
    settings.capacityAlertWarningPct ?? DEFAULT_ALERT_THRESHOLDS.warningPct
  );
  const [riskPct, setRiskPct] = useState(
    settings.capacityAlertRiskPct ?? DEFAULT_ALERT_THRESHOLDS.riskPct
  );
  const [criticalPct, setCriticalPct] = useState(
    settings.capacityAlertCriticalPct ?? DEFAULT_ALERT_THRESHOLDS.criticalPct
  );
  const [modeReason, setModeReason] = useState('');
  const [savingMode, setSavingMode] = useState(false);
  const [modeFeedback, setModeFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(
    null
  );

  // 4. Capacity Simulator state
  const [simInputs, setSimInputs] = useState<CapacitySimulationInputs>(() => ({
    ...CAPACITY_PRESETS.conservative.inputs,
    registeredMembers: Math.max(100, counts?.totalMembers || 1000),
  }));

  // 5. Bestie Reward Jobs & Invoice Idempotency check
  const [jobs, setJobs] = useState<BestieRewardJobRecord[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobsLoaded, setJobsLoaded] = useState(false);
  const [jobsActionId, setJobsActionId] = useState<string | null>(null);
  const [jobsFeedback, setJobsFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(
    null
  );

  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [invoiceChecking, setInvoiceChecking] = useState(false);
  const [invoiceResult, setInvoiceResult] = useState<{
    checked: boolean;
    exists: boolean;
    displayInvoiceId?: string;
    order?: OrderRecord;
    error?: string;
  } | null>(null);

  useEffect(() => {
    setSelectedMode(settings.operationalMode ?? 'normal');
    setTrackingPct(settings.capacityAlertTrackingPct ?? DEFAULT_ALERT_THRESHOLDS.trackingPct);
    setWarningPct(settings.capacityAlertWarningPct ?? DEFAULT_ALERT_THRESHOLDS.warningPct);
    setRiskPct(settings.capacityAlertRiskPct ?? DEFAULT_ALERT_THRESHOLDS.riskPct);
    setCriticalPct(settings.capacityAlertCriticalPct ?? DEFAULT_ALERT_THRESHOLDS.criticalPct);
  }, [settings]);

  useEffect(() => {
    return subscribeSessionTelemetry((snap) => setTelemetry(snap));
  }, []);

  const fetchRuntimeStatus = useCallback(async () => {
    setRuntimeLoading(true);
    setRuntimeError(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        setRuntimeError('Inicia sesión como administradora para consultar el estado del backend.');
        return;
      }
      const res = await fetch('/api/system/runtime-status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `El backend respondió HTTP ${res.status}.`);
      }
      const data = (await res.json()) as RuntimeStatusResponse;
      setRuntime(data);
    } catch (err) {
      setRuntimeError(
        err instanceof Error
          ? err.message
          : 'No se pudo consultar el estado del backend en este entorno.'
      );
    } finally {
      setRuntimeLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'estado' && !runtime && !runtimeLoading) {
      void fetchRuntimeStatus();
    }
  }, [subTab, runtime, runtimeLoading, fetchRuntimeStatus]);

  const loadBestieJobs = useCallback(async () => {
    setJobsLoading(true);
    setJobsFeedback(null);
    try {
      const page = await fetchBestieRewardJobsPage(20);
      setJobs(page.items);
      setJobsLoaded(true);
    } catch (err) {
      setJobsFeedback({ type: 'error', text: formatFriendlyFirebaseError(err) });
    } finally {
      setJobsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'cola' && !jobsLoaded && !jobsLoading) {
      void loadBestieJobs();
    }
  }, [subTab, jobsLoaded, jobsLoading, loadBestieJobs]);

  const activeThresholds = useMemo(
    () => ({
      trackingPct: Math.max(10, Math.min(89, trackingPct)),
      warningPct: Math.max(20, Math.min(94, warningPct)),
      riskPct: Math.max(30, Math.min(98, riskPct)),
      criticalPct: Math.max(40, Math.min(100, criticalPct)),
    }),
    [trackingPct, warningPct, riskPct, criticalPct]
  );

  const simulation = useMemo(
    () => runCapacitySimulation(simInputs, activeThresholds),
    [simInputs, activeThresholds]
  );

  const storageTable = useMemo(
    () =>
      projectStorageByMemberScale(
        [1_000, 5_000, 10_000, 25_000, 50_000],
        simInputs.avgOrdersPerMemberLifetime,
        simInputs.avgBestiesPerBuyer
      ),
    [simInputs.avgOrdersPerMemberLifetime, simInputs.avgBestiesPerBuyer]
  );

  const handleSaveOperationalSettings = async () => {
    if (!canEditSettings) return;
    if (!(trackingPct < warningPct && warningPct < riskPct && riskPct <= criticalPct)) {
      setModeFeedback({
        type: 'error',
        text: 'Los umbrales deben ser estrictamente crecientes (Seguimiento < Advertencia < Riesgo <= Crítico).',
      });
      return;
    }

    setSavingMode(true);
    setModeFeedback(null);
    try {
      const nextSettings: Omit<ProgramSettings, 'updatedAt' | 'updatedBy'> = {
        ...settings,
        operationalMode: selectedMode,
        capacityAlertTrackingPct: Math.trunc(trackingPct),
        capacityAlertWarningPct: Math.trunc(warningPct),
        capacityAlertRiskPct: Math.trunc(riskPct),
        capacityAlertCriticalPct: Math.trunc(criticalPct),
      };
      const reason =
        modeReason.trim() ||
        `Actualización de modo operativo (${selectedMode}) y umbrales preventivos (${trackingPct}/${warningPct}/${riskPct}/${criticalPct}%)`;

      await saveProgramSettingsWithAudit({
        settings: nextSettings,
        previousSettings: settings,
        actorUid,
        actorEmail,
        reason,
      });
      setModeReason('');
      setModeFeedback({
        type: 'ok',
        text: 'Modo operativo y umbrales preventivos guardados con registro de auditoría.',
      });
      await onSettingsUpdated(`Modo operativo actualizado a "${selectedMode}".`);
    } catch (err) {
      setModeFeedback({ type: 'error', text: formatFriendlyFirebaseError(err) });
    } finally {
      setSavingMode(false);
    }
  };

  const handleProcessJobChunk = async (job: BestieRewardJobRecord) => {
    setJobsActionId(job.id);
    setJobsFeedback(null);
    try {
      const res = await processBestieRewardJobChunk({
        jobId: job.id,
        chunkSize: 20,
        actorUid,
        actorEmail,
        expirationDays: settings.pointsExpirationDays,
      });
      setJobsFeedback({
        type: 'ok',
        text: `Lote ${job.externalOrderId}: ${res.processedInChunk} Besties acreditadas en este bloque (${res.remainingCount} pendientes).`,
      });
      await loadBestieJobs();
    } catch (err) {
      setJobsFeedback({ type: 'error', text: formatFriendlyFirebaseError(err) });
    } finally {
      setJobsActionId(null);
    }
  };

  const handleJobStatusChange = async (
    job: BestieRewardJobRecord,
    status: 'paused' | 'cancelled'
  ) => {
    setJobsActionId(job.id);
    setJobsFeedback(null);
    try {
      await updateBestieRewardJobStatus({
        jobId: job.id,
        status,
        reason:
          status === 'paused'
            ? 'Pausado manualmente desde Sistema y rendimiento'
            : 'Cancelado manualmente desde Sistema y rendimiento',
        actorUid,
        actorEmail,
      });
      setJobsFeedback({
        type: 'ok',
        text: `Lote ${job.externalOrderId} marcado como ${status === 'paused' ? 'pausado' : 'cancelado'}.`,
      });
      await loadBestieJobs();
    } catch (err) {
      setJobsFeedback({ type: 'error', text: formatFriendlyFirebaseError(err) });
    } finally {
      setJobsActionId(null);
    }
  };

  const handleCheckInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceQuery.trim()) return;
    setInvoiceChecking(true);
    setInvoiceResult(null);
    try {
      const res = await checkOrderIdempotencyByInvoice(invoiceQuery);
      if (!res.valid) {
        setInvoiceResult({
          checked: true,
          exists: false,
          error: 'Ingresa un número de factura válido (mínimo 2 caracteres alfanuméricos).',
        });
      } else {
        setInvoiceResult({
          checked: true,
          exists: res.exists,
          displayInvoiceId: res.displayInvoiceId,
          order: res.order,
        });
      }
    } catch (err) {
      setInvoiceResult({
        checked: true,
        exists: false,
        error: formatFriendlyFirebaseError(err),
      });
    } finally {
      setInvoiceChecking(false);
    }
  };

  const firebaseConsoleBase = `https://console.firebase.google.com/project/${FIREBASE_RUNTIME_INFO.projectId}`;
  const currentModeDef =
    MODE_DEFINITIONS.find((m) => m.id === (settings.operationalMode ?? 'normal')) ??
    MODE_DEFINITIONS[0];

  const subTabs: { id: SystemSubTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'estado', label: 'Estado e infraestructura', icon: Server },
    { id: 'modos', label: 'Modos y alertas', icon: Sliders },
    { id: 'simulador', label: 'Simulador de cuotas', icon: Gauge },
    { id: 'cola', label: 'Cola Besties e idempotencia', icon: Layers },
    { id: 'plan', label: 'Respaldos y ampliación', icon: HardDrive },
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-[28px] border border-[#F1E3DC] p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#A43868] bg-[#FCECF3] px-3 py-1 rounded-full mb-2">
              <Activity className="w-3.5 h-3.5" />
              Centro de capacidad y alta disponibilidad
            </div>
            <h2 className="font-serif text-2xl sm:text-3xl font-bold text-[#3A1B12]">
              Sistema y rendimiento
            </h2>
            <p className="text-sm text-[#765A51] mt-1 max-w-2xl">
              Monitoriza infraestructura real, simula consumo de Firebase y controla modos operativos
              preventivos sin activar facturación automática ni escribir métricas extra en Firestore.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="px-4 py-2.5 rounded-2xl bg-[#FFF7F3] border border-[#F1E3DC]">
              <p className="text-[11px] uppercase tracking-wider font-semibold text-[#765A51]">
                Modo activo
              </p>
              <p className="text-sm font-bold text-[#3A1B12] flex items-center gap-1.5 mt-0.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    currentModeDef.id === 'emergency'
                      ? 'bg-[#B42318]'
                      : currentModeDef.id === 'high_capacity'
                        ? 'bg-[#C26D13]'
                        : 'bg-[#1E754B]'
                  }`}
                />
                {currentModeDef.title} · TTL{' '}
                {Math.round(getSettingsCacheTtlMs(currentModeDef.id) / 60000)} min
              </p>
            </div>
            <button
              type="button"
              onClick={() => void fetchRuntimeStatus()}
              disabled={runtimeLoading}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-sm font-semibold bg-[#3A1B12] text-white hover:bg-[#53291D] transition disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${runtimeLoading ? 'animate-spin' : ''}`} />
              Actualizar estado
            </button>
          </div>
        </div>

        {/* Sub-navigation */}
        <div
          role="tablist"
          aria-label="Secciones de sistema y rendimiento"
          className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-[#F4E7E0]"
        >
          {subTabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-semibold transition ${
                  active
                    ? 'bg-[#C8437B] text-white shadow-sm'
                    : 'bg-[#FFFBF8] text-[#6B4E45] border border-[#EEDCD3] hover:border-[#C8437B]/40 hover:text-[#3A1B12]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ================================================================= */}
      {/* SUB-TAB 1: ESTADO REAL E INFRAESTRUCTURA                          */}
      {/* ================================================================= */}
      {subTab === 'estado' && (
        <div className="space-y-5">
          {runtimeError && (
            <div className="p-4 rounded-2xl bg-[#FEF5E7] border border-[#F5D9A6] text-sm text-[#7D4A0B] flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Estado del backend Express no disponible en este momento</p>
                <p className="mt-0.5">{runtimeError}</p>
              </div>
            </div>
          )}

          {/* Top Service Status Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {/* Firebase Auth */}
            <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#FCECF3] text-[#C8437B] flex items-center justify-center">
                    <Shield className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[#3A1B12] text-sm">Firebase Authentication</h3>
                    <p className="text-xs text-[#765A51]">Identidad y sesiones</p>
                  </div>
                </div>
                <MetricBadge kind="official" />
              </div>
              <div className="text-xs text-[#5E453D] space-y-1.5">
                <p>
                  <span className="font-semibold text-[#3A1B12]">Estado:</span> Operativo (sesión
                  administrativa verificada)
                </p>
                <p>
                  <span className="font-semibold text-[#3A1B12]">Límites Spark:</span> 3.000 DAU ·
                  1.000 verificaciones/día · 150 resets/día · 100 registros/hora/IP
                </p>
                <p>
                  <span className="font-semibold text-[#3A1B12]">Protecciones activas:</span> Cooldown
                  60s verificación, 90s reset, anti-enumeración y honeypot anti-bot
                </p>
              </div>
              <a
                href={`${firebaseConsoleBase}/authentication/users`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#A43868] hover:underline"
              >
                Ver métricas oficiales en Firebase Auth <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Firestore */}
            <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#FFF2EA] text-[#B85629] flex items-center justify-center">
                    <Database className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[#3A1B12] text-sm">Cloud Firestore</h3>
                    <p className="text-xs text-[#765A51]">Base de datos principal</p>
                  </div>
                </div>
                <MetricBadge kind="official" />
              </div>
              <div className="text-xs text-[#5E453D] space-y-1.5">
                <p>
                  <span className="font-semibold text-[#3A1B12]">Proyecto:</span>{' '}
                  <code className="bg-[#FFF7F3] px-1.5 py-0.5 rounded">{FIREBASE_RUNTIME_INFO.projectId}</code>
                </p>
                <p>
                  <span className="font-semibold text-[#3A1B12]">Instancia:</span>{' '}
                  <code className="bg-[#FFF7F3] px-1.5 py-0.5 rounded break-all">
                    {FIREBASE_RUNTIME_INFO.databaseId}
                  </code>
                </p>
                <p>
                  <span className="font-semibold text-[#3A1B12]">Edición y cuotas gratuitas:</span>{' '}
                  Enterprise (AI Studio Free Pool: 50k lectura / 40k escritura / 50k realtime por
                  día · 1 GiB · 10 GiB/mes)
                </p>
              </div>
              <a
                href={`${firebaseConsoleBase}/firestore/databases/${encodeURIComponent(
                  FIREBASE_RUNTIME_INFO.databaseId
                )}/usage`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#A43868] hover:underline"
              >
                Abrir consumo oficial en Firestore Console <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Express Backend */}
            <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#EBF5F0] text-[#1E754B] flex items-center justify-center">
                    <Cpu className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[#3A1B12] text-sm">Backend Node / Express</h3>
                    <p className="text-xs text-[#765A51]">Validaciones, correo y rate-limit</p>
                  </div>
                </div>
                <MetricBadge kind={runtime ? 'official' : 'unavailable'} />
              </div>
              {runtime ? (
                <div className="text-xs text-[#5E453D] space-y-1.5 tabular-nums">
                  <p>
                    <span className="font-semibold text-[#3A1B12]">Entorno:</span>{' '}
                    {runtime.environment} · Node {runtime.nodeVersion} · Activo{' '}
                    {formatUptime(runtime.uptimeSeconds)}
                  </p>
                  <p>
                    <span className="font-semibold text-[#3A1B12]">Memoria real:</span> RSS{' '}
                    {runtime.memoryRssMb} MiB · Heap {runtime.memoryHeapUsedMb} MiB
                  </p>
                  <p>
                    <span className="font-semibold text-[#3A1B12]">Admin SDK:</span>{' '}
                    <code className="bg-[#FFF7F3] px-1.5 py-0.5 rounded">{runtime.adminSdkMode}</code>{' '}
                    (Starter Tier sin IAM para escrituras server-side)
                  </p>
                  <p>
                    <span className="font-semibold text-[#3A1B12]">Concurrencia envíos:</span>{' '}
                    {runtime.concurrency.activeCommDispatches} /{' '}
                    {runtime.concurrency.maxConcurrentCommDispatches} · Buckets rate-limit:{' '}
                    {runtime.concurrency.rateLimitBucketsActive}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-[#765A51]">
                  {runtimeLoading
                    ? 'Consultando /api/system/runtime-status…'
                    : 'Pulsa "Actualizar estado" para consultar la telemetría real del proceso Node.'}
                </p>
              )}
            </div>

            {/* Email Provider */}
            <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#F4EEFF] text-[#6B3FA0] flex items-center justify-center">
                    <Mail className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[#3A1B12] text-sm">Servicio de correo</h3>
                    <p className="text-xs text-[#765A51]">Comunicaciones comerciales reales</p>
                  </div>
                </div>
                <MetricBadge kind={runtime ? 'official' : 'unavailable'} />
              </div>
              <div className="text-xs text-[#5E453D] space-y-1.5">
                <p>
                  <span className="font-semibold text-[#3A1B12]">Proveedor:</span>{' '}
                  {runtime?.emailProvider.configured
                    ? `${runtime.emailProvider.provider.toUpperCase()} (${runtime.emailProvider.fromAddress || 'remitente configurado'})`
                    : 'No configurado (solo notificaciones in-app y WhatsApp)'}
                </p>
                <p>
                  <span className="font-semibold text-[#3A1B12]">Cuota gratuita:</span>{' '}
                  {runtime?.emailProvider.limits.label ||
                    'Brevo Free: 300/día · Resend Free: 100/día (3.000/mes)'}
                </p>
                <p>
                  <span className="font-semibold text-[#3A1B12]">Protecciones:</span> Timeout 12s,
                  lotes de 10/25/50 con pausa en vivo y baja 1-clic HMAC.
                </p>
              </div>
            </div>

            {/* App Check */}
            <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#FDF2F8] text-[#B8326F] flex items-center justify-center">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[#3A1B12] text-sm">Firebase App Check</h3>
                    <p className="text-xs text-[#765A51]">Protección anti-bots y abuso</p>
                  </div>
                </div>
                <MetricBadge kind="official" />
              </div>
              <div className="text-xs text-[#5E453D] space-y-1.5">
                <p>
                  <span className="font-semibold text-[#3A1B12]">Código cliente:</span> Preparado
                  con reCAPTCHA v3
                </p>
                <p>
                  <span className="font-semibold text-[#3A1B12]">Estado actual:</span>{' '}
                  {APP_CHECK_RUNTIME_STATUS.initializedInClient
                    ? 'Inicializado en navegador (verificar modo monitor/enforced en consola)'
                    : 'Pendiente de clave pública VITE_FIREBASE_APP_CHECK_SITE_KEY'}
                </p>
                <p className="text-[#765A51]">
                  Nota: App Check complementa —no reemplaza— autenticación ni reglas de Firestore.
                </p>
              </div>
              <a
                href={`${firebaseConsoleBase}/appcheck`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#A43868] hover:underline"
              >
                Configurar en Firebase App Check <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            {/* Composite Indexes & Real Counts */}
            <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#FFF6E9] text-[#A46016] flex items-center justify-center">
                    <Layers className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-[#3A1B12] text-sm">Índices y volumen actual</h3>
                    <p className="text-xs text-[#765A51]">Conteos vía getCountFromServer</p>
                  </div>
                </div>
                <MetricBadge kind={counts ? 'official' : 'unavailable'} />
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div className="p-2.5 rounded-xl bg-[#FFFBF8] border border-[#F1E3DC]">
                  <p className="text-[#765A51]">Clientas</p>
                  <p className="text-base font-bold text-[#3A1B12]">
                    {counts ? counts.totalMembers.toLocaleString('es-CO') : '—'}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FFFBF8] border border-[#F1E3DC]">
                  <p className="text-[#765A51]">Compras</p>
                  <p className="text-base font-bold text-[#3A1B12]">
                    {counts ? counts.totalOrders.toLocaleString('es-CO') : '—'}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FFFBF8] border border-[#F1E3DC]">
                  <p className="text-[#765A51]">Referidos</p>
                  <p className="text-base font-bold text-[#3A1B12]">
                    {counts ? counts.totalReferrals.toLocaleString('es-CO') : '—'}
                  </p>
                </div>
                <div className="p-2.5 rounded-xl bg-[#FFFBF8] border border-[#F1E3DC]">
                  <p className="text-[#765A51]">Índices repo</p>
                  <p className="text-base font-bold text-[#3A1B12]">15 compuestos</p>
                </div>
              </div>
              <a
                href={`${firebaseConsoleBase}/firestore/databases/${encodeURIComponent(
                  FIREBASE_RUNTIME_INFO.databaseId
                )}/indexes`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#A43868] hover:underline"
              >
                Revisar índices en Firestore <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {/* Transparent Availability Matrix */}
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5">
            <h3 className="font-bold text-[#3A1B12] text-base mb-1">
              Transparencia de métricas (sin datos inventados)
            </h3>
            <p className="text-xs text-[#765A51] mb-4">
              En proyectos Starter Tier sin Cloud Monitoring API con IAM, la aplicación no puede
              leer cuotas globales acumuladas de todos los usuarios desde el cliente. Aquí se
              distingue claramente qué es oficial, qué es estimado y qué requiere consola.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#F1E3DC] text-[#765A51]">
                    <th className="py-2 pr-4 font-semibold">Indicador</th>
                    <th className="py-2 pr-4 font-semibold">Fuente</th>
                    <th className="py-2 pr-4 font-semibold">Valor visible</th>
                    <th className="py-2 font-semibold">Dónde consultar dato oficial completo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F8EFEA] text-[#3A1B12]">
                  <tr>
                    <td className="py-2.5 pr-4 font-medium">Clientas, compras, referidos, auditoría</td>
                    <td className="py-2.5 pr-4"><MetricBadge kind="official" /></td>
                    <td className="py-2.5 pr-4 tabular-nums">
                      {counts
                        ? `${counts.totalMembers} clientas · ${counts.totalOrders} compras · ${counts.totalAuditLogs} auditorías`
                        : 'Cargando…'}
                    </td>
                    <td className="py-2.5 text-[#765A51]">Firestore Aggregation (getCountFromServer)</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-medium">Memoria, uptime y concurrencia backend</td>
                    <td className="py-2.5 pr-4"><MetricBadge kind={runtime ? 'official' : 'unavailable'} /></td>
                    <td className="py-2.5 pr-4 tabular-nums">
                      {runtime ? `${runtime.memoryRssMb} MiB RSS · ${formatUptime(runtime.uptimeSeconds)}` : 'No disponible'}
                    </td>
                    <td className="py-2.5 text-[#765A51]">Endpoint privado /api/system/runtime-status</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-medium">Lecturas / escrituras de esta pestaña</td>
                    <td className="py-2.5 pr-4"><MetricBadge kind="estimated" /></td>
                    <td className="py-2.5 pr-4 tabular-nums">
                      {telemetry
                        ? `${telemetry.readsEstimated} lecturas · ${telemetry.writesEstimated} escrituras · ${telemetry.cacheHits} caché`
                        : '0'}
                    </td>
                    <td className="py-2.5 text-[#765A51]">Telemetría en RAM (0 escrituras en Firestore)</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-medium">
                      Cuota diaria global de Firestore (lecturas, escrituras, deletes, GiB, egress)
                    </td>
                    <td className="py-2.5 pr-4"><MetricBadge kind="unavailable" /></td>
                    <td className="py-2.5 pr-4 text-[#765A51]">Requiere Cloud Monitoring / Consola</td>
                    <td className="py-2.5">
                      <a
                        href={`${firebaseConsoleBase}/firestore/databases/${encodeURIComponent(
                          FIREBASE_RUNTIME_INFO.databaseId
                        )}/usage`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#A43868] font-semibold hover:underline inline-flex items-center gap-1"
                      >
                        Firebase Console → Uso <ArrowUpRight className="w-3.5 h-3.5" />
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-4 font-medium">
                      DAU diario y correos Auth (verificación / recuperación)
                    </td>
                    <td className="py-2.5 pr-4"><MetricBadge kind="unavailable" /></td>
                    <td className="py-2.5 pr-4 text-[#765A51]">Solo en consola Firebase</td>
                    <td className="py-2.5">
                      <a
                        href={`${firebaseConsoleBase}/authentication/usage`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#A43868] font-semibold hover:underline inline-flex items-center gap-1"
                      >
                        Firebase Console → Auth Usage <ArrowUpRight className="w-3.5 h-3.5" />
                      </a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: MODOS OPERATIVOS, UMBRALES Y TELEMETRÍA EN MEMORIA      */}
      {/* ================================================================= */}
      {subTab === 'modos' && (
        <div className="space-y-5">
          {/* Operational Mode Selector */}
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-6 space-y-5">
            <div>
              <h3 className="font-serif text-xl font-bold text-[#3A1B12]">
                Degradación controlada del servicio
              </h3>
              <p className="text-sm text-[#765A51] mt-1">
                Selecciona el modo operativo según el tráfico actual. Ningún modo relaja seguridad
                ni confirma puntos o canjes sin persistencia real en Firestore.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {MODE_DEFINITIONS.map((mode) => {
                const selected = selectedMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={!canEditSettings}
                    onClick={() => setSelectedMode(mode.id)}
                    className={`text-left p-5 rounded-2xl border-2 transition ${
                      selected
                        ? 'border-[#C8437B] bg-[#FFF7FA] shadow-sm'
                        : 'border-[#F1E3DC] bg-[#FFFBF8] hover:border-[#DFC4B8]'
                    } disabled:opacity-70`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="font-bold text-[#3A1B12]">{mode.title}</span>
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                          mode.id === 'emergency'
                            ? 'bg-[#FEE4E2] text-[#B42318]'
                            : mode.id === 'high_capacity'
                              ? 'bg-[#FEF0C7] text-[#9A5B13]'
                              : selected
                                ? 'bg-[#C8437B] text-white'
                                : 'bg-[#F5EDE8] text-[#6B4E45]'
                        }`}
                      >
                        {mode.badge}
                      </span>
                    </div>
                    <p className="text-xs text-[#6B4E45] mb-3">{mode.summary}</p>
                    <ul className="space-y-1 text-xs text-[#5E453D]">
                      {mode.effects.map((eff) => (
                        <li key={eff} className="flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#1E754B] shrink-0 mt-0.5" />
                          <span>{eff}</span>
                        </li>
                      ))}
                    </ul>
                  </button>
                );
              })}
            </div>

            {/* Preventive Alert Thresholds */}
            <div className="pt-4 border-t border-[#F4E7E0] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-bold text-[#3A1B12] text-sm">
                    Umbrales preventivos internos de capacidad (%)
                  </h4>
                  <p className="text-xs text-[#765A51]">
                    Son referencias internas para alertas y el simulador (no aumentan las cuotas
                    oficiales de Firebase).
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!canEditSettings}
                  onClick={() => {
                    setTrackingPct(DEFAULT_ALERT_THRESHOLDS.trackingPct);
                    setWarningPct(DEFAULT_ALERT_THRESHOLDS.warningPct);
                    setRiskPct(DEFAULT_ALERT_THRESHOLDS.riskPct);
                    setCriticalPct(DEFAULT_ALERT_THRESHOLDS.criticalPct);
                  }}
                  className="text-xs font-semibold text-[#A43868] hover:underline disabled:opacity-50"
                >
                  Restaurar 60 / 80 / 90 / 95%
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <label className="block">
                  <span className="text-xs font-semibold text-[#5E453D]">Seguimiento (%)</span>
                  <input
                    type="number"
                    min={10}
                    max={89}
                    disabled={!canEditSettings}
                    value={trackingPct}
                    onChange={(e) => setTrackingPct(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-3 py-2 text-sm text-[#3A1B12] tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-[#9A5B13]">Advertencia (%)</span>
                  <input
                    type="number"
                    min={20}
                    max={94}
                    disabled={!canEditSettings}
                    value={warningPct}
                    onChange={(e) => setWarningPct(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-3 py-2 text-sm text-[#3A1B12] tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-[#C2410C]">Riesgo (%)</span>
                  <input
                    type="number"
                    min={30}
                    max={98}
                    disabled={!canEditSettings}
                    value={riskPct}
                    onChange={(e) => setRiskPct(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-3 py-2 text-sm text-[#3A1B12] tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-[#B42318]">Crítico (%)</span>
                  <input
                    type="number"
                    min={40}
                    max={100}
                    disabled={!canEditSettings}
                    value={criticalPct}
                    onChange={(e) => setCriticalPct(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-3 py-2 text-sm text-[#3A1B12] tabular-nums"
                  />
                </label>
              </div>
            </div>

            {canEditSettings && (
              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <input
                  type="text"
                  value={modeReason}
                  onChange={(e) => setModeReason(e.target.value)}
                  placeholder="Motivo del cambio para auditoría (opcional)"
                  aria-label="Motivo del cambio de modo operativo"
                  className="flex-1 rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-3.5 py-2.5 text-sm text-[#3A1B12]"
                />
                <button
                  type="button"
                  disabled={savingMode}
                  onClick={() => void handleSaveOperationalSettings()}
                  className="px-6 py-2.5 rounded-full bg-[#C8437B] hover:bg-[#A43868] text-white text-sm font-semibold transition disabled:opacity-60"
                >
                  {savingMode ? 'Guardando…' : 'Guardar modo y umbrales'}
                </button>
              </div>
            )}

            {modeFeedback && (
              <div
                className={`p-3.5 rounded-xl text-xs font-medium ${
                  modeFeedback.type === 'ok'
                    ? 'bg-[#E8F6EE] text-[#1E754B] border border-[#C6E8D5]'
                    : 'bg-[#FEE4E2] text-[#B42318] border border-[#FECDCA]'
                }`}
              >
                {modeFeedback.text}
              </div>
            )}
          </div>

          {/* Zero-Write In-Memory Session Telemetry */}
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-[#3A1B12] text-base">
                    Telemetría en memoria de esta sesión
                  </h3>
                  <MetricBadge kind="estimated" />
                </div>
                <p className="text-xs text-[#765A51] mt-0.5">
                  Registra operaciones instrumentadas en este navegador sin generar escrituras en
                  Firestore. Útil para auditar eficiencia del panel y aciertos de caché.
                </p>
              </div>
              <button
                type="button"
                onClick={resetSessionTelemetry}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold border border-[#E5D3C9] text-[#5E453D] hover:bg-[#FFF7F3]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reiniciar contador
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
              <div className="p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC]">
                <p className="text-xs text-[#765A51]">Lecturas estimadas</p>
                <p className="text-2xl font-bold text-[#3A1B12] mt-1">
                  {telemetry?.readsEstimated ?? 0}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC]">
                <p className="text-xs text-[#765A51]">Escrituras estimadas</p>
                <p className="text-2xl font-bold text-[#3A1B12] mt-1">
                  {telemetry?.writesEstimated ?? 0}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#E8F6EE]/60 border border-[#C6E8D5]">
                <p className="text-xs text-[#1E754B]">Aciertos de caché</p>
                <p className="text-2xl font-bold text-[#1E754B] mt-1">
                  {telemetry?.cacheHits ?? 0}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC]">
                <p className="text-xs text-[#765A51]">Errores clasificados</p>
                <p className="text-2xl font-bold text-[#3A1B12] mt-1">
                  {Object.values(telemetry?.errorsByCategory ?? {}).reduce((a, b) => a + b, 0)}
                </p>
              </div>
            </div>

            {telemetry && telemetry.recentOps.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-xl border border-[#F1E3DC] divide-y divide-[#F8EFEA] text-xs">
                {telemetry.recentOps.slice(0, 12).map((op, idx) => (
                  <div
                    key={`${op.atMs}-${idx}`}
                    className="px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <span className="font-medium text-[#3A1B12] truncate">{op.source}</span>
                    <span className="shrink-0 tabular-nums text-[#765A51]">
                      {op.kind === 'cache_hit'
                        ? 'Caché (0 lecturas)'
                        : `${op.kind}: +${op.count}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: SIMULADOR INTERACTIVO DE CRECIMIENTO Y CUOTAS          */}
      {/* ================================================================= */}
      {subTab === 'simulador' && (
        <div className="space-y-5">
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-serif text-xl font-bold text-[#3A1B12]">
                    Simulador de crecimiento y cuotas
                  </h3>
                  <MetricBadge kind="estimated" />
                </div>
                <p className="text-xs text-[#765A51] mt-1">
                  Objetivo operativo: mantener el consumo normal por debajo del 70% de cada cuota
                  para reservar margen ante picos de tráfico y administración.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(['conservative', 'moderate', 'accelerated'] as const).map((presetKey) => (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => setSimInputs({ ...CAPACITY_PRESETS[presetKey].inputs })}
                    className="px-3.5 py-2 rounded-full text-xs font-semibold border border-[#E5D3C9] bg-[#FFFBF8] hover:border-[#C8437B] hover:text-[#A43868] transition"
                  >
                    {CAPACITY_PRESETS[presetKey].label}
                  </button>
                ))}
              </div>
            </div>

            {/* Profile Selectors */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block">
                <span className="text-xs font-semibold text-[#5E453D]">Perfil de infraestructura</span>
                <select
                  value={simInputs.infraProfile}
                  onChange={(e) =>
                    setSimInputs((prev) => ({
                      ...prev,
                      infraProfile: e.target.value as InfraProfileId,
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-3 py-2 text-sm text-[#3A1B12]"
                >
                  {Object.values(INFRA_PROFILES).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-semibold text-[#5E453D]">Proveedor de correo comercial</span>
                <select
                  value={simInputs.emailProvider}
                  onChange={(e) =>
                    setSimInputs((prev) => ({
                      ...prev,
                      emailProvider: e.target.value as EmailProviderProfileId,
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-3 py-2 text-sm text-[#3A1B12]"
                >
                  {(Object.keys(EMAIL_PROVIDER_DAILY_LIMITS) as EmailProviderProfileId[]).map((k) => (
                    <option key={k} value={k}>
                      {EMAIL_PROVIDER_DAILY_LIMITS[k].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Editable Simulation Inputs */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {[
                { key: 'registeredMembers', label: 'Clientas registradas', min: 10, step: 100 },
                { key: 'dauPercent', label: '% activas diarias (DAU)', min: 1, step: 1 },
                { key: 'sessionsPerActiveMember', label: 'Sesiones / clienta activa', min: 0.5, step: 0.1 },
                { key: 'readsPerSession', label: 'Lecturas / sesión', min: 1, step: 0.5 },
                { key: 'newRegistrationsPerDay', label: 'Registros nuevos / día', min: 0, step: 5 },
                { key: 'writesPerRegistration', label: 'Escrituras / registro', min: 1, step: 1 },
                { key: 'dailyOrders', label: 'Compras diarias', min: 0, step: 10 },
                { key: 'dailyRedemptions', label: 'Canjes diarios', min: 0, step: 5 },
                { key: 'avgBestiesPerBuyer', label: 'Besties promedio / compradora', min: 0, step: 1 },
                { key: 'writesPerOrdinaryOrder', label: 'Escrituras base / compra', min: 1, step: 1 },
                { key: 'dailyCommercialEmails', label: 'Correos comerciales / día', min: 0, step: 20 },
                { key: 'monthlyGrowthPercent', label: 'Crecimiento mensual (%)', min: 0, step: 5 },
              ].map((field) => (
                <label key={field.key} className="block">
                  <span className="text-[11px] font-semibold text-[#6B4E45]">{field.label}</span>
                  <input
                    type="number"
                    min={field.min}
                    step={field.step}
                    value={simInputs[field.key as keyof CapacitySimulationInputs] as number}
                    onChange={(e) =>
                      setSimInputs((prev) => ({
                        ...prev,
                        [field.key]: Math.max(field.min, Number(e.target.value) || 0),
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-3 py-1.5 text-sm text-[#3A1B12] tabular-nums"
                  />
                </label>
              ))}
            </div>

            {/* Summary KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-2 tabular-nums">
              <div
                className={`p-4 rounded-2xl border ${
                  simulation.within70PctTarget
                    ? 'bg-[#E8F6EE]/70 border-[#C6E8D5]'
                    : 'bg-[#FEF5E7] border-[#F5D9A6]'
                }`}
              >
                <p className="text-xs font-semibold text-[#5E453D]">Pico de uso vs meta 70%</p>
                <p className="text-2xl font-bold text-[#3A1B12] mt-1">
                  {simulation.maxUtilizationPercent}%
                </p>
                <p className="text-[11px] text-[#5E453D] mt-1">
                  {simulation.within70PctTarget
                    ? 'Dentro del margen seguro (< 70%)'
                    : 'Supera el 70% objetivo — planificar optimización o ampliación'}
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC]">
                <p className="text-xs font-semibold text-[#765A51]">Primer cuello de botella</p>
                <p className="text-sm font-bold text-[#3A1B12] mt-1">
                  {simulation.firstBottleneck.label}
                </p>
                <p className="text-xs text-[#A43868] font-semibold mt-1">
                  {simulation.firstBottleneck.percentUsed}% usado ·{' '}
                  {simulation.firstBottleneck.used.toLocaleString('es-CO')} /{' '}
                  {simulation.firstBottleneck.limit.toLocaleString('es-CO')}
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC]">
                <p className="text-xs font-semibold text-[#765A51]">Horizonte proyectado</p>
                <p className="text-lg font-bold text-[#3A1B12] mt-1">
                  {simulation.monthsUntil70Pct === 0
                    ? 'Ya en >70%'
                    : simulation.monthsUntil70Pct !== null
                      ? `${simulation.monthsUntil70Pct} meses al 70%`
                      : 'Sin crecimiento'}
                </p>
                <p className="text-xs text-[#765A51] mt-0.5">
                  {simulation.monthsUntil100Pct === 0
                    ? 'Cuota superada (100%+)'
                    : simulation.monthsUntil100Pct !== null
                      ? `~${simulation.monthsUntil100Pct} meses al 100%`
                      : 'Margen amplio'}
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC]">
                <p className="text-xs font-semibold text-[#765A51]">
                  Costo ref. si migrara a Blaze
                </p>
                <p className="text-2xl font-bold text-[#3A1B12] mt-1">
                  USD ${simulation.estimatedBlazeMonthlyUsd.toFixed(2)}/mes
                </p>
                <p className="text-[11px] text-[#765A51] mt-0.5">
                  Estimación sobre excedente gratuito · {simulation.dailyActiveUsers.toLocaleString('es-CO')} DAU
                </p>
              </div>
            </div>

            {/* Resource Utilization Bars */}
            <div className="space-y-3 pt-2">
              <h4 className="font-bold text-sm text-[#3A1B12]">
                Consumo estimado por recurso ({simulation.profile.label})
              </h4>
              <div className="space-y-2.5">
                {simulation.utilization.map((item) => {
                  const barColor =
                    item.status === 'critical'
                      ? 'bg-[#B42318]'
                      : item.status === 'risk'
                        ? 'bg-[#DC6803]'
                        : item.status === 'warning'
                          ? 'bg-[#D97706]'
                          : item.status === 'tracking'
                            ? 'bg-[#C8437B]'
                            : 'bg-[#1E754B]';
                  return (
                    <div
                      key={item.key}
                      className="p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#3A1B12]">{item.label}</span>
                        <span className="tabular-nums font-bold text-[#3A1B12]">
                          {item.used.toLocaleString('es-CO')} / {item.limit.toLocaleString('es-CO')}{' '}
                          <span className="text-[#765A51] font-normal">({item.percentUsed}%)</span>
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#EFE2DB] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${barColor}`}
                          style={{ width: `${Math.min(100, Math.max(2, item.percentUsed))}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-[#765A51]">
                        {item.unit} · Margen restante: {item.remainingMargin.toLocaleString('es-CO')} ·{' '}
                        {item.remediation}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Risks & Recommendations */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div className="p-4 rounded-2xl bg-[#FFF7F3] border border-[#F1E3DC]">
                <h4 className="font-bold text-xs uppercase tracking-wider text-[#9A5B13] mb-2">
                  Riesgos previstos en este escenario
                </h4>
                {simulation.risks.length === 0 ? (
                  <p className="text-xs text-[#1E754B] font-medium">
                    Sin alertas de saturación en este escenario.
                  </p>
                ) : (
                  <ul className="space-y-1.5 text-xs text-[#5E453D]">
                    {simulation.risks.map((r) => (
                      <li key={r} className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="p-4 rounded-2xl bg-[#FFF7FA] border border-[#F5D3E2]">
                <h4 className="font-bold text-xs uppercase tracking-wider text-[#A43868] mb-2">
                  Recomendaciones operativas
                </h4>
                <ul className="space-y-1.5 text-xs text-[#5E453D]">
                  {simulation.recommendations.map((rec) => (
                    <li key={rec} className="flex items-start gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#C8437B] shrink-0 mt-0.5" />
                      <span>{rec}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          {/* Storage Projection Table */}
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-6">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h4 className="font-bold text-[#3A1B12] text-base">
                  Proyección de almacenamiento Firestore (1 GiB gratuito = 1.024 MiB)
                </h4>
                <p className="text-xs text-[#765A51]">
                  Incluye perfiles, cuentas, compras, movimientos, Besties, notificaciones e índices
                  (+55% overhead estimado).
                </p>
              </div>
              <MetricBadge kind="estimated" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-[#F1E3DC] text-[#765A51]">
                    <th className="py-2 pr-3 font-semibold">Clientas</th>
                    <th className="py-2 pr-3 font-semibold">Perfiles</th>
                    <th className="py-2 pr-3 font-semibold">Compras y saldo</th>
                    <th className="py-2 pr-3 font-semibold">Besties / ref.</th>
                    <th className="py-2 pr-3 font-semibold">Notif. / auditoría</th>
                    <th className="py-2 pr-3 font-semibold">Índices</th>
                    <th className="py-2 pr-3 font-semibold">Total MiB</th>
                    <th className="py-2 font-semibold">% de 1 GiB</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F8EFEA] text-[#3A1B12]">
                  {storageTable.map((row) => (
                    <tr key={row.members}>
                      <td className="py-2 pr-3 font-bold">{row.members.toLocaleString('es-CO')}</td>
                      <td className="py-2 pr-3">{row.profilesMiB} MiB</td>
                      <td className="py-2 pr-3">{row.ordersAndLedgerMiB} MiB</td>
                      <td className="py-2 pr-3">{row.bestiesAndReferralsMiB} MiB</td>
                      <td className="py-2 pr-3">{row.notificationsAndAuditMiB} MiB</td>
                      <td className="py-2 pr-3">{row.indexOverheadMiB} MiB</td>
                      <td className="py-2 pr-3 font-bold">{row.totalMiB} MiB</td>
                      <td className="py-2">
                        <span
                          className={`font-bold ${
                            row.percentOf1GiB >= 90
                              ? 'text-[#B42318]'
                              : row.percentOf1GiB >= 70
                                ? 'text-[#C26D13]'
                                : 'text-[#1E754B]'
                          }`}
                        >
                          {row.percentOf1GiB}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 4: COLA BESTIES E IDEMPOTENCIA DE FACTURAS                */}
      {/* ================================================================= */}
      {subTab === 'cola' && (
        <div className="space-y-5">
          {/* Quick Invoice Idempotency Lookup */}
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-6 space-y-4">
            <div>
              <h3 className="font-serif text-xl font-bold text-[#3A1B12]">
                Verificador de idempotencia de facturas
              </h3>
              <p className="text-xs text-[#765A51] mt-1">
                Si perdiste la conexión mientras acreditabas una compra, consulta aquí antes de
                repetirla. Cada factura usa un identificador único persistente para impedir puntos
                duplicados.
              </p>
            </div>
            <form onSubmit={handleCheckInvoice} className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={invoiceQuery}
                onChange={(e) => setInvoiceQuery(e.target.value)}
                placeholder="Ej: FAC-10452 o DUL-2026-089"
                aria-label="Número de factura a verificar"
                className="flex-1 rounded-xl border border-[#E5D3C9] bg-[#FFFBF8] px-4 py-2.5 text-sm text-[#3A1B12]"
              />
              <button
                type="submit"
                disabled={invoiceChecking || !invoiceQuery.trim()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#3A1B12] hover:bg-[#53291D] text-white text-sm font-semibold transition disabled:opacity-50"
              >
                <Search className="w-4 h-4" />
                {invoiceChecking ? 'Verificando…' : 'Verificar factura'}
              </button>
            </form>

            {invoiceResult && (
              <div
                className={`p-4 rounded-2xl border text-xs ${
                  invoiceResult.error
                    ? 'bg-[#FEE4E2] border-[#FECDCA] text-[#B42318]'
                    : invoiceResult.exists
                      ? 'bg-[#FEF5E7] border-[#F5D9A6] text-[#7D4A0B]'
                      : 'bg-[#E8F6EE] border-[#C6E8D5] text-[#1E754B]'
                }`}
              >
                {invoiceResult.error ? (
                  <p className="font-semibold">{invoiceResult.error}</p>
                ) : invoiceResult.exists && invoiceResult.order ? (
                  <div className="space-y-1">
                    <p className="font-bold">
                      Factura #{invoiceResult.displayInvoiceId} YA FUE PROCESADA — no la acredites
                      de nuevo.
                    </p>
                    <p>
                      Subtotal: {formatCop(invoiceResult.order.eligibleSubtotalCop, true)} · Puntos
                      ordinarios: +{invoiceResult.order.pointsCalculated} · Estado:{' '}
                      {invoiceResult.order.paymentStatus}
                    </p>
                  </div>
                ) : (
                  <p className="font-semibold">
                    Factura #{invoiceResult.displayInvoiceId} libre: aún no existe ningún registro
                    con este número.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Persistent Bestie Reward Jobs Queue */}
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-serif text-xl font-bold text-[#3A1B12]">
                  Cola persistente de recompensas Besties (&gt;35 Besties por compra)
                </h3>
                <p className="text-xs text-[#765A51] mt-1">
                  Las primeras 35 Besties se acreditan atómicamente en la transacción principal. Si
                  una compradora supera 35 Besties, el excedente queda guardado aquí para procesarse
                  por lotes de 20 con idempotencia estricta.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadBestieJobs()}
                disabled={jobsLoading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold border border-[#E5D3C9] text-[#3A1B12] hover:bg-[#FFF7F3]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${jobsLoading ? 'animate-spin' : ''}`} />
                Recargar cola
              </button>
            </div>

            {jobsFeedback && (
              <div
                className={`p-3.5 rounded-xl text-xs font-medium ${
                  jobsFeedback.type === 'ok'
                    ? 'bg-[#E8F6EE] text-[#1E754B] border border-[#C6E8D5]'
                    : 'bg-[#FEE4E2] text-[#B42318] border border-[#FECDCA]'
                }`}
              >
                {jobsFeedback.text}
              </div>
            )}

            {jobsLoading ? (
              <div className="py-8 text-center text-sm text-[#765A51]">
                Consultando lotes pendientes en Firestore…
              </div>
            ) : jobs.length === 0 ? (
              <div className="py-8 px-4 rounded-2xl bg-[#FFFBF8] border border-dashed border-[#E5D3C9] text-center">
                <CheckCircle2 className="w-8 h-8 text-[#1E754B] mx-auto mb-2" />
                <p className="text-sm font-semibold text-[#3A1B12]">
                  No hay lotes Besties pendientes ni en cola
                </p>
                <p className="text-xs text-[#765A51] mt-1">
                  Todas las compras recientes entraron dentro del límite atómico de 35 Besties o ya
                  fueron completadas.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {jobs.map((job) => {
                  const pct =
                    job.totalRecipients > 0
                      ? Math.round((job.processedCount / job.totalRecipients) * 100)
                      : 100;
                  const canResume = job.status === 'pending' || job.status === 'paused' || job.status === 'processing';
                  const busy = jobsActionId === job.id;
                  return (
                    <div
                      key={job.id}
                      className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-sm text-[#3A1B12]">
                            Factura #{job.externalOrderId} · {job.buyerDisplayName}
                          </p>
                          <p className="text-xs text-[#765A51] tabular-nums">
                            {job.processedCount} / {job.totalRecipients} Besties procesadas (
                            {job.processedPoints} / {job.totalPlannedPoints} pts)
                          </p>
                        </div>
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${
                            job.status === 'completed'
                              ? 'bg-[#E8F6EE] text-[#1E754B]'
                              : job.status === 'cancelled'
                                ? 'bg-[#FEE4E2] text-[#B42318]'
                                : 'bg-[#FEF5E7] text-[#9A5B13]'
                          }`}
                        >
                          {job.status}
                        </span>
                      </div>

                      <div className="w-full h-2 rounded-full bg-[#EFE2DB] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#C8437B] transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      {job.lastError && (
                        <p className="text-xs text-[#9A5B13] bg-[#FEF5E7] px-3 py-1.5 rounded-lg">
                          Última nota: {job.lastError}
                        </p>
                      )}

                      {canResume && (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleProcessJobChunk(job)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[#C8437B] text-white hover:bg-[#A43868] disabled:opacity-60"
                          >
                            <Play className="w-3.5 h-3.5" />
                            {busy ? 'Procesando…' : 'Procesar siguiente lote (20)'}
                          </button>
                          {job.status !== 'paused' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleJobStatusChange(job, 'paused')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border border-[#E5D3C9] text-[#5E453D] hover:bg-white disabled:opacity-60"
                            >
                              <Pause className="w-3.5 h-3.5" />
                              Pausar
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleJobStatusChange(job, 'cancelled')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border border-[#FECDCA] text-[#B42318] hover:bg-[#FEE4E2]/40 disabled:opacity-60"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Cancelar pendientes
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 5: RESPALDOS, DESPLIEGUE Y PLAN DE AMPLIACIÓN             */}
      {/* ================================================================= */}
      {subTab === 'plan' && (
        <div className="space-y-5">
          {/* Exports & Honest Backup Notice */}
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="font-serif text-xl font-bold text-[#3A1B12]">
                  Exportación de datos y política de respaldos
                </h3>
                <p className="text-xs text-[#765A51] mt-1">
                  Puedes descargar copias CSV/JSON desde Seguridad para control contable y
                  auditoría, pero ten presente la diferencia con backups gestionados.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenSecurityExports}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-semibold bg-[#3A1B12] text-white hover:bg-[#53291D] shrink-0"
              >
                Ir a exportaciones en Seguridad
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 rounded-2xl bg-[#FEF5E7] border border-[#F5D9A6] text-xs text-[#7D4A0B] space-y-1">
              <p className="font-bold">Aviso importante sobre respaldos:</p>
              <p>
                Una exportación CSV/JSON NO equivale a una copia de seguridad completa de la
                infraestructura (no respalda contraseñas de Firebase Auth, reglas ni snapshots
                point-in-time). Los respaldos automáticos gestionados de Firestore y Cloud Storage
                requieren plan Blaze y se habilitarán únicamente bajo tu autorización explícita.
              </p>
            </div>
          </div>

          {/* Pre-deploy & Rollback Checklist */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5 space-y-3">
              <h4 className="font-bold text-[#3A1B12] text-sm">
                Lista de verificación antes de desplegar
              </h4>
              <ul className="space-y-2 text-xs text-[#5E453D]">
                {[
                  'Compilación limpia (npm run build) y verificación TypeScript sin errores.',
                  'Pruebas unitarias aprobadas (npx tsx --test src/utils/*.test.ts).',
                  'Validación de reglas (npm run lint:rules) antes de publicar firestore.rules.',
                  'Verificar índices compuestos en firestore.indexes.json.',
                  'Mantener compatibilidad hacia atrás: nunca eliminar campos históricos de compras o puntos.',
                ].map((step) => (
                  <li key={step} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#1E754B] shrink-0 mt-0.5" />
                    <span>{step}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-5 space-y-3">
              <h4 className="font-bold text-[#3A1B12] text-sm">
                Recuperación ante incidentes y reversión
              </h4>
              <ul className="space-y-2 text-xs text-[#5E453D]">
                {[
                  'Configuración económica: restaurable en 1 clic desde el historial de versiones en Configuración.',
                  'Despliegue defectuoso: revertir commit o promoción anterior en el hosting sin tocar Firestore.',
                  'Pérdida de conexión al acreditar: consultar el Verificador de Facturas antes de reintentar.',
                  'Lotes Besties interrumpidos: reanudar desde la pestaña Cola Besties (idempotente).',
                  'Saturación de cuotas: activar Modo Capacidad Elevada o Emergencia desde esta sección.',
                ].map((step) => (
                  <li key={step} className="flex items-start gap-2">
                    <Shield className="w-4 h-4 text-[#C8437B] shrink-0 mt-0.5" />
                    <span>{step}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Hosting & Future Scaling Roadmap */}
          <div className="bg-white rounded-[24px] border border-[#F1E3DC] p-6 space-y-4">
            <h3 className="font-serif text-xl font-bold text-[#3A1B12]">
              Ruta de ampliación sin reconstruir Dulzara Rewards
            </h3>
            <p className="text-xs text-[#765A51]">
              Ningún servicio pagado se activa automáticamente. Cuando el consumo sostenido supere
              el 70% de las cuotas gratuitas, puedes escalar por etapas conservando el 100% de las
              cuentas, historial y código:
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-2">
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#E8F6EE] text-[#1E754B] font-semibold">
                  Etapa actual (Gratuita)
                </span>
                <p className="font-bold text-[#3A1B12]">AI Studio + Firestore Enterprise Free Pool</p>
                <p className="text-[#5E453D]">
                  Ideal hasta ~1.500–3.000 clientas activas moderadas (&lt;70% de 50k lecturas y 40k
                  escrituras/día). Sin costos mensuales.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-2">
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#FCECF3] text-[#A43868] font-semibold">
                  Etapa 2 (&gt;70% sostenido)
                </span>
                <p className="font-bold text-[#3A1B12]">Firebase Blaze + Hosting comercial</p>
                <p className="text-[#5E453D]">
                  Habilita IAM para Firebase Admin SDK, respaldos automáticos, Cloud Tasks y 50.000
                  MAU gratis en Auth. Separar frontend estático (Cloudflare Pages / Firebase Hosting)
                  y backend en Cloud Run. Nota: Vercel Hobby no permite uso comercial.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-2">
                <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#FEF5E7] text-[#9A5B13] font-semibold">
                  Control presupuestario
                </span>
                <p className="font-bold text-[#3A1B12]">Alertas ≠ tope duro de gasto</p>
                <p className="text-[#5E453D]">
                  Las alertas de presupuesto en Google Cloud solo notifican por correo; no detienen
                  la facturación automáticamente. Al pasar a Blaze, configurar alertas al 50/80/100%
                  y límites de instancia en Cloud Run.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
