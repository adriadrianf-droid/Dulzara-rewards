import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  Activity,
  Award,
  BarChart3,
  Bell,
  Calculator,
  CheckCircle2,
  ClipboardList,
  Coins,
  ExternalLink,
  Gift,
  Heart,
  LayoutDashboard,
  Lock,
  LogOut,
  Megaphone,
  Menu,
  Settings,
  ShoppingBag,
  Users,
  X,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { useAuth } from '../context/AuthContext';
import {
  FIREBASE_RUNTIME_INFO,
  formatFriendlyFirebaseError,
} from '../lib/firebase';
import {
  AdminCountsSummary,
  fetchAdminAuditLogsPage,
  fetchAdminCountsSummary,
  fetchAdminMembersPage,
  registerAdminUserWithAudit,
  saveProgramSettingsWithAudit,
} from '../services/firestoreService';
import {
  AdminRole,
  AuditLog,
  ProgramSettings,
  UserProfile,
} from '../types/loyalty';
import {
  formatCop,
  isSafeHttpUrl,
} from '../utils/loyaltyRules';

type AdminModuleId =
  | 'dashboard'
  | 'clientas'
  | 'compras'
  | 'dulzipoints'
  | 'canjes'
  | 'referidos'
  | 'niveles'
  | 'campanas'
  | 'notificaciones'
  | 'analitica'
  | 'rentabilidad'
  | 'configuracion'
  | 'auditoria';

interface AdminNavItem {
  id: AdminModuleId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  phaseStatus: 'active' | 'phase2' | 'phase3';
}

const ADMIN_NAV: AdminNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, phaseStatus: 'active' },
  { id: 'clientas', label: 'Clientas', icon: Users, phaseStatus: 'active' },
  { id: 'compras', label: 'Compras', icon: ShoppingBag, phaseStatus: 'phase2' },
  { id: 'dulzipoints', label: 'DulziPoints', icon: Coins, phaseStatus: 'phase2' },
  { id: 'canjes', label: 'Canjes', icon: Gift, phaseStatus: 'phase2' },
  { id: 'referidos', label: 'Referidos', icon: Heart, phaseStatus: 'phase2' },
  { id: 'niveles', label: 'Niveles', icon: Award, phaseStatus: 'phase3' },
  { id: 'campanas', label: 'Campañas', icon: Megaphone, phaseStatus: 'phase3' },
  { id: 'notificaciones', label: 'Notificaciones', icon: Bell, phaseStatus: 'phase3' },
  { id: 'analitica', label: 'Analítica', icon: BarChart3, phaseStatus: 'phase3' },
  { id: 'rentabilidad', label: 'Rentabilidad', icon: Calculator, phaseStatus: 'phase3' },
  { id: 'configuracion', label: 'Configuración', icon: Settings, phaseStatus: 'active' },
  { id: 'auditoria', label: 'Auditoría', icon: ClipboardList, phaseStatus: 'active' },
];

const UPCOMING_MODULE_INFO: Record<
  Exclude<AdminModuleId, 'dashboard' | 'clientas' | 'configuracion' | 'auditoria'>,
  { phase: string; title: string; summary: string; details: string[] }
