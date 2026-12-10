import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  HeartHandshake,
  Info,
  MessageCircle,
  Search,
  Send,
  Share2,
  ShieldAlert,
  Sparkles,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  BestieConnectionRecord,
  BestieDirectoryEntry,
  BestieProfileRecord,
  BestieRequestRecord,
  LoyaltyAccount,
  PointsTransaction,
  ProgramSettings,
  ReferralRecord,
  UserProfile,
} from '../../types/loyalty';
import {
  acceptBestieRequestTransaction,
  cancelBestieRequestTransaction,
  fetchMemberBestieState,
  lookupBestieByCode,
  rejectBestieRequestTransaction,
  sendBestieRequestTransaction,
  unlinkBestieTransaction,
} from '../../services/bestiesService';
import {
  buildBestieConnectInviteUrl,
  buildShareStoreWithBestieUrl,
  evaluateBestieCooldown,
  getColombiaMonthKey,
  normalizeBestieLookupCode,
} from '../../utils/bestiesEngine';
import {
  calculatePointsCopValue,
  formatCop,
  formatPointsWord,
} from '../../utils/loyaltyRules';
import {
  buildDynamicBestieExample,
  getBestiesRateSummary,
} from '../../utils/dynamicProgramCopy';
import { buildBestiesShareUrl } from '../../utils/rewardUiHelpers';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import { BottomSheet } from '../BottomSheet';

interface BestiesHubProps {
  profile: UserProfile;
  loyaltyAccount: LoyaltyAccount | null;
  settings: ProgramSettings;
  referrals: ReferralRecord[];
  refLoaded: boolean;
  refHasMore: boolean;
  sectionLoading: boolean;
  onLoadMoreReferrals: () => void;
  onRefreshMember: () => Promise<void>;
  initialConnectCode?: string;
}

function formatDateSpanish(value: unknown): string {
  if (!value) return 'Hoy';
  let date: Date | null = null;
  if (value instanceof Date) date = value;
  else if (typeof value === 'number') date = new Date(value);
  else if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    date = (value as { toDate: () => Date }).toDate();
  }
  if (!date || Number.isNaN(date.getTime())) return 'Reciente';
  return new Intl.DateTimeFormat('es-CO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function getPartnerFromConnection(conn: BestieConnectionRecord, myUid: string) {
  const meIsA = conn.memberAId === myUid;
  return {
    partnerUid: meIsA ? conn.memberBId : conn.memberAId,
    partnerName: meIsA ? conn.memberBName : conn.memberAName,
    partnerInitials: meIsA ? conn.memberBInitials : conn.memberAInitials,
    partnerPhotoUrl: meIsA ? conn.memberBPhotoUrl : conn.memberAPhotoUrl,
    myPointsEarnedFromPartner: meIsA ? conn.totalPointsEarnedByA : conn.totalPointsEarnedByB,
    myMonthPointsFromPartner: meIsA
      ? conn.currentMonthPointsEarnedByA ?? 0
      : conn.currentMonthPointsEarnedByB ?? 0,
  };
}

