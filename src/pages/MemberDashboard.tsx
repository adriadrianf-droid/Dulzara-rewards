import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { sendEmailVerification } from 'firebase/auth';
import { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Gem,
  Gift,
  HeartHandshake,
  Home,
  MessageCircle,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  User,
} from 'lucide-react';
import { BrandMark, OFFICIAL_DULZARA_LOGO } from '../components/BrandMark';
import {
  BenefitsMenuSheet,
  EarnPointsSheet,
  LevelsSheet,
  NotificationsSheet,
  UsePointsSheet,
} from '../components/member/MemberActionSheets';
import { ProfileSection } from '../components/member/ProfileSection';
import { useAuth } from '../context/AuthContext';
import { formatFriendlyFirebaseError } from '../lib/firebase';
import {
  fetchMemberNotificationsPage,
  fetchMemberOrdersPage,
  fetchMemberReferralsPage,
  fetchMemberTransactionsPage,
  markNotificationAsRead,
} from '../services/firestoreService';
import {
  NotificationItem,
  OrderRecord,
  PointsTransaction,
  ReferralRecord,
} from '../types/loyalty';
import {
  buildWhatsappContactUrl,
  calculatePointsCopValue,
  computeTierProgress,
  DEFAULT_TIERS,
  formatCop,
  getTierLabel,
} from '../utils/loyaltyRules';
import {
  buildBestiesShareUrl,
  computeRewardMilestone,
} from '../utils/rewardUiHelpers';

type AppTab = 'inicio' | 'rewards' | 'besties' | 'compras' | 'perfil';

const APP_TABS: {
  id: AppTab;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: 'inicio', label: 'Inicio', icon: Home },
  { id: 'rewards', label: 'Puntos', icon: Gift },
  { id: 'besties', label: 'Besties', icon: HeartHandshake },
  { id: 'compras', label: 'Compras', icon: ShoppingBag },
  { id: 'perfil', label: 'Perfil', icon: User },
];

