import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Gift,
  PauseCircle,
  RotateCcw,
  Search,
} from 'lucide-react';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import {
  confirmRedemptionTransaction,
  fetchRedemptionByCode,
  releaseRedemptionTransaction,
} from '../../services/operationsService';
import {
  LoyaltyAccount,
  ProgramSettings,
  RedemptionRecord,
  UserProfile,
} from '../../types/loyalty';
import { formatCop } from '../../utils/loyaltyRules';
import { computeRedemptionConfirmation } from '../../utils/operationsEngine';
import { checkOperationAllowedByEmergencyControls } from '../../utils/securityGuard';

export function AdminRedeemView({
  recentRedemptions,
  settings,
  actorUid,
  actorEmail,
  initialCode,
  onClearInitialCode,
  onUpdated,
}: {
  recentRedemptions: RedemptionRecord[];
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
  initialCode?: string | null;
  onClearInitialCode?: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [codeInput, setCodeInput] = useState('');
  const [searching, setSearching] = useState(false);
  const [lookup, setLookup] = useState<{
    redemption: RedemptionRecord;
    profile: UserProfile | null;
    account: LoyaltyAccount | null;
  } | null>(null);
  const [orderSubtotalStr, setOrderSubtotalStr] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const handleLookup = async (codeToFind: string) => {
    const clean = codeToFind.trim().toUpperCase();
    if (!clean) return;
    setError('');
    setFeedback('');
    setSearching(true);
    try {
      const res = await fetchRedemptionByCode(clean);
      if (!res) {
        setLookup(null);
        setError(`No encontramos ningún código de canje con "${clean}".`);
      } else {
        setLookup(res);
        setCodeInput(clean);
      }
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      void handleLookup(initialCode);
      onClearInitialCode?.();
    }
  }, [initialCode]);

  const emergencyCheck = checkOperationAllowedByEmergencyControls(settings, 'redemption');

  const subtotalNum = Number(orderSubtotalStr.replace(/[^\d]/g, '')) || 0;
  const validationPreview =
    lookup && lookup.account && subtotalNum > 0
      ? computeRedemptionConfirmation({
          redemption: lookup.redemption,
          account: lookup.account,
          orderSubtotalCop: subtotalNum,
          settings,
        })
      : null;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookup) return;
    setError('');
    setFeedback('');
    setProcessing(true);
    try {
      const res = await confirmRedemptionTransaction({
        redemptionCode: lookup.redemption.code,
        orderSubtotalCop: subtotalNum,
        invoiceNumber: invoiceNumber.trim() || undefined,
        settings,
        actorUid,
        actorEmail,
      });
      setFeedback(
        `¡Canje ${lookup.redemption.code} confirmado! Se descontaron ${res.pointsConfirmed} puntos (${formatCop(res.discountCop, true)} de descuento).`
      );
      setOrderSubtotalStr('');
      setInvoiceNumber('');
      await handleLookup(lookup.redemption.code);
      await onUpdated();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setProcessing(false);
    }
  };

  const handleRelease = async () => {
    if (!lookup) return;
    setError('');
    setFeedback('');
    setProcessing(true);
    try {
      const res = await releaseRedemptionTransaction({
        redemptionCode: lookup.redemption.code,
        actorUid,
        actorEmail,
        isAdminActor: true,
        reason: 'Pedido cancelado o reserva liberada desde administración',
      });
      setFeedback(
        `Reserva ${lookup.redemption.code} liberada. Se devolvieron ${res.pointsReturned} puntos a la clienta.`
      );
      await handleLookup(lookup.redemption.code);
      await onUpdated();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
          Validar canje por WhatsApp
        </h1>
        <p className="text-sm text-[#765A51] mt-1">
          Comprueba el código único de la clienta, valida el importe real del pedido y confirma el descuento o libera los puntos si el pedido se cancela.
        </p>
      </div>

      {!emergencyCheck.allowed && (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14] flex items-center gap-2.5"
        >
          <PauseCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{emergencyCheck.reason}</span>
        </div>
      )}

      {/* Lookup Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleLookup(codeInput);
        }}
        className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 flex flex-col sm:flex-row gap-3"
      >
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-[#A43868] absolute left-3.5 top-3.5"
            aria-hidden="true"
          />
          <input
            type="text"
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
            placeholder="Ej. CANJE-7K9P2M"
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-mono text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
          />
        </div>
        <button
          type="submit"
          disabled={searching || !codeInput.trim()}
          className="dulzara-btn-cocoa px-6 py-2.5 rounded-full text-sm font-semibold disabled:opacity-50 cursor-pointer shrink-0"
        >
          {searching ? 'Buscando...' : 'Buscar código'}
        </button>
      </form>

      {error && (
        <div role="alert" className="p-4 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14]">
          {error}
        </div>
      )}

      {feedback && (
        <div className="p-4 rounded-2xl dulzara-mint-card text-xs font-semibold text-[#1E754B] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Found Redemption Validation Card */}
      {lookup && (
        <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#F1E3DC]">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#A43868]">
                Código {lookup.redemption.code}
              </p>
              <h2 className="font-display text-2xl font-bold text-[#3A1B12] mt-0.5 tabular-nums">
                {lookup.redemption.pointsReserved} puntos ·{' '}
                {formatCop(lookup.redemption.copValue, true)} de descuento
              </h2>
              {lookup.profile && (
                <p className="text-xs text-[#765A51] mt-1">
                  Clienta: <strong>{lookup.profile.displayName}</strong> (
                  {lookup.profile.memberCode}) · {lookup.profile.whatsapp}
                </p>
              )}
            </div>

            <span
              className={`px-3 py-1 rounded-full text-xs font-bold ${
                lookup.redemption.status === 'reserved'
                  ? 'bg-[#FFF5DE] text-[#9E6B18]'
                  : lookup.redemption.status === 'confirmed'
                    ? 'bg-[#E6F7EE] text-[#1E754B]'
                    : 'bg-[#F5EDE8] text-[#765A51]'
              }`}
            >
              {lookup.redemption.status === 'reserved'
                ? 'Reservado (vigente)'
                : lookup.redemption.status === 'confirmed'
                  ? 'Ya confirmado'
                  : 'Liberado / vencido'}
            </span>
          </div>

          {lookup.redemption.status === 'reserved' ? (
            <form onSubmit={handleConfirm} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="redeem-order-subtotal"
                    className="block text-sm font-bold text-[#3A1B12] mb-1.5"
                  >
                    Importe real del pedido en productos (COP)
                  </label>
                  <input
                    id="redeem-order-subtotal"
                    type="text"
                    inputMode="numeric"
                    required
                    value={orderSubtotalStr}
                    onChange={(e) =>
                      setOrderSubtotalStr(e.target.value.replace(/[^\d]/g, ''))
                    }
                    placeholder="Ej. 60000"
                    className="w-full px-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="redeem-invoice"
                    className="block text-sm font-bold text-[#3A1B12] mb-1.5"
                  >
                    Número de factura (opcional)
                  </label>
                  <input
                    id="redeem-invoice"
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value.toUpperCase())}
                    placeholder="Ej. FAC-1046"
                    className="w-full px-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-mono text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
                  />
                </div>
              </div>

              {validationPreview && (
                <div
                  className={`rounded-2xl p-4 text-xs font-semibold ${
                    validationPreview.valid
                      ? 'dulzara-mint-card text-[#1E754B]'
                      : 'bg-[#FFF0E4] border border-[#F8D3BA] text-[#8A2E14]'
                  }`}
                >
                  {validationPreview.valid
                    ? `Pedido válido: aplica descuento de ${formatCop(validationPreview.discountCop, true)} y descuenta definitivamente ${validationPreview.pointsConfirmed} puntos.`
                    : validationPreview.error}
                </div>
              )}

              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  disabled={processing || !validationPreview?.valid || !emergencyCheck.allowed}
                  className="dulzara-btn-berry px-6 py-2.5 rounded-full text-sm font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {processing ? 'Confirmando...' : 'Confirmar descuento y descontar puntos'}
                </button>
                <button
                  type="button"
                  disabled={processing}
                  onClick={() => void handleRelease()}
                  className="dulzara-btn-outline px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  Cancelar y liberar puntos
                </button>
              </div>
            </form>
          ) : (
            <p className="text-xs text-[#765A51]">
              Este código ya no está activo y no puede reutilizarse ni descontarse dos veces.
              {lookup.redemption.orderId ? ` Asociado a factura #${lookup.redemption.orderId}.` : ''}
            </p>
          )}
        </div>
      )}

      {/* Recent Redemptions Table */}
      <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
        <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-[#3A1B12] flex items-center gap-2">
            <Gift className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
            Códigos recientes
          </h2>
          <span className="text-xs font-semibold text-[#765A51] tabular-nums">
            {recentRedemptions.length}
          </span>
        </div>

        {recentRedemptions.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#765A51]">
            Aún no hay códigos de canje generados por clientas.
          </p>
        ) : (
          <div className="divide-y divide-[#F1E3DC]">
            {recentRedemptions.map((item) => (
              <div
                key={item.code}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <p className="font-mono text-sm font-bold text-[#3A1B12]">
                    {item.code}
                  </p>
                  <p className="text-xs text-[#765A51] tabular-nums">
                    {item.pointsReserved} puntos ({formatCop(item.copValue, true)}) · Estado:{' '}
                    <strong>{item.status}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLookup(item.code)}
                  className="dulzara-btn-outline px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                >
                  Revisar
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
