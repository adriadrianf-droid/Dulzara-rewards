import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Gem,
  Gift,
  HeartHandshake,
  MessageCircle,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import { BottomSheet } from '../components/BottomSheet';
import { BrandMark, OFFICIAL_DULZARA_LOGO } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import {
  buildWhatsappContactUrl,
  calculateEarnedPoints,
  calculatePointsCopValue,
  DEFAULT_TIERS,
  formatCop,
} from '../utils/loyaltyRules';

const SAMPLE_PURCHASES = [30000, 50000, 80000, 100000];

const FAQ_ITEMS = [
  {
    q: '¿Unirme tiene algún costo?',
    a: 'No. Dulzara Rewards es completamente gratuito y no exige compras mínimas ni permanencia.',
  },
  {
    q: '¿Necesito cuenta para comprar en la tienda?',
    a: 'No es obligatorio. Puedes comprar libremente en dulzara.vercel.app o por WhatsApp; el club es opcional para acumular beneficios.',
  },
  {
    q: '¿Cómo se acumulan los DulziPoints?',
    a: 'Recibes 1 DulziPoint por cada $1.000 COP pagados en productos elegibles (sin domicilios ni descuentos). Quedan disponibles al confirmarse pago y entrega.',
  },
  {
    q: '¿Cuándo y cómo puedo usar mis puntos?',
    a: 'Desde 50 DulziPoints en compras elegibles a partir de $30.000 COP, con hasta 10% de descuento. Tienen 180 días de vigencia.',
  },
  {
    q: '¿Cómo funciona Dulzara Besties?',
    a: 'Tras tu primera compra validada recibes tu código personal. Cuando una amiga nueva realiza su primera compra desde $40.000 COP con tu código, ella recibe $2.000 COP de descuento y tú recibes 100 DulziPoints ($3.000 COP).',
  },
];

type InfoSheetMode = null | 'how' | 'besties' | 'levels' | 'faq';

