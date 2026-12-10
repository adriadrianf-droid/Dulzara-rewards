import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { sendEmailVerification } from 'firebase/auth';
import { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  Activity,
  BarChart3,
  Bell,
  CheckCircle2,
  ClipboardList,
  Coins,
  ExternalLink,
  Gift,
  HeartHandshake,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { ModuleErrorBoundary } from '../components/ErrorBoundary';
import { AdminCommandSearch } from '../components/admin/AdminCommandSearch';
import type { CommunicationInitialDraft } from '../components/admin/AdminCommunicationsView';
import { AdminDirectRedeemModal } from '../components/admin/AdminDirectRedeemModal';
import { AdminMemberDetailModal } from '../components/admin/AdminMemberDetailModal';
import { AdminPointsEditorModal } from '../components/admin/AdminPointsEditorModal';
import { AdminSmartDashboard } from '../components/admin/AdminSmartDashboard';
import { useAuth } from '../context/AuthContext';
import {
  FIREBASE_RUNTIME_INFO,
  formatFriendlyFirebaseError,
} from '../lib/firebase';
import { fetchResolvedTaskKeys } from '../services/adminEnterpriseService';
import {
  AdminBestiesOverview,
  fetchAdminBestiesOverview,
} from '../services/bestiesService';
import {
  AUTH_COOLDOWN_MS,
  getRemainingCooldownSeconds,
  recordAuthThrottleAttempt,
} from '../utils/authThrottle';

import {
  AdminCountsSummary,
  fetchAdminAuditLogsPage,
  fetchAdminCountsSummary,
} from '../services/firestoreService';
import {
  fetchAdminAnalyticsDaily,
  fetchAdminMembersWithAccountsPage,
  fetchAdminOrdersPage,
  fetchAdminRedemptionsPage,
  fetchAdminReferralsPage,
  linkPendingReferralAdmin,
  reverseOrderTransaction,
} from '../services/operationsService';
import {
  AdminMemberBundle,
  AnalyticsDailyRecord,
  AuditLog,
  OrderRecord,
  RedemptionRecord,
  ReferralRecord,
} from '../types/loyalty';
import {
  formatCop,
  getTierLabelFromSettings,
} from '../utils/loyaltyRules';
import {
  evaluateMemberCommercialFlags,
  getCrmSegmentLabel,
  searchMemberBundles,
} from '../utils/operationsEngine';
import {
  AdminOperationalTask,
  buildAdminOperationalTasks,
  getAdminRoleLabel,
  hasAdminCapability,
  SmartCrmGroupId,
} from '../utils/securityGuard';

// Lazy-loaded heavy admin modules so initial bundle stays small and resilient
const AdminBestiesView = lazy(() =>
  import('../components/admin/AdminBestiesView').then((m) => ({ default: m.AdminBestiesView }))
);
const AdminCampaignsCrmView = lazy(() =>
  import('../components/admin/AdminCampaignsCrmView').then((m) => ({
    default: m.AdminCampaignsCrmView,
  }))
);
const AdminCommunicationsView = lazy(() =>
  import('../components/admin/AdminCommunicationsView').then((m) => ({
    default: m.AdminCommunicationsView,
  }))
);
const AdminCreditPointsView = lazy(() =>
  import('../components/admin/AdminCreditPointsView').then((m) => ({
    default: m.AdminCreditPointsView,
  }))
);
const AdminRedeemView = lazy(() =>
  import('../components/admin/AdminRedeemView').then((m) => ({ default: m.AdminRedeemView }))
);
const AdminSecurityCenterView = lazy(() =>
  import('../components/admin/AdminSecurityCenterView').then((m) => ({
    default: m.AdminSecurityCenterView,
  }))
);
const AdminSettingsCenterView = lazy(() =>
  import('../components/admin/AdminSettingsCenterView').then((m) => ({
    default: m.AdminSettingsCenterView,
  }))
);
const AdminStatsView = lazy(() =>
  import('../components/admin/AdminStatsView').then((m) => ({ default: m.AdminStatsView }))
);
const AdminTasksCenterView = lazy(() =>
  import('../components/admin/AdminTasksCenterView').then((m) => ({
    default: m.AdminTasksCenterView,
  }))
);
const AdminSystemHealthView = lazy(() =>
  import('../components/admin/AdminSystemHealthView').then((m) => ({
    default: m.AdminSystemHealthView,
  }))
);

function AdminModuleFallback() {
  return (
    <div className="space-y-4 py-4">
      <div className="h-8 w-56 rounded-2xl bg-[#F5EDE8] animate-pulse" />
      <div className="h-44 rounded-[24px] bg-white border border-[#F1E3DC] animate-pulse" />
      <div className="h-36 rounded-[24px] bg-white border border-[#F1E3DC] animate-pulse" />
    </div>
  );
}

type AdminModuleId =
  | 'inicio'
  | 'acreditar'
  | 'clientas'
  | 'canjes'
  | 'compras'
  | 'tareas'
  | 'besties'
  | 'referidos'
  | 'campanas'
  | 'comunicaciones'
  | 'estadisticas'
  | 'seguridad'
  | 'sistema'
  | 'configuracion';

interface AdminNavItem {
  id: AdminModuleId;
  label: string;
  group: 'Operación diaria' | 'Crecimiento' | 'Control y seguridad';
  icon: React.ComponentType<{ className?: string }>;
  highlighted?: boolean;
}

const ADMIN_NAV: AdminNavItem[] = [
  { id: 'inicio', label: 'Inicio operativo', group: 'Operación diaria', icon: LayoutDashboard },
  {
    id: 'acreditar',
    label: 'Acreditar puntos',
    group: 'Operación diaria',
    icon: Coins,
    highlighted: true,
  },
  { id: 'clientas', label: 'Clientas', group: 'Operación diaria', icon: Users },
  { id: 'canjes', label: 'Validar canje', group: 'Operación diaria', icon: Gift },
  { id: 'compras', label: 'Compras', group: 'Operación diaria', icon: ShoppingBag },
  { id: 'tareas', label: 'Tareas y alertas', group: 'Operación diaria', icon: Bell },
  { id: 'besties', label: 'Dulzara Besties 2.0', group: 'Crecimiento', icon: HeartHandshake },
  { id: 'referidos', label: 'Referidos', group: 'Crecimiento', icon: HeartHandshake },
  { id: 'comunicaciones', label: 'Comunicaciones', group: 'Crecimiento', icon: Mail },
  { id: 'campanas', label: 'Recompra y CRM', group: 'Crecimiento', icon: Megaphone },
  { id: 'estadisticas', label: 'Estadísticas', group: 'Crecimiento', icon: BarChart3 },
  { id: 'seguridad', label: 'Seguridad y control', group: 'Control y seguridad', icon: ShieldCheck },
  { id: 'sistema', label: 'Sistema y rendimiento', group: 'Control y seguridad', icon: Activity },
  { id: 'configuracion', label: 'Configuración', group: 'Control y seguridad', icon: Settings },
];

const NAV_GROUPS: AdminNavItem['group'][] = [
  'Operación diaria',
  'Crecimiento',
  'Control y seguridad',
];

const SIDEBAR_COLLAPSED_KEY = 'dulzara_admin_sidebar_collapsed_v1';
const DENSITY_KEY = 'dulzara_admin_density_v1';

export function AdminPanel() {
  const navigate = useNavigate();
  const {
    user,
    authReady,
    isAdmin,
    adminRole,
    settings,
    refreshMemberData,
    refreshSettings,
    signOutUser,
  } = useAuth();

  const [verificationNotice, setVerificationNotice] = useState('');
  const [sendingVerification, setSendingVerification] = useState(false);
  const [verificationCooldown, setVerificationCooldown] = useState(0);

  const [activeModule, setActiveModule] = useState<AdminModuleId>('inicio');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [compactMode, setCompactMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DENSITY_KEY) === 'compact';
    } catch {
      return false;
    }
  });

  // Global overlays & cross-module deep links
  const [commandSearchOpen, setCommandSearchOpen] = useState(false);
  const [selectedDetailUid, setSelectedDetailUid] = useState<string | null>(null);
  const [pointsEditorTarget, setPointsEditorTarget] = useState<AdminMemberBundle | null>(null);
  const [directRedeemTarget, setDirectRedeemTarget] = useState<AdminMemberBundle | null>(null);
  const [commInitialDraft, setCommInitialDraft] = useState<CommunicationInitialDraft | null>(null);
  const [preselectedCreditUid, setPreselectedCreditUid] = useState<string | null>(null);
  const [initialRedeemCode, setInitialRedeemCode] = useState<string | null>(null);
  const [initialCrmGroup, setInitialCrmGroup] = useState<SmartCrmGroupId | undefined>(undefined);
  const [toastMsg, setToastMsg] = useState('');

  // Operational datasets (bounded + paginated to protect Firebase Spark quotas)
  const [counts, setCounts] = useState<AdminCountsSummary | null>(null);
  const [members, setMembers] = useState<AdminMemberBundle[]>([]);
  const [membersCursor, setMembersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null
  );
  const [membersHasMore, setMembersHasMore] = useState(false);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [debouncedMemberSearch, setDebouncedMemberSearch] = useState('');

  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [ordersCursor, setOrdersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(
    null
  );
  const [ordersHasMore, setOrdersHasMore] = useState(false);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');
  const [debouncedOrderSearch, setDebouncedOrderSearch] = useState('');

  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [referralsCursor, setReferralsCursor] =
    useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [referralsHasMore, setReferralsHasMore] = useState(false);
  const [referralsLoaded, setReferralsLoaded] = useState(false);

  const [redemptions, setRedemptions] = useState<RedemptionRecord[]>([]);
  const [redemptionsLoaded, setRedemptionsLoaded] = useState(false);

  const [dailyAnalytics, setDailyAnalytics] = useState<AnalyticsDailyRecord[]>([]);
  const [analyticsLoaded, setAnalyticsLoaded] = useState(false);

  const [bestiesOverview, setBestiesOverview] = useState<AdminBestiesOverview | null>(null);
  const [bestiesLoaded, setBestiesLoaded] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditCursor, setAuditCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);

  const [resolvedTaskKeys, setResolvedTaskKeys] = useState<Set<string>>(new Set());
  const [tasksMetaLoaded, setTasksMetaLoaded] = useState(false);

  // Manual referral linking state (WhatsApp flow)
  const [refMemberSearch, setRefMemberSearch] = useState('');
  const [refTargetUid, setRefTargetUid] = useState('');
  const [refCodeInput, setRefCodeInput] = useState('');
  const [linkingReferral, setLinkingReferral] = useState(false);
  const [refFeedback, setRefFeedback] = useState('');

  // Inline order reversal state
  const [reversingOrderId, setReversingOrderId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [orderActionFeedback, setOrderActionFeedback] = useState('');

  const [moduleLoading, setModuleLoading] = useState(false);
  const [moduleError, setModuleError] = useState('');

  // RBAC capability checks
  const canCredit = hasAdminCapability(adminRole, 'credit_purchase');
  const canDirectRedeem = hasAdminCapability(adminRole, 'direct_redeem');
  const canAdjust = hasAdminCapability(adminRole, 'adjust_points');
  const canReverse = hasAdminCapability(adminRole, 'reverse_or_correct_order');
  const canManageReferrals = hasAdminCapability(adminRole, 'manage_referrals');
  const canSendCommunications = hasAdminCapability(adminRole, 'send_communications');
  const canEditSettings = hasAdminCapability(adminRole, 'edit_program_settings');

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 4200);
  }, []);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleDensity = () => {
    setCompactMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(DENSITY_KEY, next ? 'compact' : 'comfortable');
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    if (authReady && !user) {
      navigate('/login', { state: { from: '/admin' }, replace: true });
    }
  }, [authReady, user, navigate]);

  // Global keyboard shortcuts: Ctrl+K / Cmd+K for universal search, Escape to close modals
  useEffect(() => {
    if (!isAdmin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (commandSearchOpen) setCommandSearchOpen(false);
        else if (directRedeemTarget) setDirectRedeemTarget(null);
        else if (pointsEditorTarget) setPointsEditorTarget(null);
        else if (selectedDetailUid) setSelectedDetailUid(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAdmin, commandSearchOpen, directRedeemTarget, pointsEditorTarget, selectedDetailUid]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedMemberSearch(memberSearch), 200);
    return () => window.clearTimeout(id);
  }, [memberSearch]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedOrderSearch(orderSearch), 200);
    return () => window.clearTimeout(id);
  }, [orderSearch]);

  useEffect(() => {
    if (verificationCooldown <= 0) return;
    const id = window.setInterval(() => {
      setVerificationCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [verificationCooldown]);

  const loadMembers = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      setModuleLoading(true);
      setModuleError('');
      try {
        // Optimized: 20 members/page without N+1 bestieProfiles reads (~41 reads vs 91 reads previously)
        const res = await fetchAdminMembersWithAccountsPage(20, cursor, {
          includeBestieProfiles: false,
        });
        setMembers((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setMembersCursor(res.lastCursor);
        setMembersHasMore(res.hasMore);
        setMembersLoaded(true);
      } catch (err) {
        setModuleError(formatFriendlyFirebaseError(err));
      } finally {
        setModuleLoading(false);
      }
    },
    []
  );

  const loadOrders = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      setModuleLoading(true);
      setModuleError('');
      try {
        const res = await fetchAdminOrdersPage(20, cursor);
        setOrders((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setOrdersCursor(res.lastCursor);
        setOrdersHasMore(res.hasMore);
        setOrdersLoaded(true);
      } catch (err) {
        setModuleError(formatFriendlyFirebaseError(err));
      } finally {
        setModuleLoading(false);
      }
    },
    []
  );

  const loadReferrals = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      setModuleLoading(true);
      setModuleError('');
      try {
        const res = await fetchAdminReferralsPage(25, cursor);
        setReferrals((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setReferralsCursor(res.lastCursor);
        setReferralsHasMore(res.hasMore);
        setReferralsLoaded(true);
      } catch (err) {
        setModuleError(formatFriendlyFirebaseError(err));
      } finally {
        setModuleLoading(false);
      }
    },
    []
  );

  const loadRedemptions = useCallback(async () => {
    setModuleLoading(true);
    setModuleError('');
    try {
      const res = await fetchAdminRedemptionsPage(20, null);
      setRedemptions(res.items);
      setRedemptionsLoaded(true);
    } catch (err) {
      setModuleError(formatFriendlyFirebaseError(err));
    } finally {
      setModuleLoading(false);
    }
  }, []);

  const loadStats = useCallback(async () => {
    setModuleLoading(true);
    setModuleError('');
    try {
      const [summary, daily] = await Promise.all([
        fetchAdminCountsSummary(),
        fetchAdminAnalyticsDaily(30),
      ]);
      setCounts(summary);
      setDailyAnalytics(daily);
      setAnalyticsLoaded(true);
    } catch (err) {
      setModuleError(formatFriendlyFirebaseError(err));
    } finally {
      setModuleLoading(false);
    }
  }, []);

  const loadAuditLogs = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      setModuleLoading(true);
      setModuleError('');
      try {
        const res = await fetchAdminAuditLogsPage(15, cursor);
        setAuditLogs((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setAuditCursor(res.lastCursor);
        setAuditHasMore(res.hasMore);
        setAuditLoaded(true);
      } catch (err) {
        setModuleError(formatFriendlyFirebaseError(err));
      } finally {
        setModuleLoading(false);
      }
    },
    []
  );

  const loadBestiesOverview = useCallback(async () => {
    setModuleLoading(true);
    setModuleError('');
    try {
      const data = await fetchAdminBestiesOverview();
      setBestiesOverview(data);
      setBestiesLoaded(true);
    } catch (err) {
      setModuleError(formatFriendlyFirebaseError(err));
    } finally {
      setModuleLoading(false);
    }
  }, []);

  const loadResolvedTasks = useCallback(async () => {
    try {
      const keys = await fetchResolvedTaskKeys();
      setResolvedTaskKeys(keys);
      setTasksMetaLoaded(true);
    } catch {
      setTasksMetaLoaded(true);
    }
  }, []);

  const refreshOperationalData = useCallback(async () => {
    await Promise.all([
      loadMembers(null),
      ordersLoaded ? loadOrders(null) : Promise.resolve(),
      referralsLoaded ? loadReferrals(null) : Promise.resolve(),
      redemptionsLoaded ? loadRedemptions() : Promise.resolve(),
      analyticsLoaded ? loadStats() : Promise.resolve(),
      bestiesLoaded ? loadBestiesOverview() : Promise.resolve(),
    ]);
    setAuditLoaded(false);
  }, [
    loadMembers,
    loadOrders,
    loadReferrals,
    loadRedemptions,
    loadStats,
    loadBestiesOverview,
    ordersLoaded,
    referralsLoaded,
    redemptionsLoaded,
    analyticsLoaded,
    bestiesLoaded,
  ]);

  // Strictly lazy-load each module only when accessed to protect Firebase free-tier quotas.
  // Admin Home ('inicio') only fetches compact KPI counts + daily analytics + 1 page of 20 members (~75 reads vs ~288 previously).
  useEffect(() => {
    if (!authReady || !user || !isAdmin) return;
    setModuleError('');

    if (
      (activeModule === 'inicio' ||
        activeModule === 'acreditar' ||
        activeModule === 'clientas' ||
        activeModule === 'referidos' ||
        activeModule === 'campanas' ||
        activeModule === 'comunicaciones' ||
        activeModule === 'configuracion' ||
        activeModule === 'tareas' ||
        activeModule === 'estadisticas' ||
        activeModule === 'seguridad') &&
      !membersLoaded
    ) {
      void loadMembers(null);
    }

    if (
      (activeModule === 'acreditar' ||
        activeModule === 'referidos' ||
        activeModule === 'tareas' ||
        activeModule === 'seguridad') &&
      !referralsLoaded
    ) {
      void loadReferrals(null);
    }

    if (
      (activeModule === 'canjes' ||
        activeModule === 'tareas' ||
        activeModule === 'seguridad') &&
      !redemptionsLoaded
    ) {
      void loadRedemptions();
    }

    if ((activeModule === 'compras' || activeModule === 'seguridad') && !ordersLoaded) {
      void loadOrders(null);
    }

    if (
      (activeModule === 'besties' ||
        activeModule === 'tareas' ||
        activeModule === 'estadisticas' ||
        activeModule === 'seguridad') &&
      !bestiesLoaded
    ) {
      void loadBestiesOverview();
    }

    if (
      (activeModule === 'inicio' || activeModule === 'estadisticas' || activeModule === 'sistema') &&
      !analyticsLoaded
    ) {
      void loadStats();
    }

    if (activeModule === 'configuracion' && !auditLoaded) {
      void loadAuditLogs(null);
    }

    if (activeModule === 'tareas' && !tasksMetaLoaded) {
      void loadResolvedTasks();
    }
  }, [
    activeModule,
    authReady,
    user,
    isAdmin,
    membersLoaded,
    referralsLoaded,
    redemptionsLoaded,
    ordersLoaded,
    analyticsLoaded,
    bestiesLoaded,
    auditLoaded,
    tasksMetaLoaded,
    loadMembers,
    loadReferrals,
    loadRedemptions,
    loadOrders,
    loadStats,
    loadBestiesOverview,
    loadAuditLogs,
    loadResolvedTasks,
  ]);

  const operationalTasks = useMemo(
    () =>
      buildAdminOperationalTasks({
        members,
        redemptions,
        referrals,
        bestieRequests: bestiesOverview?.pendingRequests ?? [],
        bestieConnections: bestiesOverview?.activeConnections ?? [],
        settings,
        resolvedTaskKeys,
      }),
    [members, redemptions, referrals, bestiesOverview, settings, resolvedTaskKeys]
  );

  const filteredMembers = useMemo(
    () => searchMemberBundles(members, debouncedMemberSearch),
    [members, debouncedMemberSearch]
  );

  const filteredOrders = useMemo(() => {
    const q = debouncedOrderSearch.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.externalOrderId.toLowerCase().includes(q) ||
        o.userId.toLowerCase().includes(q) ||
        (o.orderDate || '').toLowerCase().includes(q)
    );
  }, [orders, debouncedOrderSearch]);

  const eligibleForReferralLink = useMemo(() => {
    const matching = searchMemberBundles(members, refMemberSearch);
    return matching.filter((m) => (m.account.ordersCount ?? 0) === 0).slice(0, 8);
  }, [members, refMemberSearch]);

  const memberBundleByUid = useMemo(() => {
    const map = new Map<string, AdminMemberBundle>();
    for (const m of members) {
      map.set(m.profile.uid, m);
    }
    return map;
  }, [members]);

  const activeNavMeta = useMemo(
    () => ADMIN_NAV.find((n) => n.id === activeModule) || ADMIN_NAV[0],
    [activeModule]
  );

  if (!authReady || !user) {
    return (
      <div className="min-h-screen bg-[#FFFBF8] flex items-center justify-center p-6">
        <p className="text-sm text-[#765A51]">Verificando credenciales de administración...</p>
      </div>
    );
  }

  // Hard RBAC Gate — Regular members NEVER enter /admin
  if (!isAdmin) {
    const needsEmailVerification = !user.emailVerified;

    const handleResendVerification = async () => {
      const remaining = getRemainingCooldownSeconds(
        'verify_email',
        user.email || user.uid
      );
      if (remaining > 0) {
        setVerificationCooldown(remaining);
        setVerificationNotice(`Espera ${remaining} s antes de reenviar otro correo de verificación.`);
        return;
      }
      setSendingVerification(true);
      setVerificationNotice('');
      try {
        await sendEmailVerification(user);
        recordAuthThrottleAttempt('verify_email', user.email || user.uid);
        setVerificationCooldown(Math.ceil(AUTH_COOLDOWN_MS.verify_email / 1000));
        setVerificationNotice(
          'Te enviamos un correo de verificación. Ábrelo, confirma tu dirección y luego toca "Ya verifiqué mi correo".'
        );
      } catch (err) {
        setVerificationNotice(formatFriendlyFirebaseError(err));
      } finally {
        setSendingVerification(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#FFFBF8] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#F1E3DC] rounded-[28px] p-8 text-center shadow-[0_14px_34px_rgba(58,27,18,0.05)]">
          <div className="w-12 h-12 rounded-2xl bg-[#FCE8F1] text-[#C8437B] flex items-center justify-center mx-auto mb-4">
            <Lock className="w-5 h-5" aria-hidden="true" />
          </div>
          <h1 className="font-display text-2xl font-semibold text-[#3A1B12] mb-2">
            {needsEmailVerification
              ? 'Verifica tu correo para entrar'
              : 'Acceso administrativo restringido'}
          </h1>
          <p className="text-sm text-[#765A51] leading-relaxed mb-6">
            {needsEmailVerification ? (
              <>
                Por seguridad, la cuenta{' '}
                <span className="font-semibold text-[#3A1B12]">{user.email}</span> debe confirmar su
                correo electrónico en Firebase antes de abrir el panel administrativo.
              </>
            ) : (
              <>
                La cuenta <span className="font-semibold text-[#3A1B12]">{user.email}</span> no
                cuenta con permisos administrativos activos.
              </>
            )}
          </p>

          {verificationNotice && (
            <p className="text-xs text-[#A43868] bg-[#FFF4F8] border border-[#F2D6E4] rounded-2xl px-4 py-3 mb-5">
              {verificationNotice}
            </p>
          )}

          <div className="flex flex-wrap justify-center gap-3">
            {needsEmailVerification ? (
              <>
                <button
                  type="button"
                  disabled={sendingVerification || verificationCooldown > 0}
                  onClick={() => void handleResendVerification()}
                  className="dulzara-btn-berry px-5 py-2.5 rounded-full text-sm font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {sendingVerification
                    ? 'Enviando...'
                    : verificationCooldown > 0
                      ? `Reenviar en ${verificationCooldown} s`
                      : 'Reenviar correo de verificación'}
                </button>
                <button
                  type="button"
                  onClick={() => void refreshMemberData()}
                  className="dulzara-btn-outline px-4 py-2.5 rounded-full text-sm font-semibold cursor-pointer"
                >
                  Ya verifiqué mi correo
                </button>
              </>
            ) : (
              <Link
                to="/mi-dulzara"
                className="dulzara-btn-berry px-5 py-2.5 rounded-full text-sm font-semibold"
              >
                Ir a Mi Dulzara
              </Link>
            )}
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="px-4 py-2.5 rounded-full border border-[#ECDBD2] text-sm font-semibold text-[#765A51] hover:text-[#A43868] cursor-pointer"
            >
              Cerrar sesión
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleLinkReferralSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRefFeedback('');
    setModuleError('');
    if (!refTargetUid || !refCodeInput.trim()) {
      setModuleError('Selecciona una clienta nueva e ingresa el código de quien la invitó.');
      return;
    }
    setLinkingReferral(true);
    try {
      await linkPendingReferralAdmin({
        referredUserId: refTargetUid,
        referralCode: refCodeInput.trim(),
        actorUid: user.uid,
        actorEmail: user.email || 'admin',
      });
      setRefFeedback(
        '¡Referido vinculado! Se activará automáticamente al acreditar su primera compra elegible.'
      );
      showToast('Referido vinculado correctamente.');
      setRefTargetUid('');
      setRefCodeInput('');
      await refreshOperationalData();
    } catch (err) {
      setModuleError(formatFriendlyFirebaseError(err));
    } finally {
      setLinkingReferral(false);
    }
  };

  const handleReverseFromHistory = async (orderDocId: string, mode: 'cancel' | 'return') => {
    setModuleError('');
    setOrderActionFeedback('');
    try {
      const res = await reverseOrderTransaction({
        orderDocId,
        mode,
        reason:
          reversalReason.trim() ||
          (mode === 'return' ? 'Devolución de pedido' : 'Pedido cancelado'),
        settings,
        actorUid: user.uid,
        actorEmail: user.email || 'admin',
      });
      const bestieText =
        res.bestiePointsDeducted > 0
          ? ` Puntos Bestie revertidos: ${res.bestiePointsDeducted}.`
          : '';
      const msg = `Factura actualizada (${mode === 'return' ? 'devolución' : 'cancelación'}) sin borrar el historial. Puntos ordinarios ajustados: ${res.pointsDeducted}.${bestieText}`;
      setOrderActionFeedback(msg);
      showToast(msg);
      setReversingOrderId(null);
      setReversalReason('');
      await refreshOperationalData();
    } catch (err) {
      setModuleError(formatFriendlyFirebaseError(err));
    }
  };

  const handleExecuteTask = (task: AdminOperationalTask) => {
    if (task.targetModule === 'clientas' && task.targetId) {
      setSelectedDetailUid(task.targetId);
      return;
    }
    if (task.targetModule === 'canjes' && task.targetId) {
      setInitialRedeemCode(task.targetId);
      setActiveModule('canjes');
      return;
    }
    setActiveModule(task.targetModule);
  };

  const consoleQuotaUrl = `https://console.firebase.google.com/project/${FIREBASE_RUNTIME_INFO.projectId}/firestore/databases/${FIREBASE_RUNTIME_INFO.databaseId}/usage`;

  const renderSidebarContent = (collapsed: boolean) => (
    <div className="flex flex-col h-full">
      <div
        className={`h-16 flex items-center border-b border-[#F1E3DC] ${
          collapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <button
          type="button"
          onClick={() => setActiveModule('inicio')}
          className="cursor-pointer flex items-center gap-2 min-w-0"
          title="Dulzara Admin"
        >
          <BrandMark
            logoUrl={settings.logoUrl}
            brandName={collapsed ? '' : 'Dulzara Admin'}
            compact
          />
        </button>
        {!collapsed && (
          <button
            type="button"
            aria-label="Cerrar menú"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-[#765A51] hover:text-[#A43868]"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav
        aria-label="Navegación administrativa"
        className="flex-1 px-2.5 py-3 space-y-4 overflow-y-auto"
      >
        {NAV_GROUPS.map((groupName) => {
          const items = ADMIN_NAV.filter((n) => n.group === groupName);
          return (
            <div key={groupName} className="space-y-1">
              {!collapsed && (
                <p className="px-3 text-[10px] font-bold uppercase tracking-[0.12em] text-[#9A7E74]">
                  {groupName}
                </p>
              )}
              {items.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                const showTaskCount = item.id === 'tareas' && operationalTasks.length > 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={collapsed ? item.label : undefined}
                    onClick={() => {
                      setActiveModule(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center ${
                      collapsed ? 'justify-center px-2' : 'justify-between px-3'
                    } py-2.5 rounded-2xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? item.highlighted
                          ? 'bg-[#C8437B] text-white shadow-[0_6px_14px_rgba(200,67,123,0.22)]'
                          : 'bg-[#FCE8F1] text-[#A43868]'
                        : item.highlighted
                          ? 'bg-[#FFF3F8] text-[#C8437B] hover:bg-[#FCE8F1]'
                          : 'text-[#765A51] hover:bg-[#FFFBF8] hover:text-[#3A1B12]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!collapsed && showTaskCount && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                          active ? 'bg-white text-[#A43868]' : 'bg-[#FFF0E4] text-[#8A2E14]'
                        }`}
                      >
                        {operationalTasks.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[#F1E3DC] space-y-2 text-xs">
        {!collapsed && (
          <div className="px-2 pb-1">
            <p className="font-semibold text-[#3A1B12] truncate">{user.email}</p>
            <p className="text-[11px] text-[#765A51]">Rol: {getAdminRoleLabel(adminRole)}</p>
          </div>
        )}
        <Link
          to="/mi-dulzara"
          title="Ver vista de clienta"
          className={`block w-full text-center py-2 ${
            collapsed ? 'px-1' : 'px-3'
          } rounded-full border border-[#ECDBD2] text-[#A43868] font-semibold hover:bg-[#FFFBF8] truncate`}
        >
          {collapsed ? 'Mi' : 'Vista clienta'}
        </Link>
        <button
          type="button"
          title="Cerrar sesión"
          onClick={() => void signOutUser()}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-[#765A51] hover:text-[#A43868] cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          {!collapsed && <span>Cerrar sesión</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FFFBF8] text-[#3A1B12] flex flex-col lg:flex-row">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#F1E3DC] transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-[74px]' : 'lg:w-64'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="w-72 bg-white border-r border-[#F1E3DC] h-full z-10">
            {renderSidebarContent(false)}
          </div>
          <button
            type="button"
            aria-label="Cerrar menú lateral"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/30"
          />
        </div>
      )}

      {/* Main Console Column */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-200 ${
          sidebarCollapsed ? 'lg:pl-[74px]' : 'lg:pl-64'
        }`}
      >
        {/* Clean 3-Zone Top Bar */}
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-[#F1E3DC] h-16 px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Left Zone: Collapse / Mobile Trigger + Breadcrumb */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              aria-label="Abrir navegación administrativa"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-1 text-[#A43868] cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Colapsar barra lateral'}
              onClick={toggleSidebar}
              className="hidden lg:inline-flex p-2 rounded-xl text-[#765A51] hover:bg-[#FFFBF8] hover:text-[#3A1B12] cursor-pointer"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9A7E74] hidden sm:block">
                {activeNavMeta.group}
              </p>
              <p className="font-display text-base sm:text-lg font-semibold text-[#3A1B12] truncate">
                {activeNavMeta.label}
              </p>
            </div>
            {settings.maintenanceMode && (
              <span className="hidden md:inline-flex px-2.5 py-0.5 rounded-full bg-[#FFF0E4] text-[#8A2E14] text-[11px] font-bold">
                Mantenimiento activo
              </span>
            )}
          </div>

          {/* Center Zone: Universal Search Bar Trigger (Ctrl+K) */}
          <button
            type="button"
            onClick={() => setCommandSearchOpen(true)}
            className="flex-1 max-w-md mx-2 px-3.5 py-2 rounded-xl bg-[#FFFBF8] border border-[#ECDBD2] hover:border-[#C8437B] flex items-center justify-between gap-2 text-xs text-[#765A51] transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 text-[#A43868] shrink-0" aria-hidden="true" />
              <span className="truncate">Buscar clienta, factura, canje o Bestie...</span>
            </span>
            <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded-md bg-white border border-[#ECDBD2] font-mono text-[10px] text-[#765A51] shrink-0">
              Ctrl+K
            </kbd>
          </button>

          {/* Right Zone: Density + Role + Primary CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleDensity}
              title={compactMode ? 'Cambiar a vista cómoda' : 'Cambiar a vista compacta'}
              className="hidden xl:inline-flex px-2.5 py-1.5 rounded-xl border border-[#ECDBD2] text-[11px] font-semibold text-[#765A51] hover:text-[#3A1B12] cursor-pointer"
            >
              {compactMode ? 'Compacta' : 'Cómoda'}
            </button>
            {canCredit && activeModule !== 'acreditar' && (
              <button
                type="button"
                onClick={() => setActiveModule('acreditar')}
                className="hidden sm:inline-flex dulzara-btn-berry px-4 py-2 rounded-full text-xs font-semibold items-center gap-1.5 cursor-pointer"
              >
                <Coins className="w-3.5 h-3.5" aria-hidden="true" />
                Acreditar
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace */}
        <main className="flex-1">
          <div
            className={`max-w-[1180px] mx-auto px-4 sm:px-8 ${
              compactMode ? 'py-4 sm:py-5' : 'py-6 sm:py-8'
            }`}
          >
            {/* Mobile Quick Switch Strip */}
            <div className="lg:hidden flex gap-2 overflow-x-auto pb-4 mb-2 -mx-1 px-1">
              {ADMIN_NAV.slice(0, 6).map((item) => {
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveModule(item.id)}
                    className={`px-3.5 py-2 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#C8437B] text-white'
                        : 'bg-white border border-[#F1E3DC] text-[#765A51]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {adminRole === 'viewer' && (
              <div className="mb-5 p-3.5 rounded-2xl bg-[#FFF8EE] border border-[#F5D9B5] text-xs font-semibold text-[#9E5A14]">
                Modo Consulta (solo lectura): puedes consultar métricas, fichas e historiales sin realizar modificaciones.
              </div>
            )}

            {moduleError && (
              <div
                role="alert"
                className="mb-5 p-4 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14]"
              >
                {moduleError}
              </div>
            )}

            {/* 0. INICIO OPERATIVO INTELIGENTE */}
            {activeModule === 'inicio' && (
              <AdminSmartDashboard
                members={members}
                dailyAnalytics={dailyAnalytics}
                redemptions={redemptions}
                referrals={referrals}
                tasks={operationalTasks}
                recentAudits={auditLogs}
                settings={settings}
                loading={moduleLoading}
                canCredit={canCredit}
                canAdjust={canAdjust}
                onNavigate={(mod) => setActiveModule(mod as AdminModuleId)}
                onOpenSearch={() => setCommandSearchOpen(true)}
                onOpenQuickAdjust={() => setCommandSearchOpen(true)}
                onOpenMember={(uid) => setSelectedDetailUid(uid)}
                onOpenCrmWithGroup={(group) => {
                  setInitialCrmGroup(group as SmartCrmGroupId);
                  setActiveModule('campanas');
                }}
              />
            )}

            {/* 1. ACREDITAR PUNTOS */}
            {activeModule === 'acreditar' && (
              <ModuleErrorBoundary moduleName="Acreditar puntos">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminCreditPointsView
                    members={members}
                    referrals={referrals}
                    settings={settings}
                    actorUid={user.uid}
                    actorEmail={user.email || 'admin'}
                    preselectedMemberUid={preselectedCreditUid}
                    onClearPreselected={() => setPreselectedCreditUid(null)}
                    onCredited={async () => {
                      showToast('Compra validada y puntos acreditados automáticamente.');
                      await refreshOperationalData();
                    }}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 2. DIRECTORIO INTERACTIVO DE CLIENTAS */}
            {activeModule === 'clientas' && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
                      Clientas registradas
                    </h1>
                    <p className="text-sm text-[#765A51] mt-1">
                      Abre la ficha de 7 pestañas, ajusta puntos con auditoría o acredita una compra en segundos.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-80">
                    <Search
                      className="w-4 h-4 text-[#A43868] absolute left-3.5 top-3"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      placeholder="Nombre, correo, WhatsApp o ID..."
                      className="w-full pl-10 pr-4 py-2.5 rounded-full border border-[#ECDBD2] bg-white text-sm text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
                    />
                  </div>
                </div>

                <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
                  {moduleLoading && !membersLoaded ? (
                    <div className="p-6 space-y-3">
                      <div className="h-14 rounded-2xl bg-[#F5EDE8] animate-pulse" />
                      <div className="h-14 rounded-2xl bg-[#F5EDE8] animate-pulse" />
                    </div>
                  ) : filteredMembers.length === 0 ? (
                    <div className="p-10 text-center">
                      <p className="text-sm font-semibold text-[#3A1B12] mb-1">
                        Sin clientas en esta búsqueda
                      </p>
                      <p className="text-xs text-[#765A51]">
                        Usa Ctrl+K para buscar directamente por correo exacto o código DUL en toda la base.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#F1E3DC]">
                      {filteredMembers.map((bundle) => {
                        const flags = evaluateMemberCommercialFlags(bundle.account, settings);
                        return (
                          <div
                            key={bundle.profile.uid}
                            className={`${
                              compactMode ? 'p-3 sm:px-4' : 'p-4 sm:px-5'
                            } flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FFFBF8] transition-colors`}
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setSelectedDetailUid(bundle.profile.uid)}
                                  className="font-display text-lg font-semibold text-[#3A1B12] hover:text-[#C8437B] cursor-pointer text-left"
                                >
                                  {bundle.profile.displayName}
                                </button>
                                <span className="font-mono text-xs font-bold text-[#A43868] bg-[#FCE8F1] px-2.5 py-0.5 rounded-full">
                                  {bundle.profile.memberCode}
                                </span>
                                <span className="text-[11px] font-semibold text-[#765A51] bg-[#F5EDE8] px-2.5 py-0.5 rounded-full">
                                  {getCrmSegmentLabel(flags.segment)}
                                </span>
                              </div>
                              <p className="text-xs text-[#765A51] mt-1 tabular-nums">
                                {bundle.profile.whatsapp} · {bundle.profile.email} ·{' '}
                                <strong className="text-[#3A1B12]">
                                  {bundle.account.availablePoints}{' '}
                                  {bundle.account.availablePoints === 1 ? 'punto' : 'puntos'}
                                </strong>{' '}
                                · {bundle.account.ordersCount ?? 0} compras ·{' '}
                                {getTierLabelFromSettings(bundle.account.tierId, settings)}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {canCredit && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreselectedCreditUid(bundle.profile.uid);
                                    setActiveModule('acreditar');
                                  }}
                                  className="dulzara-btn-berry px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer"
                                >
                                  Acreditar
                                </button>
                              )}
                              {canDirectRedeem && (
                                <button
                                  type="button"
                                  onClick={() => setDirectRedeemTarget(bundle)}
                                  className="px-3.5 py-2 rounded-full bg-[#E6F7EE] border border-[#C6EAD6] hover:border-[#1E754B] text-xs font-semibold text-[#1E754B] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Gift className="w-3.5 h-3.5" aria-hidden="true" />
                                  Usar puntos
                                </button>
                              )}
                              {canAdjust && (
                                <button
                                  type="button"
                                  onClick={() => setPointsEditorTarget(bundle)}
                                  className="px-3.5 py-2 rounded-full bg-[#FFF7F3] border border-[#ECDBD2] hover:border-[#C8437B] text-xs font-semibold text-[#3A1B12] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                                  Ajuste
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedDetailUid(bundle.profile.uid)}
                                className="dulzara-btn-outline px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer"
                              >
                                Ver ficha
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {membersHasMore && (
                    <div className="p-4 border-t border-[#F1E3DC] text-center">
                      <button
                        type="button"
                        disabled={moduleLoading}
                        onClick={() => void loadMembers(membersCursor)}
                        className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                      >
                        {moduleLoading ? 'Cargando...' : 'Cargar más clientas'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. VALIDAR CANJE */}
            {activeModule === 'canjes' && (
              <ModuleErrorBoundary moduleName="Validar canje">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminRedeemView
                    recentRedemptions={redemptions}
                    settings={settings}
                    actorUid={user.uid}
                    actorEmail={user.email || 'admin'}
                    initialCode={initialRedeemCode}
                    onClearInitialCode={() => setInitialRedeemCode(null)}
                    onUpdated={async () => {
                      showToast('Estado de canje actualizado y auditado.');
                      await refreshOperationalData();
                    }}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 4. CENTRO DE TAREAS Y ALERTAS */}
            {activeModule === 'tareas' && (
              <ModuleErrorBoundary moduleName="Tareas y alertas">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminTasksCenterView
                    tasks={operationalTasks}
                    adminRole={adminRole}
                    actorUid={user.uid}
                    actorEmail={user.email || 'admin'}
                    onExecuteTask={handleExecuteTask}
                    onTaskResolved={(key) => {
                      setResolvedTaskKeys((prev) => new Set([...prev, key]));
                      showToast('Tarea operativa resuelta y registrada en auditoría.');
                    }}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 5. DULZARA BESTIES */}
            {activeModule === 'besties' && (
              <ModuleErrorBoundary moduleName="Dulzara Besties">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminBestiesView
                    overview={bestiesOverview}
                    loading={moduleLoading}
                    settings={settings}
                    actorUid={user.uid}
                    actorEmail={user.email || 'admin'}
                    onOpenMember={(uid) => setSelectedDetailUid(uid)}
                    onOpenGlobalSettings={() => setActiveModule('configuracion')}
                    onSettingsSaved={async () => {
                      await refreshSettings(true);
                      setAuditLoaded(false);
                      showToast('Reglas de Dulzara Besties actualizadas.');
                    }}
                    onRefresh={loadBestiesOverview}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 6. REGISTRAR REFERIDO */}
            {activeModule === 'referidos' && (
              <div className="space-y-6">
                <div>
                  <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
                    Dulzara Besties · Referidos
                  </h1>
                  <p className="text-sm text-[#765A51] mt-1">
                    Vincula un referido recibido por WhatsApp antes de la primera compra. La recompensa se acredita automáticamente al validar esa compra.
                  </p>
                </div>

                {canManageReferrals && (
                  <form
                    onSubmit={handleLinkReferralSubmit}
                    className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-4"
                  >
                    <h2 className="font-display text-lg font-semibold text-[#3A1B12]">
                      Vincular referido recibido por WhatsApp
                    </h2>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <label
                          htmlFor="ref-member-search"
                          className="block text-xs font-bold text-[#3A1B12]"
                        >
                          1. Clienta nueva (sin compras aún)
                        </label>
                        <input
                          id="ref-member-search"
                          type="search"
                          value={refMemberSearch}
                          onChange={(e) => setRefMemberSearch(e.target.value)}
                          placeholder="Filtrar por nombre, correo o ID..."
                          className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm text-[#3A1B12]"
                        />
                        <select
                          aria-label="Seleccionar clienta nueva"
                          value={refTargetUid}
                          onChange={(e) => setRefTargetUid(e.target.value)}
                          required
                          className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-white text-sm text-[#3A1B12]"
                        >
                          <option value="">Selecciona una clienta nueva...</option>
                          {eligibleForReferralLink.map((m) => (
                            <option key={m.profile.uid} value={m.profile.uid}>
                              {m.profile.displayName} ({m.profile.memberCode})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-2">
                        <label
                          htmlFor="ref-bestie-code"
                          className="block text-xs font-bold text-[#3A1B12]"
                        >
                          2. Código Dulzara Besties de quien invitó
                        </label>
                        <input
                          id="ref-bestie-code"
                          type="text"
                          required
                          value={refCodeInput}
                          onChange={(e) => setRefCodeInput(e.target.value.toUpperCase())}
                          placeholder="Ej. BESTIE-A1B2C3"
                          className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-mono text-[#3A1B12]"
                        />
                        <p className="text-[11px] text-[#765A51]">
                          Queda pendiente hasta su 1ª compra desde{' '}
                          {formatCop(settings.referralMinOrderCop, true)}.
                        </p>
                      </div>
                    </div>

                    {refFeedback && (
                      <div className="p-3.5 rounded-2xl dulzara-mint-card text-xs font-semibold text-[#1E754B] flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{refFeedback}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={linkingReferral || !refTargetUid || !refCodeInput.trim()}
                      className="dulzara-btn-berry px-6 py-2.5 rounded-full text-sm font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {linkingReferral ? 'Vinculando...' : 'Vincular referido pendiente'}
                    </button>
                  </form>
                )}

                <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#F1E3DC] flex items-center justify-between">
                    <h2 className="font-display text-lg font-semibold text-[#3A1B12]">
                      Historial de referidos ({referrals.length})
                    </h2>
                  </div>
                  {referrals.length === 0 ? (
                    <p className="p-8 text-center text-sm text-[#765A51]">
                      Todavía no hay referidos registrados.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F1E3DC]">
                      {referrals.map((ref) => {
                        const referrer = memberBundleByUid.get(ref.referrerUserId);
                        return (
                          <div
                            key={ref.id}
                            className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <p className="text-sm font-bold text-[#3A1B12]">
                                {ref.referredDisplayLabel} · Código{' '}
                                <span className="font-mono text-[#A43868]">{ref.referralCode}</span>
                              </p>
                              <p className="text-[#765A51] mt-0.5">
                                Invitada por:{' '}
                                <button
                                  type="button"
                                  onClick={() => setSelectedDetailUid(ref.referrerUserId)}
                                  className="font-semibold text-[#3A1B12] hover:text-[#C8437B] hover:underline cursor-pointer"
                                >
                                  {referrer
                                    ? `${referrer.profile.displayName} (${referrer.profile.memberCode})`
                                    : ref.referrerUserId}
                                </button>
                                {ref.orderId ? ` · Factura #${ref.orderId}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`px-3 py-1 rounded-full font-bold ${
                                  ref.status === 'rewarded'
                                    ? 'bg-[#E6F7EE] text-[#1E754B]'
                                    : 'bg-[#FFF5DE] text-[#9E6B18]'
                                }`}
                              >
                                {ref.status === 'rewarded'
                                  ? `Completado (+${ref.rewardPoints} puntos)`
                                  : 'Pendiente 1ª compra'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setSelectedDetailUid(ref.referredUserId)}
                                className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                              >
                                Ver clienta
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {referralsHasMore && (
                    <div className="p-4 border-t border-[#F1E3DC] text-center">
                      <button
                        type="button"
                        disabled={moduleLoading}
                        onClick={() => void loadReferrals(referralsCursor)}
                        className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                      >
                        Cargar más referidos
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 7. HISTORIAL DE COMPRAS */}
            {activeModule === 'compras' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
                      Historial de compras
                    </h1>
                    <p className="text-sm text-[#765A51] mt-1">
                      Registro inmutable por factura. Abre la ficha de la clienta para corregir importes o registrar devoluciones parciales con trazabilidad total.
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <input
                      type="search"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Filtrar factura..."
                      className="px-3.5 py-2 rounded-full border border-[#ECDBD2] bg-white text-xs text-[#3A1B12] w-44"
                    />
                    {canCredit && (
                      <button
                        type="button"
                        onClick={() => setActiveModule('acreditar')}
                        className="dulzara-btn-berry px-4 py-2 rounded-full text-xs font-semibold cursor-pointer"
                      >
                        + Nueva acreditación
                      </button>
                    )}
                  </div>
                </div>

                {orderActionFeedback && (
                  <div className="p-4 rounded-2xl dulzara-mint-card text-xs font-semibold text-[#1E754B]">
                    {orderActionFeedback}
                  </div>
                )}

                <div className="bg-white border border-[#F1E3DC] rounded-[24px] overflow-hidden">
                  {moduleLoading && !ordersLoaded ? (
                    <p className="p-8 text-center text-sm text-[#765A51]">Cargando compras...</p>
                  ) : filteredOrders.length === 0 ? (
                    <p className="p-10 text-center text-sm text-[#765A51]">
                      Aún no hay facturas coincidentes.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F1E3DC]">
                      {filteredOrders.map((ord) => {
                        const buyer = memberBundleByUid.get(ord.userId);
                        const reversible =
                          ord.paymentStatus !== 'cancelled' && ord.paymentStatus !== 'refunded';
                        return (
                          <div key={ord.id} className="p-4 sm:px-5 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div>
                                <p className="text-sm font-bold text-[#3A1B12]">
                                  Factura #{ord.externalOrderId}
                                  <span className="ml-2 font-normal text-xs text-[#765A51]">
                                    {ord.orderDate || ''}
                                  </span>
                                </p>
                                <p className="text-xs text-[#765A51] mt-0.5">
                                  Clienta:{' '}
                                  <button
                                    type="button"
                                    onClick={() => setSelectedDetailUid(ord.userId)}
                                    className="font-semibold text-[#A43868] hover:underline cursor-pointer"
                                  >
                                    {buyer
                                      ? `${buyer.profile.displayName} (${buyer.profile.memberCode})`
                                      : ord.userId}
                                  </button>
                                  {' · '}Estado:{' '}
                                  <strong>
                                    {ord.paymentStatus === 'paid'
                                      ? 'Pagada y entregada'
                                      : ord.paymentStatus === 'refunded'
                                        ? 'Devuelta'
                                        : 'Cancelada'}
                                  </strong>
                                </p>
                              </div>

                              <div className="text-right tabular-nums">
                                <p className="text-sm font-bold text-[#3A1B12]">
                                  {formatCop(ord.eligibleSubtotalCop, true)}
                                </p>
                                <p className="text-xs font-bold text-[#1E754B]">
                                  +{ord.pointsCalculated}{' '}
                                  {ord.pointsCalculated === 1 ? 'punto' : 'puntos'}
                                </p>
                                {(ord.bestieTotalPointsCalculated ?? ord.bestiePointsCalculated ?? 0) >
                                  0 && (
                                  <p className="text-[11px] font-semibold text-[#A43868]">
                                    +{ord.bestieTotalPointsCalculated ?? ord.bestiePointsCalculated}{' '}
                                    Bestie
                                    {ord.bestieRewards && ord.bestieRewards.length > 1
                                      ? ` (${ord.bestieRewards.length} amigas)`
                                      : ''}
                                  </p>
                                )}
                              </div>
                            </div>

                            {canReverse && reversible && reversingOrderId !== ord.id && (
                              <div className="flex flex-wrap gap-3">
                                <button
                                  type="button"
                                  onClick={() => setSelectedDetailUid(ord.userId)}
                                  className="text-xs font-semibold text-[#3A1B12] hover:text-[#C8437B] cursor-pointer"
                                >
                                  Corregir importe en ficha
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReversingOrderId(ord.id)}
                                  className="text-xs font-semibold text-[#A43868] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                                  Registrar devolución o cancelación
                                </button>
                              </div>
                            )}

                            {reversingOrderId === ord.id && (
                              <div className="p-3.5 rounded-2xl bg-[#FFF7F3] border border-[#F1E3DC] space-y-2.5">
                                <input
                                  type="text"
                                  value={reversalReason}
                                  onChange={(e) => setReversalReason(e.target.value)}
                                  placeholder="Motivo obligatorio para auditoría (ej. Devolución producto)"
                                  className="w-full px-3.5 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
                                />
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void handleReverseFromHistory(ord.id, 'return')}
                                    className="px-3.5 py-1.5 rounded-full bg-[#C8437B] text-white text-xs font-semibold cursor-pointer"
                                  >
                                    Confirmar devolución
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleReverseFromHistory(ord.id, 'cancel')}
                                    className="px-3.5 py-1.5 rounded-full bg-[#3A1B12] text-white text-xs font-semibold cursor-pointer"
                                  >
                                    Confirmar cancelación
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setReversingOrderId(null)}
                                    className="px-3.5 py-1.5 rounded-full border border-[#ECDBD2] text-xs font-semibold text-[#765A51] cursor-pointer"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {ordersHasMore && (
                    <div className="p-4 border-t border-[#F1E3DC] text-center">
                      <button
                        type="button"
                        disabled={moduleLoading}
                        onClick={() => void loadOrders(ordersCursor)}
                        className="text-xs font-semibold text-[#A43868] hover:underline cursor-pointer"
                      >
                        Cargar más compras
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 8. CENTRO DE COMUNICACIONES */}
            {activeModule === 'comunicaciones' && (
              <ModuleErrorBoundary moduleName="Comunicaciones">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminCommunicationsView
                    members={members}
                    settings={settings}
                    actorUid={user.uid}
                    actorEmail={user.email || 'admin'}
                    canSend={canSendCommunications}
                    initialDraft={commInitialDraft}
                    onClearInitialDraft={() => setCommInitialDraft(null)}
                    onToast={showToast}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 8B. RECOMPRA Y CRM */}
            {activeModule === 'campanas' && (
              <ModuleErrorBoundary moduleName="Recompra y CRM">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminCampaignsCrmView
                    members={members}
                    settings={settings}
                    initialGroup={initialCrmGroup}
                    onOpenMember={(uid) => setSelectedDetailUid(uid)}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 9. ESTADÍSTICAS */}
            {activeModule === 'estadisticas' && (
              <ModuleErrorBoundary moduleName="Estadísticas">
                <Suspense fallback={<AdminModuleFallback />}>
                  <div className="space-y-6">
                    <AdminStatsView
                      counts={counts}
                      members={members}
                      dailyRecords={dailyAnalytics}
                      settings={settings}
                      bestiesOverview={bestiesOverview}
                    />

                    <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Activity className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                          <h2 className="font-display text-lg font-semibold text-[#3A1B12]">
                            Infraestructura independiente de Dulzara Rewards
                          </h2>
                        </div>
                        <a
                          href={consoleQuotaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A43868] hover:underline"
                        >
                          Ver cuota gratuita en Firebase Console
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      </div>
                      <p className="text-xs text-[#765A51] leading-relaxed">
                        Dulzara Rewards funciona totalmente separado de Dulzara Store ({settings.storeUrl}) usando su propio proyecto Firebase ({FIREBASE_RUNTIME_INFO.projectId}) con consultas selectivas y lecturas paginadas para proteger la cuota gratuita.
                      </p>
                    </div>
                  </div>
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 10. CENTRO DE SEGURIDAD, RBAC, EMERGENCIA Y EXPORTACIONES */}
            {activeModule === 'seguridad' && (
              <ModuleErrorBoundary moduleName="Seguridad y control">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminSecurityCenterView
                    adminRole={adminRole}
                    actorUid={user.uid}
                    actorEmail={user.email || 'admin'}
                    settings={settings}
                    members={members}
                    orders={orders}
                    redemptions={redemptions}
                    referrals={referrals}
                    bestiesOverview={bestiesOverview}
                    onSettingsSaved={async () => {
                      await refreshSettings(true);
                      setAuditLoaded(false);
                      showToast('Controles de seguridad actualizados.');
                    }}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 10B. SISTEMA, CAPACIDAD, CUOTAS Y RENDIMIENTO */}
            {activeModule === 'sistema' && (
              <ModuleErrorBoundary moduleName="Sistema y rendimiento">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminSystemHealthView
                    settings={settings}
                    counts={counts}
                    canEditSettings={canEditSettings}
                    actorUid={user.uid}
                    actorEmail={user.email || 'admin'}
                    onSettingsUpdated={async (summary) => {
                      await refreshSettings(true);
                      setAuditLoaded(false);
                      showToast(summary);
                    }}
                    onOpenSecurityExports={() => setActiveModule('seguridad')}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}

            {/* 11. CONFIGURACIÓN GLOBAL DINÁMICA Y AUDITORÍA */}
            {activeModule === 'configuracion' && (
              <ModuleErrorBoundary moduleName="Configuración">
                <Suspense fallback={<AdminModuleFallback />}>
                  <AdminSettingsCenterView
                    settings={settings}
                    members={members}
                    canEditSettings={canEditSettings}
                    canSendCommunications={canSendCommunications}
                    adminRole={adminRole}
                    actorUid={user.uid}
                    actorEmail={user.email || 'admin'}
                    auditLogs={auditLogs}
                    auditHasMore={auditHasMore}
                    moduleLoading={moduleLoading}
                    onLoadMoreAudit={() => void loadAuditLogs(auditCursor)}
                    onRefreshAudit={() => void loadAuditLogs(null)}
                    onOpenCommunications={() => setActiveModule('comunicaciones')}
                    onPrepareCommunicationFromSettings={(draft) => {
                      setCommInitialDraft(draft);
                      setActiveModule('comunicaciones');
                    }}
                    onSettingsUpdated={async (summary) => {
                      await refreshSettings(true);
                      setAuditLoaded(false);
                      showToast(summary);
                    }}
                  />
                </Suspense>
              </ModuleErrorBoundary>
            )}
          </div>
        </main>
      </div>

      {/* Floating Toast Notification */}
      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-md bg-[#3A1B12] text-white px-4 py-3 rounded-2xl shadow-xl text-xs font-semibold flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-[#8CE6B4] shrink-0" aria-hidden="true" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Universal Command Search Modal (Ctrl+K) */}
      <AdminCommandSearch
        open={commandSearchOpen}
        onClose={() => setCommandSearchOpen(false)}
        cachedMembers={members}
        canAdjustPoints={canAdjust}
        onOpenMember={(uid) => setSelectedDetailUid(uid)}
        onOpenPointsEditor={(bundle) => setPointsEditorTarget(bundle)}
        onOpenOrder={(invoiceId) => {
          setOrderSearch(invoiceId);
          setActiveModule('compras');
        }}
        onOpenRedemption={(code) => {
          setInitialRedeemCode(code);
          setActiveModule('canjes');
        }}
        onOpenBesties={() => setActiveModule('besties')}
        onOpenReferrals={() => setActiveModule('referidos')}
      />

      {/* Direct Point Redemption Modal (No prior member code needed) */}
      <AdminDirectRedeemModal
        member={directRedeemTarget}
        settings={settings}
        actorUid={user.uid}
        actorEmail={user.email || 'admin'}
        onClose={() => setDirectRedeemTarget(null)}
        onRedeemed={async (summary) => {
          showToast(summary);
          await refreshOperationalData();
        }}
      />

      {/* Dynamic Audited Points Editor Modal */}
      <AdminPointsEditorModal
        member={pointsEditorTarget}
        settings={settings}
        actorUid={user.uid}
        actorEmail={user.email || 'admin'}
        onClose={() => setPointsEditorTarget(null)}
        onSaved={async (summary) => {
          showToast(summary);
          await refreshOperationalData();
        }}
      />

      {/* Interactive 7-Tab Member Drawer */}
      <AdminMemberDetailModal
        userId={selectedDetailUid}
        settings={settings}
        adminRole={adminRole}
        actorUid={user.uid}
        actorEmail={user.email || 'admin'}
        cachedBundle={selectedDetailUid ? memberBundleByUid.get(selectedDetailUid) : null}
        onClose={() => setSelectedDetailUid(null)}
        onCreditForMember={(uid) => {
          setPreselectedCreditUid(uid);
          setActiveModule('acreditar');
        }}
        onOpenDirectRedeem={(bundle) => setDirectRedeemTarget(bundle)}
        onOpenPointsEditor={(bundle) => setPointsEditorTarget(bundle)}
        onInspectRedemption={(code) => {
          setInitialRedeemCode(code);
          setActiveModule('canjes');
        }}
        onDataUpdated={refreshOperationalData}
      />
    </div>
  );
}