export function BestiesHub({
  profile,
  loyaltyAccount,
  settings,
  referrals,
  refLoaded,
  refHasMore,
  sectionLoading,
  onLoadMoreReferrals,
  onRefreshMember,
  initialConnectCode = '',
}: BestiesHubProps) {
  const [subMode, setSubMode] = useState<'connect' | 'invite'>('connect');
  const [loadingState, setLoadingState] = useState(true);
  const [bestieProfile, setBestieProfile] = useState<BestieProfileRecord | null>(null);
  const [activeConnections, setActiveConnections] = useState<BestieConnectionRecord[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<BestieRequestRecord[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<BestieRequestRecord[]>([]);
  const [bestieActivity, setBestieActivity] = useState<PointsTransaction[]>([]);

  // Interactive "Agregar una Bestie" sheet state
  const [addBestieOpen, setAddBestieOpen] = useState(Boolean(initialConnectCode));
  const [friendCode, setFriendCode] = useState(initialConnectCode);
  const [searchingCode, setSearchingCode] = useState(false);
  const [previewFriend, setPreviewFriend] = useState<BestieDirectoryEntry | null>(null);
  const [lookupError, setLookupError] = useState('');

  // Selected Bestie detail drawer state
  const [selectedConnection, setSelectedConnection] = useState<BestieConnectionRecord | null>(null);
  const [confirmUnlinkId, setConfirmUnlinkId] = useState<string | null>(null);

  // Shared UI feedback & disclosure state
  const [busyAction, setBusyAction] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  const [feedbackSuccess, setFeedbackSuccess] = useState('');
  const [justConnectedName, setJustConnectedName] = useState('');
  const [copiedPersonalCode, setCopiedPersonalCode] = useState(false);
  const [copiedReferralCode, setCopiedReferralCode] = useState(false);
  const [showBestiesRules, setShowBestiesRules] = useState(false);
  const [showReferralSteps, setShowReferralSteps] = useState(false);
  const [showAllRecentActivity, setShowAllRecentActivity] = useState(false);

  const loadBestieState = useCallback(async () => {
    setLoadingState(true);
    try {
      const state = await fetchMemberBestieState(profile);
      setBestieProfile(state.bestieProfile);
      setActiveConnections(state.activeConnections);
      setIncomingRequests(state.incomingRequests);
      setOutgoingRequests(state.outgoingRequests);
      setBestieActivity(state.bestieActivity);
    } catch (err) {
      setFeedbackError(formatFriendlyFirebaseError(err));
    } finally {
      setLoadingState(false);
    }
  }, [profile]);

  useEffect(() => {
    void loadBestieState();
  }, [loadBestieState]);

  useEffect(() => {
    if (initialConnectCode) {
      const clean = normalizeBestieLookupCode(initialConnectCode);
      setSubMode('connect');
      setFriendCode(clean);
      setAddBestieOpen(true);
      setPreviewFriend(null);
      setLookupError('');
      if (clean.length >= 5) {
        setSearchingCode(true);
        void lookupBestieByCode(clean)
          .then((found) => {
            if (found && found.userId !== profile.uid) {
              setPreviewFriend(found);
            } else if (found && found.userId === profile.uid) {
              setLookupError('Ese es tu propio código personal.');
            }
          })
          .finally(() => setSearchingCode(false));
      }
    }
  }, [initialConnectCode, profile.uid]);

  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://dulzara.vercel.app';
  const personalCode = bestieProfile?.personalCode || profile.memberCode;
  const connectInviteUrl = buildBestieConnectInviteUrl({
    personalCode,
    appOrigin,
    displayName: profile.displayName,
  });
  const shareStoreUrl = buildShareStoreWithBestieUrl(
    settings.storeUrl,
    settings.storeName || 'Dulzara Store'
  );

  const bestiesSummary = useMemo(() => getBestiesRateSummary(settings), [settings]);
  const bestiesExample = useMemo(() => buildDynamicBestieExample(settings, 80000), [settings]);

  const bestiesEnabled = settings.bestiesRecurringEnabled !== false && !settings.pauseBestiesLinks;
  const maxConnections = Math.max(0, Math.trunc(settings.bestiesMaxActiveConnections ?? 0));
  const perMemberCap = Math.max(
    0,
    Math.trunc(settings.bestiesMonthlyPointsCapPerMember ?? settings.bestiesMonthlyPointsCap ?? 0)
  );
  const perConnectionCap = Math.max(
    0,
    Math.trunc(settings.bestiesMonthlyPointsCapPerConnection ?? 0)
  );
  const cooldownDays = Math.max(0, Math.trunc(settings.bestiesChangeCooldownDays ?? 30));

  const cooldownInfo = evaluateBestieCooldown(bestieProfile);
  const currentMonthKey = getColombiaMonthKey();
  const currentMonthBestiePoints =
    bestieProfile?.currentMonthKey === currentMonthKey
      ? bestieProfile.currentMonthBestiePointsEarned || 0
      : 0;
  const monthlyProgressPercent =
    perMemberCap > 0 ? Math.min(100, Math.round((currentMonthBestiePoints / perMemberCap) * 100)) : 0;

  const lifetimeBestiePoints = Math.max(
    bestieProfile?.lifetimeBestiePointsEarned ?? 0,
    activeConnections.reduce(
      (sum, conn) => sum + getPartnerFromConnection(conn, profile.uid).myPointsEarnedFromPartner,
      0
    )
  );
  const lifetimeBestieCop = calculatePointsCopValue(
    lifetimeBestiePoints,
    settings.copValuePerPoint
  );
  const reachedMaxConnections = maxConnections > 0 && activeConnections.length >= maxConnections;

  // Existing referral ("Invita a una amiga") metrics
  const referralRewardCop = calculatePointsCopValue(
    settings.referralReferrerPoints,
    settings.copValuePerPoint
  );
  const bestiesReferralWhatsappUrl = buildBestiesShareUrl({
    referralCode: loyaltyAccount?.referralCode,
    memberCode: profile.memberCode,
    appOrigin,
    discountCop: settings.referralNewCustomerDiscountCop,
  });
  const pendingReferralsCount = referrals.filter(
    (r) =>
      r.status === 'invited' ||
      r.status === 'pending_first_order' ||
      r.status === 'pending_validation'
  ).length;
  const completedReferralsCount = Math.max(
    loyaltyAccount?.referralsCompletedCount ?? 0,
    referrals.filter((r) => r.status === 'rewarded' || r.status === 'completed').length
  );

  const handleCopyCode = async (code: string, kind: 'personal' | 'referral') => {
    try {
      await navigator.clipboard.writeText(code);
      if (kind === 'personal') {
        setCopiedPersonalCode(true);
        window.setTimeout(() => setCopiedPersonalCode(false), 2000);
      } else {
        setCopiedReferralCode(true);
        window.setTimeout(() => setCopiedReferralCode(false), 2000);
      }
    } catch {
      // Clipboard fallback not critical
    }
  };

  const handleLookupFriend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setLookupError('');
    setPreviewFriend(null);
    const clean = normalizeBestieLookupCode(friendCode);
    if (clean.length < 5) {
      setLookupError('Escribe un código personal válido (por ejemplo DUL-XXXXXX).');
      return;
    }
    setSearchingCode(true);
    try {
      const found = await lookupBestieByCode(clean);
      if (!found) {
        setLookupError(
          `No encontramos una clienta activa con el código "${clean}". Pídele a tu amiga que revise su código en Dulzara Besties.`
        );
        return;
      }
      if (found.userId === profile.uid) {
        setLookupError('No puedes vincularte contigo misma como Bestie.');
        return;
      }
      const alreadyLinked = activeConnections.some(
        (c) => c.memberIds.includes(found.userId) && c.status === 'active'
      );
      if (alreadyLinked) {
        setLookupError(`Ya estás conectada como Bestie con ${found.publicName}.`);
        return;
      }
      setPreviewFriend(found);
    } catch (err) {
      setLookupError(formatFriendlyFirebaseError(err));
    } finally {
      setSearchingCode(false);
    }
  };

  const handleConfirmSendRequest = async () => {
    if (!previewFriend) return;
    setFeedbackError('');
    setFeedbackSuccess('');
    setLookupError('');
    setBusyAction(true);
    try {
      const req = await sendBestieRequestTransaction({
        fromProfile: profile,
        targetCode: previewFriend.code,
        settings,
      });
      setFriendCode('');
      setPreviewFriend(null);
      setAddBestieOpen(false);
      setFeedbackSuccess(
        `¡Solicitud enviada a ${req.toName}! Cuando la acepte quedarán conectadas como Besties.`
      );
      await loadBestieState();
    } catch (err) {
      const msg = err instanceof Error ? err.message : formatFriendlyFirebaseError(err);
      setLookupError(msg);
      setFeedbackError(msg);
    } finally {
      setBusyAction(false);
    }
  };

  const handleAcceptRequest = async (requestId: string) => {
    setFeedbackError('');
    setFeedbackSuccess('');
    setBusyAction(true);
    try {
      const res = await acceptBestieRequestTransaction({
        requestId,
        actorProfile: profile,
        settings,
      });
      setJustConnectedName(res.partnerName);
      setFeedbackSuccess(
        `¡Ya son Besties con ${res.partnerName}! La belleza se disfruta mejor juntas.`
      );
      await Promise.all([loadBestieState(), onRefreshMember()]);
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : formatFriendlyFirebaseError(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleRejectRequest = async (requestId: string) => {
    setFeedbackError('');
    setFeedbackSuccess('');
    setBusyAction(true);
    try {
      await rejectBestieRequestTransaction({ requestId, actorUid: profile.uid });
      setFeedbackSuccess('Solicitud rechazada.');
      await loadBestieState();
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : formatFriendlyFirebaseError(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleCancelRequest = async (requestId: string) => {
    setFeedbackError('');
    setFeedbackSuccess('');
    setBusyAction(true);
    try {
      await cancelBestieRequestTransaction({ requestId, actorUid: profile.uid });
      setFeedbackSuccess('Solicitud cancelada.');
      await loadBestieState();
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : formatFriendlyFirebaseError(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmUnlink = async (connectionId: string) => {
    setFeedbackError('');
    setFeedbackSuccess('');
    setBusyAction(true);
    try {
      const res = await unlinkBestieTransaction({
        actorUid: profile.uid,
        connectionId,
        reason: 'Desvinculación individual solicitada desde Mi Dulzara',
        settings,
      });
      setConfirmUnlinkId(null);
      setSelectedConnection(null);
      setFeedbackSuccess(
        res.cooldownDays > 0
          ? `Conexión finalizada. Tus demás Besties y tus puntos ganados siguen intactos. Periodo de espera para nuevas conexiones: ${res.cooldownDays} ${res.cooldownDays === 1 ? 'día' : 'días'}.`
          : 'Conexión finalizada. Tus demás Besties y tus puntos ganados siguen intactos.'
      );
      await loadBestieState();
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : formatFriendlyFirebaseError(err));
    } finally {
      setBusyAction(false);
    }
  };

  const selectedPartner = selectedConnection
    ? getPartnerFromConnection(selectedConnection, profile.uid)
    : null;

  const selectedConnectionActivity = useMemo(() => {
    if (!selectedConnection) return [];
    const direct = bestieActivity.filter((tx) => tx.bestieConnectionId === selectedConnection.id);
    if (direct.length > 0) return direct;
    // Fallback for legacy transactions recorded before bestieConnectionId was added
    if (activeConnections.length === 1) return bestieActivity;
    const pName = getPartnerFromConnection(selectedConnection, profile.uid).partnerName.toLowerCase();
    return bestieActivity.filter((tx) => tx.description.toLowerCase().includes(pName));
  }, [selectedConnection, bestieActivity, activeConnections.length, profile.uid]);

  return (
    <div key="besties" className="animate-view-in space-y-5">
      {/* Editorial Header */}
      <div className="space-y-1">
        <h1 className="font-display text-2xl sm:text-[1.9rem] font-semibold text-[#3A1B12] leading-tight">
          Dulzara Besties
        </h1>
        <p className="text-sm text-[#765A51]">
          Tus amigas compran, tú ganas recompensas. La belleza se disfruta mejor juntas.
        </p>
      </div>

      {/* Clean 2-Feature Selector: Mis Besties vs Invita a una amiga */}
      <div
        role="tablist"
        aria-label="Opciones de Dulzara Besties"
        className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-[#F8EAE3]/85 border border-[#F1DDD4]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'connect'}
          onClick={() => setSubMode('connect')}
          className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
            subMode === 'connect'
              ? 'bg-white text-[#3A1B12] shadow-sm'
              : 'text-[#765A51] hover:text-[#3A1B12]'
          }`}
        >
          <HeartHandshake className="w-4 h-4 text-[#C8437B] shrink-0" aria-hidden="true" />
          <span className="truncate">Mis Besties</span>
          {incomingRequests.length > 0 && (
            <span className="w-5 h-5 rounded-full bg-[#C8437B] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
              {incomingRequests.length}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'invite'}
          onClick={() => setSubMode('invite')}
          className={`min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
            subMode === 'invite'
              ? 'bg-white text-[#3A1B12] shadow-sm'
              : 'text-[#765A51] hover:text-[#3A1B12]'
          }`}
        >
          <Sparkles className="w-4 h-4 text-[#C05D39] shrink-0" aria-hidden="true" />
          <span className="truncate">Invita a una amiga</span>
        </button>
      </div>

      {feedbackError && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-[#FFF0F4] border border-[#F4C8DC] text-xs sm:text-sm font-semibold text-[#9E2B57] flex items-center justify-between gap-2"
        >
          <span>{feedbackError}</span>
          <button
            type="button"
            onClick={() => setFeedbackError('')}
            aria-label="Cerrar aviso"
            className="text-[#9E2B57] cursor-pointer p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div
          role="status"
          className="p-3.5 rounded-2xl dulzara-mint-card text-xs sm:text-sm font-semibold text-[#1B6640] flex items-center justify-between gap-2 animate-view-in"
        >
          <span className="flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{feedbackSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setFeedbackSuccess('');
              setJustConnectedName('');
            }}
            aria-label="Cerrar mensaje"
            className="text-[#1B6640] cursor-pointer p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================== MODE A: MIS BESTIES (UNLIMITED / MULTI-BESTIES) ==================== */}
      {subMode === 'connect' && (
        <div className="space-y-4">
          {loadingState ? (
            <div className="dulzara-card rounded-[24px] p-8 text-center text-sm text-[#765A51]">
              Cargando tus conexiones Dulzara Besties...
            </div>
          ) : (
            <>
              {/* Hero Summary & Dual Primary Actions */}
              <section
                className={`dulzara-points-card rounded-[28px] p-5 sm:p-6 space-y-5 transition-all ${
                  justConnectedName ? 'ring-2 ring-[#C8437B]/35' : ''
                }`}
              >
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#A43868]">
                    ¡Entre más Besties, más oportunidades de ganar!
                  </p>
                  <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#3A1B12] leading-snug">
                    {settings.bestiesHeadline?.trim()
                      ? settings.bestiesHeadline.trim()
                      : activeConnections.length === 0
                        ? 'Conecta con todas tus amigas y ganen juntas en cada compra'
                        : `Tienes ${activeConnections.length} ${activeConnections.length === 1 ? 'Bestie conectada' : 'Besties conectadas'} sumando contigo`}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#765A51] leading-relaxed">
                    Recibe <strong className="text-[#3A1B12]">{bestiesSummary.label}</strong> en cada compra elegible de tus amigas vinculadas ({bestiesSummary.maxConnectionsLabel}).
                  </p>
                  {bestiesSummary.bonusTiersLabel && (
                    <p className="text-xs font-semibold text-[#7049A6] bg-[#F8F5FF] border border-[#E5DBFA] rounded-xl px-3 py-1.5">
                      {bestiesSummary.bonusTiersLabel}
                    </p>
                  )}
                </div>

                {/* Key Metrics Grid */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-white/95 rounded-2xl p-4 shadow-[0_4px_14px_rgba(58,27,18,0.04)]">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#765A51]">Besties vinculadas</p>
                      <Users className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                    </div>
                    <p className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12] tabular-nums mt-1">
                      {activeConnections.length}
                    </p>
                    <p className="text-[11px] text-[#765A51] mt-0.5">
                      {maxConnections === 0
                        ? 'Sin límite de amigas'
                        : `Máximo ${maxConnections} activas`}
                    </p>
                  </div>

                  <div className="bg-white/95 rounded-2xl p-4 shadow-[0_4px_14px_rgba(58,27,18,0.04)]">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#765A51]">Ganados por Besties</p>
                      <Sparkles className="w-4 h-4 text-[#C05D39]" aria-hidden="true" />
                    </div>
                    <p className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12] tabular-nums mt-1">
                      {lifetimeBestiePoints}{' '}
                      <span className="text-sm font-sans font-semibold text-[#765A51]">
                        {formatPointsWord(lifetimeBestiePoints)}
                      </span>
                    </p>
                    <p className="text-xs font-semibold text-[#C8437B] tabular-nums mt-0.5">
                      Equivale a {formatCop(lifetimeBestieCop, true)}
                    </p>
                  </div>
                </div>

                {/* Optional Monthly Cap Progress Bar (Only shown when Admin configures a global cap) */}
                {perMemberCap > 0 && (
                  <div className="bg-white/88 rounded-2xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#765A51] tabular-nums">
                      <span>Acumulado Besties este mes</span>
                      <span>
                        {currentMonthBestiePoints} / {perMemberCap}{' '}
                        {formatPointsWord(perMemberCap)}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuenow={monthlyProgressPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="Progreso mensual de recompensas Besties"
                      className="w-full h-2 rounded-full bg-[#FCE8F1] overflow-hidden"
                    >
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#F39BC0] to-[#C8437B] transition-all duration-300"
                        style={{ width: `${Math.max(4, monthlyProgressPercent)}%` }}
                      />
                    </div>
                  </div>
                )}

                {!bestiesEnabled && (
                  <div className="p-3 rounded-2xl bg-white/92 text-xs font-semibold text-[#9E6B18]">
                    La vinculación de nuevas Besties está pausada temporalmente por administración.
                  </div>
                )}

                {cooldownInfo.inCooldown && (
                  <div className="p-3.5 rounded-2xl bg-white/92 border border-[#F4D9C6] flex items-start gap-2.5 text-xs text-[#7A4B1C]">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#C05D39]" aria-hidden="true" />
                    <p>
                      Tienes un periodo de espera tras tu última desvinculación. Podrás agregar nuevas Besties en{' '}
                      <strong>
                        {cooldownInfo.remainingDays}{' '}
                        {cooldownInfo.remainingDays === 1 ? 'día' : 'días'}
                      </strong>
                      .
                    </p>
                  </div>
                )}

                {/* TWO PROMINENT PRIMARY BUTTONS: Compartir mi código + Agregar una Bestie */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={!bestiesEnabled || cooldownInfo.inCooldown || reachedMaxConnections}
                    onClick={() => {
                      setLookupError('');
                      setPreviewFriend(null);
                      setAddBestieOpen(true);
                    }}
                    className="dulzara-btn-cocoa dulzara-cta-shine min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                    Agregar una Bestie
                  </button>

                  <a
                    href={connectInviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dulzara-btn-white min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <MessageCircle className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                    Compartir mi código
                  </a>
                </div>

                {/* Personal Code Bar */}
                <div className="bg-white/95 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#765A51]">
                      Tu código personal Bestie
                    </p>
                    <p className="font-display text-lg font-semibold text-[#3A1B12] tracking-wide">
                      {personalCode}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(personalCode, 'personal')}
                      className="dulzara-btn-outline min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedPersonalCode ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#1E754B]" aria-hidden="true" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
                          Copiar código
                        </>
                      )}
                    </button>
                    {activeConnections.length > 0 && (
                      <a
                        href={shareStoreUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="dulzara-btn-white min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Share2 className="w-3.5 h-3.5 text-[#3A1B12]" aria-hidden="true" />
                        Tienda
                      </a>
                    )}
                  </div>
                </div>
              </section>

              {/* Incoming Pending Requests (Always Visible Even With Active Besties!) */}
              {incomingRequests.length > 0 && (
                <section className="dulzara-card rounded-[24px] overflow-hidden border-[#F4C8DC]">
                  <div className="px-5 py-3.5 bg-[#FFF4F8] border-b border-[#F4C8DC] flex items-center justify-between">
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Solicitudes recibidas
                    </h3>
                    <span className="text-xs font-bold text-[#C8437B] tabular-nums">
                      {incomingRequests.length}{' '}
                      {incomingRequests.length === 1 ? 'pendiente' : 'pendientes'}
                    </span>
                  </div>
                  <div className="divide-y divide-[#F2DFD5]">
                    {incomingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-full bg-gradient-to-br from-[#F9D6E6] to-[#FCE8F1] text-[#C8437B] font-display font-semibold text-sm flex items-center justify-center shrink-0">
                            {req.fromInitials}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#3A1B12] truncate">
                              {req.fromName}
                            </p>
                            <p className="text-xs text-[#765A51]">
                              Quiere ser tu Dulzara Bestie · {req.fromCode}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busyAction || cooldownInfo.inCooldown || reachedMaxConnections}
                            onClick={() => void handleAcceptRequest(req.id)}
                            className="dulzara-btn-berry min-h-[38px] px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            Aceptar
                          </button>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => void handleRejectRequest(req.id)}
                            className="dulzara-btn-white min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                            Rechazar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Active Besties Interactive Cards Grid */}
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[#3A1B12]">
                      Tus Dulzara Besties
                    </h3>
                    <p className="text-xs text-[#765A51]">
                      Toca una amiga para ver tu historial individual de recompensas
                    </p>
                  </div>
                  {activeConnections.length > 0 && bestiesEnabled && !reachedMaxConnections && (
                    <button
                      type="button"
                      onClick={() => {
                        setLookupError('');
                        setPreviewFriend(null);
                        setAddBestieOpen(true);
                      }}
                      className="text-xs font-semibold text-[#C8437B] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                      Agregar otra
                    </button>
                  )}
                </div>

                {activeConnections.length === 0 ? (
                  <div className="dulzara-card rounded-[24px] p-6 text-center space-y-3">
                    <div className="w-12 h-12 rounded-full bg-[#FCE8F1] text-[#C8437B] mx-auto flex items-center justify-center">
                      <HeartHandshake className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1 max-w-sm mx-auto">
                      <p className="font-display text-base font-semibold text-[#3A1B12]">
                        Aún no has agregado tu primera Bestie
                      </p>
                      <p className="text-xs sm:text-sm text-[#765A51] leading-relaxed">
                        Pide el código personal a tus amigas de Dulzara o comparte el tuyo. Puedes agregar tantas Besties como quieras en cualquier momento.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeConnections.map((conn) => {
                      const partner = getPartnerFromConnection(conn, profile.uid);
                      const partnerCop = calculatePointsCopValue(
                        partner.myPointsEarnedFromPartner,
                        settings.copValuePerPoint
                      );
                      return (
                        <button
                          key={conn.id}
                          type="button"
                          onClick={() => {
                            setConfirmUnlinkId(null);
                            setSelectedConnection(conn);
                          }}
                          className="dulzara-card dulzara-interactive rounded-[22px] p-4 text-left flex items-center justify-between gap-3 cursor-pointer hover:border-[#E8B7CB] transition-all"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {partner.partnerPhotoUrl ? (
                              <img
                                src={partner.partnerPhotoUrl}
                                alt={partner.partnerName}
                                referrerPolicy="no-referrer"
                                className="w-12 h-12 rounded-full object-cover border-2 border-[#FCE8F1] shrink-0"
                              />
                            ) : (
                              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-[#F9D6E6] to-[#FCE8F1] border-2 border-white shadow-sm flex items-center justify-center font-display text-base font-semibold text-[#C8437B] shrink-0">
                                {partner.partnerInitials || 'DB'}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#3A1B12] truncate">
                                {partner.partnerName}
                              </p>
                              <p className="text-[11px] text-[#765A51] mt-0.5">
                                Conectadas · {formatDateSpanish(conn.connectedAt)}
                              </p>
                              <p className="text-xs font-semibold text-[#1E754B] tabular-nums mt-1">
                                +{partner.myPointsEarnedFromPartner}{' '}
                                {formatPointsWord(partner.myPointsEarnedFromPartner)}{' '}
                                <span className="font-normal text-[#765A51]">
                                  ({formatCop(partnerCop)})
                                </span>
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-[#A43868] shrink-0" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Outgoing Pending Requests */}
              {outgoingRequests.length > 0 && (
                <section className="dulzara-card rounded-[24px] overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#F2DFD5] flex items-center justify-between">
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Solicitudes enviadas
                    </h3>
                    <span className="text-xs font-semibold text-[#765A51] tabular-nums">
                      {outgoingRequests.length}
                    </span>
                  </div>
                  <div className="divide-y divide-[#F2DFD5]">
                    {outgoingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="px-5 py-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-[#FBF2EC] text-[#9E6B18] font-display font-semibold text-xs flex items-center justify-center shrink-0">
                            {req.toInitials}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#3A1B12] truncate">
                              {req.toName} ({req.toCode})
                            </p>
                            <p className="text-xs text-[#765A51]">Esperando que tu amiga acepte</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleCancelRequest(req.id)}
                          className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer shrink-0"
                        >
                          Cancelar
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Recent Shared Activity Across All Besties */}
              {bestieActivity.length > 0 && (
                <section className="dulzara-card rounded-[24px] overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#F2DFD5] flex items-center justify-between gap-2">
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Actividad reciente de tus Besties
                    </h3>
                    <span className="text-xs font-semibold text-[#765A51] tabular-nums">
                      {bestieActivity.length}{' '}
                      {bestieActivity.length === 1 ? 'movimiento' : 'movimientos'}
                    </span>
                  </div>
                  <div className="divide-y divide-[#F2DFD5]">
                    {(showAllRecentActivity ? bestieActivity : bestieActivity.slice(0, 6)).map(
                      (item) => (
                        <div
                          key={item.id}
                          className="px-5 py-3.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#3A1B12] truncate">
                              {item.description}
                            </p>
                            <p className="text-xs text-[#765A51] mt-0.5">
                              {formatDateSpanish(item.createdAt)}
                            </p>
                          </div>
                          <span
                            className={`text-sm font-bold tabular-nums shrink-0 ${
                              item.pointsDelta >= 0 ? 'text-[#1E754B]' : 'text-[#C8437B]'
                            }`}
                          >
                            {item.pointsDelta >= 0 ? `+${item.pointsDelta}` : item.pointsDelta}{' '}
                            {formatPointsWord(item.pointsDelta)}
                          </span>
                        </div>
                      )
                    )}
                  </div>
                  {bestieActivity.length > 6 && (
                    <div className="p-3 border-t border-[#F2DFD5] text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllRecentActivity((v) => !v)}
                        className="text-xs font-semibold text-[#C8437B] hover:underline cursor-pointer"
                      >
                        {showAllRecentActivity
                          ? 'Mostrar menos'
                          : `Ver todos los ${bestieActivity.length} movimientos`}
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* Transparent Dynamic Rules Disclosure */}
              <div className="dulzara-card rounded-[22px] overflow-hidden">
                <button
                  type="button"
                  aria-expanded={showBestiesRules}
                  onClick={() => setShowBestiesRules((v) => !v)}
                  className="w-full min-h-[50px] px-5 py-3 flex items-center justify-between gap-3 text-left text-sm font-semibold text-[#3A1B12] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Info className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                    ¿Cómo funcionan las recompensas con varias Besties?
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#C8437B] transition-transform ${
                      showBestiesRules ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {showBestiesRules && (
                  <div className="px-5 pb-4 pt-2 border-t border-[#F2DFD5] space-y-2.5 text-xs sm:text-sm text-[#765A51] leading-relaxed">
                    <p>
                      <strong className="text-[#3A1B12]">Conexión directa y recíproca:</strong>{' '}
                      puedes agregar códigos de amigas desde tu cuenta en cualquier momento ({bestiesSummary.maxConnectionsLabel}), sin volver a registrarte. Ambas deben aceptar la solicitud.
                    </p>
                    <p>{bestiesExample.summaryLine}</p>
                    <p>
                      <strong className="text-[#3A1B12]">Transparencia en compras compartidas:</strong>{' '}
                      {bestiesSummary.proportionalCapLabel}
                    </p>
                    <p>
                      <strong className="text-[#3A1B12]">Privacidad y juego limpio:</strong> nunca compartimos teléfonos, correos, direcciones ni los montos exactos de tus compras. Solo aplican compras futuras posteriores a la conexión; no existen cadenas indirectas ni beneficios retroactivos.
                    </p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== MODE B: INVITA A UNA AMIGA (PRESERVED REFERRALS) ==================== */}
      {subMode === 'invite' && (
        <div className="space-y-4">
          <section className="dulzara-peach-card rounded-[26px] p-5 sm:p-6 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-white/88 rounded-2xl p-4">
                <p className="text-xs font-bold text-[#C8437B]">Tú recibes</p>
                <p className="font-display text-2xl font-semibold text-[#3A1B12] tabular-nums mt-0.5">
                  +{settings.referralReferrerPoints}{' '}
                  <span className="text-sm font-sans font-semibold text-[#765A51]">
                    {formatPointsWord(settings.referralReferrerPoints)}
                  </span>
                </p>
                <p className="text-xs font-semibold text-[#765A51] tabular-nums">
                  {formatCop(referralRewardCop, true)}
                </p>
              </div>

              <div className="bg-white/88 rounded-2xl p-4">
                <p className="text-xs font-bold text-[#C05D39]">Tu amiga recibe</p>
                <p className="font-display text-2xl font-semibold text-[#3A1B12] tabular-nums mt-0.5">
                  {formatCop(settings.referralNewCustomerDiscountCop)}
                </p>
                <p className="text-xs font-semibold text-[#765A51]">
                  {settings.referralNewCustomerBenefitMode === 'next_purchase_reward'
                    ? 'Para su próxima compra'
                    : 'En su primera compra'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="bg-white/80 rounded-2xl px-4 py-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#765A51]">Pendientes</span>
                <span className="font-display text-lg font-bold text-[#9E6B18] tabular-nums">
                  {pendingReferralsCount}
                </span>
              </div>
              <div className="bg-white/80 rounded-2xl px-4 py-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#765A51]">Completados</span>
                <span className="font-display text-lg font-bold text-[#1E754B] tabular-nums">
                  {completedReferralsCount}
                </span>
              </div>
            </div>

            <div className="bg-white/95 rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap">
              <div>
                <p className="text-xs font-semibold text-[#765A51]">
                  {loyaltyAccount?.referralCode
                    ? 'Tu código de invitación para amigas nuevas'
                    : 'Se activará tras tu primera compra'}
                </p>
                <p className="font-display text-lg font-semibold text-[#3A1B12] mt-0.5">
                  {loyaltyAccount?.referralCode || profile.memberCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void handleCopyCode(
                    loyaltyAccount?.referralCode || profile.memberCode,
                    'referral'
                  )
                }
                className="dulzara-btn-outline min-h-[40px] px-4 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedReferralCode ? (
                  <>
                    <Check className="w-4 h-4 text-[#1E754B]" aria-hidden="true" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                    Copiar código
                  </>
                )}
              </button>
            </div>

            <a
              href={bestiesReferralWhatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dulzara-btn-cocoa dulzara-cta-shine w-full min-h-[48px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              <MessageCircle className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
              Invitar por WhatsApp
            </a>
          </section>

          <div className="dulzara-card rounded-[22px] overflow-hidden">
            <button
              type="button"
              aria-expanded={showReferralSteps}
              onClick={() => setShowReferralSteps((v) => !v)}
              className="w-full min-h-[50px] px-5 py-3 flex items-center justify-between gap-3 text-left text-sm font-semibold text-[#3A1B12] cursor-pointer"
            >
              <span>¿Cómo funciona Invita a una amiga?</span>
              <ChevronDown
                className={`w-4 h-4 text-[#C05D39] transition-transform ${
                  showReferralSteps ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>
            {showReferralSteps && (
              <div className="px-5 pb-4 pt-2 border-t border-[#F2DFD5] space-y-2 text-sm text-[#765A51] leading-relaxed">
                <p>1. Comparte tu código con una amiga que todavía no haya comprado en Dulzara.</p>
                <p className="tabular-nums">
                  2. Cuando realice su primera compra elegible desde{' '}
                  {formatCop(settings.referralMinOrderCop)}, recibes tu bono de +
                  {settings.referralReferrerPoints}{' '}
                  {formatPointsWord(settings.referralReferrerPoints)} (hasta{' '}
                  {settings.referralMonthlyCap} referidos por mes).
                </p>
                <p>
                  3. Además, pueden agregarse en «Mis Besties» para ganar recompensas recurrentes en compras futuras. Este beneficio es independiente del bono inicial de referido.
                </p>
                {profile.referredByCode && (
                  <p className="pt-1 text-[#3A1B12]">
                    Te invitó el código:{' '}
                    <strong className="font-bold">{profile.referredByCode}</strong>
                  </p>
                )}
              </div>
            )}
          </div>

          <section className="dulzara-card rounded-[24px] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F2DFD5] flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#3A1B12]">
                Historial de amigas invitadas
              </h2>
              <span className="text-xs font-semibold text-[#765A51] tabular-nums">
                {referrals.length}
              </span>
            </div>

            {sectionLoading && !refLoaded ? (
              <p className="p-8 text-center text-sm text-[#765A51]">Cargando invitaciones...</p>
            ) : referrals.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <p className="font-display text-base font-semibold text-[#3A1B12]">
                  Aún no tienes amigas invitadas
                </p>
                <p className="text-sm text-[#765A51]">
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
                      <p className="text-sm font-semibold text-[#3A1B12]">
                        {ref.referredDisplayLabel}
                      </p>
                      <p className="text-xs text-[#765A51] mt-0.5">Estado: {ref.status}</p>
                    </div>
                    <span className="text-sm font-bold text-[#1E754B] tabular-nums">
                      +{ref.rewardPoints} {formatPointsWord(ref.rewardPoints)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {refHasMore && (
              <div className="p-4 border-t border-[#F2DFD5] text-center">
                <button
                  type="button"
                  onClick={onLoadMoreReferrals}
                  className="text-sm font-semibold text-[#C8437B] hover:underline min-h-[40px] px-4 cursor-pointer"
                >
                  Ver más invitaciones
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== BOTTOM SHEET: AGREGAR UNA BESTIE ==================== */}
      <BottomSheet
        open={addBestieOpen}
        onClose={() => {
          setAddBestieOpen(false);
          setLookupError('');
          setPreviewFriend(null);
        }}
        title="Agregar una Bestie"
        subtitle="Conecta con el código de una amiga registrada en Dulzara Rewards"
      >
        <div className="space-y-4">
          <form onSubmit={handleLookupFriend} className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#3A1B12]">
                Código personal de tu amiga
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={friendCode}
                  onChange={(e) => {
                    setFriendCode(e.target.value.toUpperCase());
                    setPreviewFriend(null);
                    setLookupError('');
                  }}
                  placeholder="Ej. DUL-A1B2C3D4"
                  maxLength={24}
                  required
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#FFFBF8] border border-[#EAD4CA] text-sm font-semibold text-[#3A1B12] uppercase tracking-wide focus:outline-none focus:border-[#C8437B]"
                />
                <button
                  type="submit"
                  disabled={searchingCode || friendCode.trim().length < 5}
                  className="dulzara-btn-outline min-h-[46px] px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Search className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                  {searchingCode ? 'Buscando...' : 'Buscar'}
                </button>
              </div>
            </label>
          </form>

          {lookupError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FFF0F4] border border-[#F4C8DC] text-xs font-semibold text-[#9E2B57]"
            >
              {lookupError}
            </div>
          )}

          {previewFriend && (
            <div className="dulzara-points-card rounded-2xl p-4 space-y-4 animate-view-in">
              <div className="flex items-center gap-3">
                {previewFriend.photoUrl ? (
                  <img
                    src={previewFriend.photoUrl}
                    alt={previewFriend.publicName}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-full object-cover border-2 border-white shadow-sm shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-white text-[#C8437B] font-display font-semibold text-base flex items-center justify-center shrink-0 shadow-sm">
                    {previewFriend.initials}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#A43868]">
                    Amiga encontrada
                  </p>
                  <p className="font-display text-lg font-semibold text-[#3A1B12] truncate">
                    {previewFriend.publicName}
                  </p>
                  <p className="text-xs text-[#765A51]">Código {previewFriend.code}</p>
                </div>
              </div>

              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleConfirmSendRequest()}
                className="dulzara-btn-berry w-full min-h-[46px] px-5 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                {busyAction
                  ? 'Enviando solicitud...'
                  : `Enviar solicitud a ${previewFriend.publicName}`}
              </button>
            </div>
          )}

          <div className="p-3.5 rounded-2xl bg-[#FFF8F4] border border-[#F2DFD5] text-xs text-[#765A51] leading-relaxed space-y-1">
            <p className="font-semibold text-[#3A1B12]">Vinculación segura y sin retroactividad</p>
            <p>
              Puedes agregar amigas sin importar cuándo creaste tu cuenta. Las recompensas recurrentes aplican únicamente sobre compras futuras realizadas después de que tu amiga acepte la solicitud, y no activan el bono de referido por primera compra.
            </p>
          </div>
        </div>
      </BottomSheet>

      {/* ==================== BOTTOM SHEET: DETALLE DE UNA BESTIE ==================== */}
      <BottomSheet
        open={Boolean(selectedConnection && selectedPartner)}
        onClose={() => {
          setSelectedConnection(null);
          setConfirmUnlinkId(null);
        }}
        title={selectedPartner?.partnerName || 'Detalle de Bestie'}
        subtitle={
          selectedConnection
            ? `Conectadas desde ${formatDateSpanish(selectedConnection.connectedAt)}`
            : undefined
        }
      >
        {selectedConnection && selectedPartner && (
          <div className="space-y-4">
            {/* Partner Summary Card */}
            <div className="dulzara-points-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {selectedPartner.partnerPhotoUrl ? (
                    <img
                      src={selectedPartner.partnerPhotoUrl}
                      alt={selectedPartner.partnerName}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-full object-cover border-2 border-white shadow-sm shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-white text-[#C8437B] font-display font-semibold text-base flex items-center justify-center shrink-0">
                      {selectedPartner.partnerInitials}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-display text-lg font-semibold text-[#3A1B12] truncate">
                      {selectedPartner.partnerName}
                    </p>
                    <p className="text-xs font-semibold text-[#1E754B] inline-flex items-center gap-1">
                      <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Bestie activa
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-display text-xl font-semibold text-[#3A1B12] tabular-nums">
                    +{selectedPartner.myPointsEarnedFromPartner}{' '}
                    <span className="text-xs font-sans font-semibold text-[#765A51]">
                      {formatPointsWord(selectedPartner.myPointsEarnedFromPartner)}
                    </span>
                  </p>
                  <p className="text-xs font-semibold text-[#C8437B] tabular-nums">
                    {formatCop(
                      calculatePointsCopValue(
                        selectedPartner.myPointsEarnedFromPartner,
                        settings.copValuePerPoint
                      ),
                      true
                    )}
                  </p>
                </div>
              </div>

              {perConnectionCap > 0 && (
                <p className="text-xs text-[#765A51] bg-white/85 rounded-xl px-3 py-2 tabular-nums">
                  Este mes con {selectedPartner.partnerName}:{' '}
                  <strong className="text-[#3A1B12]">
                    {selectedConnection.currentMonthKey === currentMonthKey
                      ? selectedPartner.myMonthPointsFromPartner
                      : 0}{' '}
                    / {perConnectionCap} {formatPointsWord(perConnectionCap)}
                  </strong>
                </p>
              )}
            </div>

            {/* Individual Privacy-Safe Activity List */}
            <div className="dulzara-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-[#F2DFD5] flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#765A51]">
                  Historial con {selectedPartner.partnerName}
                </p>
                <span className="text-xs font-semibold text-[#765A51] tabular-nums">
                  {selectedConnectionActivity.length}
                </span>
              </div>
              {selectedConnectionActivity.length === 0 ? (
                <p className="p-5 text-center text-xs text-[#765A51] leading-relaxed">
                  Aún no hay recompensas registradas con {selectedPartner.partnerName}. En su próxima compra elegible recibirás {bestiesSummary.label}.
                </p>
              ) : (
                <div className="divide-y divide-[#F2DFD5] max-h-56 overflow-y-auto">
                  {selectedConnectionActivity.map((tx) => (
                    <div
                      key={tx.id}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#3A1B12] truncate">
                          {tx.type === 'bestie_reversal'
                            ? 'Ajuste por devolución'
                            : `Compra de ${selectedPartner.partnerName}`}
                        </p>
                        <p className="text-[11px] text-[#765A51]">
                          {formatDateSpanish(tx.createdAt)}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-bold tabular-nums shrink-0 ${
                          tx.pointsDelta >= 0 ? 'text-[#1E754B]' : 'text-[#C8437B]'
                        }`}
                      >
                        {tx.pointsDelta >= 0 ? `+${tx.pointsDelta}` : tx.pointsDelta}{' '}
                        {formatPointsWord(tx.pointsDelta)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Individual Unlink Option */}
            <div className="pt-2 border-t border-[#F2DFD5] space-y-2.5">
              {confirmUnlinkId !== selectedConnection.id ? (
                <button
                  type="button"
                  onClick={() => setConfirmUnlinkId(selectedConnection.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                >
                  <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                  Desvincular a {selectedPartner.partnerName}
                </button>
              ) : (
                <div className="p-3.5 rounded-2xl bg-[#FFF3F7] border border-[#F4C8DC] space-y-2.5">
                  <p className="text-xs font-semibold text-[#3A1B12]">
                    ¿Segura que quieres desvincular a {selectedPartner.partnerName}?
                  </p>
                  <p className="text-[11px] text-[#765A51] leading-relaxed">
                    Conservarás tus puntos ya ganados y todas tus demás Besties activas.
                    {cooldownDays > 0
                      ? ` Se aplicará un periodo de espera de ${cooldownDays} ${cooldownDays === 1 ? 'día' : 'días'} para nuevas conexiones.`
                      : ''}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleConfirmUnlink(selectedConnection.id)}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#C8437B] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {busyAction ? 'Procesando...' : 'Sí, desvincular'}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setConfirmUnlinkId(null)}
                      className="dulzara-btn-white min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