export function LandingPage() {
  const { user, profile, settings } = useAuth();
  const [selectedPurchase, setSelectedPurchase] = useState<number>(50000);
  const [purchaseCount, setPurchaseCount] = useState<number>(1);
  const [activeSheet, setActiveSheet] = useState<InfoSheetMode>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [openStep, setOpenStep] = useState<string | null>(null);

  const singlePurchasePoints = calculateEarnedPoints(
    selectedPurchase,
    settings.copPerPoint
  );
  const totalSimulatedPoints = singlePurchasePoints * purchaseCount;
  const totalSimulatedCop = calculatePointsCopValue(
    totalSimulatedPoints,
    settings.copValuePerPoint
  );
  const minRedeem = settings.minRedeemPoints;
  const rewardProgressPercent = Math.min(
    100,
    Math.round((totalSimulatedPoints / Math.max(1, minRedeem)) * 100)
  );
  const pointsMissing = Math.max(0, minRedeem - totalSimulatedPoints);
  const rewardUnlocked = totalSimulatedPoints >= minRedeem;

  const referralRewardCop = calculatePointsCopValue(
    settings.referralReferrerPoints,
    settings.copValuePerPoint
  );
  const whatsappUrl = buildWhatsappContactUrl(
    settings.whatsappNumber,
    'Hola Dulzara, quiero conocer más sobre Dulzara Rewards.'
  );

  const firstName = profile?.displayName?.split(' ')[0];
  const exampleOrderPoints = calculateEarnedPoints(50000, settings.copPerPoint);
  const exampleFirstOrderTotal = exampleOrderPoints + settings.welcomeBonusPoints;
  const exampleFirstOrderCop = calculatePointsCopValue(
    exampleFirstOrderTotal,
    settings.copValuePerPoint
  );

  const steps = [
    {
      number: '1',
      title: 'Compra con tu ID',
      description: 'Comparte tu código Dulzara en tienda o WhatsApp al hacer tu pedido.',
      example:
        'Ejemplo: al pedir tu gloss o blush por WhatsApp o en la tienda, solo nos das tu código personal (ej. DUL-4821) y listo.',
      icon: ShoppingBag,
      iconBg: 'bg-[#FCE8F1] text-[#C8437B]',
    },
    {
      number: '2',
      title: 'Suma DulziPoints',
      description: `Al entregarse tu compra sumas puntos y +${settings.welcomeBonusPoints} puntos de bienvenida.`,
      example: `Ejemplo: si tu primer pedido es de $50.000, sumas ${exampleOrderPoints} puntos + ${settings.welcomeBonusPoints} puntos de bienvenida = ${exampleFirstOrderTotal} puntos (${formatCop(exampleFirstOrderCop, true)}).`,
      icon: Sparkles,
      iconBg: 'bg-[#FFF3EA] text-[#C05D39]',
    },
    {
      number: '3',
      title: 'Ahorra al volver',
      description: `Desde ${minRedeem} puntos los canjeas como descuento directo en tu pedido.`,
      example: `Ejemplo: cuando tengas ${minRedeem} puntos o más, nos avisas en tu siguiente compra y descontamos su valor directo del total.`,
      icon: Gift,
      iconBg: 'bg-[#FDF8E8] text-[#9E6B18]',
    },
  ];

  return (
    <div className="min-h-screen bg-[#FFFBF8] text-[#3A1B12] flex flex-col">
      {/* Serene 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-[#FFFBF8]/92 backdrop-blur-md border-b border-[#F1E3DC]">
        <div className="max-w-[1100px] mx-auto px-5 sm:px-8 h-15 sm:h-17 flex items-center justify-between gap-4 sm:gap-8">
          <Link to="/" aria-label="Dulzara Rewards Inicio" className="py-1">
            <BrandMark logoUrl={settings.logoUrl} brandName={settings.brandName} compact />
          </Link>

          <nav
            aria-label="Opciones del club"
            className="hidden md:flex items-center gap-8 text-sm font-medium text-[#765A51]"
          >
            <button
              type="button"
              onClick={() => setActiveSheet('how')}
              className="hover:text-[#C8437B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cómo funciona
            </button>
            <button
              type="button"
              onClick={() => setActiveSheet('besties')}
              className="hover:text-[#C8437B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Besties
            </button>
            <button
              type="button"
              onClick={() => setActiveSheet('levels')}
              className="hover:text-[#C8437B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Niveles
            </button>
            <button
              type="button"
              onClick={() => setActiveSheet('faq')}
              className="hover:text-[#C8437B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Preguntas
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <Link
              to={user ? '/mi-dulzara' : '/registro'}
              className="dulzara-btn-berry dulzara-cta-shine dulzara-cta-berry-pulse inline-flex items-center justify-center min-h-[40px] sm:min-h-[42px] px-4 sm:px-5 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0"
            >
              {user ? 'Mi Dulzara' : 'Unirme gratis'}
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1100px] mx-auto px-5 sm:px-8 pt-7 pb-12 sm:py-14 space-y-10 sm:space-y-16">
        {/* HERO: Airy Editorial Cosmetics Composition */}
        <section className="grid grid-cols-1 lg:grid-cols-12 items-center gap-8 sm:gap-10 lg:gap-12">
          {/* Left Column: Clear Beauty Messaging + Generous Action Space */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-3.5">
              <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-[0.14em] text-[#C8437B]">
                Club oficial Dulzara
              </p>

              <h1 className="font-display text-[2rem] sm:text-[3rem] font-semibold text-[#3A1B12] leading-[1.12] tracking-[-0.015em]">
                {firstName ? (
                  <>
                    ¡Holiii,{' '}
                    <span className="italic font-medium text-[#C8437B]">{firstName}!</span>{' '}
                    Tus puntos te esperan.
                  </>
                ) : (
                  <>
                    Compra, junta puntos{' '}
                    <span className="italic font-medium text-[#C8437B]">y paga menos.</span>
                  </>
                )}
              </h1>

              <p className="text-[15px] sm:text-[1.0625rem] text-[#765A51] leading-relaxed max-w-md">
                Cada pedido en Dulzara suma{' '}
                <strong className="font-semibold text-[#3A1B12]">DulziPoints</strong> que
                canjeas como descuento real en tu próxima compra.
              </p>
            </div>

            {/* Uncluttered Primary Action + Calm Secondary Link */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-3.5 pt-1">
              <Link
                to={user ? '/mi-dulzara' : '/registro'}
                className="group dulzara-btn-cocoa dulzara-cta-shine dulzara-cta-hero w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[50px] px-7 py-3 rounded-full text-sm sm:text-[15px] font-semibold whitespace-nowrap"
              >
                <span>{user ? 'Ir a mis puntos' : 'Crear mi tarjeta gratis'}</span>
                <ArrowRight
                  className="dulzara-cta-arrow w-4 h-4 shrink-0"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </Link>

              {!user && (
                <Link
                  to="/login"
                  className="dulzara-btn-outline w-full sm:w-auto inline-flex items-center justify-center min-h-[48px] sm:min-h-[50px] px-6 py-2.5 rounded-full text-sm font-semibold whitespace-nowrap"
                >
                  Ya tengo cuenta
                </Link>
              )}
            </div>

            {/* Crystal-Clear Rules Summary */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs sm:text-[13px] font-medium text-[#765A51] pt-0.5">
              <span>100% gratis</span>
              <span className="text-[#D99BB5]" aria-hidden="true">·</span>
              <span className="tabular-nums">{formatCop(settings.copPerPoint)} = 1 punto</span>
              <span className="text-[#D99BB5]" aria-hidden="true">·</span>
              <span className="tabular-nums">Canjeas desde {minRedeem} puntos</span>
            </div>
          </div>

          {/* Right Column: Luminous Silk Tarjeta Dulzara Simulator */}
          <div className="lg:col-span-6 flex">
            <div className="dulzara-points-card w-full rounded-[28px] p-5 sm:p-7 flex flex-col justify-between gap-5 sm:gap-6">
              {/* Card Header with Official Logo */}
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#A43868]">
                    Simulador interactivo
                  </p>
                  <p className="font-display text-[17px] sm:text-lg font-semibold text-[#3A1B12]">
                    Mira cuántos puntos ganas
                  </p>
                </div>
                <img
                  src={OFFICIAL_DULZARA_LOGO}
                  alt="Dulzara"
                  referrerPolicy="no-referrer"
                  className="h-11 sm:h-14 w-auto object-contain shrink-0"
                />
              </div>

              {/* Frosted Milk-Glass Balance Readout + Live Didactic Formula */}
              <div
                key={`${selectedPurchase}-${purchaseCount}`}
                className="animate-pop bg-white/92 rounded-[22px] p-5 shadow-[0_6px_22px_rgba(58,27,18,0.04)] space-y-3.5"
              >
                <div className="space-y-1.5">
                  <p className="font-display text-[2.25rem] sm:text-[2.75rem] font-semibold text-[#3A1B12] tabular-nums leading-none tracking-[-0.015em]">
                    {totalSimulatedPoints} {totalSimulatedPoints === 1 ? 'punto' : 'puntos'}
                  </p>
                  <p className="text-sm font-medium text-[#765A51] tabular-nums">
                    Valen{' '}
                    <span className="font-bold text-[#C8437B]">
                      {formatCop(totalSimulatedCop, true)}
                    </span>{' '}
                    de descuento
                  </p>
                </div>

                {/* Live Step-by-Step Didactic Equation */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] sm:text-xs font-medium text-[#5C3A2E] bg-[#FFF8F4] border border-[#F3E4DC] rounded-xl px-3 py-2 tabular-nums">
                  <span>
                    {purchaseCount === 1
                      ? `Compra de ${formatCop(selectedPurchase)}`
                      : `${purchaseCount} compras de ${formatCop(selectedPurchase)}`}
                  </span>
                  <span className="text-[#C8437B] font-bold" aria-hidden="true">→</span>
                  <span className="font-semibold text-[#3A1B12]">
                    {totalSimulatedPoints} {totalSimulatedPoints === 1 ? 'punto' : 'puntos'}
                  </span>
                  <span className="text-[#C8437B] font-bold" aria-hidden="true">→</span>
                  <span className="font-bold text-[#C8437B]">
                    {formatCop(totalSimulatedCop)} de ahorro
                  </span>
                </div>

                {/* Live Progress Bar toward First Redemption */}
                <div className="space-y-2">
                  <div className="w-full h-2.5 rounded-full bg-[#FCE8F1] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        rewardUnlocked
                          ? 'bg-gradient-to-r from-[#289B61] to-[#1E754B]'
                          : 'bg-gradient-to-r from-[#F39BC0] to-[#C8437B]'
                      }`}
                      style={{ width: `${rewardProgressPercent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    {rewardUnlocked ? (
                      <span className="inline-flex items-center gap-1.5 text-[#1E754B]">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        ¡Listo! Ya puedes canjear
                      </span>
                    ) : (
                      <span className="text-[#9E6B18] tabular-nums">
                        Faltan {pointsMissing} {pointsMissing === 1 ? 'punto' : 'puntos'} para canjear
                      </span>
                    )}
                    <span className="text-[#765A51] tabular-nums shrink-0">
                      {rewardProgressPercent}%
                    </span>
                  </div>
                </div>
              </div>

              {/* Clean, Breathable Controls */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#5C3A2E] whitespace-nowrap">
                    <span className="sm:hidden">Prueba aquí</span>
                    <span className="hidden sm:inline">Elige un monto para probar</span>
                  </span>
                  <div
                    role="group"
                    aria-label="Cantidad de compras"
                    className="inline-flex items-center gap-0.5 bg-white/75 p-0.5 sm:p-1 rounded-full shrink-0"
                  >
                    {[1, 2, 3].map((count) => {
                      const active = purchaseCount === count;
                      return (
                        <button
                          key={count}
                          type="button"
                          onClick={() => setPurchaseCount(count)}
                          aria-pressed={active}
                          className={`min-h-[28px] sm:min-h-[30px] px-2.5 rounded-full text-[11px] sm:text-xs font-semibold transition-all duration-150 active:scale-95 cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-[#3A1B12] text-[#FFFBF8] shadow-xs'
                              : 'text-[#765A51] hover:text-[#3A1B12]'
                          }`}
                        >
                          {count === 1 ? '1 compra' : `${count} compras`}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  role="group"
                  aria-label="Simular puntos según monto de compra"
                  className="grid grid-cols-4 gap-2"
                >
                  {SAMPLE_PURCHASES.map((amount) => {
                    const active = selectedPurchase === amount;
                    return (
                      <button
                        key={amount}
                        type="button"
                        onClick={() => setSelectedPurchase(amount)}
                        aria-pressed={active}
                        className={`min-h-[42px] px-1.5 py-2 rounded-full text-xs sm:text-[13px] font-semibold tabular-nums transition-all duration-150 active:scale-95 cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-[#C8437B] text-white shadow-[0_6px_14px_rgba(200,67,123,0.28)] scale-[1.03]'
                            : 'bg-white/88 text-[#3A1B12] hover:bg-white hover:-translate-y-0.5'
                        }`}
                      >
                        {formatCop(amount)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 2: Serene 3-Step Journey (Single Clean Card on Mobile, 3 Airy Cards on Desktop) */}
        <section aria-labelledby="steps-heading" className="space-y-4 sm:space-y-6">
          <div className="flex items-baseline justify-between gap-4">
            <h2
              id="steps-heading"
              className="font-display text-[1.45rem] sm:text-[1.9rem] font-semibold text-[#3A1B12] tracking-[-0.01em]"
            >
              Así de fácil funciona
            </h2>
            <button
              type="button"
              onClick={() => setActiveSheet('how')}
              className="text-xs sm:text-sm font-semibold text-[#C8437B] hover:underline cursor-pointer whitespace-nowrap"
            >
              Ver detalles →
            </button>
          </div>

          {/* Mobile: Unified calm interactive card — tap any step to see a real example */}
          <div className="md:hidden dulzara-card rounded-[26px] divide-y divide-[#F3E5DE] overflow-hidden">
            {steps.map((step) => {
              const Icon = step.icon;
              const isOpen = openStep === step.number;
              return (
                <button
                  key={step.number}
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenStep(isOpen ? null : step.number)}
                  className="w-full p-5 text-left transition-colors hover:bg-[#FFFBF8] cursor-pointer"
                >
                  <div className="flex items-start gap-4">
                    <div
                      className={`w-11 h-11 rounded-2xl ${step.iconBg} flex items-center justify-center shrink-0`}
                    >
                      <Icon className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
                    </div>
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-display text-[17px] font-semibold text-[#3A1B12] leading-snug">
                          {step.number}. {step.title}
                        </p>
                        <ChevronDown
                          className={`w-4 h-4 text-[#C8437B] shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </div>
                      <p className="text-[13.5px] text-[#765A51] leading-relaxed tabular-nums">
                        {step.description}
                      </p>
                    </div>
                  </div>
                  {isOpen && (
                    <p className="animate-view-in mt-3.5 ml-[60px] text-xs font-medium text-[#5C3A2E] bg-[#FFF6F0] border border-[#F4DFD5] rounded-2xl px-3.5 py-2.5 leading-relaxed tabular-nums">
                      {step.example}
                    </p>
                  )}
                </button>
              );
            })}
          </div>

          {/* Desktop: 3 serene airy interactive cards */}
          <div className="hidden md:grid md:grid-cols-3 gap-5">
            {steps.map((step) => {
              const Icon = step.icon;
              const isOpen = openStep === step.number;
              return (
                <button
                  key={step.number}
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenStep(isOpen ? null : step.number)}
                  className="dulzara-card dulzara-interactive rounded-[26px] p-6 text-left space-y-4 flex flex-col justify-between cursor-pointer"
                >
                  <div className="space-y-4 w-full">
                    <div className="flex items-center justify-between gap-2">
                      <div
                        className={`w-11 h-11 rounded-2xl ${step.iconBg} flex items-center justify-center shrink-0`}
                      >
                        <Icon className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#C8437B]">
                        {isOpen ? 'Ocultar' : 'Ver ejemplo'}
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      <p className="font-display text-lg font-semibold text-[#3A1B12]">
                        {step.number}. {step.title}
                      </p>
                      <p className="text-sm text-[#765A51] leading-relaxed tabular-nums">
                        {step.description}
                      </p>
                    </div>
                  </div>
                  {isOpen && (
                    <p className="animate-view-in text-xs font-medium text-[#5C3A2E] bg-[#FFF6F0] border border-[#F4DFD5] rounded-2xl px-3.5 py-2.5 leading-relaxed tabular-nums">
                      {step.example}
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* SECTION 3: Besties & Niveles — Full-width Airy Cards on Mobile, 2 Balanced Columns on Desktop */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
          <button
            type="button"
            onClick={() => setActiveSheet('besties')}
            className="dulzara-peach-card dulzara-interactive rounded-[26px] p-5 sm:p-6 text-left flex items-center sm:items-start sm:flex-col justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-start gap-4 sm:flex-col sm:gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-white/90 text-[#C05D39] flex items-center justify-center shrink-0 shadow-[0_2px_10px_rgba(192,93,57,0.08)]">
                <HeartHandshake className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
              </div>
              <div className="space-y-1 min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#C05D39]">
                  Dulzara Besties
                </p>
                <p className="font-display text-[19px] sm:text-[21px] font-semibold text-[#3A1B12] leading-snug">
                  Invita y gana +{settings.referralReferrerPoints} puntos
                </p>
                <p className="text-[13.5px] sm:text-sm text-[#765A51] leading-relaxed tabular-nums">
                  Tu amiga ahorra {formatCop(settings.referralNewCustomerDiscountCop)} y tú recibes {formatCop(referralRewardCop)}.
                </p>
              </div>
            </div>

            <ChevronRight className="w-5 h-5 text-[#C05D39] shrink-0 sm:hidden" aria-hidden="true" />
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-[#C05D39] pt-1">
              Ver cómo funciona <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSheet('levels')}
            className="dulzara-lilac-card dulzara-interactive rounded-[26px] p-5 sm:p-6 text-left flex items-center sm:items-start sm:flex-col justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-start gap-4 sm:flex-col sm:gap-3.5 min-w-0 w-full">
              <div className="w-11 h-11 rounded-2xl bg-white/90 text-[#7049A6] flex items-center justify-center shrink-0 shadow-[0_2px_10px_rgba(112,73,166,0.08)]">
                <Gem className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
              </div>
              <div className="space-y-1 min-w-0 flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#7049A6]">
                  Niveles del club
                </p>
                <p className="font-display text-[19px] sm:text-[21px] font-semibold text-[#3A1B12] leading-snug">
                  Sweet · Glow · VIP
                </p>
                <p className="text-[13.5px] sm:text-sm text-[#765A51] leading-relaxed">
                  Cada compra te acerca a detalles y beneficios exclusivos.
                </p>
              </div>
            </div>

            <ChevronRight className="w-5 h-5 text-[#7049A6] shrink-0 sm:hidden" aria-hidden="true" />
            <div className="hidden sm:block w-full h-2 rounded-full bg-white/85 overflow-hidden mt-1">
              <div className="h-full w-[66%] rounded-full bg-gradient-to-r from-[#F39BC0] via-[#C8437B] to-[#7049A6]" />
            </div>
          </button>
        </section>
      </main>

      {/* Calm, Spacious Footer */}
      <footer className="border-t border-[#F1E3DC] bg-[#FFFBF8]">
        <div className="max-w-[1100px] mx-auto px-5 sm:px-8 py-7 flex flex-wrap items-center justify-between gap-4 text-sm font-medium text-[#765A51]">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <a
              href={settings.storeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#3A1B12] font-semibold hover:text-[#C8437B] transition-colors py-1 whitespace-nowrap"
            >
              Dulzara Store
              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </a>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 hover:text-[#1E754B] transition-colors py-1 whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4" aria-hidden="true" />
              WhatsApp
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <button
              type="button"
              onClick={() => setActiveSheet('faq')}
              className="hover:text-[#3A1B12] transition-colors py-1 cursor-pointer"
            >
              Preguntas
            </button>
            <Link to="/terminos" className="hover:text-[#3A1B12] transition-colors py-1">
              Términos
            </Link>
            <Link to="/privacidad" className="hover:text-[#3A1B12] transition-colors py-1">
              Privacidad
            </Link>
            <Link to="/admin" className="hover:text-[#3A1B12] transition-colors py-1">
              Admin
            </Link>
          </div>
        </div>
      </footer>

      {/* On-Demand Sheet: How It Works & Benefits */}
      <BottomSheet
        open={activeSheet === 'how'}
        onClose={() => setActiveSheet(null)}
        title="Cómo funciona Dulzara Rewards"
        subtitle="Simple, claro y pensado para tus compras reales"
      >
        <div className="space-y-3">
          <div className="bg-[#FCE8F1]/65 border border-[#F5CEE0] rounded-2xl p-4 space-y-1">
            <p className="text-sm font-semibold text-[#3A1B12]">01 · Compra con tu ID</p>
            <p className="text-sm text-[#765A51] leading-relaxed">
              Al comprar en Dulzara Store o WhatsApp comparte tu código personal de miembro.
            </p>
          </div>
          <div className="dulzara-peach-card rounded-2xl p-4 space-y-1">
            <p className="text-sm font-semibold text-[#3A1B12] tabular-nums">
              02 · Acumula DulziPoints
            </p>
            <p className="text-sm text-[#765A51] leading-relaxed tabular-nums">
              Recibes 1 punto por cada {formatCop(settings.copPerPoint)} elegibles, más +{settings.welcomeBonusPoints} puntos de bienvenida en tu primera compra.
            </p>
          </div>
          <div className="dulzara-honey-card rounded-2xl p-4 space-y-1">
            <p className="text-sm font-semibold text-[#3A1B12] tabular-nums">
              03 · Úsalos como descuento
            </p>
            <p className="text-sm text-[#765A51] leading-relaxed tabular-nums">
              Desde {settings.minRedeemPoints} puntos en compras desde {formatCop(settings.minRedeemOrderCop)} (hasta {settings.maxRedeemDiscountPercent}% de ahorro). Vigencia de {settings.pointsExpirationDays} días.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-2">
          <Link
            to={user ? '/mi-dulzara' : '/registro'}
            className="dulzara-btn-berry dulzara-cta-shine flex-1 min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center"
          >
            {user ? 'Ir a Mi Dulzara' : 'Crear mi tarjeta gratis'}
          </Link>
          <button
            type="button"
            onClick={() => setActiveSheet('faq')}
            className="dulzara-btn-outline min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold cursor-pointer"
          >
            Ver preguntas
          </button>
        </div>
      </BottomSheet>

      {/* On-Demand Sheet: Dulzara Besties */}
      <BottomSheet
        open={activeSheet === 'besties'}
        onClose={() => setActiveSheet(null)}
        title="Dulzara Besties"
        subtitle="Invita a tus amigas y reciban un detalle especial"
      >
        <div className="grid grid-cols-2 gap-3.5">
          <div className="dulzara-points-card rounded-2xl p-4">
            <p className="text-xs font-semibold text-[#A43868]">Para ti</p>
            <p className="font-display text-2xl font-semibold text-[#3A1B12] tabular-nums mt-1">
              +{settings.referralReferrerPoints} puntos
            </p>
            <p className="text-xs font-medium text-[#765A51] tabular-nums mt-0.5">
              {formatCop(referralRewardCop, true)}
            </p>
          </div>

          <div className="dulzara-peach-card rounded-2xl p-4">
            <p className="text-xs font-semibold text-[#C05D39]">Para tu amiga</p>
            <p className="font-display text-2xl font-semibold text-[#3A1B12] tabular-nums mt-1">
              {formatCop(settings.referralNewCustomerDiscountCop)}
            </p>
            <p className="text-xs font-medium text-[#765A51] tabular-nums mt-0.5">
              En compra desde {formatCop(settings.referralMinOrderCop)}
            </p>
          </div>
        </div>

        <p className="text-sm text-[#765A51] leading-relaxed">
          Tras tu primera compra validada recibes tu código personal. Si llegaste con un código{' '}
          <strong className="font-semibold text-[#3A1B12]">BESTIE-XXXXX</strong>, guárdalo al crear tu cuenta.
        </p>

        <Link
          to={user ? '/mi-dulzara' : '/registro'}
          className="dulzara-btn-cocoa dulzara-cta-shine w-full min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center"
        >
          {user ? 'Ver mi código en Mi Dulzara' : 'Unirme y obtener mi código'}
        </Link>
      </BottomSheet>

      {/* On-Demand Sheet: Tiers */}
      <BottomSheet
        open={activeSheet === 'levels'}
        onClose={() => setActiveSheet(null)}
        title="Niveles del club"
        subtitle={
          settings.tiersEnabled
            ? 'Evoluciona con tus compras de los últimos 12 meses'
            : 'Todas iniciamos en Dulzara Sweet durante la etapa inicial'
        }
      >
        <div className="space-y-3">
          {DEFAULT_TIERS.map((tier, idx) => {
            const cardTone =
              idx === 0
                ? 'bg-[#FCE8F1]/65 border border-[#F5CEE0]'
                : idx === 1
                  ? 'dulzara-honey-card'
                  : 'dulzara-lilac-card';
            return (
              <div key={tier.tierId} className={`${cardTone} rounded-2xl p-4`}>
                <div className="flex items-baseline justify-between gap-2 mb-2">
                  <p className="font-display text-base font-semibold text-[#3A1B12]">
                    {tier.name}
                  </p>
                  <span className="text-xs font-semibold text-[#765A51] tabular-nums">
                    {tier.minSpend12mCop === 0
                      ? 'Inicial'
                      : `Desde ${formatCop(tier.minSpend12mCop)}`}
                  </span>
                </div>
                <ul className="space-y-1 text-sm text-[#765A51]">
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

      {/* On-Demand Sheet: FAQ */}
      <BottomSheet
        open={activeSheet === 'faq'}
        onClose={() => setActiveSheet(null)}
        title="Preguntas frecuentes"
        subtitle="Todo claro antes de empezar"
      >
        <div className="divide-y divide-[#F1E3DC]">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="py-3">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full min-h-[42px] flex items-center justify-between gap-3 text-left text-sm font-semibold text-[#3A1B12] cursor-pointer"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#C8437B] shrink-0 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <p className="pt-1.5 text-sm text-[#765A51] leading-relaxed pr-4">
                    {item.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </BottomSheet>
    </div>
  );
}