export function MemberDashboard() {
  const navigate = useNavigate();
  const {
    user,
    authReady,
    memberLoading,
    profile,
    loyaltyAccount,
    needsOnboarding,
    isAdmin,
    settings,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AppTab>('inicio');

  // On-demand action sheets
  const [benefitsOpen, setBenefitsOpen] = useState(false);
  const [usePointsOpen, setUsePointsOpen] = useState(false);
  const [earnPointsOpen, setEarnPointsOpen] = useState(false);
  const [levelsOpen, setLevelsOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [showBestiesSteps, setShowBestiesSteps] = useState(false);

  // Copy & verification feedback states
  const [copiedMemberCode, setCopiedMemberCode] = useState(false);
  const [copiedBestieCode, setCopiedBestieCode] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState('');

  // Strict on-demand, cursor-paginated Firestore states (zero unnecessary reads)
  const [transactions, setTransactions] = useState<PointsTransaction[]>([]);
  const [txCursor, setTxCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [txHasMore, setTxHasMore] = useState(false);
  const [txLoaded, setTxLoaded] = useState(false);

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [ordersCursor, setOrdersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [ordersLoaded, setOrdersLoaded] = useState(false);

  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [refCursor, setRefCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [refHasMore, setRefHasMore] = useState(false);
  const [refLoaded, setRefLoaded] = useState(false);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifCursor, setNotifCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [notifHasMore, setNotifHasMore] = useState(false);
  const [notifLoaded, setNotifLoaded] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'unread'>('all');

  const [sectionLoading, setSectionLoading] = useState(false);
  const [sectionError, setSectionError] = useState('');

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      navigate('/login', { state: { from: '/mi-dulzara' }, replace: true });
    } else if (needsOnboarding) {
      navigate('/completar-registro', { replace: true });
    }
  }, [authReady, user, needsOnboarding, navigate]);

  const loadTransactions = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      if (!user) return;
      setSectionLoading(true);
      setSectionError('');
      try {
        const res = await fetchMemberTransactionsPage(user.uid, 10, cursor);
        setTransactions((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setTxCursor(res.lastCursor);
        setTxHasMore(res.hasMore);
        setTxLoaded(true);
      } catch (err) {
        setSectionError(formatFriendlyFirebaseError(err));
      } finally {
        setSectionLoading(false);
      }
    },
    [user]
  );

  const loadOrders = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      if (!user) return;
      setSectionLoading(true);
      setSectionError('');
      try {
        const res = await fetchMemberOrdersPage(user.uid, 10, cursor);
        setOrders((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setOrdersCursor(res.lastCursor);
        setOrdersHasMore(res.hasMore);
        setOrdersLoaded(true);
      } catch (err) {
        setSectionError(formatFriendlyFirebaseError(err));
      } finally {
        setSectionLoading(false);
      }
    },
    [user]
  );

  const loadReferrals = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      if (!user) return;
      setSectionLoading(true);
      setSectionError('');
      try {
        const res = await fetchMemberReferralsPage(user.uid, 10, cursor);
        setReferrals((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setRefCursor(res.lastCursor);
        setRefHasMore(res.hasMore);
        setRefLoaded(true);
      } catch (err) {
        setSectionError(formatFriendlyFirebaseError(err));
      } finally {
        setSectionLoading(false);
      }
    },
    [user]
  );

  const loadNotifications = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      if (!user) return;
      setSectionLoading(true);
      setSectionError('');
      try {
        const res = await fetchMemberNotificationsPage(user.uid, 10, cursor);
        setNotifications((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNotifCursor(res.lastCursor);
        setNotifHasMore(res.hasMore);
        setNotifLoaded(true);
      } catch (err) {
        setSectionError(formatFriendlyFirebaseError(err));
      } finally {
        setSectionLoading(false);
      }
    },
    [user]
  );

  useEffect(() => {
    if (!authReady || !user || !profile) return;
    setSectionError('');
    if (activeTab === 'rewards' && !txLoaded) {
      void loadTransactions(null);
    } else if (activeTab === 'compras' && !ordersLoaded) {
      void loadOrders(null);
    } else if (activeTab === 'besties' && !refLoaded) {
      void loadReferrals(null);
    }
  }, [
    activeTab,
    authReady,
    user,
    profile,
    txLoaded,
    ordersLoaded,
    refLoaded,
    loadTransactions,
    loadOrders,
    loadReferrals,
  ]);

  const handleOpenNotifications = () => {
    setNotificationsOpen(true);
    if (!notifLoaded) {
      void loadNotifications(null);
    }
  };

  if (!authReady || memberLoading || !user || !profile) {
    return (
      <div className="min-h-screen bg-[#FFF9F5] flex flex-col items-center justify-center p-6 text-center gap-3">
        <img
          src={OFFICIAL_DULZARA_LOGO}
          alt="Dulzara Rewards"
          referrerPolicy="no-referrer"
          className="h-16 w-auto object-contain"
        />
        <p className="text-sm font-semibold text-[#785447]">Preparando tu tarjeta de puntos...</p>
      </div>
    );
  }

  const availablePoints = loyaltyAccount?.availablePoints ?? 0;
  const pendingPoints = loyaltyAccount?.pendingPoints ?? 0;
  const qualifyingSpend = loyaltyAccount?.qualifyingSpend12mCop ?? 0;
  const currentTierId = loyaltyAccount?.tierId ?? 'sweet';
  const copEquivalence = calculatePointsCopValue(
    availablePoints,
    settings.copValuePerPoint
  );
  const milestone = computeRewardMilestone(availablePoints, settings);
  const tierProgress = computeTierProgress(qualifyingSpend, DEFAULT_TIERS);
  const firstName = profile.displayName.split(' ')[0] || profile.displayName;
  const referralRewardCop = calculatePointsCopValue(
    settings.referralReferrerPoints,
    settings.copValuePerPoint
  );
  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://dulzara.vercel.app';
  const bestiesWhatsappUrl = buildBestiesShareUrl({
    referralCode: loyaltyAccount?.referralCode,
    memberCode: profile.memberCode,
    appOrigin,
    discountCop: settings.referralNewCustomerDiscountCop,
  });
  const whatsappHelpUrl = buildWhatsappContactUrl(
    settings.whatsappNumber,
    `Hola Dulzara, soy ${profile.displayName} (Miembro ${profile.memberCode}) y quiero ayuda con Dulzara Rewards.`
  );
  const unreadNotifsCount = notifications.filter((n) => !n.read).length;

  const handleCopyMemberCode = async () => {
    try {
      await navigator.clipboard.writeText(profile.memberCode);
      setCopiedMemberCode(true);
      window.setTimeout(() => setCopiedMemberCode(false), 2000);
    } catch {
      // Clipboard fallback not critical
    }
  };

  const handleCopyBestieCode = async () => {
    const codeToCopy = loyaltyAccount?.referralCode || profile.memberCode;
    try {
      await navigator.clipboard.writeText(codeToCopy);
      setCopiedBestieCode(true);
      window.setTimeout(() => setCopiedBestieCode(false), 2000);
    } catch {
      // Clipboard fallback not critical
    }
  };

  const handleResendVerification = async () => {
    setVerificationNotice('');
    try {
      await sendEmailVerification(user);
      setVerificationNotice('Te enviamos un nuevo correo de verificación.');
    } catch (err) {
      setVerificationNotice(formatFriendlyFirebaseError(err));
    }
  };

  const handleMarkRead = async (id: string) => {
    try {
      await markNotificationAsRead(id);
      setNotifications((prev) =>
        prev.map((item) => (item.id === id ? { ...item, read: true } : item))
      );
    } catch (err) {
      setSectionError(formatFriendlyFirebaseError(err));
    }
  };

  const displayProgressPercent = tierProgress.nextTier
    ? Math.max(8, tierProgress.progressPercent)
    : 100;

  return (
    <div className="min-h-screen bg-[#FFFBF8] text-[#3A1B12] flex flex-col">
      {/* Serene Branded Top App Bar */}
      <header className="sticky top-0 z-30 bg-[#FFFBF8]/92 backdrop-blur-md border-b border-[#F1E3DC]">
        <div className="max-w-[960px] mx-auto px-5 sm:px-8 h-15 sm:h-16 flex items-center justify-between gap-4">
          <Link to="/" aria-label="Dulzara Rewards">
            <BrandMark logoUrl={settings.logoUrl} brandName={settings.brandName} compact />
          </Link>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenNotifications}
              aria-label="Abrir notificaciones"
              className="relative min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center text-[#3A1B12] hover:bg-[#FCE8F1] transition-colors cursor-pointer"
            >
              <Bell className="w-[19px] h-[19px]" strokeWidth={1.8} aria-hidden="true" />
              {unreadNotifsCount > 0 && (
                <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-[#C8437B]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('perfil')}
              aria-label="Abrir mi perfil"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#FCE8F1] border border-[#F4C8DC] text-[#3A1B12] hover:bg-[#F9D6E6] flex items-center justify-center font-display font-semibold text-sm transition-colors cursor-pointer"
            >
              {firstName.slice(0, 1).toUpperCase()}
            </button>
          </div>
        </div>
      </header>

      {/* Main Breathable Canvas */}
      <main className="flex-1 pb-24 sm:pb-28">
        <div className="max-w-[960px] mx-auto px-5 sm:px-8 pt-6 sm:pt-9">
          {/* Email Verification Reminder */}
          {!user.emailVerified && (
            <div className="mb-4 p-3.5 sm:p-4 rounded-2xl dulzara-honey-card flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs sm:text-sm text-[#3B180A]">
                <p className="font-bold">Verifica tu correo electrónico</p>
                <p className="text-xs text-[#785447] mt-0.5">
                  Confirma {user.email} para proteger tu cuenta.
                </p>
                {verificationNotice && (
                  <p className="mt-1 text-xs font-bold text-[#1B7448]">{verificationNotice}</p>
                )}
              </div>
              <button
                type="button"
                onClick={handleResendVerification}
                className="dulzara-btn-white min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Reenviar correo
              </button>
            </div>
          )}

          {sectionError && (
            <div
              role="alert"
              className="mb-4 p-3.5 rounded-2xl dulzara-peach-card text-xs sm:text-sm font-semibold text-[#3B180A]"
            >
              {sectionError}
            </div>
          )}

          {/* ==================== TAB 1: INICIO (TARJETA DE PUNTOS) ==================== */}
          {activeTab === 'inicio' && (
            <div key="inicio" className="animate-view-in space-y-5 sm:space-y-6">
              {/* Warm Editorial Cosmetics Greeting */}
              <div className="space-y-1">
                <h1 className="font-display text-[1.65rem] sm:text-[2.15rem] font-semibold tracking-[-0.015em] text-[#3A1B12] leading-tight">
                  ¡Holiii,{' '}
                  <span className="italic font-medium text-[#C8437B]">{firstName}!</span>
                </h1>
                <p className="text-[13.5px] sm:text-sm text-[#765A51]">
                  Tu tarjeta Dulzara y tus descuentos en un solo lugar.
                </p>
              </div>

              {/* Protagonist Dulzara Silk Points Card */}
              <section className="dulzara-points-card rounded-[28px] p-5 sm:p-7 space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#A43868]">
                      Tu saldo DulziPoints
                    </p>
                    <p className="font-display text-[2.35rem] sm:text-5xl font-semibold text-[#3A1B12] tabular-nums tracking-[-0.015em] leading-none pt-0.5">
                      {availablePoints} puntos
                    </p>
                    <p className="text-sm font-medium text-[#765A51] tabular-nums pt-1">
                      Valen{' '}
                      <span className="font-bold text-[#C8437B]">
                        {formatCop(copEquivalence, true)}
                      </span>
                      {pendingPoints > 0 ? ` · +${pendingPoints} pendientes` : ''}
                    </p>
                  </div>

                  <img
                    src={OFFICIAL_DULZARA_LOGO}
                    alt="Dulzara"
                    referrerPolicy="no-referrer"
                    className="h-11 sm:h-14 w-auto object-contain shrink-0"
                  />
                </div>

                {/* Frosted Progress Toward First / Next Redemption */}
                <div className="bg-white/92 rounded-2xl p-4 shadow-[0_4px_16px_rgba(58,27,18,0.04)] space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    {milestone.isUnlocked ? (
                      <span className="inline-flex items-center gap-1.5 text-[#1E754B]">
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        ¡Listo! Ya puedes usar tus puntos
                      </span>
                    ) : (
                      <span className="text-[#9E6B18] tabular-nums">
                        Te faltan {milestone.pointsRemaining}{' '}
                        {milestone.pointsRemaining === 1 ? 'punto' : 'puntos'} para canjear
                      </span>
                    )}
                    <span className="text-[#765A51] tabular-nums shrink-0">
                      {milestone.progressPercent}%
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuenow={milestone.progressPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Progreso hacia tu descuento"
                    className="w-full h-2.5 rounded-full bg-[#FCE8F1] overflow-hidden"
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        milestone.isUnlocked
                          ? 'bg-gradient-to-r from-[#289B61] to-[#1E754B]'
                          : 'bg-gradient-to-r from-[#F39BC0] to-[#C8437B]'
                      }`}
                      style={{ width: `${Math.max(6, milestone.progressPercent)}%` }}
                    />
                  </div>
                </div>

                {/* Clean Pill Actions */}
                <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => setUsePointsOpen(true)}
                    className="dulzara-btn-cocoa dulzara-cta-shine dulzara-cta-hero flex-1 min-h-[46px] sm:min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Usar mis puntos
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyMemberCode}
                    className="dulzara-btn-white sm:flex-1 min-h-[44px] sm:min-h-[48px] px-5 py-2.5 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    {copiedMemberCode ? (
                      <>
                        <Check className="w-4 h-4 text-[#1E754B] shrink-0" aria-hidden="true" />
                        <span>ID copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#C8437B] shrink-0" aria-hidden="true" />
                        <span>Mi ID: {profile.memberCode}</span>
                      </>
                    )}
                  </button>
                </div>
              </section>

              {/* Two Serene Quick-Access Cards (Spacious 2-Column on Tablet/Desktop, Airy Cards on Mobile) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
                <button
                  type="button"
                  onClick={() => setActiveTab('besties')}
                  className="dulzara-peach-card dulzara-interactive rounded-[24px] p-5 text-left flex items-center sm:items-start sm:flex-col justify-between gap-4 cursor-pointer"
                >
                  <div className="flex items-center sm:items-start sm:flex-col gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-2xl bg-white/90 flex items-center justify-center text-[#C05D39] shrink-0">
                      <HeartHandshake className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-display text-[17px] sm:text-lg font-semibold text-[#3A1B12]">
                        Dulzara Besties
                      </p>
                      <p className="text-[13px] sm:text-sm text-[#765A51] leading-snug mt-0.5">
                        Invita amigas y gana +{settings.referralReferrerPoints} puntos.
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-[#C05D39] shrink-0 sm:hidden" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => setBenefitsOpen(true)}
                  className="dulzara-honey-card dulzara-interactive rounded-[24px] p-5 text-left flex items-center sm:items-start sm:flex-col justify-between gap-4 cursor-pointer"
                >
                  <div className="flex items-center sm:items-start sm:flex-col gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-2xl bg-white/90 flex items-center justify-center text-[#9E6B18] shrink-0">
                      <Gift className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-display text-[17px] sm:text-lg font-semibold text-[#3A1B12]">
                        Mis beneficios
                      </p>
                      <p className="text-[13px] sm:text-sm text-[#765A51] leading-snug mt-0.5">
                        Cómo sumar y usar tus puntos.
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-[#9E6B18] shrink-0 sm:hidden" aria-hidden="true" />
                </button>
              </div>

              {/* Soft Orchid Lilac Level Progress Card */}
              <button
                type="button"
                onClick={() => setLevelsOpen(true)}
                className="dulzara-lilac-card dulzara-interactive w-full rounded-[24px] p-5 text-left space-y-3.5 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-2xl bg-white/90 flex items-center justify-center text-[#7049A6] shrink-0">
                      <Gem className="w-5 h-5" strokeWidth={1.8} aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-display text-[17px] sm:text-lg font-semibold text-[#3A1B12] truncate">
                        Nivel {tierProgress.currentTier.name}
                      </p>
                      <p className="text-[13px] sm:text-sm text-[#765A51] truncate">
                        {tierProgress.nextTier
                          ? `Faltan ${formatCop(tierProgress.remainingCop)} para ${tierProgress.nextTier.name}`
                          : '¡Estás en nuestro nivel máximo Dulzara VIP!'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-[#7049A6] shrink-0" aria-hidden="true" />
                </div>

                <div
                  role="progressbar"
                  aria-valuenow={displayProgressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Progreso hacia tu siguiente nivel"
                  className="w-full h-2.5 rounded-full bg-white/85 overflow-hidden"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#F39BC0] via-[#C8437B] to-[#7049A6] transition-all duration-300"
                    style={{ width: `${displayProgressPercent}%` }}
                  />
                </div>
              </button>
            </div>
          )}

          {/* ==================== TAB 2: PUNTOS (REWARDS) ==================== */}
          {activeTab === 'rewards' && (
            <div key="rewards" className="animate-view-in space-y-5">
              <div className="space-y-1">
                <h1 className="font-display text-2xl sm:text-[1.75rem] font-bold text-[#3B180A]">
                  Mis puntos
                </h1>
                <p className="text-sm text-[#785447]">
                  Consulta tu historial real de DulziPoints ganados y usados.
                </p>
              </div>

              <section className="dulzara-points-card rounded-[26px] p-5 sm:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-extrabold text-[#9A3362]">Disponibles ahora</p>
                    <p className="font-display text-4xl font-bold text-[#3B180A] tabular-nums mt-1 leading-none">
                      {availablePoints} puntos
                    </p>
                    <p className="text-sm font-semibold text-[#785447] tabular-nums mt-1.5">
                      Equivalentes a {formatCop(copEquivalence, true)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLevelsOpen(true)}
                    className="dulzara-btn-white px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer shrink-0"
                  >
                    {getTierLabel(currentTierId)}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setUsePointsOpen(true)}
                    className="dulzara-btn-cocoa dulzara-cta-shine min-h-[46px] px-4 py-2 rounded-full text-sm font-semibold cursor-pointer"
                  >
                    Usar puntos
                  </button>
                  <button
                    type="button"
                    onClick={() => setEarnPointsOpen(true)}
                    className="dulzara-btn-white min-h-[46px] px-4 py-2 rounded-full text-sm font-semibold cursor-pointer"
                  >
                    Ganar más
                  </button>
                </div>
              </section>

              {/* Real Paginated Points Movements */}
              <section className="dulzara-card rounded-[24px] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#F2DFD5] flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#3B180A]">
                    Movimientos recientes
                  </h2>
                  <span className="text-xs font-bold text-[#785447] tabular-nums">
                    {transactions.length} registros
                  </span>
                </div>

                {sectionLoading && !txLoaded ? (
                  <p className="p-8 text-center text-sm text-[#785447]">
                    Cargando movimientos...
                  </p>
                ) : transactions.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <div className="w-11 h-11 rounded-2xl bg-[#FFF0F6] text-[#D44785] mx-auto flex items-center justify-center">
                      <Sparkles className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <p className="font-display text-base font-bold text-[#3B180A]">
                      Aún no tienes movimientos
                    </p>
                    <p className="text-sm text-[#785447] max-w-xs mx-auto leading-relaxed">
                      Comparte tu ID <strong className="font-bold text-[#3B180A]">{profile.memberCode}</strong> en tu próxima compra para empezar a sumar puntos.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F2DFD5]">
                    {transactions.map((tx) => (
                      <div
                        key={tx.id}
                        className="px-5 py-4 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#3B180A] truncate">
                            {tx.description}
                          </p>
                          <p className="text-xs text-[#785447] mt-0.5">
                            Estado: {tx.status}
                          </p>
                        </div>
                        <div className="text-right tabular-nums shrink-0">
                          <p
                            className={`text-sm font-extrabold ${
                              tx.pointsDelta >= 0 ? 'text-[#1B7448]' : 'text-[#D44785]'
                            }`}
                          >
                            {tx.pointsDelta >= 0 ? `+${tx.pointsDelta}` : tx.pointsDelta}{' '}
                            {Math.abs(tx.pointsDelta) === 1 ? 'punto' : 'puntos'}
                          </p>
                          <p className="text-xs text-[#785447]">
                            {formatCop(Math.abs(tx.copEquivalent), true)}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {txHasMore && (
                  <div className="p-4 border-t border-[#F2DFD5] text-center">
                    <button
                      type="button"
                      disabled={sectionLoading}
                      onClick={() => void loadTransactions(txCursor)}
                      className="text-sm font-bold text-[#D44785] hover:underline min-h-[40px] px-4 cursor-pointer"
                    >
                      {sectionLoading ? 'Cargando...' : 'Ver más movimientos'}
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ==================== TAB 3: BESTIES ==================== */}
          {activeTab === 'besties' && (
            <div key="besties" className="animate-view-in space-y-5">
              <div className="space-y-1">
                <h1 className="font-display text-2xl sm:text-[1.75rem] font-bold text-[#3B180A]">
                  Dulzara Besties
                </h1>
                <p className="text-sm text-[#785447]">
                  Comparte tu código con tus amigas y las dos ganan beneficios.
                </p>
              </div>

              <section className="dulzara-peach-card rounded-[26px] p-5 sm:p-6 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-white/85 rounded-2xl p-4">
                    <p className="text-xs font-bold text-[#D44785]">Tú recibes</p>
                    <p className="font-display text-2xl font-semibold text-[#3A1B12] tabular-nums mt-0.5">
                      +{settings.referralReferrerPoints} puntos
                    </p>
                    <p className="text-xs font-semibold text-[#785447] tabular-nums">
                      {formatCop(referralRewardCop, true)}
                    </p>
                  </div>

                  <div className="bg-white/85 rounded-2xl p-4">
                    <p className="text-xs font-bold text-[#C75930]">Tu amiga recibe</p>
                    <p className="font-display text-2xl font-bold text-[#3B180A] tabular-nums mt-0.5">
                      {formatCop(settings.referralNewCustomerDiscountCop)}
                    </p>
                    <p className="text-xs font-semibold text-[#785447]">En su 1ª compra</p>
                  </div>
                </div>

                {/* Personal Code Box */}
                <div className="bg-white/95 rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-xs font-semibold text-[#785447]">
                      {loyaltyAccount?.referralCode
                        ? 'Tu código personal Bestie'
                        : 'Se activará tras tu primera compra'}
                    </p>
                    <p className="font-display text-lg font-bold text-[#3B180A] mt-0.5">
                      {loyaltyAccount?.referralCode || profile.memberCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyBestieCode}
                    className="dulzara-btn-outline min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedBestieCode ? (
                      <>
                        <Check className="w-4 h-4 text-[#1B7448]" aria-hidden="true" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 text-[#D44785]" aria-hidden="true" />
                        Copiar código
                      </>
                    )}
                  </button>
                </div>

                <a
                  href={bestiesWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dulzara-btn-cocoa dulzara-cta-shine w-full min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2"
                >
                  <MessageCircle className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                  Invitar por WhatsApp
                </a>
              </section>

              {/* Collapsible How-It-Works */}
              <div className="dulzara-card rounded-[22px] overflow-hidden">
                <button
                  type="button"
                  aria-expanded={showBestiesSteps}
                  onClick={() => setShowBestiesSteps((v) => !v)}
                  className="w-full min-h-[52px] px-5 py-3 flex items-center justify-between gap-3 text-left text-sm font-bold text-[#3B180A] cursor-pointer"
                >
                  <span>¿Cómo funciona Dulzara Besties?</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#C75930] transition-transform ${
                      showBestiesSteps ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {showBestiesSteps && (
                  <div className="px-5 pb-4 pt-2 border-t border-[#F2DFD5] space-y-2 text-sm text-[#785447] leading-relaxed">
                    <p>1. Comparte tu código personal por WhatsApp.</p>
                    <p className="tabular-nums">
                      2. Tu amiga realiza su primera compra elegible desde {formatCop(settings.referralMinOrderCop)}.
                    </p>
                    <p>3. Al entregarse su pedido, tus puntos se acreditan automáticamente.</p>
                    {profile.referredByCode && (
                      <p className="pt-1 text-[#3B180A]">
                        Te invitó el código: <strong className="font-bold">{profile.referredByCode}</strong>
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Real Paginated Referrals List */}
              <section className="dulzara-card rounded-[24px] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#F2DFD5] flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#3B180A]">
                    Amigas invitadas
                  </h2>
                  <span className="text-xs font-bold text-[#785447] tabular-nums">
                    {referrals.length}
                  </span>
                </div>

                {sectionLoading && !refLoaded ? (
                  <p className="p-8 text-center text-sm text-[#785447]">
                    Cargando invitaciones...
                  </p>
                ) : referrals.length === 0 ? (
                  <div className="p-8 text-center space-y-1.5">
                    <p className="font-display text-base font-bold text-[#3B180A]">
                      Aún no tienes amigas registradas
                    </p>
                    <p className="text-sm text-[#785447]">
                      Comparte tu código arriba para empezar a sumar juntas.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F2DFD5]">
                    {referrals.map((ref) => (
                      <div
                        key={ref.id}
                        className="px-5 py-4 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-bold text-[#3B180A]">
                            {ref.referredDisplayLabel}
                          </p>
                          <p className="text-xs text-[#785447] mt-0.5">
                            Estado: {ref.status}
                          </p>
                        </div>
                        <span className="text-sm font-extrabold text-[#1E754B] tabular-nums">
                          +{ref.rewardPoints} {ref.rewardPoints === 1 ? 'punto' : 'puntos'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {refHasMore && (
                  <div className="p-4 border-t border-[#F2DFD5] text-center">
                    <button
                      type="button"
                      onClick={() => void loadReferrals(refCursor)}
                      className="text-sm font-bold text-[#D44785] hover:underline min-h-[40px] px-4 cursor-pointer"
                    >
                      Ver más invitaciones
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ==================== TAB 4: COMPRAS ==================== */}
          {activeTab === 'compras' && (
            <div key="compras" className="animate-view-in space-y-5">
              <div className="space-y-1">
                <h1 className="font-display text-2xl sm:text-[1.75rem] font-bold text-[#3B180A]">
                  Mis compras
                </h1>
                <p className="text-sm text-[#785447]">
                  Compra en Dulzara Store y consulta tus pedidos validados.
                </p>
              </div>

              <div className="dulzara-honey-card rounded-[24px] p-5 space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-xs font-bold text-[#A56810]">Tu ID al comprar</p>
                    <p className="font-display text-lg font-bold text-[#3B180A] mt-0.5">
                      {profile.memberCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyMemberCode}
                    className="dulzara-btn-white min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedMemberCode ? (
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

                <a
                  href={settings.storeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dulzara-btn-berry dulzara-cta-shine w-full min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  Ir a Dulzara Store
                  <ArrowUpRight className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                </a>
              </div>

              {/* Real Paginated Orders History */}
              <section className="dulzara-card rounded-[24px] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#F2DFD5] flex items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#3B180A]">
                    Pedidos registrados
                  </h2>
                  <span className="text-xs font-bold text-[#785447] tabular-nums">
                    {orders.length}
                  </span>
                </div>

                {sectionLoading && !ordersLoaded ? (
                  <p className="p-8 text-center text-sm text-[#785447]">
                    Cargando tus compras...
                  </p>
                ) : orders.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <p className="font-display text-base font-bold text-[#3B180A]">
                      Aún no tienes compras registradas
                    </p>
                    <p className="text-sm text-[#785447] max-w-xs mx-auto leading-relaxed">
                      Al comprar en tienda o WhatsApp comparte tu ID para que nuestro equipo valide tus puntos.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F2DFD5]">
                    {orders.map((ord) => (
                      <div
                        key={ord.id}
                        className="px-5 py-4 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#3B180A]">
                            Pedido #{ord.externalOrderId}
                          </p>
                          <p className="text-xs text-[#785447] mt-0.5">
                            Pago: {ord.paymentStatus} · Entrega: {ord.deliveryStatus}
                          </p>
                        </div>
                        <div className="text-right tabular-nums shrink-0">
                          <p className="text-sm font-bold text-[#3B180A]">
                            {formatCop(ord.eligibleSubtotalCop, true)}
                          </p>
                          <p className="text-xs font-extrabold text-[#1E754B]">
                            +{ord.pointsCalculated}{' '}
                            {ord.pointsCalculated === 1 ? 'punto' : 'puntos'}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {ordersHasMore && (
                  <div className="p-4 border-t border-[#F2DFD5] text-center">
                    <button
                      type="button"
                      disabled={sectionLoading}
                      onClick={() => void loadOrders(ordersCursor)}
                      className="text-sm font-bold text-[#D44785] hover:underline min-h-[40px] px-4 cursor-pointer"
                    >
                      {sectionLoading ? 'Cargando...' : 'Ver más compras'}
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ==================== TAB 5: PERFIL ==================== */}
          {activeTab === 'perfil' && (
            <div key="perfil" className="animate-view-in space-y-5">
              {/* Warm Member Pass Header */}
              <div className="dulzara-points-card rounded-[24px] p-5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="font-display text-xl font-bold text-[#3B180A] truncate">
                    {profile.displayName}
                  </h1>
                  <p className="text-sm font-semibold text-[#785447] mt-0.5">
                    {getTierLabel(currentTierId)} · {profile.memberCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyMemberCode}
                  aria-label="Copiar mi ID de miembro"
                  className="dulzara-btn-white min-h-[40px] px-4 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedMemberCode ? (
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

              {/* Clean Options List */}
              <div className="dulzara-card rounded-[24px] divide-y divide-[#F2DFD5] overflow-hidden">
                <button
                  type="button"
                  onClick={handleOpenNotifications}
                  className="w-full min-h-[56px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FFF9F5] transition-colors text-left cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-xl bg-[#FFF0F6] text-[#D44785] flex items-center justify-center">
                      <Bell className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                    </span>
                    <span className="text-sm font-bold text-[#3B180A]">
                      Notificaciones y avisos
                    </span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#9E7C70]" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => setLevelsOpen(true)}
                  className="w-full min-h-[56px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FFF9F5] transition-colors text-left cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-xl bg-[#F4ECFF] text-[#6E45A6] flex items-center justify-center">
                      <Gem className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                    </span>
                    <span className="text-sm font-bold text-[#3B180A]">
                      Niveles y beneficios ({getTierLabel(currentTierId)})
                    </span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#9E7C70]" aria-hidden="true" />
                </button>

                <a
                  href={whatsappHelpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[56px] px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#FFF9F5] transition-colors text-left"
                >
                  <span className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-xl bg-[#E6F7EE] text-[#1B7448] flex items-center justify-center">
                      <MessageCircle className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                    </span>
                    <span className="text-sm font-bold text-[#3B180A]">
                      Ayuda por WhatsApp
                    </span>
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-[#9E7C70]" aria-hidden="true" />
                </a>

                {isAdmin && (
                  <Link
                    to="/admin"
                    className="w-full min-h-[56px] px-5 py-3 flex items-center justify-between gap-3 bg-[#FFF0E4]/70 hover:bg-[#FFF0E4] transition-colors text-left"
                  >
                    <span className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-xl bg-[#3B180A] text-[#FFF9F5] flex items-center justify-center">
                        <ShieldCheck className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                      </span>
                      <span className="text-sm font-bold text-[#3B180A]">
                        Panel administrativo
                      </span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#3B180A]" aria-hidden="true" />
                  </Link>
                )}
              </div>

              {/* Editable Profile, Preferences & Ley 1581 Privacy */}
              <ProfileSection />
            </div>
          )}
        </div>
      </main>

      {/* Serene 5-Tab Bottom Navigation Bar */}
      <nav
        aria-label="Navegación principal Mi Dulzara"
        className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#F1E3DC] pb-safe"
      >
        <div className="grid grid-cols-5 max-w-[960px] mx-auto px-2 pt-2 pb-1.5">
          {APP_TABS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-1 rounded-2xl transition-colors cursor-pointer ${
                  active
                    ? 'text-[#C8437B]'
                    : 'text-[#8C7168] hover:text-[#3A1B12]'
                }`}
              >
                <Icon
                  className="w-[20px] h-[20px]"
                  strokeWidth={active ? 2.1 : 1.7}
                  aria-hidden="true"
                />
                <span
                  className={`text-[11px] leading-tight whitespace-nowrap ${
                    active ? 'font-bold' : 'font-medium'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* On-Demand Action Sheets */}
      <BenefitsMenuSheet
        open={benefitsOpen}
        onClose={() => setBenefitsOpen(false)}
        onOpenUsePoints={() => setUsePointsOpen(true)}
        onOpenEarnPoints={() => setEarnPointsOpen(true)}
        onOpenLevels={() => setLevelsOpen(true)}
        storeUrl={settings.storeUrl}
        minRedeemPoints={settings.minRedeemPoints}
      />

      <UsePointsSheet
        open={usePointsOpen}
        onClose={() => setUsePointsOpen(false)}
        availablePoints={availablePoints}
        settings={settings}
        memberCode={profile.memberCode}
        whatsappHelpUrl={whatsappHelpUrl}
      />

      <EarnPointsSheet
        open={earnPointsOpen}
        onClose={() => setEarnPointsOpen(false)}
        memberCode={profile.memberCode}
        copiedCode={copiedMemberCode}
        onCopyMemberCode={() => void handleCopyMemberCode()}
        onGoToBesties={() => setActiveTab('besties')}
        settings={settings}
      />

      <LevelsSheet
        open={levelsOpen}
        onClose={() => setLevelsOpen(false)}
        currentTierId={currentTierId}
        qualifyingSpend={qualifyingSpend}
        tierProgress={tierProgress}
        tiersEnabled={settings.tiersEnabled}
      />

      <NotificationsSheet
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        notifications={notifications}
        loading={sectionLoading}
        loaded={notifLoaded}
        hasMore={notifHasMore}
        filter={notifFilter}
        onFilterChange={setNotifFilter}
        onMarkRead={(id) => void handleMarkRead(id)}
        onLoadMore={() => void loadNotifications(notifCursor)}
      />
    </div>
  );
}
