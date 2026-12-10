import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Clock,
  HeartHandshake,
  History,
  Settings2,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import { AdminBestiesOverview } from '../../services/bestiesService';
import { saveProgramSettingsWithAudit } from '../../services/firestoreService';
import { ProgramSettings } from '../../types/loyalty';
import { simulateMultiBestiesEconomicCost } from '../../utils/bestiesEngine';
import { getBestiesRateSummary } from '../../utils/dynamicProgramCopy';
import { calculatePointsCopValue, formatCop, formatPointsWord } from '../../utils/loyaltyRules';

function formatShortDate(value: unknown): string {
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
  }).format(d);
}

export function AdminBestiesView({
  overview,
  loading,
  settings,
  actorUid,
  actorEmail,
  onOpenMember,
  onOpenGlobalSettings,
  onSettingsSaved,
  onRefresh,
}: {
  overview: AdminBestiesOverview | null;
  loading: boolean;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
  onOpenMember?: (uid: string) => void;
  onOpenGlobalSettings?: () => void;
  onSettingsSaved: () => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [innerTab, setInnerTab] = useState<'overview' | 'config'>('overview');

  // Multi-Besties Config Draft
  const [enabled, setEnabled] = useState(settings.bestiesRecurringEnabled !== false);
  const [copPerPoint, setCopPerPoint] = useState(String(settings.bestiesCopPerPoint ?? 2000));
  const [monthlyCapPerMember, setMonthlyCapPerMember] = useState(
    String(settings.bestiesMonthlyPointsCapPerMember ?? 0)
  );
  const [monthlyCapPerConn, setMonthlyCapPerConn] = useState(
    String(settings.bestiesMonthlyPointsCapPerConnection ?? 0)
  );
  const [maxConnections, setMaxConnections] = useState(
    String(settings.bestiesMaxActiveConnections ?? 0)
  );
  const [maxOrderPct, setMaxOrderPct] = useState(
    String(settings.bestiesMaxOrderRewardPercent ?? 6)
  );
  const [cooldownDays, setCooldownDays] = useState(
    String(settings.bestiesChangeCooldownDays ?? 30)
  );
  const [minOrderCop, setMinOrderCop] = useState(String(settings.bestiesMinOrderCop ?? 0));
  const [compatiblePromos, setCompatiblePromos] = useState(
    settings.bestiesCompatibleWithPromos !== false
  );
  const [monthlyBudgetCop, setMonthlyBudgetCop] = useState(
    String(settings.bestiesMonthlyBudgetCop ?? 500000)
  );
  const [eligibilityNote, setEligibilityNote] = useState(
    settings.bestiesEligibilityNote ??
      'Válido sobre el valor neto pagado en productos (sin domicilio ni puntos canjeados).'
  );
  const [simOrderCop, setSimOrderCop] = useState('80000');
  const [simBestiesCount, setSimBestiesCount] = useState('10');
  const [auditReason, setAuditReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const bestiesSummary = useMemo(() => getBestiesRateSummary(settings), [settings]);

  const draftSettingsPreview = useMemo<ProgramSettings>(
    () => ({
      ...settings,
      bestiesRecurringEnabled: enabled,
      bestiesCopPerPoint: Math.max(100, parseInt(copPerPoint, 10) || 2000),
      bestiesMonthlyPointsCap: Math.max(0, parseInt(monthlyCapPerMember, 10) || 0),
      bestiesMonthlyPointsCapPerMember: Math.max(0, parseInt(monthlyCapPerMember, 10) || 0),
      bestiesMonthlyPointsCapPerConnection: Math.max(0, parseInt(monthlyCapPerConn, 10) || 0),
      bestiesMaxActiveConnections: Math.max(0, parseInt(maxConnections, 10) || 0),
      bestiesMaxOrderRewardPercent: Math.max(0, Number(maxOrderPct) || 0),
      bestiesMinOrderCop: Math.max(0, parseInt(minOrderCop, 10) || 0),
      bestiesMonthlyBudgetCop: Math.max(0, parseInt(monthlyBudgetCop, 10) || 0),
    }),
    [
      settings,
      enabled,
      copPerPoint,
      monthlyCapPerMember,
      monthlyCapPerConn,
      maxConnections,
      maxOrderPct,
      minOrderCop,
      monthlyBudgetCop,
    ]
  );

  const simulation = useMemo(
    () =>
      simulateMultiBestiesEconomicCost(
        draftSettingsPreview,
        Math.max(1000, parseInt(simOrderCop, 10) || 80000),
        Math.max(1, parseInt(simBestiesCount, 10) || 1)
      ),
    [draftSettingsPreview, simOrderCop, simBestiesCount]
  );

  const handleSaveBestiesConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (auditReason.trim().length < 5) {
      setError('Ingresa un motivo breve del cambio para auditoría (mínimo 5 caracteres).');
      return;
    }

    setSaving(true);
    try {
      const capMember = Math.max(0, parseInt(monthlyCapPerMember, 10) || 0);
      await saveProgramSettingsWithAudit({
        settings: {
          ...settings,
          version: (settings.version || 1) + 1,
          bestiesRecurringEnabled: enabled,
          bestiesCopPerPoint: Math.max(100, parseInt(copPerPoint, 10) || 2000),
          bestiesMonthlyPointsCap: capMember,
          bestiesMonthlyPointsCapPerMember: capMember,
          bestiesMonthlyPointsCapPerConnection: Math.max(
            0,
            parseInt(monthlyCapPerConn, 10) || 0
          ),
          bestiesMaxActiveConnections: Math.min(
            500,
            Math.max(0, parseInt(maxConnections, 10) || 0)
          ),
          bestiesMaxOrderRewardPercent: Math.min(35, Math.max(0, Number(maxOrderPct) || 0)),
          bestiesChangeCooldownDays: Math.min(365, Math.max(0, parseInt(cooldownDays, 10) || 0)),
          bestiesMinOrderCop: Math.max(0, parseInt(minOrderCop, 10) || 0),
          bestiesCompatibleWithPromos: compatiblePromos,
          bestiesMonthlyBudgetCop: Math.max(0, parseInt(monthlyBudgetCop, 10) || 0),
          bestiesEligibilityNote: eligibilityNote.trim().slice(0, 240),
        },
        previousSettings: settings,
        actorUid,
        actorEmail,
        reason: auditReason,
      });
      setAuditReason('');
      setSuccess(
        'Configuración de Besties guardada y auditada. Los cambios aplican únicamente a futuras operaciones.'
      );
      await onSettingsSaved();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  const totalCostCop = calculatePointsCopValue(
    overview?.totalBestiePointsIssued ?? 0,
    settings.copValuePerPoint
  );
  const currentMonthCostCop = calculatePointsCopValue(
    overview?.currentMonthBestiePointsIssued ?? 0,
    settings.copValuePerPoint
  );
  const monthlyBudget = Math.max(1, settings.bestiesMonthlyBudgetCop ?? 500000);
  const budgetUsagePct = Math.min(100, Math.round((currentMonthCostCop / monthlyBudget) * 100));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
            Dulzara Besties · Múltiples conexiones
          </h1>
          <p className="text-sm text-[#765A51] mt-1">
            Regla vigente: <strong className="text-[#3A1B12]">{bestiesSummary.maxConnectionsLabel}</strong> ·{' '}
            {bestiesSummary.label} · {bestiesSummary.monthlyCapLabel}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setInnerTab('overview')}
            className={`px-4 py-2 rounded-full text-xs font-semibold cursor-pointer ${
              innerTab === 'overview'
                ? 'bg-[#C8437B] text-white'
                : 'bg-white border border-[#F1E3DC] text-[#765A51]'
            }`}
          >
            Conexiones y control
          </button>
          <button
            type="button"
            onClick={() => setInnerTab('config')}
            className={`px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              innerTab === 'config'
                ? 'bg-[#C8437B] text-white'
                : 'bg-white border border-[#F1E3DC] text-[#765A51]'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            Ajustes rápidos
          </button>
          {onOpenGlobalSettings && (
            <button
              type="button"
              onClick={onOpenGlobalSettings}
              className="px-4 py-2 rounded-full bg-[#FCE8F1] text-[#A43868] text-xs font-semibold cursor-pointer"
            >
              Centro global →
            </button>
          )}
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5">
          <div className="flex items-center justify-between text-[#A43868] mb-2">
            <span className="text-xs font-bold">Conexiones activas</span>
            <HeartHandshake className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="font-display text-3xl font-bold text-[#3A1B12]">
            {overview?.activeConnections.length ?? 0}
          </p>
          <p className="text-xs text-[#765A51] mt-1">
            Pendientes: {overview?.pendingRequests.length ?? 0} · Históricas:{' '}
            {overview?.historicalConnections.length ?? 0}
          </p>
        </div>

        <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5">
          <div className="flex items-center justify-between text-[#A43868] mb-2">
            <span className="text-xs font-bold">Puntos Bestie emitidos</span>
            <Users className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-[#C8437B]">
            {overview?.totalBestiePointsIssued ?? 0} puntos
          </p>
          <p className="text-xs text-[#765A51] mt-1">
            Costo nominal: {formatCop(totalCostCop, true)}
          </p>
        </div>

        <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5">
          <div className="flex items-center justify-between text-[#A43868] mb-2">
            <span className="text-xs font-bold">Pedidos vinculados</span>
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="font-display text-3xl font-bold text-[#1E754B]">
            {overview?.totalBestieLinkedOrders ?? 0}
          </p>
          <p className="text-xs text-[#765A51] mt-1">
            Este mes: {overview?.currentMonthBestiePointsIssued ?? 0} puntos Bestie
          </p>
        </div>

        <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5">
          <div className="flex items-center justify-between text-[#A43868] mb-2">
            <span className="text-xs font-bold">Presupuesto mensual</span>
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-[#3A1B12]">
            {formatCop(currentMonthCostCop)}
          </p>
          <p className="text-xs text-[#765A51] mt-1">
            {budgetUsagePct}% de {formatCop(monthlyBudget, true)}
          </p>
        </div>
      </div>

      {/* ==================== TAB A: CONNECTIONS & CONTROL ==================== */}
      {innerTab === 'overview' && (
        <div className="space-y-5">
          {/* Soft Anti-Fraud Signals (Never Auto-Penalizes Legitimate Shared Wi-Fi/Home) */}
          {overview && overview.suspiciousSignals.length > 0 && (
            <div className="bg-[#FFF8EE] border border-[#F5D9B5] rounded-[22px] p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-[#9E5A14]">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <h2 className="text-sm font-bold">
                  Patrones para revisión manual ({overview.suspiciousSignals.length})
                </h2>
              </div>
              <p className="text-xs text-[#765A51]">
                Estas alertas son informativas para revisión humana y nunca penalizan automáticamente a clientas legítimas que compartan vivienda o red Wi-Fi.
              </p>
              <ul className="space-y-1.5 text-xs text-[#3A1B12]">
                {overview.suspiciousSignals.map((sig, i) => (
                  <li key={`${sig.code}_${i}`} className="bg-white/85 rounded-xl px-3.5 py-2">
                    {sig.description}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Active Connections */}
          <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-[#3A1B12]">
                Conexiones Besties activas ({overview?.activeConnections.length ?? 0})
              </h2>
              <button
                type="button"
                onClick={() => void onRefresh()}
                className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
              >
                Actualizar
              </button>
            </div>
            {loading && !overview ? (
              <p className="p-8 text-center text-sm text-[#765A51]">Cargando conexiones...</p>
            ) : !overview || overview.activeConnections.length === 0 ? (
              <p className="p-8 text-center text-sm text-[#765A51]">
                Aún no hay conexiones Besties activas. Cuando dos clientas acepten vincularse aparecerán aquí.
              </p>
            ) : (
              <div className="divide-y divide-[#F1E3DC]">
                {overview.activeConnections.map((conn) => (
                  <div
                    key={conn.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs tabular-nums"
                  >
                    <div>
                      <p className="text-sm font-bold text-[#3A1B12]">
                        {onOpenMember ? (
                          <button
                            type="button"
                            onClick={() => onOpenMember(conn.memberAId)}
                            className="hover:text-[#C8437B] hover:underline cursor-pointer"
                          >
                            {conn.memberAName}
                          </button>
                        ) : (
                          conn.memberAName
                        )}{' '}
                        <span className="text-[#C8437B]">↔</span>{' '}
                        {onOpenMember ? (
                          <button
                            type="button"
                            onClick={() => onOpenMember(conn.memberBId)}
                            className="hover:text-[#C8437B] hover:underline cursor-pointer"
                          >
                            {conn.memberBName}
                          </button>
                        ) : (
                          conn.memberBName
                        )}
                      </p>
                      <p className="text-[#765A51] mt-0.5">
                        Conectadas desde {formatShortDate(conn.connectedAt)} ·{' '}
                        {conn.totalOrdersLinked} compras vinculadas
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-3 py-1 rounded-full bg-[#FCE8F1] text-[#A43868] font-semibold">
                        {conn.memberAName}: +{conn.totalPointsEarnedByA} puntos
                      </span>
                      <span className="px-3 py-1 rounded-full bg-[#E6F7EE] text-[#1E754B] font-semibold">
                        {conn.memberBName}: +{conn.totalPointsEarnedByB} puntos
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Pending Requests & Historical Unlinks Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-[#3A1B12]">
                  Solicitudes pendientes ({overview?.pendingRequests.length ?? 0})
                </h2>
              </div>
              {!overview || overview.pendingRequests.length === 0 ? (
                <p className="p-6 text-center text-xs text-[#765A51]">
                  Sin solicitudes pendientes por aceptar.
                </p>
              ) : (
                <div className="divide-y divide-[#F1E3DC]">
                  {overview.pendingRequests.map((req) => (
                    <div key={req.id} className="px-5 py-3.5 text-xs">
                      <p className="font-bold text-[#3A1B12]">
                        {req.fromName} ({req.fromCode}) → {req.toName} ({req.toCode})
                      </p>
                      <p className="text-[#765A51] mt-0.5">
                        Enviada el {formatShortDate(req.createdAt)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center gap-2">
                <History className="w-4 h-4 text-[#765A51]" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-[#3A1B12]">
                  Historial de desvinculaciones ({overview?.historicalConnections.length ?? 0})
                </h2>
              </div>
              {!overview || overview.historicalConnections.length === 0 ? (
                <p className="p-6 text-center text-xs text-[#765A51]">
                  Sin conexiones finalizadas todavía.
                </p>
              ) : (
                <div className="divide-y divide-[#F1E3DC]">
                  {overview.historicalConnections.map((conn) => (
                    <div key={conn.id} className="px-5 py-3.5 text-xs">
                      <p className="font-bold text-[#3A1B12]">
                        {conn.memberAName} ↔ {conn.memberBName}
                      </p>
                      <p className="text-[#765A51] mt-0.5">
                        Desvinculada el {formatShortDate(conn.unlinkedAt)} · Puntos acumulados:{' '}
                        {(conn.totalPointsEarnedByA || 0) + (conn.totalPointsEarnedByB || 0)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB B: CONFIGURACIÓN DE BESTIES + COST SIMULATOR ==================== */}
      {innerTab === 'config' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveBestiesConfig}
            className="lg:col-span-7 bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5"
          >
            <div>
              <h2 className="font-display text-xl font-semibold text-[#3A1B12]">
                Configuración de Besties
              </h2>
              <p className="text-xs text-[#765A51] mt-1">
                Todos los cambios aplican exclusivamente a futuras compras y solicitudes (no son retroactivos).
              </p>
            </div>

            <label className="flex items-center justify-between gap-4 p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] cursor-pointer">
              <div>
                <p className="text-sm font-bold text-[#3A1B12]">
                  Activar programa recurrente Besties 2.0
                </p>
                <p className="text-xs text-[#765A51]">
                  Permite vincular Besties y acreditar puntos compartidos automáticamente.
                </p>
              </div>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-5 h-5 accent-[#C8437B]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A1B12]">
                  COP elegibles por cada 1 punto Bestie
                </span>
                <input
                  type="number"
                  min={100}
                  max={1000000}
                  step={100}
                  value={copPerPoint}
                  onChange={(e) => setCopPerPoint(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A1B12]">
                  Máximo de Besties activas (0 = ilimitadas)
                </span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={maxConnections}
                  onChange={(e) => setMaxConnections(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A1B12]">
                  Tope presupuesto Bestie por compra (%)
                </span>
                <input
                  type="number"
                  min={0}
                  max={35}
                  step={0.5}
                  value={maxOrderPct}
                  onChange={(e) => setMaxOrderPct(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12]"
                />
                <span className="block text-[11px] text-[#765A51]">
                  Se distribuye proporcionalmente si la compradora tiene varias Besties.
                </span>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A1B12]">
                  Tope mensual por cada vinculación (0 = ilimitado)
                </span>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={monthlyCapPerConn}
                  onChange={(e) => setMonthlyCapPerConn(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A1B12]">
                  Tope mensual global por clienta (0 = ilimitado)
                </span>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={monthlyCapPerMember}
                  onChange={(e) => setMonthlyCapPerMember(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12]"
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
                  value={cooldownDays}
                  onChange={(e) => setCooldownDays(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A1B12]">
                  Monto mínimo de compra elegible (COP)
                </span>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={minOrderCop}
                  onChange={(e) => setMinOrderCop(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-[#3A1B12]">
                  Presupuesto mensual referencial (COP)
                </span>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={monthlyBudgetCop}
                  onChange={(e) => setMonthlyBudgetCop(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12]"
                />
              </label>
            </div>

            <label className="flex items-center gap-2.5 text-xs font-semibold text-[#3A1B12] cursor-pointer">
              <input
                type="checkbox"
                checked={compatiblePromos}
                onChange={(e) => setCompatiblePromos(e.target.checked)}
                className="w-4 h-4 accent-[#C8437B]"
              />
              Compatible con compras promocionales (sobre importe neto elegible)
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                Nota de elegibilidad visible para el equipo
              </span>
              <input
                type="text"
                maxLength={240}
                value={eligibilityNote}
                onChange={(e) => setEligibilityNote(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs text-[#3A1B12]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-[#3A1B12]">
                Motivo del cambio (obligatorio para auditoría)
              </span>
              <input
                type="text"
                required
                value={auditReason}
                onChange={(e) => setAuditReason(e.target.value)}
                placeholder="Ej. Activación de Besties ilimitadas con tope por compra del 6%"
                className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
              />
            </label>

            {error && (
              <div role="alert" className="p-3.5 rounded-2xl bg-[#FFF0E4] text-xs font-semibold text-[#8A2E14]">
                {error}
              </div>
            )}
            {success && (
              <div className="p-3.5 rounded-2xl dulzara-mint-card text-xs font-semibold text-[#1E754B]">
                {success}
              </div>
            )}

            <button
              type="submit"
              disabled={saving}
              className="dulzara-btn-berry w-full min-h-[48px] px-6 py-2.5 rounded-full text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Guardando configuración...' : 'Guardar configuración de Besties'}
            </button>
          </form>

          {/* Live Multi-Besties Economic Cost Simulator */}
          <aside className="lg:col-span-5 dulzara-points-card rounded-[24px] p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#A43868]">
              <Calculator className="w-4 h-4" aria-hidden="true" />
              <h3 className="text-xs font-bold uppercase tracking-[0.12em]">
                Simulador multi-Besties
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#3A1B12]">Compra (COP)</span>
                <input
                  type="number"
                  min={1000}
                  step={5000}
                  value={simOrderCop}
                  onChange={(e) => setSimOrderCop(e.target.value)}
                  className="w-full px-3 py-2 rounded-2xl border border-[#ECDBD2] bg-white text-sm font-bold tabular-nums text-[#3A1B12]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-[#3A1B12]">Besties activas</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={simBestiesCount}
                  onChange={(e) => setSimBestiesCount(e.target.value)}
                  className="w-full px-3 py-2 rounded-2xl border border-[#ECDBD2] bg-white text-sm font-bold tabular-nums text-[#3A1B12]"
                />
              </label>
            </div>

            <div className="bg-white/92 rounded-2xl p-4 space-y-2 text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-[#765A51]">Compradora</span>
                <strong className="text-[#3A1B12]">
                  {simulation.buyerPoints} {formatPointsWord(simulation.buyerPoints)} (
                  {formatCop(simulation.buyerCostCop)})
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#765A51]">
                  Total {simulation.bestiesCount}{' '}
                  {simulation.bestiesCount === 1 ? 'Bestie' : 'Besties'}
                </span>
                <strong className="text-[#C8437B]">
                  {simulation.totalBestiePointsAwarded}{' '}
                  {formatPointsWord(simulation.totalBestiePointsAwarded)} (
                  {formatCop(simulation.totalBestieCostCop)})
                </strong>
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#765A51]">
                <span>Promedio por Bestie</span>
                <span>
                  {simulation.effectivePointsPerBestieAvg} puntos
                  {simulation.proportionalCapTriggered ? ' (tope proporcional)' : ''}
                </span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#F1E3DC]">
                <span className="font-bold text-[#3A1B12]">Costo combinado</span>
                <strong className="text-sm text-[#1E754B]">
                  {formatCop(simulation.totalLoyaltyCostCop)} ({simulation.totalLoyaltyPercentOfSale}%)
                </strong>
              </div>
              {simulation.marginWarning && (
                <p className="pt-2 border-t border-[#F1E3DC] text-[11px] font-semibold text-[#9E5A14]">
                  {simulation.marginWarning}
                </p>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
