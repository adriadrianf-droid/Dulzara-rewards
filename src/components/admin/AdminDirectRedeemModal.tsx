import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Gift,
  Info,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import { executeDirectRedemptionTransaction } from '../../services/operationsService';
import { AdminMemberBundle, ProgramSettings } from '../../types/loyalty';
import {
  calculatePointsCopValue,
  evaluateRedemptionEligibility,
  formatCop,
  formatPointsWord,
} from '../../utils/loyaltyRules';
import { computeDirectAdminRedemptionPlan } from '../../utils/operationsEngine';

export function AdminDirectRedeemModal({
  member,
  settings,
  actorUid,
  actorEmail,
  onClose,
  onRedeemed,
}: {
  member: AdminMemberBundle | null;
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
  onClose: () => void;
  onRedeemed: (summary: string) => Promise<void>;
}) {
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [orderSubtotalStr, setOrderSubtotalStr] = useState('');
  const [pointsStr, setPointsStr] = useState('');
  const [isPromotionalOrder, setIsPromotionalOrder] = useState(false);
  const [customerAuthorized, setCustomerAuthorized] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const numericSubtotal = Number(orderSubtotalStr.replace(/[^\d]/g, '')) || 0;
  const numericPoints = parseInt(pointsStr, 10) || 0;

  const eligibility = useMemo(() => {
    if (!member) return null;
    return evaluateRedemptionEligibility({
      availablePoints: member.account.availablePoints,
      orderSubtotalCop: numericSubtotal,
      isPromotionalOrder,
      settings,
    });
  }, [member, numericSubtotal, isPromotionalOrder, settings]);

  const plan = useMemo(() => {
    if (!member) return null;
    return computeDirectAdminRedemptionPlan({
      invoiceNumber: invoiceNumber || '',
      orderSubtotalCop: numericSubtotal,
      pointsToUse: numericPoints,
      customerAuthorized,
      isPromotionalOrder,
      account: member.account,
      settings,
    });
  }, [
    member,
    invoiceNumber,
    numericSubtotal,
    numericPoints,
    customerAuthorized,
    isPromotionalOrder,
    settings,
  ]);

  if (!member) return null;

  const availablePoints = member.account.availablePoints;
  const availableCop = calculatePointsCopValue(availablePoints, settings.copValuePerPoint);
  const maxAllowedPoints = eligibility?.eligible ? eligibility.maxUsablePoints : 0;
  const previewDiscountCop =
    numericPoints > 0
      ? calculatePointsCopValue(numericPoints, settings.copValuePerPoint)
      : 0;
  const previewFinalPayable = Math.max(0, numericSubtotal - previewDiscountCop);
  const previewRemaining = Math.max(0, availablePoints - numericPoints);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!plan?.valid) {
      setError(plan?.error || 'Revisa los datos antes de aplicar los puntos.');
      return;
    }

    setSaving(true);
    try {
      const res = await executeDirectRedemptionTransaction({
        userId: member.profile.uid,
        invoiceNumber: invoiceNumber.trim(),
        orderSubtotalCop: numericSubtotal,
        pointsToUse: numericPoints,
        customerAuthorized,
        isPromotionalOrder,
        settings,
        actorUid,
        actorEmail,
      });

      await onRedeemed(
        `Canje directo aplicado para ${member.profile.displayName} (Factura #${res.plan.invoiceDisplayId}): -${res.plan.pointsToUse} puntos (${formatCop(res.plan.discountCop, true)} de descuento). Valor final a pagar: ${formatCop(res.plan.finalPayableCop, true)}.`
      );
      onClose();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#3A1B12]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Usar puntos en una compra"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white border border-[#ECDBD2] rounded-[24px] shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#F1E3DC] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#E6F7EE] text-[#1E754B] flex items-center justify-center shrink-0">
              <Gift className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold text-[#3A1B12] truncate">
                Usar puntos en una compra
              </h2>
              <p className="text-xs text-[#765A51] truncate">
                {member.profile.displayName} · {member.profile.memberCode} · Sin código previo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar canje directo"
            className="p-2 rounded-lg text-[#765A51] hover:bg-[#FFF5F0] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* Member Balance Strip */}
          <div className="dulzara-points-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 tabular-nums">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#A43868]">
                Saldo disponible actual
              </p>
              <p className="font-display text-2xl font-bold text-[#3A1B12]">
                {availablePoints} {formatPointsWord(availablePoints)}
              </p>
              <p className="text-xs text-[#765A51]">
                Equivalen a <strong className="text-[#3A1B12]">{formatCop(availableCop, true)}</strong>{' '}
                ({formatCop(settings.copValuePerPoint, true)}/punto)
              </p>
            </div>
            <div className="text-right text-[11px] text-[#765A51] space-y-0.5">
              <p>
                Compra mínima: <strong className="text-[#3A1B12]">{formatCop(settings.minRedeemOrderCop, true)}</strong>
              </p>
              <p>
                Mínimo a usar: <strong className="text-[#3A1B12]">{settings.minRedeemPoints} puntos</strong>
              </p>
              <p>
                Tope descuento: <strong className="text-[#3A1B12]">{settings.maxRedeemDiscountPercent}%</strong>
              </p>
            </div>
          </div>

          {/* Order Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="direct-redeem-invoice"
                className="block text-xs font-bold text-[#3A1B12] mb-1.5"
              >
                1. Número de factura o pedido
              </label>
              <input
                id="direct-redeem-invoice"
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => {
                  setInvoiceNumber(e.target.value.toUpperCase());
                  setError('');
                }}
                placeholder="Ej. FAC-1088"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-mono text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
              />
              <p className="text-[11px] text-[#765A51] mt-1">
                Protegido contra doble descuento sobre la misma factura.
              </p>
            </div>

            <div>
              <label
                htmlFor="direct-redeem-subtotal"
                className="block text-xs font-bold text-[#3A1B12] mb-1.5"
              >
                2. Valor elegible de la compra (COP)
              </label>
              <input
                id="direct-redeem-subtotal"
                type="text"
                inputMode="numeric"
                required
                value={orderSubtotalStr}
                onChange={(e) => {
                  setOrderSubtotalStr(e.target.value.replace(/[^\d]/g, ''));
                  setError('');
                }}
                placeholder={`Mín. ${settings.minRedeemOrderCop}`}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
              />
              <p className="text-[11px] text-[#765A51] mt-1">
                Solo productos (sin costo de domicilio).
              </p>
            </div>
          </div>

          {/* Points to Use + Quick Presets */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="direct-redeem-points"
                className="text-xs font-bold text-[#3A1B12]"
              >
                3. Puntos a usar en esta compra
              </label>
              {maxAllowedPoints >= settings.minRedeemPoints && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPointsStr(String(settings.minRedeemPoints))}
                    className="px-2.5 py-1 rounded-full bg-[#FFF5F8] border border-[#F2D6E4] text-[11px] font-semibold text-[#A43868] hover:border-[#C8437B] cursor-pointer tabular-nums"
                  >
                    Mín ({settings.minRedeemPoints})
                  </button>
                  {Math.floor(maxAllowedPoints / 2) >= settings.minRedeemPoints && (
                    <button
                      type="button"
                      onClick={() => setPointsStr(String(Math.floor(maxAllowedPoints / 2)))}
                      className="px-2.5 py-1 rounded-full bg-[#FFF5F8] border border-[#F2D6E4] text-[11px] font-semibold text-[#A43868] hover:border-[#C8437B] cursor-pointer tabular-nums"
                    >
                      50% ({Math.floor(maxAllowedPoints / 2)})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPointsStr(String(maxAllowedPoints))}
                    className="px-2.5 py-1 rounded-full bg-[#E6F7EE] border border-[#C6EAD6] text-[11px] font-semibold text-[#1E754B] hover:border-[#1E754B] cursor-pointer tabular-nums"
                  >
                    Máx permitido ({maxAllowedPoints})
                  </button>
                </div>
              )}
            </div>

            <input
              id="direct-redeem-points"
              type="number"
              min={settings.minRedeemPoints}
              max={maxAllowedPoints > 0 ? maxAllowedPoints : availablePoints}
              required
              value={pointsStr}
              onChange={(e) => {
                setPointsStr(e.target.value);
                setError('');
              }}
              placeholder={
                maxAllowedPoints >= settings.minRedeemPoints
                  ? `Entre ${settings.minRedeemPoints} y ${maxAllowedPoints} puntos`
                  : `Ingresa primero el valor de compra (mín. ${formatCop(settings.minRedeemOrderCop, true)})`
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
            />

            {numericSubtotal > 0 && eligibility && !eligibility.eligible && (
              <p className="text-[11px] font-semibold text-[#9E5A14]">
                {eligibility.reason}
              </p>
            )}
          </div>

          {/* Optional Promo Toggle */}
          {settings.redemptionCompatibleWithPromos === false && (
            <label className="flex items-center gap-2.5 text-xs font-semibold text-[#765A51] cursor-pointer">
              <input
                type="checkbox"
                checked={isPromotionalOrder}
                onChange={(e) => setIsPromotionalOrder(e.target.checked)}
                className="w-4 h-4 rounded accent-[#C8437B]"
              />
              Esta compra incluye productos en promoción (canje restringido según reglas actuales)
            </label>
          )}

          {/* Live Calculation Breakdown */}
          <div className="rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] p-4 space-y-2 text-xs tabular-nums">
            <div className="flex items-center gap-1.5 text-[#A43868] font-bold mb-1">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              Resumen del descuento en tiempo real
            </div>
            <div className="flex justify-between text-[#765A51]">
              <span>Valor de la compra</span>
              <strong className="text-[#3A1B12]">{formatCop(numericSubtotal, true)}</strong>
            </div>
            <div className="flex justify-between text-[#765A51]">
              <span>Puntos a descontar</span>
              <strong className="text-[#C8437B]">
                -{numericPoints} {formatPointsWord(numericPoints)}
              </strong>
            </div>
            <div className="flex justify-between text-[#765A51]">
              <span>Descuento aplicado</span>
              <strong className="text-[#1E754B]">-{formatCop(previewDiscountCop, true)}</strong>
            </div>
            <div className="flex justify-between text-sm font-bold text-[#3A1B12] pt-2 border-t border-[#F1E3DC]">
              <span>Valor final a pagar por la clienta</span>
              <span>{formatCop(previewFinalPayable, true)}</span>
            </div>
            <div className="flex justify-between text-[#765A51]">
              <span>Saldo restante de la clienta</span>
              <strong className="text-[#3A1B12]">
                {previewRemaining} {formatPointsWord(previewRemaining)}
              </strong>
            </div>
          </div>

          {/* Helpful note about crediting net amount afterwards */}
          <div className="p-3 rounded-xl bg-[#F4F8FF] border border-[#D7E4F8] text-[11px] text-[#2B4C7E] flex items-start gap-2">
            <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Si luego registras esta misma factura para acreditar nuevos puntos, ingresa únicamente el{' '}
              <strong>valor neto efectivamente pagado ({formatCop(previewFinalPayable, true)})</strong> sin domicilio ni el descuento canjeado.
            </span>
          </div>

          {/* Mandatory Customer Authorization */}
          <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFF5F8] border border-[#F2D6E4] text-xs text-[#3A1B12] cursor-pointer">
            <input
              type="checkbox"
              checked={customerAuthorized}
              onChange={(e) => {
                setCustomerAuthorized(e.target.checked);
                setError('');
              }}
              className="mt-0.5 w-4 h-4 accent-[#C8437B]"
            />
            <span>
              <strong>Confirmo autorización de la clienta:</strong> {member.profile.displayName} solicitó y aprobó usar sus DulziPoints como descuento directo en esta compra.
            </span>
          </label>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14] flex items-start gap-2"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[#ECDBD2] text-xs font-semibold text-[#765A51] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || !plan?.valid}
              className="px-5 py-2.5 rounded-xl bg-[#1E754B] hover:bg-[#175D3B] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer transition-colors"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              {saving ? 'Aplicando descuento...' : 'Aplicar puntos en la compra'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