> = {
  compras: {
    phase: 'Fase 2',
    title: 'Gestión y validación de compras',
    summary:
      'Módulo reservado para la Fase 2. Permitirá registrar ventas por WhatsApp, prevenir acreditaciones duplicadas por ID de venta, confirmar pago/entrega y gestionar devoluciones.',
    details: [
      'Colección Firestore `/orders` y reglas de seguridad ya desplegadas.',
      'Adaptador de servidor `/api/integrations/dulzara-store/order-sync` preparado con verificación de origen e idempotencia.',
    ],
  },
  dulzipoints: {
    phase: 'Fase 2',
    title: 'Motor de DulziPoints y lotes FIFO',
    summary:
      'Módulo reservado para la Fase 2. Gestionará la aprobación de puntos pendientes, vencimientos a 180 días por lotes y ajustes manuales con motivo obligatorio.',
    details: [
      'Colecciones `/loyaltyAccounts`, `/pointsTransactions` y `/pointsLots` protegidas contra manipulación del navegador.',
      'Cálculo entero en COP ya verificado con pruebas unitarias.',
    ],
  },
  canjes: {
    phase: 'Fase 2',
    title: 'Canjes y reservas para WhatsApp',
    summary:
      'Módulo reservado para la Fase 2. Validará códigos de canje únicos, temporales y no reutilizables con reserva atómica de saldo.',
    details: [
      'Colección `/redemptions` y validación de tope del 10% ya estructuradas.',
    ],
  },
  referidos: {
    phase: 'Fase 2',
    title: 'Gestión y antifraude de Dulzara Besties',
    summary:
      'Módulo reservado para la Fase 2. Validará primeras compras referidas desde $40.000 COP, tope mensual de 5 referidos y revisión de señales sospechosas.',
    details: [
      'Colecciones `/referrals` y `/referralCodes` con prevención de autorreferidos ya integradas en `firestore.rules`.',
    ],
  },
  niveles: {
    phase: 'Fase 3',
    title: 'Niveles Dulzara Sweet, Glow y VIP',
    summary:
      'Módulo reservado para la Fase 3. Evaluará compras elegibles de los últimos 12 meses y permitirá configurar umbrales y beneficios por nivel.',
    details: [
      'Colección `/loyaltyTiers` desplegada y bandera `tiersEnabled` ya disponible en Configuración.',
    ],
  },
  campanas: {
    phase: 'Fase 3',
    title: 'CRM y campañas de recompra',
    summary:
      'Módulo reservado para la Fase 3. Segmentará clientas por comportamiento real y preparará plantillas para envío manual por WhatsApp Business respetando `marketingOptIn`.',
    details: [
      'Colección `/campaigns` y autorizaciones auditables `/consentRecords` ya activas.',
    ],
  },
  notificaciones: {
    phase: 'Fase 3',
    title: 'Centro de notificaciones a miembros',
    summary:
      'Módulo reservado para la Fase 3. Permitirá emitir avisos transaccionales y promociones autorizadas al buzón interno de Mi Dulzara.',
    details: [
      'Colección `/notifications` ya lista con soporte de lectura en Mi Dulzara.',
    ],
  },
  analitica: {
    phase: 'Fase 3',
    title: 'Indicadores de crecimiento y cohortes',
    summary:
      'Módulo reservado para la Fase 3. Mostrará métricas consolidadas desde `/analyticsDaily` para evitar leer colecciones completas al abrir reportes.',
    details: [
      'Colección `/analyticsDaily` protegida exclusivamente para administración.',
    ],
  },
  rentabilidad: {
    phase: 'Fase 3',
    title: 'Rentabilidad del programa y simulador financiero',
    summary:
      'Módulo reservado para la Fase 3. Calculará margen de contribución, pasivo de puntos pendientes, CAC por referidos y alertas de presupuesto promocional.',
    details: [
      'Reglas económicas centralizadas en `/settings/public_program` listas para alimentar el simulador.',
    ],
  },
};

