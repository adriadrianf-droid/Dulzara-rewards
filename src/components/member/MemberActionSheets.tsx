import { useState } from 'react';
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
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import { BottomSheet } from '../BottomSheet';
import {
  LoyaltyTier,
  NotificationItem,
  ProgramSettings,
  TierId,
} from '../../types/loyalty';
import {
  calculatePointsCopValue,
  DEFAULT_TIERS,
  evaluateRedemptionEligibility,
  formatCop,
} from '../../utils/loyaltyRules';

const ORDER_EXAMPLES = [30000, 50000, 80000, 120000];

export function BenefitsMenuSheet({
  open,
  onClose,
  onOpenUsePoints,
  onOpenEarnPoints,
  onOpenLevels,
  storeUrl,
  minRedeemPoints,
}: {
  open: boolean;
  onClose: () => void;
  onOpenUsePoints: () => void;
  onOpenEarnPoints: () => void;
  onOpenLevels: () => void;
  storeUrl: string;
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
                Ir a Dulzara Store
              </span>
              <span className="block text-xs text-[#785447] mt-0.5">
                Maquillaje, skincare y accesorios
              </span>
            </span>
          </span>
          <ArrowUpRight className="w-4 h-4 text-[#A56810] shrink-0" aria-hidden="true" />
        </a>
      </div>
    </BottomSheet>
  );
}

