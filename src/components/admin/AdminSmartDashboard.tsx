import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Coins,
  Gift,
  HeartHandshake,
  MessageCircle,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  AdminMemberBundle,
  AnalyticsDailyRecord,
  AuditLog,
  ProgramSettings,
  RedemptionRecord,
  ReferralRecord,
} from '../../types/loyalty';
import { formatCop } from '../../utils/loyaltyRules';
import {
  AdminOperationalTask,
  matchSmartCrmGroup,
} from '../../utils/securityGuard';

export type QuickActionId =
  | 'acreditar'
  | 'buscar'
  | 'ajustar'
  | 'canjes'
  | 'referidos'
  | 'besties'
  | 'crm'
  | 'tareas';

const QUICK_ORDER_KEY = 'dulzara_admin_quick_actions_order_v1';
const DEFAULT_QUICK_ORDER: QuickActionId[] = [
  'acreditar',
  'buscar',
  'ajustar',
  'canjes',
  'referidos',
  'besties',
  'crm',
  'tareas',
];

function getTodayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export function AdminSmartDashboard({
  members,
  dailyAnalytics,
  redemptions,
  referrals,
  tasks,
  recentAudits,
  settings,
  loading,
  canCredit,
  canAdjust,
  onNavigate,
  onOpenSearch,
  onOpenQuickAdjust,
  onOpenMember,
  onOpenCrmWithGroup,
}: {
  members: AdminMemberBundle[];
  dailyAnalytics: AnalyticsDailyRecord[];
  redemptions: RedemptionRecord[];
  referrals: ReferralRecord[];
  tasks: AdminOperationalTask[];
  recentAudits: AuditLog[];
  settings: ProgramSettings;
  loading: boolean;
  canCredit: boolean;
  canAdjust: boolean;
  onNavigate: (module: string) => void;
  onOpenSearch: () => void;
  onOpenQuickAdjust: () => void;
  onOpenMember: (uid: string) => void;
  onOpenCrmWithGroup: (group: string) => void;
}) {
  const [customizing, setCustomizing] = useState(false);
  const [quickOrder, setQuickOrder] = useState<QuickActionId[]>(() => {
    try {
      const saved = localStorage.getItem(QUICK_ORDER_KEY);
      const parsed = saved ? JSON.parse(saved) : null;
      if (Array.isArray(parsed) && parsed.length === DEFAULT_QUICK_ORDER.length) {
        return parsed as QuickActionId[];
      }
    } catch {
      // ignore
    }
    return DEFAULT_QUICK_ORDER;
  });

  const moveQuickAction = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= quickOrder.length) return;
    const next = [...quickOrder];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setQuickOrder(next);
    try {
      localStorage.setItem(QUICK_ORDER_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const todayKey = getTodayKey();
  const todayStats = useMemo(
    () => dailyAnalytics.find((d) => d.dateKey === todayKey) || null,
    [dailyAnalytics, todayKey]
  );

  const pendingRedemptionsCount = useMemo(
    () => redemptions.filter((r) => r.status === 'reserved').length,
    [redemptions]
  );
  const pendingReferralsCount = useMemo(
    () =>
      referrals.filter(
        (r) => r.status === 'pending_first_order' || r.status === 'pending_validation'
      ).length,
    [referrals]
  );
  const readyToRedeemCount = useMemo(
    () => members.filter((m) => matchSmartCrmGroup(m, 'canje_listo', settings)).length,
    [members, settings]
  );
  const repurchaseReadyCount = useMemo(
    () => members.filter((m) => matchSmartCrmGroup(m, 'sin_segunda_compra', settings)).length,
    [members, settings]
  );
  const highPriorityTasks = useMemo(
    () => tasks.filter((t) => t.priority === 'high'),
    [tasks]
  );

  const quickDefs: Record<
    QuickActionId,
    { label: string; hint: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean }
  > = {
    acreditar: {
      label: 'Acreditar compra',
      hint: 'Registrar factura y puntos',
      icon: <Coins className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />,
      onClick: () => onNavigate('acreditar'),
      disabled: !canCredit,
    },
    buscar: {
      label: 'Buscar clienta',
      hint: 'Atajo Ctrl + K',
      icon: <Search className="w-4 h-4 text-[#3A1B12]" aria-hidden="true" />,
      onClick: onOpenSearch,
    },
    ajustar: {
      label: 'Ajustar puntos',
      hint: 'Editor rápido auditado',
      icon: <SlidersHorizontal className="w-4 h-4 text-[#A43868]" aria-hidden="true" />,
      onClick: onOpenQuickAdjust,
      disabled: !canAdjust,
    },
    canjes: {
      label: 'Validar canje',
      hint: `${pendingRedemptionsCount} pendientes`,
      icon: <Gift className="w-4 h-4 text-[#1E754B]" aria-hidden="true" />,
      onClick: () => onNavigate('canjes'),
    },
    referidos: {
      label: 'Referidos',
      hint: `${pendingReferralsCount} en seguimiento`,
      icon: <UserPlus className="w-4 h-4 text-[#C05D39]" aria-hidden="true" />,
      onClick: () => onNavigate('referidos'),
    },
    besties: {
      label: 'Dulzara Besties',
      hint: 'Vínculos y tope mensual',
      icon: <HeartHandshake className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />,
      onClick: () => onNavigate('besties'),
    },
    crm: {
      label: 'Contactar clientas',
      hint: 'Centro de recompra',
      icon: <MessageCircle className="w-4 h-4 text-[#1E754B]" aria-hidden="true" />,
      onClick: () => onNavigate('campanas'),
    },
    tareas: {
      label: 'Pendientes',
      hint: `${tasks.length} tareas activas`,
      icon: <Bell className="w-4 h-4 text-[#9E6B18]" aria-hidden="true" />,
      onClick: () => onNavigate('tareas'),
    },
  };

  if (loading && members.length === 0) {
    return (
      <div className="space-y-6 animate-pulse" aria-label="Cargando resumen administrativo">
        <div className="h-9 w-64 bg-[#F3E5DE] rounded-xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-white border border-[#F1E3DC] rounded-2xl" />
          ))}
        </div>
        <div className="h-56 bg-white border border-[#F1E3DC] rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-7">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
            Inicio operativo
          </h1>
          <p className="text-sm text-[#765A51] mt-1">
            Acciones diarias, indicadores interactivos y seguimiento comercial en tiempo real.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenSearch}
            className="px-4 py-2.5 rounded-xl bg-white border border-[#ECDBD2] text-xs font-semibold text-[#3A1B12] hover:border-[#C8437B] inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-[#A43868]" aria-hidden="true" />
            Buscar todo
            <span className="hidden sm:inline text-[11px] font-mono text-[#8E6F64]">Ctrl+K</span>
          </button>
          {canCredit && (
            <button
              type="button"
              onClick={() => onNavigate('acreditar')}
              className="dulzara-btn-berry px-5 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Coins className="w-4 h-4" aria-hidden="true" />
              Acreditar compra
            </button>
          )}
        </div>
      </div>

      {/* Interactive Daily Indicators (Zero invented data; every card opens its filtered view) */}
      <section aria-label="Indicadores diarios interactivos">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <button
            type="button"
            onClick={() => onNavigate('compras')}
            className="text-left bg-white border border-[#F1E3DC] hover:border-[#C8437B] rounded-2xl p-4 transition-colors cursor-pointer"
          >
            <p className="text-xs font-medium text-[#765A51]">Compras hoy</p>
            <p className="font-display text-2xl font-semibold text-[#3A1B12] mt-1 tabular-nums">
              {todayStats?.ordersCount ?? 0}
            </p>
            <p className="text-xs text-[#765A51] mt-1 tabular-nums">
              {formatCop(todayStats?.grossSalesCop ?? 0, true)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('estadisticas')}
            className="text-left bg-white border border-[#F1E3DC] hover:border-[#C8437B] rounded-2xl p-4 transition-colors cursor-pointer"
          >
            <p className="text-xs font-medium text-[#765A51]">Puntos acreditados hoy</p>
            <p className="font-display text-2xl font-semibold text-[#C8437B] mt-1 tabular-nums">
              +{todayStats?.pointsIssued ?? 0}
            </p>
            <p className="text-xs text-[#765A51] mt-1 tabular-nums">
              Besties hoy: +{todayStats?.bestiePointsIssued ?? 0} puntos
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('canjes')}
            className="text-left bg-white border border-[#F1E3DC] hover:border-[#C8437B] rounded-2xl p-4 transition-colors cursor-pointer"
          >
            <p className="text-xs font-medium text-[#765A51]">Canjes pendientes</p>
            <p className="font-display text-2xl font-semibold text-[#3A1B12] mt-1 tabular-nums">
              {pendingRedemptionsCount}
            </p>
            <p className="text-xs text-[#1E754B] mt-1">
              {readyToRedeemCount} clientas con puntos listos
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('tareas')}
            className="text-left bg-white border border-[#F1E3DC] hover:border-[#C8437B] rounded-2xl p-4 transition-colors cursor-pointer"
          >
            <p className="text-xs font-medium text-[#765A51]">Alertas y tareas</p>
            <p className="font-display text-2xl font-semibold text-[#3A1B12] mt-1 tabular-nums">
              {tasks.length}
            </p>
            <p className="text-xs text-[#9E6B18] mt-1">
              {highPriorityTasks.length} prioridad alta · {pendingReferralsCount} referidos
            </p>
          </button>
        </div>

        {/* Secondary Interactive Operational Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
          <button
            type="button"
            onClick={() => onOpenCrmWithGroup('sin_segunda_compra')}
            className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#FFF7F3] border border-[#F1E3DC] hover:border-[#C8437B] text-left cursor-pointer"
          >
            <div>
              <p className="text-xs font-semibold text-[#3A1B12]">Próximas a 2ª compra</p>
              <p className="text-xs text-[#765A51]">Clientas con 1 compra registrada</p>
            </div>
            <span className="font-display text-lg font-semibold text-[#A43868] tabular-nums">
              {repurchaseReadyCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenCrmWithGroup('canje_listo')}
            className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#FFF7F3] border border-[#F1E3DC] hover:border-[#C8437B] text-left cursor-pointer"
          >
            <div>
              <p className="text-xs font-semibold text-[#3A1B12]">Recompensas sin usar</p>
              <p className="text-xs text-[#765A51]">Superan {settings.minRedeemPoints} puntos</p>
            </div>
            <span className="font-display text-lg font-semibold text-[#1E754B] tabular-nums">
              {readyToRedeemCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('seguridad')}
            className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#FFF7F3] border border-[#F1E3DC] hover:border-[#C8437B] text-left cursor-pointer"
          >
            <div>
              <p className="text-xs font-semibold text-[#3A1B12]">Estado de seguridad</p>
              <p className="text-xs text-[#765A51]">
                {settings.maintenanceMode ? 'Modo mantenimiento activo' : 'Operación protegida'}
              </p>
            </div>
            <ShieldCheck className="w-5 h-5 text-[#1E754B]" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Customizable Quick Actions */}
      <section className="space-y-3" aria-label="Accesos rápidos">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[#3A1B12]">Accesos rápidos</h2>
          <button
            type="button"
            onClick={() => setCustomizing((prev) => !prev)}
            className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
          >
            {customizing ? 'Listo' : 'Personalizar orden'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {quickOrder.map((id, idx) => {
            const item = quickDefs[id];
            return (
              <div
                key={id}
                className="bg-white border border-[#F1E3DC] rounded-2xl p-3.5 flex flex-col justify-between gap-2"
              >
                <button
                  type="button"
                  disabled={item.disabled}
                  onClick={item.onClick}
                  className="text-left space-y-1.5 disabled:opacity-45 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    {item.icon}
                    <span className="text-sm font-semibold text-[#3A1B12]">{item.label}</span>
                  </div>
                  <p className="text-xs text-[#765A51]">{item.hint}</p>
                </button>

                {customizing && (
                  <div className="flex items-center justify-end gap-1 pt-2 border-t border-[#F5E9E2]">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveQuickAction(idx, -1)}
                      aria-label={`Mover ${item.label} antes`}
                      className="p-1 rounded-md border border-[#ECDBD2] text-[#765A51] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === quickOrder.length - 1}
                      onClick={() => moveQuickAction(idx, 1)}
                      aria-label={`Mover ${item.label} después`}
                      className="p-1 rounded-md border border-[#ECDBD2] text-[#765A51] disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Two-Column Split: Priority Tasks + Recent Members / Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Pending Tasks Preview */}
        <section className="lg:col-span-6 bg-white border border-[#F1E3DC] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#3A1B12]">Operaciones pendientes</h2>
            <button
              type="button"
              onClick={() => onNavigate('tareas')}
              className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
            >
              Ver todas ({tasks.length})
            </button>
          </div>

          {tasks.length === 0 ? (
            <p className="text-sm text-[#765A51] py-4">
              Todo está al día. No tienes canjes urgentes ni alertas pendientes.
            </p>
          ) : (
            <div className="divide-y divide-[#F5E9E2]">
              {tasks.slice(0, 5).map((t) => (
                <div key={t.taskKey} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#3A1B12] truncate">{t.title}</p>
                    <p className="text-xs text-[#765A51] mt-0.5">{t.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (t.targetModule === 'clientas' && t.targetId) {
                        onOpenMember(t.targetId);
                      } else {
                        onNavigate(t.targetModule);
                      }
                    }}
                    className="text-xs font-semibold text-[#A43868] hover:underline shrink-0 cursor-pointer"
                  >
                    {t.actionLabel}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Recent Members & Activity Timeline */}
        <section className="lg:col-span-6 bg-white border border-[#F1E3DC] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#3A1B12]">Actividad reciente</h2>
            <button
              type="button"
              onClick={() => onNavigate('clientas')}
              className="text-xs font-semibold text-[#A43868] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              Directorio
            </button>
          </div>

          {recentAudits.length > 0 ? (
            <div className="divide-y divide-[#F5E9E2]">
              {recentAudits.slice(0, 5).map((log) => (
                <div key={log.id} className="py-2.5 text-xs">
                  <p className="font-semibold text-[#3A1B12]">{log.summary}</p>
                  <p className="text-[#765A51] mt-0.5">
                    {log.actorEmail} · Motivo: {log.reason}
                  </p>
                </div>
              ))}
            </div>
          ) : members.length > 0 ? (
            <div className="divide-y divide-[#F5E9E2]">
              {members.slice(0, 5).map((m) => (
                <button
                  key={m.profile.uid}
                  type="button"
                  onClick={() => onOpenMember(m.profile.uid)}
                  className="w-full py-2.5 flex items-center justify-between text-left hover:bg-[#FFFBF8] cursor-pointer"
                >
                  <div>
                    <p className="text-sm font-semibold text-[#3A1B12]">{m.profile.displayName}</p>
                    <p className="text-xs text-[#765A51] tabular-nums">
                      {m.profile.memberCode} · {m.account.ordersCount ?? 0} compras
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-[#C8437B] tabular-nums">
                    {m.account.availablePoints} puntos
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[#765A51] py-4">
              Aún no hay actividad registrada. Comienza acreditando la primera compra.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