export function AdminPanel() {
  const navigate = useNavigate();
  const {
    user,
    authReady,
    isAdmin,
    adminRole,
    settings,
    refreshSettings,
    signOutUser,
  } = useAuth();

  const [activeModule, setActiveModule] = useState<AdminModuleId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Dashboard counts (real Firestore getCountFromServer)
  const [counts, setCounts] = useState<AdminCountsSummary | null>(null);
  const [countsLoading, setCountsLoading] = useState(false);

  // Clientas directory (cursor paginated)
  const [members, setMembers] = useState<UserProfile[]>([]);
  const [membersCursor, setMembersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [membersHasMore, setMembersHasMore] = useState(false);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');

  // Audit logs (cursor paginated)
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditCursor, setAuditCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);

  // Settings form state
  const [draftSettings, setDraftSettings] = useState<ProgramSettings>(settings);
  const [settingsReason, setSettingsReason] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState('');

  // Admin grant form
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<AdminRole>('admin');
  const [newAdminReason, setNewAdminReason] = useState('');
  const [grantingAdmin, setGrantingAdmin] = useState(false);
  const [adminGrantFeedback, setAdminGrantFeedback] = useState('');

  const [moduleLoading, setModuleLoading] = useState(false);
  const [moduleError, setModuleError] = useState('');

  useEffect(() => {
    setDraftSettings(settings);
  }, [settings]);

  useEffect(() => {
    if (authReady && !user) {
      navigate('/login', { state: { from: '/admin' }, replace: true });
    }
  }, [authReady, user, navigate]);

  const loadCounts = useCallback(async () => {
    setCountsLoading(true);
    setModuleError('');
    try {
      const res = await fetchAdminCountsSummary();
      setCounts(res);
    } catch (err) {
      setModuleError(formatFriendlyFirebaseError(err));
    } finally {
      setCountsLoading(false);
    }
  }, []);

  const loadMembers = useCallback(
    async (cursor?: QueryDocumentSnapshot<DocumentData> | null) => {
      setModuleLoading(true);
      setModuleError('');
      try {
        const res = await fetchAdminMembersPage(15, cursor);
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

  // Lazy-load admin modules strictly when accessed
  useEffect(() => {
    if (!authReady || !user || !isAdmin) return;
    setModuleError('');
    if (activeModule === 'dashboard' && !counts) {
      void loadCounts();
    } else if (activeModule === 'clientas' && !membersLoaded) {
      void loadMembers(null);
    } else if (activeModule === 'auditoria' && !auditLoaded) {
      void loadAuditLogs(null);
    }
  }, [
    activeModule,
    authReady,
    user,
    isAdmin,
    counts,
    membersLoaded,
    auditLoaded,
    loadCounts,
    loadMembers,
    loadAuditLogs,
  ]);

  if (!authReady || !user) {
    return (
      <div className="min-h-screen bg-[#FFF8FC] flex items-center justify-center p-6">
        <p className="text-sm text-[#785163]">Verificando credenciales de administración...</p>
      </div>
    );
  }

  // Hard RBAC Gate — Regular members NEVER enter /admin
  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[#FFF8FC] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#F2D6E4] rounded-2xl p-8 text-center">
          <div className="w-11 h-11 rounded-full bg-[#FCE7F3] text-[#92365E] flex items-center justify-center mx-auto mb-4">
            <Lock className="w-5 h-5" aria-hidden="true" />
          </div>
          <h1 className="font-editorial text-2xl font-semibold text-[#3A1B29] mb-2">
            Acceso administrativo restringido
          </h1>
          <p className="text-sm text-[#785163] leading-relaxed mb-6">
            La cuenta <span className="font-medium text-[#3A1B29]">{user.email}</span> no cuenta con permisos administrativos verificados en el servidor.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              to="/mi-dulzara"
              className="px-5 py-2.5 rounded-lg bg-[#D96C9D] text-white text-sm font-semibold hover:bg-[#92365E] transition-colors"
            >
              Ir a Mi Dulzara
            </Link>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="px-4 py-2.5 rounded-lg border border-[#F2D6E4] text-sm font-medium text-[#785163] hover:text-[#92365E] cursor-pointer"
            >
              Cerrar sesión
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsFeedback('');
    setModuleError('');

    if (draftSettings.logoUrl && !isSafeHttpUrl(draftSettings.logoUrl)) {
      setModuleError('La URL del logo oficial debe comenzar con https:// o http:// (no usar imágenes Base64).');
      return;
    }
    if (!isSafeHttpUrl(draftSettings.storeUrl)) {
      setModuleError('Ingresa una URL válida para Dulzara Store.');
      return;
    }
    if (settingsReason.trim().length < 5) {
      setModuleError('Ingresa un motivo breve del cambio para el registro de auditoría (mínimo 5 caracteres).');
      return;
    }

    setSavingSettings(true);
    try {
      await saveProgramSettingsWithAudit({
        settings: {
          ...draftSettings,
          version: (settings.version || 1) + 1,
        },
        actorUid: user.uid,
        actorEmail: user.email || 'admin',
        reason: settingsReason,
      });
      await refreshSettings();
      setSettingsReason('');
      setAuditLoaded(false); // Force refresh when admin opens Auditoría
      setSettingsFeedback('Configuración guardada y registrada en auditoría.');
    } catch (err) {
      setModuleError(formatFriendlyFirebaseError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleGrantAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminGrantFeedback('');
    setModuleError('');
    if (!newAdminUid.trim() || !newAdminEmail.trim() || newAdminReason.trim().length < 5) {
      setModuleError('Completa el UID de Firebase Auth, el correo verificado y el motivo de auditoría.');
      return;
    }
    setGrantingAdmin(true);
    try {
      await registerAdminUserWithAudit({
        targetUid: newAdminUid,
        targetEmail: newAdminEmail,
        role: newAdminRole,
        actorUid: user.uid,
        actorEmail: user.email || 'admin',
        reason: newAdminReason,
      });
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminReason('');
      setAuditLoaded(false);
      setAdminGrantFeedback('Rol administrativo registrado correctamente y auditado.');
    } catch (err) {
      setModuleError(formatFriendlyFirebaseError(err));
    } finally {
      setGrantingAdmin(false);
    }
  };

  const filteredMembers = memberSearch.trim()
    ? members.filter((m) => {
        const q = memberSearch.trim().toLowerCase();
        return (
          m.displayName.toLowerCase().includes(q) ||
          m.email.toLowerCase().includes(q) ||
          m.whatsapp.toLowerCase().includes(q) ||
          m.memberCode.toLowerCase().includes(q)
        );
      })
    : members;

  const consoleQuotaUrl = `https://console.firebase.google.com/project/${FIREBASE_RUNTIME_INFO.projectId}/firestore/databases/${FIREBASE_RUNTIME_INFO.databaseId}/usage`;

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#F2D6E4]">
        <Link to="/admin" onClick={() => setActiveModule('dashboard')}>
          <BrandMark logoUrl={settings.logoUrl} brandName="Dulzara Admin" compact />
        </Link>
        <button
          type="button"
          aria-label="Cerrar menú"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-[#785163] hover:text-[#92365E]"
        >
          <X className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Navegación administrativa" className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
        {ADMIN_NAV.map((item) => {
          const Icon = item.icon;
          const active = activeModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveModule(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[#FCE7F3] text-[#92365E]'
                  : 'text-[#785163] hover:bg-[#FFF8FC] hover:text-[#3A1B29]'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.phaseStatus !== 'active' && (
                <span className="text-[11px] text-[#785163] font-normal shrink-0">
                  {item.phaseStatus === 'phase2' ? 'F2' : 'F3'}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-[#F2D6E4] space-y-2 text-xs">
        <div className="px-2 pb-1">
          <p className="font-semibold text-[#3A1B29] truncate">{user.email}</p>
          <p className="text-[#785163]">Rol: {adminRole || 'admin'}</p>
        </div>
        <Link
          to="/mi-dulzara"
          className="block w-full text-center py-2 px-3 rounded-lg border border-[#F2D6E4] text-[#92365E] font-medium hover:bg-[#FFF8FC]"
        >
          Ver vista de clienta
        </Link>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-[#785163] hover:text-[#92365E] cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
          Cerrar sesión
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FFF8FC] text-[#3A1B29] flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#F2D6E4]">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="w-72 bg-white border-r border-[#F2D6E4] h-full z-10">
            {renderSidebarContent()}
          </div>
          <button
            type="button"
            aria-label="Cerrar menú lateral"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/30"
          />
        </div>
      )}

      {/* Mobile Header */}
      <header className="lg:hidden sticky top-0 z-20 bg-white border-b border-[#F2D6E4] h-14 px-4 flex items-center justify-between gap-4">
        <button
          type="button"
          aria-label="Abrir navegación administrativa"
          onClick={() => setMobileMenuOpen(true)}
          className="p-2 -ml-2 text-[#92365E]"
        >
          <Menu className="w-5 h-5" aria-hidden="true" />
        </button>
        <span className="font-editorial text-base font-semibold text-[#92365E]">
          Dulzara Admin
        </span>
        <Link to="/mi-dulzara" className="text-xs font-medium text-[#785163]">
          Salir
        </Link>
      </header>

      {/* Main Content */}
      <main className="flex-1 lg:pl-64">
        <div className="max-w-[1120px] mx-auto px-5 sm:px-8 py-8">
          {moduleError && (
            <div role="alert" className="mb-6 p-4 rounded-xl bg-[#FCE7F3] border border-[#F8C8DC] text-xs text-[#92365E]">
              {moduleError}
            </div>
          )}

          {/* MODULE: DASHBOARD */}
          {activeModule === 'dashboard' && (
            <div className="space-y-8">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[#92365E] mb-1">
                    Administración · Fase 1: Infraestructura y Arquitectura
                  </p>
                  <h1 className="font-editorial text-3xl font-semibold text-[#3A1B29]">
                    Resumen general
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={() => void loadCounts()}
                  disabled={countsLoading}
                  className="px-4 py-2 rounded-lg bg-white border border-[#F2D6E4] text-xs font-semibold text-[#92365E] hover:bg-[#FCE7F3]/50 transition-colors self-start sm:self-auto cursor-pointer"
                >
                  {countsLoading ? 'Actualizando...' : 'Actualizar conteos'}
                </button>
              </div>

              {/* Real Aggregated KPI Strip (getCountFromServer — ultra low read cost) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-[#F2D6E4] rounded-2xl divide-y sm:divide-y-0 sm:divide-x divide-[#F2D6E4]">
                <div className="p-6">
                  <p className="text-xs text-[#785163] mb-1">Clientas registradas</p>
                  <p className="font-editorial text-3xl font-semibold text-[#3A1B29] tabular-nums">
                    {counts ? counts.totalMembers : '—'}
                  </p>
                  <p className="text-xs text-[#785163] mt-1">Conteo real en Firestore</p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#785163] mb-1">Compras registradas</p>
                  <p className="font-editorial text-3xl font-semibold text-[#3A1B29] tabular-nums">
                    {counts ? counts.totalOrders : '—'}
                  </p>
                  <p className="text-xs text-[#785163] mt-1">Módulo operativo en Fase 2</p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#785163] mb-1">Referidos registrados</p>
                  <p className="font-editorial text-3xl font-semibold text-[#3A1B29] tabular-nums">
                    {counts ? counts.totalReferrals : '—'}
                  </p>
                  <p className="text-xs text-[#785163] mt-1">Dulzara Besties (Fase 2)</p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#785163] mb-1">Registros de auditoría</p>
                  <p className="font-editorial text-3xl font-semibold text-[#3A1B29] tabular-nums">
                    {counts ? counts.totalAuditLogs : '—'}
                  </p>
                  <p className="text-xs text-[#785163] mt-1">Historial inmutable</p>
                </div>
              </div>

              {/* Firebase Independence & Quota Transparency Card */}
              <div className="bg-white border border-[#F2D6E4] rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    <Activity className="w-4 h-4 text-[#92365E]" aria-hidden="true" />
                    <h2 className="text-base font-semibold text-[#3A1B29]">
                      Infraestructura Firebase independiente (Proyecto #2)
                    </h2>
                  </div>
                  <a
                    href={consoleQuotaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#92365E] hover:underline"
                  >
                    Ver consumo oficial en Firebase Console
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-3 border-t border-[#F2D6E4] text-xs">
                  <div>
                    <dt className="text-[#785163]">Project ID activo</dt>
                    <dd className="font-mono font-semibold text-[#3A1B29] mt-0.5">
                      {FIREBASE_RUNTIME_INFO.projectId}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#785163]">Base de datos Firestore</dt>
                    <dd className="font-mono font-semibold text-[#3A1B29] mt-0.5 truncate">
                      {FIREBASE_RUNTIME_INFO.databaseId}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#785163]">Origen de configuración</dt>
                    <dd className="font-medium text-[#3A1B29] mt-0.5">
                      {FIREBASE_RUNTIME_INFO.source === 'env_standard_project'
                        ? 'Proyecto Firebase Standard (.env)'
                        : 'Proyecto AI Studio independiente (Firestore Enterprise gratuita)'}
                    </dd>
                  </div>
                </dl>

                <p className="text-xs text-[#785163] leading-relaxed">
                  Dulzara Rewards opera completamente separado de Dulzara Store ({settings.storeUrl}). Al exportar a GitHub/Vercel puedes conectar tu propio proyecto Firebase Standard (<span className="font-mono">dulzara-rewards</span>) únicamente configurando las variables <span className="font-mono">VITE_FIREBASE_*</span> descritas en el README.
                </p>
              </div>
            </div>
          )}

          {/* MODULE: CLIENTAS */}
          {activeModule === 'clientas' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <p className="text-xs text-[#92365E] font-medium mb-1">Directorio real paginado</p>
                  <h1 className="font-editorial text-3xl font-semibold text-[#3A1B29]">
                    Clientas registradas
                  </h1>
                </div>
                <input
                  type="search"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Filtrar página actual por nombre, correo o ID..."
                  className="w-full sm:w-80 px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-white text-sm text-[#3A1B29] focus:outline-none focus:ring-2 focus:ring-[#D96C9D]"
                />
              </div>

              <div className="bg-white border border-[#F2D6E4] rounded-2xl overflow-hidden">
                {moduleLoading && !membersLoaded ? (
                  <p className="p-6 text-sm text-[#785163]">Cargando directorio...</p>
                ) : filteredMembers.length === 0 ? (
                  <div className="p-10 text-center">
                    <p className="text-sm font-medium text-[#3A1B29] mb-1">
                      Sin clientas en esta vista
                    </p>
                    <p className="text-xs text-[#785163]">
                      Las clientas reales aparecerán aquí conforme se registren en Dulzara Rewards.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="border-b border-[#F2D6E4] text-xs text-[#785163] bg-[#FFF8FC]">
                        <tr>
                          <th className="py-3 px-5 font-medium">ID Miembro</th>
                          <th className="py-3 px-5 font-medium">Nombre</th>
                          <th className="py-3 px-5 font-medium">Correo</th>
                          <th className="py-3 px-5 font-medium">WhatsApp</th>
                          <th className="py-3 px-5 font-medium">Marketing</th>
                          <th className="py-3 px-5 font-medium">Estado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F2D6E4]">
                        {filteredMembers.map((m) => (
                          <tr key={m.uid} className="hover:bg-[#FFF8FC]">
                            <td className="py-3 px-5 font-mono text-xs text-[#92365E]">
                              {m.memberCode}
                            </td>
                            <td className="py-3 px-5 font-medium text-[#3A1B29]">
                              {m.displayName}
                            </td>
                            <td className="py-3 px-5 text-[#785163]">{m.email}</td>
                            <td className="py-3 px-5 font-mono text-xs text-[#3A1B29] tabular-nums">
                              {m.whatsapp}
                            </td>
                            <td className="py-3 px-5 text-xs text-[#785163]">
                              {m.marketingOptIn ? 'Autorizado' : 'No autorizado'}
                            </td>
                            <td className="py-3 px-5 text-xs text-[#3A1B29]">
                              {m.status === 'active'
                                ? 'Activa'
                                : m.status === 'deletion_requested'
                                  ? 'Eliminación solicitada'
                                  : 'Suspendida'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {membersHasMore && (
                  <div className="p-4 border-t border-[#F2D6E4] text-center">
                    <button
                      type="button"
                      disabled={moduleLoading}
                      onClick={() => void loadMembers(membersCursor)}
                      className="text-xs font-semibold text-[#92365E] hover:underline cursor-pointer"
                    >
                      {moduleLoading ? 'Cargando...' : 'Cargar siguiente página (15)'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MODULE: CONFIGURACIÓN */}
          {activeModule === 'configuracion' && (
            <div className="space-y-8 max-w-3xl">
              <div>
                <p className="text-xs text-[#92365E] font-medium mb-1">
                  Configuración versionada · v{settings.version}
                </p>
                <h1 className="font-editorial text-3xl font-semibold text-[#3A1B29]">
                  Configuración del programa e identidad
                </h1>
              </div>

              <form
                onSubmit={handleSaveSettings}
                className="bg-white border border-[#F2D6E4] rounded-2xl p-6 sm:p-8 space-y-6"
              >
                <div className="space-y-4">
                  <h2 className="text-base font-semibold text-[#3A1B29]">
                    Identidad visual y canales
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="cfg-brand" className="block text-xs font-medium text-[#3A1B29] mb-1">
                        Nombre de marca
                      </label>
                      <input
                        id="cfg-brand"
                        type="text"
                        required
                        value={draftSettings.brandName}
                        onChange={(e) =>
                          setDraftSettings({ ...draftSettings, brandName: e.target.value })
                        }
                        className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-wa" className="block text-xs font-medium text-[#3A1B29] mb-1">
                        WhatsApp oficial de atención
                      </label>
                      <input
                        id="cfg-wa"
                        type="text"
                        required
                        value={draftSettings.whatsappNumber}
                        onChange={(e) =>
                          setDraftSettings({ ...draftSettings, whatsappNumber: e.target.value })
                        }
                        className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="cfg-logo" className="block text-xs font-medium text-[#3A1B29] mb-1">
                      URL del logo oficial de Dulzara (HTTPS, sin Base64)
                    </label>
                    <input
                      id="cfg-logo"
                      type="url"
                      value={draftSettings.logoUrl || ''}
                      onChange={(e) =>
                        setDraftSettings({ ...draftSettings, logoUrl: e.target.value })
                      }
                      placeholder="https://dulzara.vercel.app/logo.png"
                      className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm"
                    />
                  </div>

                  <div>
                    <label htmlFor="cfg-store" className="block text-xs font-medium text-[#3A1B29] mb-1">
                      URL de Dulzara Store
                    </label>
                    <input
                      id="cfg-store"
                      type="url"
                      required
                      value={draftSettings.storeUrl}
                      onChange={(e) =>
                        setDraftSettings({ ...draftSettings, storeUrl: e.target.value })
                      }
                      className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm"
                    />
                  </div>
                </div>

                <div className="pt-5 border-t border-[#F2D6E4] space-y-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#3A1B29]">
                      Parámetros económicos centralizados (valores enteros en COP)
                    </h2>
                    <p className="text-xs text-[#785163] mt-0.5">
                      Los cambios económicos solo aplican a futuras operaciones y no alteran retroactivamente beneficios ya acreditados.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="cfg-cop-pt" className="block text-xs font-medium text-[#3A1B29] mb-1">
                        COP por 1 DulziPoint
                      </label>
                      <input
                        id="cfg-cop-pt"
                        type="number"
                        min={100}
                        step={100}
                        value={draftSettings.copPerPoint}
                        onChange={(e) =>
                          setDraftSettings({
                            ...draftSettings,
                            copPerPoint: Number(e.target.value) || 1000,
                          })
                        }
                        className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-val-pt" className="block text-xs font-medium text-[#3A1B29] mb-1">
                        Valor COP por punto
                      </label>
                      <input
                        id="cfg-val-pt"
                        type="number"
                        min={1}
                        value={draftSettings.copValuePerPoint}
                        onChange={(e) =>
                          setDraftSettings({
                            ...draftSettings,
                            copValuePerPoint: Number(e.target.value) || 30,
                          })
                        }
                        className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="cfg-exp" className="block text-xs font-medium text-[#3A1B29] mb-1">
                        Vigencia (días)
                      </label>
                      <input
                        id="cfg-exp"
                        type="number"
                        min={30}
                        max={730}
                        value={draftSettings.pointsExpirationDays}
                        onChange={(e) =>
                          setDraftSettings({
                            ...draftSettings,
                            pointsExpirationDays: Number(e.target.value) || 180,
                          })
                        }
                        className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#FFF8FC] border border-[#F2D6E4] text-xs text-[#785163] tabular-nums">
                    Impacto estimado: con {formatCop(draftSettings.copPerPoint)} = 1 pt y 1 pt = {formatCop(draftSettings.copValuePerPoint)}, la tasa ordinaria de retorno equivale aproximadamente al{' '}
                    <strong className="text-[#92365E]">
                      {((draftSettings.copValuePerPoint / Math.max(1, draftSettings.copPerPoint)) * 100).toFixed(2)}%
                    </strong>{' '}
                    de cada compra elegible.
                  </div>

                  <div className="space-y-2.5 pt-2">
                    <label className="flex items-center gap-2.5 text-xs text-[#3A1B29] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draftSettings.tiersEnabled}
                        onChange={(e) =>
                          setDraftSettings({ ...draftSettings, tiersEnabled: e.target.checked })
                        }
                        className="rounded border-[#D96C9D] text-[#D96C9D]"
                      />
                      <span>Habilitar visibilidad activa de niveles Dulzara Glow y VIP</span>
                    </label>
                  </div>
                </div>

                <div className="pt-5 border-t border-[#F2D6E4] space-y-3">
                  <label htmlFor="cfg-reason" className="block text-xs font-medium text-[#3A1B29]">
                    Motivo del cambio (obligatorio para auditoría)
                  </label>
                  <input
                    id="cfg-reason"
                    type="text"
                    required
                    value={settingsReason}
                    onChange={(e) => setSettingsReason(e.target.value)}
                    placeholder="Ej. Carga del logo oficial de Dulzara y actualización de WhatsApp"
                    className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm"
                  />

                  {settingsFeedback && (
                    <div role="status" className="flex items-center gap-2 text-xs text-[#3A1B29] bg-[#FCE7F3]/70 border border-[#F8C8DC] rounded-lg px-3.5 py-2.5">
                      <CheckCircle2 className="w-4 h-4 text-[#92365E]" aria-hidden="true" />
                      <span>{settingsFeedback}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-5 py-2.5 rounded-lg bg-[#D96C9D] text-white text-sm font-semibold hover:bg-[#92365E] transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {savingSettings ? 'Guardando...' : 'Guardar configuración auditada'}
                  </button>
                </div>
              </form>

              {/* Secure Admin Role Assignment */}
              <form
                onSubmit={handleGrantAdmin}
                className="bg-white border border-[#F2D6E4] rounded-2xl p-6 sm:p-8 space-y-4"
              >
                <div>
                  <h2 className="text-base font-semibold text-[#3A1B29]">
                    Autorizar cuenta administradora adicional
                  </h2>
                  <p className="text-xs text-[#785163] mt-0.5">
                    Solo una administradora verificada puede registrar otro UID en `/admins`. Ninguna clienta puede otorgarse este rol desde su perfil.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    placeholder="UID de Firebase Auth"
                    value={newAdminUid}
                    onChange={(e) => setNewAdminUid(e.target.value)}
                    className="px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm font-mono"
                  />
                  <input
                    type="email"
                    placeholder="Correo verificado"
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    className="px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm"
                  />
                  <select
                    aria-label="Rol administrativo"
                    value={newAdminRole}
                    onChange={(e) => setNewAdminRole(e.target.value as AdminRole)}
                    className="px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm"
                  >
                    <option value="admin">Administradora</option>
                    <option value="operator">Operadora</option>
                    <option value="super_admin">Super Admin</option>
                  </select>
                </div>
                <input
                  type="text"
                  placeholder="Motivo de asignación (auditoría)"
                  value={newAdminReason}
                  onChange={(e) => setNewAdminReason(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg border border-[#F2D6E4] bg-[#FFF8FC] text-sm"
                />
                {adminGrantFeedback && (
                  <p role="status" className="text-xs text-[#92365E] font-medium">
                    {adminGrantFeedback}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={grantingAdmin}
                  className="px-4 py-2 rounded-lg bg-[#3A1B29] text-white text-xs font-semibold hover:bg-[#92365E] transition-colors cursor-pointer"
                >
                  {grantingAdmin ? 'Registrando...' : 'Autorizar rol administrativo'}
                </button>
              </form>
            </div>
          )}

          {/* MODULE: AUDITORÍA */}
          {activeModule === 'auditoria' && (
            <div className="space-y-6">
              <div>
                <p className="text-xs text-[#92365E] font-medium mb-1">Registro inmutable</p>
                <h1 className="font-editorial text-3xl font-semibold text-[#3A1B29]">
                  Auditoría administrativa
                </h1>
              </div>

              <div className="bg-white border border-[#F2D6E4] rounded-2xl overflow-hidden">
                {moduleLoading && !auditLoaded ? (
                  <p className="p-6 text-sm text-[#785163]">Cargando registros de auditoría...</p>
                ) : auditLogs.length === 0 ? (
                  <div className="p-10 text-center">
                    <p className="text-sm font-medium text-[#3A1B29] mb-1">
                      Sin operaciones administrativas registradas aún
                    </p>
                    <p className="text-xs text-[#785163]">
                      Cada cambio de configuración o asignación de roles quedará documentado aquí de manera inmutable.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#F2D6E4]">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="px-6 py-4 text-sm">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="font-semibold text-[#3A1B29]">{log.action}</p>
                          <span className="text-xs font-mono text-[#785163]">{log.actorEmail}</span>
                        </div>
                        <p className="text-xs text-[#785163] mt-1">{log.summary}</p>
                        <p className="text-xs text-[#92365E] mt-1">Motivo: {log.reason}</p>
                      </div>
                    ))}
                  </div>
                )}
                {auditHasMore && (
                  <div className="p-4 border-t border-[#F2D6E4] text-center">
                    <button
                      type="button"
                      onClick={() => void loadAuditLogs(auditCursor)}
                      className="text-xs font-semibold text-[#92365E] hover:underline cursor-pointer"
                    >
                      Cargar más registros
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MODULES RESERVED FOR PHASES 2 & 3 (Honestly identified, never faked) */}
          {activeModule !== 'dashboard' &&
            activeModule !== 'clientas' &&
            activeModule !== 'configuracion' &&
            activeModule !== 'auditoria' && (
              <div className="max-w-2xl bg-white border border-[#F2D6E4] rounded-2xl p-8 space-y-5">
                <p className="text-xs font-medium text-[#92365E]">
                  Módulo en desarrollo · {UPCOMING_MODULE_INFO[activeModule].phase}
                </p>
                <h1 className="font-editorial text-3xl font-semibold text-[#3A1B29]">
                  {UPCOMING_MODULE_INFO[activeModule].title}
                </h1>
                <p className="text-sm text-[#785163] leading-relaxed">
                  {UPCOMING_MODULE_INFO[activeModule].summary}
                </p>
                <div className="pt-4 border-t border-[#F2D6E4]">
                  <p className="text-xs font-semibold text-[#3A1B29] mb-2">
                    Infraestructura preparada en Fase 1:
                  </p>
                  <ul className="space-y-1.5 text-xs text-[#785163]">
                    {UPCOMING_MODULE_INFO[activeModule].details.map((d) => (
                      <li key={d}>— {d}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
        </div>
      </main>
    </div>
  );
}