export function UsePointsSheet({
  open,
  onClose,
  availablePoints,
  settings,
  memberCode,
  whatsappHelpUrl,
}: {
  open: boolean;
  onClose: () => void;
  availablePoints: number;
  settings: ProgramSettings;
  memberCode: string;
  whatsappHelpUrl: string;
}) {
  const [selectedOrderCop, setSelectedOrderCop] = useState(50000);
  const copValue = calculatePointsCopValue(availablePoints, settings.copValuePerPoint);
  const evaluation = evaluateRedemptionEligibility({
    availablePoints,
    orderSubtotalCop: selectedOrderCop,
    settings,
  });

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Usar mis DulziPoints"
      subtitle="Mira cuánto puedes ahorrar en tu próxima compra"
    >
      <div className="dulzara-points-card rounded-2xl p-5 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-extrabold text-[#9A3362]">Mi saldo disponible</p>
          <p className="font-display text-3xl font-bold text-[#3B180A] tabular-nums mt-1 leading-none">
            {availablePoints} puntos
          </p>
          <p className="text-sm font-semibold text-[#785447] tabular-nums mt-1.5">
            Equivalentes a {formatCop(copValue, true)}
          </p>
        </div>
        <Sparkles className="w-5 h-5 text-[#D44785] shrink-0" strokeWidth={2} aria-hidden="true" />
      </div>

      {/* Real-rule interactive savings preview */}
      <div className="space-y-3">
        <p className="text-sm font-bold text-[#3B180A]">
          Simula tu descuento según el valor de tu pedido:
        </p>
        <div className="grid grid-cols-4 gap-2">
          {ORDER_EXAMPLES.map((amt) => {
            const active = selectedOrderCop === amt;
            return (
              <button
                key={amt}
                type="button"
                onClick={() => setSelectedOrderCop(amt)}
                aria-pressed={active}
                className={`min-h-[42px] px-1 sm:px-2 py-1.5 rounded-xl text-xs font-bold tabular-nums border cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#D44785] text-white border-[#D44785]'
                    : 'bg-white text-[#3B180A] border-[#F2DFD5] hover:border-[#D44785]/50'
                }`}
              >
                {formatCop(amt)}
              </button>
            );
          })}
        </div>

        <div
          className={`rounded-2xl p-4 ${
            evaluation.eligible ? 'dulzara-mint-card' : 'dulzara-card'
          }`}
        >
          {evaluation.eligible ? (
            <div className="space-y-1">
              <p className="text-xs font-extrabold text-[#1B7448]">
                Puedes aplicar tus puntos en esta compra
              </p>
              <p className="font-display text-2xl font-bold text-[#3B180A] tabular-nums">
                Hasta {formatCop(evaluation.maxDiscountCop, true)} de ahorro
              </p>
              <p className="text-xs font-semibold text-[#785447] tabular-nums">
                Usando {evaluation.maxUsablePoints} DulziPoints (tope {settings.maxRedeemDiscountPercent}% del subtotal).
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm font-bold text-[#3B180A]">Aún no alcanzas este canje</p>
              <p className="text-xs text-[#785447] leading-relaxed">
                {evaluation.reason}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Clear 3-point summary */}
      <div className="dulzara-honey-card rounded-2xl p-4 space-y-1.5 text-xs text-[#785447] leading-relaxed">
        <p className="font-bold text-[#3B180A]">Condiciones claras:</p>
        <p className="tabular-nums">
          · Mínimo {settings.minRedeemPoints} puntos en compras desde {formatCop(settings.minRedeemOrderCop, true)}.
        </p>
        <p className="tabular-nums">
          · Hasta {settings.maxRedeemDiscountPercent}% de descuento por compra (sin domicilios).
        </p>
        <p>
          ·{' '}
          {settings.pointsModuleEnabled
            ? 'Canjes activos: presenta tu ID al confirmar tu pedido por WhatsApp.'
            : 'El generador automático de códigos de canje se activará próximamente. Tu saldo real se mantiene protegido.'}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
        <a
          href={whatsappHelpUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="dulzara-btn-cocoa dulzara-cta-shine min-h-[46px] px-4 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2"
        >
          <MessageCircle className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
          Pedir por WhatsApp
        </a>
        <a
          href={settings.storeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="dulzara-btn-outline min-h-[46px] px-4 py-2.5 rounded-2xl text-sm font-bold inline-flex items-center justify-center gap-1.5"
        >
          Ir a Dulzara Store
          <ArrowUpRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
        </a>
      </div>

      <p className="text-center text-xs font-semibold text-[#785447]">
        Tu ID de miembro: <strong className="font-bold text-[#3B180A]">{memberCode}</strong>
      </p>
    </BottomSheet>
  );
}

export function EarnPointsSheet({
  open,
  onClose,
  memberCode,
  copiedCode,
  onCopyMemberCode,
  onGoToBesties,
  settings,
}: {
  open: boolean;
  onClose: () => void;
  memberCode: string;
  copiedCode: boolean;
  onCopyMemberCode: () => void;
  onGoToBesties: () => void;
  settings: ProgramSettings;
}) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Cómo ganar más puntos"
      subtitle="Tres maneras simples de sumar en tu cuenta"
    >
      {/* Member ID Quick Copy Card */}
      <div className="dulzara-points-card rounded-2xl p-4 flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold text-[#9A3362]">Tu ID personal Dulzara</p>
          <p className="font-display text-lg font-bold text-[#3B180A] mt-0.5">{memberCode}</p>
          <p className="text-xs text-[#785447] mt-0.5">
            Compártelo al comprar en tienda o WhatsApp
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

      {/* 3 Colorful Ways to Earn */}
      <div className="space-y-2.5">
        <div className="bg-[#FFF0F6] border border-[#F6C8DD] rounded-2xl p-4 flex items-start gap-3.5">
          <ShoppingBag className="w-5 h-5 text-[#D44785] shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#3B180A]">1. Compra tus favoritos</p>
            <p className="text-xs text-[#785447] mt-0.5 leading-relaxed tabular-nums">
              Recibes 1 DulziPoint por cada {formatCop(settings.copPerPoint)} pagados en productos elegibles.
            </p>
          </div>
        </div>

        <div className="dulzara-honey-card rounded-2xl p-4 flex items-start gap-3.5">
          <Sparkles className="w-5 h-5 text-[#A56810] shrink-0 mt-0.5" strokeWidth={2} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#3B180A] tabular-nums">
              2. Bono de bienvenida (+{settings.welcomeBonusPoints} puntos)
            </p>
            <p className="text-xs text-[#785447] mt-0.5 leading-relaxed">
              Se suma automáticamente al confirmarse tu primera compra elegible.
            </p>
          </div>
        </div>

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
              3. Invita a una amiga (+{settings.referralReferrerPoints} puntos)
            </p>
            <p className="text-xs text-[#785447] mt-0.5 leading-relaxed">
              Toca aquí para ver tu código Dulzara Besties y compartirlo por WhatsApp.
            </p>
          </div>
        </button>
      </div>

      <a
        href={settings.storeUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="dulzara-btn-berry dulzara-cta-shine w-full min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-1.5"
      >
        Ir a comprar en Dulzara Store
        <ArrowUpRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
      </a>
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
}) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Niveles Dulzara"
      subtitle={
        tiersEnabled
          ? 'Evoluciona con tus compras de los últimos 12 meses'
          : 'Todas iniciamos en Dulzara Sweet durante la etapa inicial'
      }
    >
      <div className="dulzara-lilac-card rounded-2xl p-5 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold text-[#6E45A6]">Tu nivel actual</p>
          <p className="font-display text-2xl font-bold text-[#3B180A] mt-0.5">
            {tierProgress.currentTier.name}
          </p>
          <p className="text-xs font-semibold text-[#785447] tabular-nums mt-1">
            Compras 12 meses: {formatCop(qualifyingSpend, true)}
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
                {tier.benefits.map((b) => (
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
