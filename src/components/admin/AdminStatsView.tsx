import { BarChart3, Coins, HeartHandshake, ShoppingBag, TrendingUp, Users } from 'lucide-react';
import {
  AdminMemberBundle,
  AnalyticsDailyRecord,
  ProgramSettings,
} from '../../types/loyalty';
import { AdminCountsSummary } from '../../services/firestoreService';
import { AdminBestiesOverview } from '../../services/bestiesService';
import { calculatePointsCopValue, formatCop } from '../../utils/loyaltyRules';

export function AdminStatsView({
  counts,
  members,
  dailyRecords,
  bestiesOverview,
  settings,
}: {
  counts: AdminCountsSummary | null;
  members: AdminMemberBundle[];
  dailyRecords: AnalyticsDailyRecord[];
  bestiesOverview?: AdminBestiesOverview | null;
  settings: ProgramSettings;
}) {
  const totalSalesCop = members.reduce(
    (sum, m) => sum + (m.account.totalSpendCop ?? m.account.qualifyingSpend12mCop ?? 0),
    0
  );
  const totalOrdersCount = members.reduce(
    (sum, m) => sum + (m.account.ordersCount ?? 0),
    0
  );
  const avgTicketCop =
    totalOrdersCount > 0 ? Math.floor(totalSalesCop / totalOrdersCount) : 0;
  const totalPointsIssued = members.reduce(
    (sum, m) => sum + m.account.lifetimePointsEarned,
    0
  );
  const totalPointsAvailable = members.reduce(
    (sum, m) => sum + m.account.availablePoints,
    0
  );
  const totalPointsRedeemed = members.reduce(
    (sum, m) => sum + m.account.lifetimePointsRedeemed,
    0
  );
  const totalReferralsCompleted = members.reduce(
    (sum, m) => sum + m.account.referralsCompletedCount,
    0
  );

  // Differentiated points breakdown (Ordinary vs Initial Referral vs Recurring Besties 2.0)
  const bestieRecurringPoints =
    bestiesOverview?.totalBestiePointsIssued ??
    members.reduce(
      (sum, m) => sum + (m.bestieProfile?.lifetimeBestiePointsEarned ?? 0),
      0
    );
  const initialReferralPointsEst =
    totalReferralsCompleted * settings.referralReferrerPoints;
  const ordinaryPointsEst = Math.max(
    0,
    totalPointsIssued - bestieRecurringPoints - initialReferralPointsEst
  );

  const bestieNominalCostCop = calculatePointsCopValue(
    bestieRecurringPoints,
    settings.copValuePerPoint
  );
  const totalIncentivesNominalCostCop = calculatePointsCopValue(
    totalPointsIssued,
    settings.copValuePerPoint
  );
  const totalRedeemedCostCop = calculatePointsCopValue(
    totalPointsRedeemed,
    settings.copValuePerPoint
  );
  const netContributionAfterIncentivesCop = Math.max(
    0,
    totalSalesCop - totalIncentivesNominalCostCop
  );

  const sweetCount = members.filter((m) => m.account.tierId === 'sweet').length;
  const glowCount = members.filter((m) => m.account.tierId === 'glow').length;
  const vipCount = members.filter((m) => m.account.tierId === 'vip').length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
          Estadísticas comerciales
        </h1>
        <p className="text-sm text-[#765A51] mt-1">
          Indicadores consolidados de ventas elegibles, diferenciación de puntos (ordinarios, referido inicial y Besties 2.0) y contribución neta tras incentivos.
        </p>
      </div>

      {/* Primary Commercial KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5">
          <div className="flex items-center justify-between text-[#A43868] mb-2">
            <span className="text-xs font-bold">Clientas registradas</span>
            <Users className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="font-display text-3xl font-bold text-[#3A1B12]">
            {counts?.totalMembers ?? members.length}
          </p>
          <p className="text-xs text-[#765A51] mt-1">
            Sweet: {sweetCount} · Glow: {glowCount} · VIP: {vipCount}
          </p>
        </div>

        <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5">
          <div className="flex items-center justify-between text-[#A43868] mb-2">
            <span className="text-xs font-bold">Ventas elegibles</span>
            <ShoppingBag className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-[#3A1B12]">
            {formatCop(totalSalesCop)}
          </p>
          <p className="text-xs text-[#765A51] mt-1">
            {counts?.totalOrders ?? totalOrdersCount} compras · Ticket prom.{' '}
            {formatCop(avgTicketCop)}
          </p>
        </div>

        <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5">
          <div className="flex items-center justify-between text-[#A43868] mb-2">
            <span className="text-xs font-bold">Contribución neta</span>
            <TrendingUp className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-[#1E754B]">
            {formatCop(netContributionAfterIncentivesCop)}
          </p>
          <p className="text-xs text-[#765A51] mt-1">
            Tras incentivos ({formatCop(totalIncentivesNominalCostCop, true)})
          </p>
        </div>

        <div className="bg-white border border-[#F1E3DC] rounded-[22px] p-5">
          <div className="flex items-center justify-between text-[#A43868] mb-2">
            <span className="text-xs font-bold">Canjes y pasivo</span>
            <Coins className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="font-display text-2xl font-bold text-[#C8437B]">
            {totalPointsAvailable} puntos
          </p>
          <p className="text-xs text-[#765A51] mt-1">
            Canjeados: {totalPointsRedeemed} ({formatCop(totalRedeemedCostCop, true)})
          </p>
        </div>
      </div>

      {/* Points Breakdown: Ordinary vs Initial Referral vs Recurring Besties 2.0 */}
      <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-display text-lg font-semibold text-[#3A1B12] flex items-center gap-2">
            <HeartHandshake className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
            Desglose de puntos emitidos por programa
          </h2>
          <span className="text-xs font-semibold text-[#765A51] tabular-nums">
            Total emitido: {totalPointsIssued} puntos
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
          <div className="rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] p-4">
            <p className="text-xs font-bold text-[#765A51]">Puntos ordinarios (compras propias)</p>
            <p className="font-display text-2xl font-bold text-[#3A1B12] mt-1">
              {ordinaryPointsEst} puntos
            </p>
            <p className="text-xs text-[#765A51] mt-0.5">
              Costo nominal:{' '}
              {formatCop(calculatePointsCopValue(ordinaryPointsEst, settings.copValuePerPoint), true)}
            </p>
          </div>

          <div className="rounded-2xl bg-[#FFF7F1] border border-[#F4DFCE] p-4">
            <p className="text-xs font-bold text-[#C05D39]">Referidos iniciales (1ª compra)</p>
            <p className="font-display text-2xl font-bold text-[#3A1B12] mt-1">
              {initialReferralPointsEst} puntos
            </p>
            <p className="text-xs text-[#765A51] mt-0.5">
              {totalReferralsCompleted} referidos · Costo:{' '}
              {formatCop(
                calculatePointsCopValue(initialReferralPointsEst, settings.copValuePerPoint),
                true
              )}
            </p>
          </div>

          <div className="rounded-2xl bg-[#FFF3F8] border border-[#F4C8DC] p-4">
            <p className="text-xs font-bold text-[#C8437B]">Besties 2.0 recurrentes</p>
            <p className="font-display text-2xl font-bold text-[#C8437B] mt-1">
              {bestieRecurringPoints} puntos
            </p>
            <p className="text-xs text-[#765A51] mt-0.5">
              {bestiesOverview?.activeConnections.length ?? 0} parejas ·{' '}
              {bestiesOverview?.totalBestieLinkedOrders ?? 0} pedidos · Costo:{' '}
              {formatCop(bestieNominalCostCop, true)}
            </p>
          </div>
        </div>
      </div>

      {/* Daily Pre-Aggregated Analytics Table */}
      <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-[#3A1B12] flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
            Resumen diario (últimos 30 días)
          </h2>
        </div>

        {dailyRecords.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#765A51]">
            Aún no hay actividad diaria consolidada. Se actualiza automáticamente con cada compra o canje confirmado.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-[#FFFBF8] text-[#765A51] border-b border-[#F1E3DC]">
                <tr>
                  <th className="px-4 py-3 font-bold">Fecha</th>
                  <th className="px-4 py-3 font-bold">Compras</th>
                  <th className="px-4 py-3 font-bold">Ventas elegibles</th>
                  <th className="px-4 py-3 font-bold">Ordinarios</th>
                  <th className="px-4 py-3 font-bold">Referidos</th>
                  <th className="px-4 py-3 font-bold">Besties 2.0</th>
                  <th className="px-4 py-3 font-bold">Canjeados</th>
                  <th className="px-4 py-3 font-bold">Descuentos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1E3DC]">
                {dailyRecords.map((row) => (
                  <tr key={row.dateKey}>
                    <td className="px-4 py-3 font-semibold text-[#3A1B12]">{row.dateKey}</td>
                    <td className="px-4 py-3">{row.ordersCount}</td>
                    <td className="px-4 py-3 font-semibold">{formatCop(row.grossSalesCop, true)}</td>
                    <td className="px-4 py-3 text-[#1E754B] font-semibold">
                      +{row.ordinaryPointsIssued ?? row.pointsIssued}
                    </td>
                    <td className="px-4 py-3 text-[#C05D39] font-semibold">
                      +{row.referralPointsIssued ?? 0}
                    </td>
                    <td className="px-4 py-3 text-[#C8437B] font-semibold">
                      +{row.bestiePointsIssued ?? 0}
                    </td>
                    <td className="px-4 py-3 font-semibold">{row.pointsRedeemed}</td>
                    <td className="px-4 py-3">{formatCop(row.discountsCop, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

