import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  Check,
  ChevronRight,
  Copy,
  Gem,
  Gift,
  HeartHandshake,
  MessageCircle,
  RotateCcw,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import { BottomSheet } from '../BottomSheet';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import {
  fetchMemberRedemptions,
  releaseRedemptionTransaction,
  reserveRedemptionPointsTransaction,
} from '../../services/operationsService';
import {
  LoyaltyTier,
  NotificationItem,
  ProgramSettings,
  RedemptionRecord,
  TierId,
} from '../../types/loyalty';
import {
  calculatePointsCopValue,
  DEFAULT_TIERS,
  formatCop,
  formatPointsWord,
} from '../../utils/loyaltyRules';
import {
  buildDynamicTierDisplayBenefits,
  getBestiesRateSummary,
  getEarnRateSummary,
} from '../../utils/dynamicProgramCopy';
import {
  buildMemberIdShareWhatsappUrl,
  buildRedemptionShareWhatsappUrl,
} from '../../utils/operationsEngine';

export function BenefitsMenuSheet({
  open,
  onClose,
  onOpenUsePoints,
  onOpenEarnPoints,
  onOpenLevels,
  storeUrl,
  storeName = 'Dulzara Store',
  storeLinkEnabled = true,
  minRedeemPoints,
}: {
  open: boolean;
  onClose: () => void;
  onOpenUsePoints: () => void;
  onOpenEarnPoints: () => void;
  onOpenLevels: () => void;
  storeUrl: string;
  storeName?: string;
  storeLinkEnabled?: boolean;
  minRedeemPoints: number;
}) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Cómo sumar y usar puntos"
      subtitle="Elige qué quieres hacer con tu tarjeta Dulzara"
    >
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenUsePoints();
          }}
          className="dulzara-points-card dulzara-interactive w-full p-4 rounded-2xl flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <span className="flex items-center gap-3.5 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-white/90 text-[#D44785] flex items-center justify-center shrink-0">
              <Gift className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-[#3B180A]">
                Usar mis puntos
              </span>
              <span className="block text-xs text-[#785447] mt-0.5">
                Simula tu descuento desde {minRedeemPoints} puntos
              </span>
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-[#3B180A] shrink-0" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenEarnPoints();
          }}
          className="dulzara-peach-card dulzara-interactive w-full p-4 rounded-2xl flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <span className="flex items-center gap-3.5 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-white/90 text-[#C75930] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-[#3B180A]">
                Ganar más puntos
              </span>
              <span className="block text-xs text-[#785447] mt-0.5">
                Tu ID personal y formas de acumular
              </span>
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-[#C75930] shrink-0" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenLevels();
          }}
          className="dulzara-lilac-card dulzara-interactive w-full p-4 rounded-2xl flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <span className="flex items-center gap-3.5 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-white/90 text-[#6E45A6] flex items-center justify-center shrink-0">
              <Gem className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-bold text-[#3B180A]">
                Niveles Sweet, Glow y VIP
              </span>
              <span className="block text-xs text-[#785447] mt-0.5">
                Consulta tu progreso y beneficios
              </span>
            </span>
          </span>
          <ChevronRight className="w-4 h-4 text-[#6E45A6] shrink-0" aria-hidden="true" />
        </button>

        {storeLinkEnabled && storeUrl && (
          <a
            href={storeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="dulzara-honey-card dulzara-interactive w-full p-4 rounded-2xl flex items-center justify-between gap-3 text-left"
          >
            <span className="flex items-center gap-3.5 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-white/90 text-[#A56810] flex items-center justify-center shrink-0">
                <ShoppingBag className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-[#3B180A]">
                  Ir a {storeName}
                </span>
                <span className="block text-xs text-[#785447] mt-0.5">
                  Maquillaje, skincare y accesorios
                </span>
              </span>
            </span>
            <ArrowUpRight className="w-4 h-4 text-[#A56810] shrink-0" aria-hidden="true" />
          </a>
        )}
      </div>
    </BottomSheet>
  );
}

export function UsePointsSheet({
  open,
  onClose,
  userId,
  displayName,
  availablePoints,
  reservedPoints,
  settings,
  memberCode,
  onPointsChanged,
}: {
  open: boolean;
  onClose: () => void;
  userId: string;
  displayName: string;
  availablePoints: number;
  reservedPoints: number;
  settings: ProgramSettings;
  memberCode: string;
  onPointsChanged: () => Promise<void>;
}) {
  const minPts = Math.max(1, settings.minRedeemPoints);
  const [selectedPoints, setSelectedPoints] = useState(
    Math.min(availablePoints, Math.max(minPts, availablePoints))
  );
  const [redemptions, setRedemptions] = useState<RedemptionRecord[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [releasingCode, setReleasingCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setFeedback('');
    setSelectedPoints(availablePoints >= minPts ? availablePoints : minPts);
    let cancelled = false;
    setLoadingList(true);
    fetchMemberRedemptions(userId)
      .then((items) => {
        if (!cancelled) setRedemptions(items);
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, userId, availablePoints, minPts]);

  const activeReservations = redemptions.filter((r) => r.status === 'reserved');
  const expiryHours = Math.max(1, settings.redemptionExpiryHours ?? 48);
  const expiryHoursLabel = `${expiryHours} ${expiryHours === 1 ? 'hora' : 'horas'}`;
  const copValue = calculatePointsCopValue(availablePoints, settings.copValuePerPoint);
  const clampedPoints = Math.min(availablePoints, Math.max(minPts, Math.trunc(selectedPoints || minPts)));
  const selectedCopDiscount = calculatePointsCopValue(clampedPoints, settings.copValuePerPoint);
  const canGenerate = settings.pointsModuleEnabled && availablePoints >= minPts;
  const recommendedMinOrder = Math.max(
    settings.minRedeemOrderCop,
    Math.ceil((selectedCopDiscount * 100) / Math.max(1, settings.maxRedeemDiscountPercent))
  );

  const handleGenerateCode = async () => {
    setError('');
    setFeedback('');
    setSubmitting(true);
    try {
      const created = await reserveRedemptionPointsTransaction({
        userId,
        pointsRequested: clampedPoints,
        settings,
      });
      setRedemptions((prev) => [created, ...prev]);
      setFeedback(`¡Código ${created.code} reservado! Envíalo por WhatsApp al hacer tu pedido.`);
      await onPointsChanged();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReleaseCode = async (code: string) => {
    setError('');
    setFeedback('');
    setReleasingCode(code);
    try {
      const res = await releaseRedemptionTransaction({
        redemptionCode: code,
        actorUid: userId,
        actorEmail: userId,
        isAdminActor: false,
      });
      setRedemptions((prev) =>
        prev.map((item) =>
          item.code === code ? { ...item, status: 'released' } : item
        )
      );
      setFeedback(`Reserva liberada. Devolvimos ${res.pointsReturned} puntos a tu saldo disponible.`);
      await onPointsChanged();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setReleasingCode(null);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Usar mis puntos"
      subtitle="Genera un código único de canje y compártelo por WhatsApp"
    >
      {/* Balance Summary */}
      <div className="dulzara-points-card rounded-2xl p-5 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-extrabold text-[#9A3362]">Tu saldo disponible</p>
          <p className="font-display text-3xl font-bold text-[#3B180A] tabular-nums mt-1 leading-none">
            {availablePoints} {availablePoints === 1 ? 'punto' : 'puntos'}
          </p>
          <p className="text-sm font-semibold text-[#785447] tabular-nums mt-1.5">
            Equivalentes a {formatCop(copValue, true)}
            {reservedPoints > 0 ? ` · ${reservedPoints} puntos reservados` : ''}
          </p>
        </div>
        <Sparkles className="w-5 h-5 text-[#D44785] shrink-0" strokeWidth={2} aria-hidden="true" />
      </div>

      {feedback && (
        <div className="dulzara-mint-card rounded-2xl p-3.5 text-xs font-semibold text-[#1B7448]">
          {feedback}
        </div>
      )}

      {error && (
        <div role="alert" className="dulzara-peach-card rounded-2xl p-3.5 text-xs font-semibold text-[#3B180A]">
          {error}
        </div>
      )}

      {/* Active Reserved Codes */}
      {activeReservations.length > 0 && (
        <div className="space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-[0.1em] text-[#A43868]">
            Tu código activo para WhatsApp
          </p>
          {activeReservations.map((item) => {
            const waUrl = buildRedemptionShareWhatsappUrl({
              dulzaraWhatsapp: settings.whatsappNumber,
              displayName,
              memberCode,
              redemptionCode: item.code,
              pointsReserved: item.pointsReserved,
              copValue: item.copValue,
              brandName: settings.brandName,
              storeName: settings.storeName,
              messageTemplate: settings.whatsappDefaultRedemptionMessage,
            });
            const showWhatsappBtn =
              settings.whatsappEnabled !== false && Boolean(settings.whatsappNumber?.trim());
            return (
              <div
                key={item.code}
                className="dulzara-mint-card rounded-2xl p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-xl font-bold text-[#3A1B12] tabular-nums">
                      {item.code}
                    </p>
                    <p className="text-xs font-semibold text-[#1E754B] tabular-nums mt-0.5">
                      {item.pointsReserved} puntos reservados · {formatCop(item.copValue, true)} de descuento
                    </p>
                    <p className="text-[11px] text-[#765A51] mt-0.5 tabular-nums">
                      Válido por {expiryHoursLabel} · Uso único
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode(item.code)}
                    className="dulzara-btn-white min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedCode === item.code ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#1E754B]" aria-hidden="true" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
                        Copiar
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  {showWhatsappBtn && (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="dulzara-btn-cocoa dulzara-cta-shine flex-1 min-h-[44px] px-4 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2"
                    >
                      <MessageCircle className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                      Enviar código por WhatsApp
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={releasingCode === item.code}
                    onClick={() => void handleReleaseCode(item.code)}
                    className="dulzara-btn-white min-h-[44px] px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#765A51]" aria-hidden="true" />
                    {releasingCode === item.code ? 'Liberando...' : 'Liberar reserva'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Generator Section */}
      {canGenerate ? (
        <div className="dulzara-card rounded-2xl p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="redeem-points-range" className="text-sm font-bold text-[#3A1B12]">
              ¿Cuántos puntos quieres usar?
            </label>
            <span className="font-display text-lg font-bold text-[#C8437B] tabular-nums">
              {clampedPoints} puntos
            </span>
          </div>

          <input
            id="redeem-points-range"
            type="range"
            min={minPts}
            max={availablePoints}
            step={1}
            value={clampedPoints}
            onChange={(e) => setSelectedPoints(Number(e.target.value))}
            className="w-full accent-[#C8437B] cursor-pointer"
          />

          <div className="grid grid-cols-3 gap-2">
            {[
              { label: `Mín (${minPts})`, val: minPts },
              {
                label: 'Mitad',
                val: Math.max(minPts, Math.floor(availablePoints / 2)),
              },
              { label: 'Todos', val: availablePoints },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setSelectedPoints(preset.val)}
                className={`min-h-[38px] px-2 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors tabular-nums ${
                  clampedPoints === preset.val
                    ? 'bg-[#C8437B] text-white border-[#C8437B]'
                    : 'bg-white text-[#3A1B12] border-[#ECDBD2] hover:border-[#C8437B]/50'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="rounded-xl bg-[#FFF7F3] border border-[#F2DFD5] p-3 text-xs space-y-1">
            <p className="font-bold text-[#3A1B12] tabular-nums">
              Descuento a reservar: {formatCop(selectedCopDiscount, true)}
            </p>
            <p className="text-[#765A51] tabular-nums">
              Aplica en compras desde {formatCop(recommendedMinOrder, true)} (tope {settings.maxRedeemDiscountPercent}% del valor en productos).
            </p>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleGenerateCode()}
            className="dulzara-btn-berry dulzara-cta-shine w-full min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold disabled:opacity-60 cursor-pointer"
          >
            {submitting
              ? 'Reservando puntos...'
              : `Generar código por ${clampedPoints} puntos`}
          </button>
        </div>
      ) : (
        <div className="dulzara-card rounded-2xl p-4 space-y-1.5">
          <p className="text-sm font-bold text-[#3A1B12]">
            Aún te faltan {Math.max(0, minPts - availablePoints)} puntos para generar un código
          </p>
          <p className="text-xs text-[#765A51] leading-relaxed tabular-nums">
            Puedes canjear desde {minPts} puntos ({formatCop(calculatePointsCopValue(minPts, settings.copValuePerPoint), true)}) en pedidos desde {formatCop(settings.minRedeemOrderCop, true)}.
          </p>
        </div>
      )}

      {/* Clear dynamic summary */}
      <div className="dulzara-honey-card rounded-2xl p-4 space-y-1.5 text-xs text-[#785447] leading-relaxed">
        <p className="font-bold text-[#3B180A]">Condiciones del canje:</p>
        <p className="tabular-nums">
          · Mínimo {settings.minRedeemPoints} {formatPointsWord(settings.minRedeemPoints)} en compras desde {formatCop(settings.minRedeemOrderCop, true)}.
        </p>
        <p className="tabular-nums">
          · Descuento máximo del {settings.maxRedeemDiscountPercent}% sobre el valor de productos (sin domicilio).
        </p>
        <p className="tabular-nums">
          · Tus puntos se reservan {expiryHoursLabel} y solo se descuentan cuando Dulzara confirma tu pedido. Si no los usas, puedes liberarlos aquí mismo.
        </p>
        {settings.maxRedemptionsPerMonth && settings.maxRedemptionsPerMonth > 0 ? (
          <p className="tabular-nums">
            · Tope mensual: hasta {settings.maxRedemptionsPerMonth}{' '}
            {settings.maxRedemptionsPerMonth === 1 ? 'canje' : 'canjes'} por mes.
          </p>
        ) : null}
        {settings.redemptionCompatibleWithPromos === false && (
          <p>· No acumulable con pedidos promocionales.</p>
        )}
      </div>

      {loadingList && (
        <p className="text-center text-xs text-[#785447]">Verificando reservas...</p>
      )}
    </BottomSheet>
  );
}

export function EarnPointsSheet({
  open,
  onClose,
  displayName,
  memberCode,
  copiedCode,
  onCopyMemberCode,
  onGoToBesties,
  settings,
}: {
  open: boolean;
  onClose: () => void;
  displayName: string;
  memberCode: string;
  copiedCode: boolean;
  onCopyMemberCode: () => void;
  onGoToBesties: () => void;
  settings: ProgramSettings;
}) {
  const shareIdUrl = buildMemberIdShareWhatsappUrl({
    dulzaraWhatsapp: settings.whatsappNumber,
    displayName,
    memberCode,
    brandName: settings.brandName,
    storeName: settings.storeName,
    messageTemplate: settings.whatsappDefaultMemberIdMessage,
  });
  const showWhatsappShare =
    settings.whatsappEnabled !== false && Boolean(settings.whatsappNumber?.trim());
  const showStoreLink =
    settings.storeLinkEnabled !== false && Boolean(settings.storeUrl?.trim());
  const storeName = settings.storeName || 'Dulzara Store';
  const earnSummary = getEarnRateSummary(settings);
  const bestiesSummary = getBestiesRateSummary(settings);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Cómo ganar más puntos"
      subtitle="Maneras simples de sumar en tu cuenta"
    >
      {/* Member ID Quick Copy + WhatsApp Share Card */}
      <div className="dulzara-points-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-[#9A3362]">Tu ID personal {settings.brandName}</p>
            <p className="font-display text-lg font-bold text-[#3B180A] mt-0.5">{memberCode}</p>
            <p className="text-xs text-[#785447] mt-0.5">
              Compártelo por WhatsApp después de tu compra
            </p>
          </div>
          <button
            type="button"
            onClick={onCopyMemberCode}
            className="dulzara-btn-white min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {copiedCode ? (
              <>
                <Check className="w-4 h-4 text-[#1B7448]" aria-hidden="true" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-[#D44785]" aria-hidden="true" />
                Copiar ID
              </>
            )}
          </button>
        </div>
        {showWhatsappShare && (
          <a
            href={shareIdUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="dulzara-btn-white w-full min-h-[42px] px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-2"
          >
            <MessageCircle className="w-4 h-4 text-[#1E754B]" strokeWidth={2} aria-hidden="true" />
            Enviar mi ID por WhatsApp
          </a>
        )}
      </div>

      {/* Dynamic Ways to Earn */}
      <div className="space-y-2.5">
        <div className="bg-[#FFF0F6] border border-[#F6C8DD] rounded-2xl p-4 flex items-start gap-3.5">
          <ShoppingBag className="w-5 h-5 text-[#D44785] shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#3B180A]">1. Compra tus favoritos</p>
            <p className="text-xs text-[#785447] mt-0.5 leading-relaxed tabular-nums">
              Recibes {earnSummary.label} pagados en productos elegibles ({formatCop(settings.copValuePerPoint, true)} por punto).
            </p>
          </div>
        </div>

        {settings.welcomeBonusPoints > 0 && (
          <div className="dulzara-honey-card rounded-2xl p-4 flex items-start gap-3.5">
            <Sparkles className="w-5 h-5 text-[#A56810] shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#3B180A] tabular-nums">
                2. Bono de bienvenida (+{settings.welcomeBonusPoints} {formatPointsWord(settings.welcomeBonusPoints)})
              </p>
              <p className="text-xs text-[#785447] mt-0.5 leading-relaxed">
                Se suma automáticamente al confirmarse tu primera compra elegible.
              </p>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            onClose();
            onGoToBesties();
          }}
          className="dulzara-peach-card dulzara-interactive w-full text-left rounded-2xl p-4 flex items-start gap-3.5 cursor-pointer"
        >
          <HeartHandshake className="w-5 h-5 text-[#C75930] shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[#3B180A] tabular-nums">
              {settings.welcomeBonusPoints > 0 ? '3.' : '2.'} Dulzara Besties e invitaciones
            </p>
            <p className="text-xs text-[#785447] mt-0.5 leading-relaxed tabular-nums">
              {settings.bestiesRecurringEnabled !== false
                ? `Conecta con ${bestiesSummary.maxConnectionsLabel} (${bestiesSummary.label}) y gana +${settings.referralReferrerPoints} ${formatPointsWord(settings.referralReferrerPoints)} por cada amiga nueva.`
                : `Invita amigas nuevas y recibe +${settings.referralReferrerPoints} ${formatPointsWord(settings.referralReferrerPoints)} en su primera compra elegible.`}
            </p>
          </div>
        </button>
      </div>

      {showStoreLink && (
        <a
          href={settings.storeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="dulzara-btn-berry dulzara-cta-shine w-full min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-1.5"
        >
          Ir a comprar en {storeName}
          <ArrowUpRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
        </a>
      )}
    </BottomSheet>
  );
}

export function LevelsSheet({
  open,
  onClose,
  currentTierId,
  qualifyingSpend,
  tierProgress,
  tiersEnabled,
  tiers = DEFAULT_TIERS,
  settings,
}: {
  open: boolean;
  onClose: () => void;
  currentTierId: TierId;
  qualifyingSpend: number;
  tierProgress: {
    currentTier: LoyaltyTier;
    nextTier: LoyaltyTier | null;
    remainingCop: number;
    progressPercent: number;
  };
  tiersEnabled: boolean;
  tiers?: LoyaltyTier[];
  settings?: ProgramSettings;
}) {
  const evalMonths = settings?.tierEvaluationMonths ?? 12;
  const evalLabel = `${evalMonths} ${evalMonths === 1 ? 'mes' : 'meses'}`;
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Niveles Dulzara"
      subtitle={
        tiersEnabled
          ? `Evoluciona con tus compras elegibles de los últimos ${evalLabel}`
          : `Todas iniciamos en ${tiers[0]?.name || 'Dulzara Sweet'} durante la etapa inicial`
      }
    >
      <div className="dulzara-lilac-card rounded-2xl p-5 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-[#6E45A6]">Tu nivel actual</p>
          <p className="font-display text-2xl font-bold text-[#3B180A] mt-0.5">
            {tierProgress.currentTier.name}
          </p>
          <p className="text-xs font-semibold text-[#785447] tabular-nums mt-1">
            Compras ({evalLabel}): {formatCop(qualifyingSpend, true)}
          </p>
        </div>
        <Gem className="w-6 h-6 text-[#6E45A6] shrink-0" strokeWidth={2} aria-hidden="true" />
      </div>

      {tierProgress.nextTier && (
        <div className="dulzara-card rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[#3B180A]">
              Camino a {tierProgress.nextTier.name}
            </span>
            <span className="font-extrabold text-[#D44785] tabular-nums">
              {tierProgress.progressPercent}%
            </span>
          </div>
          <div className="w-full h-2.5 rounded-full bg-[#FDE5F0] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#F694BD] via-[#D44785] to-[#6E45A6] transition-all duration-300"
              style={{ width: `${Math.max(4, tierProgress.progressPercent)}%` }}
            />
          </div>
          <p className="text-xs text-[#785447] tabular-nums">
            Te faltan {formatCop(tierProgress.remainingCop, true)} en compras elegibles.
          </p>
        </div>
      )}

      <div className="space-y-2.5">
        {tiers.map((tier, idx) => {
          const isCurrent = tier.tierId === currentTierId;
          const tone =
            idx === 0
              ? 'bg-[#FFF0F6] border border-[#F6C8DD]'
              : idx === 1
                ? 'dulzara-honey-card'
                : 'dulzara-lilac-card';
          const displayBenefits = settings
            ? buildDynamicTierDisplayBenefits(tier, settings)
            : tier.benefits;
          return (
            <div
              key={tier.tierId}
              className={`rounded-2xl p-4 ${
                isCurrent ? `${tone} ring-2 ring-[#D44785]/35` : tone
              }`}
            >
              <div className="flex items-baseline justify-between gap-2 mb-2">
                <h3 className="font-display text-base font-bold text-[#3B180A]">{tier.name}</h3>
                <span className="text-xs font-bold text-[#785447] tabular-nums">
                  {isCurrent
                    ? 'Tu nivel actual'
                    : tier.minSpend12mCop === 0
                      ? 'Inicial'
                      : `Desde ${formatCop(tier.minSpend12mCop)}`}
                </span>
              </div>
              <ul className="space-y-1 text-xs text-[#785447]">
                {displayBenefits.map((b) => (
                  <li key={b} className="leading-relaxed">
                    · {b}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </BottomSheet>
  );
}

export function NotificationsSheet({
  open,
  onClose,
  notifications,
  loading,
  loaded,
  hasMore,
  filter,
  onFilterChange,
  onMarkRead,
  onLoadMore,
}: {
  open: boolean;
  onClose: () => void;
  notifications: NotificationItem[];
  loading: boolean;
  loaded: boolean;
  hasMore: boolean;
  filter: 'all' | 'unread';
  onFilterChange: (f: 'all' | 'unread') => void;
  onMarkRead: (id: string) => void;
  onLoadMore: () => void;
}) {
  const filtered =
    filter === 'unread' ? notifications.filter((n) => !n.read) : notifications;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Notificaciones"
      subtitle="Novedades de tus puntos, compras y beneficios"
    >
      <div className="flex items-center gap-1 p-1 bg-white border border-[#F2DFD5] rounded-2xl">
        <button
          type="button"
          onClick={() => onFilterChange('all')}
          className={`flex-1 min-h-[40px] rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            filter === 'all'
              ? 'bg-[#3B180A] text-[#FFF9F5]'
              : 'text-[#785447] hover:text-[#3B180A]'
          }`}
        >
          Todas
        </button>
        <button
          type="button"
          onClick={() => onFilterChange('unread')}
          className={`flex-1 min-h-[40px] rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            filter === 'unread'
              ? 'bg-[#3B180A] text-[#FFF9F5]'
              : 'text-[#785447] hover:text-[#3B180A]'
          }`}
        >
          Sin leer
        </button>
      </div>

      {loading && !loaded ? (
        <p className="py-10 text-center text-sm text-[#785447]">
          Cargando tus notificaciones...
        </p>
      ) : filtered.length === 0 ? (
        <div className="py-10 text-center space-y-2">
          <Bell className="w-6 h-6 text-[#D44785] mx-auto" strokeWidth={1.8} aria-hidden="true" />
          <p className="font-display text-base font-bold text-[#3B180A]">Todo al día</p>
          <p className="text-xs text-[#785447] max-w-xs mx-auto leading-relaxed">
            Cuando recibas DulziPoints, beneficios o avisos importantes aparecerán aquí.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((item) => (
            <div
              key={item.id}
              className={`rounded-2xl p-4 flex items-start justify-between gap-3 ${
                item.read ? 'dulzara-card' : 'dulzara-peach-card'
              }`}
            >
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#3B180A]">{item.title}</p>
                <p className="text-xs text-[#785447] mt-1 leading-relaxed">
                  {item.body}
                </p>
              </div>
              {!item.read && (
                <button
                  type="button"
                  onClick={() => onMarkRead(item.id)}
                  className="dulzara-btn-white min-h-[34px] px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Leída
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {hasMore && (
        <button
          type="button"
          disabled={loading}
          onClick={onLoadMore}
          className="dulzara-btn-outline w-full min-h-[44px] py-2 rounded-2xl text-sm font-bold cursor-pointer"
        >
          {loading ? 'Cargando...' : 'Ver avisos anteriores'}
        </button>
      )}
    </BottomSheet>
  );
}
