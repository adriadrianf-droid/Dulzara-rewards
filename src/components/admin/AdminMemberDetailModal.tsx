import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Coins,
  Copy,
  FileText,
  Gift,
  HeartHandshake,
  History,
  MessageCircle,
  Pencil,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  StickyNote,
  UserCheck,
  X,
} from 'lucide-react';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import {
  addMemberInternalNote,
  correctOrderAmountTransaction,
  fetchMemberInternalNotes,
} from '../../services/adminEnterpriseService';
import {
  fetchMemberFullDetail,
  MemberFullDetail,
  reverseOrderTransaction,
} from '../../services/operationsService';
import {
  AdminMemberBundle,
  AdminRole,
  MemberNoteRecord,
  OrderRecord,
  ProgramSettings,
} from '../../types/loyalty';
import {
  buildWhatsappContactUrl,
  calculatePointsCopValue,
  formatCop,
  getTierLabelFromSettings,
} from '../../utils/loyaltyRules';
import {
  buildRepurchaseWhatsappMessage,
  evaluateMemberCommercialFlags,
  getCrmSegmentLabel,
} from '../../utils/operationsEngine';
import {
  computeOrderAmountCorrectionPlan,
  hasAdminCapability,
} from '../../utils/securityGuard';

type DrawerTab =
  | 'resumen'
  | 'compras'
  | 'puntos'
  | 'canjes'
  | 'besties'
  | 'comunicaciones'
  | 'historial';

const DRAWER_TABS: { id: DrawerTab; label: string }[] = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'compras', label: 'Compras' },
  { id: 'puntos', label: 'Puntos' },
  { id: 'canjes', label: 'Canjes' },
  { id: 'besties', label: 'Besties y referidos' },
  { id: 'comunicaciones', label: 'Comunicaciones' },
  { id: 'historial', label: 'Historial admin' },
];

const NOTE_CATEGORY_LABELS: Record<MemberNoteRecord['category'], string> = {
  general: 'General',
  comunicacion: 'Comunicación',
  incidencia: 'Incidencia',
  fraude: 'Revisión',
};

function formatDateTime(value: unknown): string {
  if (!value) return '—';
  let d: Date | null = null;
  if (value instanceof Date) d = value;
  else if (typeof value === 'number') d = new Date(value);
  else if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    d = (value as { toDate: () => Date }).toDate();
  }
  if (!d || Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('es-CO', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function AdminMemberDetailModal({
  userId,
  settings,
  adminRole,
  actorUid,
  actorEmail,
  cachedBundle,
  onClose,
  onCreditForMember,
  onOpenDirectRedeem,
  onOpenPointsEditor,
  onInspectRedemption,
  onDataUpdated,
}: {
  userId: string | null;
  settings: ProgramSettings;
  adminRole: AdminRole | null;
  actorUid: string;
  actorEmail: string;
  cachedBundle?: AdminMemberBundle | null;
  onClose: () => void;
  onCreditForMember: (uid: string) => void;
  onOpenDirectRedeem?: (bundle: AdminMemberBundle) => void;
  onOpenPointsEditor?: (bundle: AdminMemberBundle) => void;
  onInspectRedemption?: (code: string) => void;
  onDataUpdated: () => Promise<void>;
}) {
  const [detail, setDetail] = useState<MemberFullDetail | null>(null);
  const [notes, setNotes] = useState<MemberNoteRecord[]>([]);
  const [activeTab, setActiveTab] = useState<DrawerTab>('resumen');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Order reversal state
  const [reversingOrderId, setReversingOrderId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [partialRefundStr, setPartialRefundStr] = useState('');
  const [processingOrder, setProcessingOrder] = useState(false);

  // Order amount correction state
  const [correctingOrder, setCorrectingOrder] = useState<OrderRecord | null>(null);
  const [correctedAmountStr, setCorrectedAmountStr] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');

  // Internal notes state
  const [noteCategory, setNoteCategory] = useState<MemberNoteRecord['category']>('general');
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const canCredit = hasAdminCapability(adminRole, 'credit_purchase');
  const canDirectRedeem = hasAdminCapability(adminRole, 'direct_redeem');
  const canAdjust = hasAdminCapability(adminRole, 'adjust_points');
  const canReverse = hasAdminCapability(adminRole, 'reverse_or_correct_order');
  const canNotes = hasAdminCapability(adminRole, 'manage_notes_and_tasks');

  const loadDetail = async (uid: string) => {
    setLoading(true);
    setError('');
    try {
      const [data, memberNotes] = await Promise.all([
        fetchMemberFullDetail(uid),
        fetchMemberInternalNotes(uid),
      ]);
      setDetail(data);
      setNotes(memberNotes);
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!userId) {
      setDetail(null);
      setNotes([]);
      return;
    }
    setActiveTab('resumen');
    setFeedback('');
    setError('');
    setReversingOrderId(null);
    setCorrectingOrder(null);
    setReversalReason('');
    setPartialRefundStr('');
    setCorrectedAmountStr('');
    setCorrectionReason('');
    void loadDetail(userId);
  }, [userId]);

  const correctionPreview = useMemo(() => {
    if (!correctingOrder || !detail) return null;
    const numeric = Number(correctedAmountStr.replace(/[^\d]/g, '')) || 0;
    if (numeric <= 0) return null;
    return computeOrderAmountCorrectionPlan({
      order: correctingOrder,
      newEligibleSubtotalCop: numeric,
      buyerAvailablePoints: detail.account.availablePoints,
      settings,
    });
  }, [correctingOrder, correctedAmountStr, detail, settings]);

  if (!userId) return null;

  const copyValue = async (label: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleReverseOrder = async (orderDocId: string, mode: 'cancel' | 'return') => {
    if (!detail) return;
    setError('');
    setFeedback('');
    setProcessingOrder(true);
    const parsedPartial = Number(partialRefundStr.replace(/[^\d]/g, '')) || 0;
    try {
      const res = await reverseOrderTransaction({
        orderDocId,
        mode,
        partialRefundCop: mode === 'return' && parsedPartial > 0 ? parsedPartial : undefined,
        reason:
          reversalReason.trim() ||
          (mode === 'return' ? 'Devolución de compra' : 'Pedido cancelado'),
        settings,
        actorUid,
        actorEmail,
      });
      setFeedback(
        `Factura actualizada (${mode === 'return' ? 'devolución' : 'cancelación'}) sin borrar historial. Puntos ordinarios ajustados: ${res.pointsDeducted}${res.bestiePointsDeducted > 0 ? ` · Puntos Bestie revertidos: ${res.bestiePointsDeducted}` : ''}.`
      );
      setReversingOrderId(null);
      setReversalReason('');
      setPartialRefundStr('');
      await loadDetail(detail.profile.uid);
      await onDataUpdated();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setProcessingOrder(false);
    }
  };

  const handleCorrectOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !correctingOrder) return;
    setError('');
    setFeedback('');
    const numeric = Number(correctedAmountStr.replace(/[^\d]/g, '')) || 0;
    setProcessingOrder(true);
    try {
      const res = await correctOrderAmountTransaction({
        orderDocId: correctingOrder.id,
        newEligibleSubtotalCop: numeric,
        reason: correctionReason,
        settings,
        actorUid,
        actorEmail,
      });
      setFeedback(
        `Factura #${correctingOrder.externalOrderId} corregida a ${formatCop(res.plan.newSubtotalCop, true)}. Ajuste compradora: ${res.plan.actualBuyerDelta > 0 ? `+${res.plan.actualBuyerDelta}` : res.plan.actualBuyerDelta} puntos${res.plan.actualBestieDelta !== 0 ? ` · Ajuste Bestie: ${res.plan.actualBestieDelta > 0 ? `+${res.plan.actualBestieDelta}` : res.plan.actualBestieDelta} puntos` : ''}.`
      );
      setCorrectingOrder(null);
      setCorrectedAmountStr('');
      setCorrectionReason('');
      await loadDetail(detail.profile.uid);
      await onDataUpdated();
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setProcessingOrder(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setError('');
    setFeedback('');
    setSavingNote(true);
    try {
      const created = await addMemberInternalNote({
        userId: detail.profile.uid,
        category: noteCategory,
        content: noteContent,
        actorUid,
        actorEmail,
      });
      setNotes((prev) => [created, ...prev]);
      setNoteContent('');
      setFeedback('Nota interna guardada (solo visible para administración).');
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSavingNote(false);
    }
  };

  const flags = detail ? evaluateMemberCommercialFlags(detail.account, settings) : null;
  const whatsappFollowupUrl = detail
    ? buildWhatsappContactUrl(
        detail.profile.whatsapp,
        buildRepurchaseWhatsappMessage({
          profile: detail.profile,
          account: detail.account,
          settings,
        })
      )
    : '#';

  const currentBundle: AdminMemberBundle | null = detail
    ? {
        profile: detail.profile,
        account: detail.account,
        bestieProfile: cachedBundle?.bestieProfile ?? null,
      }
    : cachedBundle ?? null;

  const adminTxHistory = detail
    ? detail.transactions.filter(
        (tx) =>
          tx.type === 'admin_adjustment' ||
          tx.type === 'reversal' ||
          tx.type === 'bestie_reversal'
      )
    : [];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#3A1B12]/40 backdrop-blur-xs flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Ficha interactiva de clienta"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl bg-[#FFFBF8] h-full overflow-y-auto shadow-2xl border-l border-[#F1E3DC] flex flex-col">
        {/* Sticky Drawer Header */}
        <div className="sticky top-0 z-10 bg-[#FFFBF8]/95 backdrop-blur-md border-b border-[#F1E3DC] px-5 sm:px-6 pt-5 pb-3 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#A43868]">
                  Ficha interactiva de clienta
                </span>
                {detail?.profile.status === 'deletion_requested' && (
                  <span className="px-2 py-0.5 rounded-full bg-[#FFF0E4] text-[#8A2E14] text-[11px] font-bold">
                    Eliminación solicitada
                  </span>
                )}
              </div>
              <h2 className="font-display text-2xl font-semibold text-[#3A1B12] mt-0.5 truncate">
                {detail ? detail.profile.displayName : 'Cargando perfil...'}
              </h2>
              {detail && (
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-xs text-[#765A51]">
                  {[
                    { key: 'code', label: detail.profile.memberCode, val: detail.profile.memberCode },
                    { key: 'wa', label: detail.profile.whatsapp, val: detail.profile.whatsapp },
                    { key: 'email', label: detail.profile.email, val: detail.profile.email },
                  ].map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => void copyValue(item.key, item.val)}
                      title={`Copiar ${item.val}`}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white border border-[#F1E3DC] hover:border-[#C8437B] text-[#3A1B12] transition-colors cursor-pointer"
                    >
                      <span className={item.key === 'code' ? 'font-mono font-bold text-[#A43868]' : ''}>
                        {item.label}
                      </span>
                      {copiedField === item.key ? (
                        <Check className="w-3 h-3 text-[#1E754B]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3 h-3 text-[#9B7F75]" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar ficha"
              className="min-w-[40px] min-h-[40px] rounded-full bg-white border border-[#F1E3DC] flex items-center justify-center text-[#3A1B12] hover:border-[#C8437B] cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Primary 3-Action Strip + Secondary Shortcuts */}
          {detail && (
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {canCredit && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onCreditForMember(detail.profile.uid);
                    }}
                    className="dulzara-btn-berry px-3.5 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Coins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Registrar compra y acreditar puntos
                  </button>
                )}
                {canDirectRedeem && onOpenDirectRedeem && currentBundle && (
                  <button
                    type="button"
                    onClick={() => onOpenDirectRedeem(currentBundle)}
                    className="px-3.5 py-2.5 rounded-xl bg-[#1E754B] hover:bg-[#175D3B] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Gift className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Usar puntos en una compra
                  </button>
                )}
                {canAdjust && onOpenPointsEditor && currentBundle && (
                  <button
                    type="button"
                    onClick={() => onOpenPointsEditor(currentBundle)}
                    className="dulzara-btn-cocoa px-3.5 py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Realizar ajuste manual
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {detail.profile.marketingOptIn ? (
                  <a
                    href={whatsappFollowupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dulzara-btn-outline px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-[#1E754B]" aria-hidden="true" />
                    WhatsApp
                  </a>
                ) : (
                  <span className="px-3 py-1 rounded-full bg-[#F5EDE8] text-[11px] font-semibold text-[#765A51]">
                    Sin opt-in comercial
                  </span>
                )}
                {canNotes && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('comunicaciones')}
                    className="px-3 py-1.5 rounded-full bg-white border border-[#ECDBD2] text-xs font-semibold text-[#765A51] hover:border-[#C8437B] hover:text-[#3A1B12] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <StickyNote className="w-3.5 h-3.5" aria-hidden="true" />
                    Notas ({notes.length})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 7-Tab Bar */}
          {detail && (
            <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1" role="tablist">
              {DRAWER_TABS.map((t) => {
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#3A1B12] text-white'
                        : 'text-[#765A51] hover:bg-white hover:text-[#3A1B12]'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Drawer Body */}
        <div className="p-5 sm:p-6 space-y-5 flex-1">
          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14]"
            >
              {error}
            </div>
          )}

          {feedback && (
            <div className="p-3.5 rounded-2xl dulzara-mint-card text-xs font-semibold text-[#1E754B]">
              {feedback}
            </div>
          )}

          {loading && !detail ? (
            <div className="space-y-3 py-4">
              <div className="h-24 rounded-2xl bg-[#F5EDE8] animate-pulse" />
              <div className="h-40 rounded-2xl bg-[#F5EDE8] animate-pulse" />
            </div>
          ) : detail ? (
            <>
              {/* ==================== TAB 1: RESUMEN ==================== */}
              {activeTab === 'resumen' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                    <div className="dulzara-points-card rounded-2xl p-3.5">
                      <p className="text-[11px] font-bold text-[#A43868]">Disponibles</p>
                      <p className="font-display text-2xl font-bold text-[#3A1B12]">
                        {detail.account.availablePoints}
                      </p>
                      <p className="text-[11px] text-[#765A51]">
                        {formatCop(
                          calculatePointsCopValue(
                            detail.account.availablePoints,
                            settings.copValuePerPoint
                          ),
                          true
                        )}
                      </p>
                    </div>
                    <div className="bg-white border border-[#F1E3DC] rounded-2xl p-3.5">
                      <p className="text-[11px] font-bold text-[#765A51]">Reservados</p>
                      <p className="font-display text-2xl font-bold text-[#9E6B18]">
                        {detail.account.reservedPoints}
                      </p>
                      <p className="text-[11px] text-[#765A51]">Protegidos en canje</p>
                    </div>
                    <div className="bg-white border border-[#F1E3DC] rounded-2xl p-3.5">
                      <p className="text-[11px] font-bold text-[#765A51]">Compras</p>
                      <p className="font-display text-2xl font-bold text-[#3A1B12]">
                        {detail.account.ordersCount ?? detail.orders.length}
                      </p>
                      <p className="text-[11px] text-[#765A51]">
                        Prom. {formatCop(detail.account.averageTicketCop ?? 0)}
                      </p>
                    </div>
                    <div className="bg-white border border-[#F1E3DC] rounded-2xl p-3.5">
                      <p className="text-[11px] font-bold text-[#765A51]">Nivel / CRM</p>
                      <p className="font-display text-base font-bold text-[#7049A6] mt-1">
                        {getTierLabelFromSettings(detail.account.tierId, settings)}
                      </p>
                      <p className="text-[11px] text-[#765A51]">
                        {flags ? getCrmSegmentLabel(flags.segment) : ''}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white border border-[#F1E3DC] rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <p className="font-bold text-[#3A1B12] flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
                        Resumen económico
                      </p>
                      <p className="text-[#765A51] tabular-nums">
                        Gasto acumulado:{' '}
                        <strong className="text-[#3A1B12]">
                          {formatCop(
                            detail.account.totalSpendCop ?? detail.account.qualifyingSpend12mCop,
                            true
                          )}
                        </strong>
                      </p>
                      <p className="text-[#765A51] tabular-nums">
                        Puntos históricos ganados:{' '}
                        <strong className="text-[#1E754B]">
                          {detail.account.lifetimePointsEarned} puntos
                        </strong>
                      </p>
                      <p className="text-[#765A51] tabular-nums">
                        Puntos canjeados:{' '}
                        <strong className="text-[#3A1B12]">
                          {detail.account.lifetimePointsRedeemed} puntos
                        </strong>
                      </p>
                      <p className="text-[#765A51]">
                        Última compra: <strong>{formatDateTime(detail.account.lastOrderAt)}</strong>
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <p className="font-bold text-[#3A1B12] flex items-center gap-1.5">
                        <HeartHandshake className="w-3.5 h-3.5 text-[#C8437B]" aria-hidden="true" />
                        Besties y preferencias
                      </p>
                      <p className="text-[#765A51]">
                        Código referido:{' '}
                        <strong className="font-mono text-[#3A1B12]">
                          {detail.account.referralCode || 'Pendiente 1ª compra'}
                        </strong>
                      </p>
                      {cachedBundle?.bestieProfile?.activeBestieName && (
                        <p className="text-[#C8437B] font-semibold">
                          Bestie activa: {cachedBundle.bestieProfile.activeBestieName}
                        </p>
                      )}
                      <p className="text-[#765A51]">
                        Preferencias voluntarias:{' '}
                        <strong>
                          {detail.profile.preferences && detail.profile.preferences.length > 0
                            ? detail.profile.preferences.join(', ')
                            : 'Sin declarar'}
                        </strong>
                      </p>
                      <p className="text-[#765A51]">
                        Autorización WhatsApp:{' '}
                        <strong>{detail.profile.marketingOptIn ? 'Activa' : 'No autorizada'}</strong>
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* ==================== TAB 2: COMPRAS (CORRECCIÓN + REVERSIÓN) ==================== */}
              {activeTab === 'compras' && (
                <div className="bg-white border border-[#F1E3DC] rounded-2xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#F1E3DC] flex items-center justify-between">
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Compras registradas ({detail.orders.length})
                    </h3>
                    <span className="text-[11px] text-[#765A51]">
                      Nunca se eliminan registros; todo ajuste genera asiento compensatorio
                    </span>
                  </div>
                  {detail.orders.length === 0 ? (
                    <p className="p-6 text-xs text-[#765A51] text-center">
                      Sin compras registradas todavía.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F1E3DC]">
                      {detail.orders.map((ord) => {
                        const isPaid = ord.paymentStatus === 'paid';
                        const isCorrecting = correctingOrder?.id === ord.id;
                        const isReversing = reversingOrderId === ord.id;
                        return (
                          <div key={ord.id} className="p-4 space-y-2.5">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <p className="text-sm font-bold text-[#3A1B12]">
                                  Factura #{ord.externalOrderId}
                                </p>
                                <p className="text-xs text-[#765A51]">
                                  {ord.orderDate || formatDateTime(ord.createdAt)} · Pago:{' '}
                                  <strong>{ord.paymentStatus}</strong> · Entrega:{' '}
                                  {ord.deliveryStatus}
                                </p>
                                {ord.notes && (
                                  <p className="text-[11px] text-[#765A51] mt-1 bg-[#FFFBF8] px-2.5 py-1 rounded-lg border border-[#F1E3DC]">
                                    {ord.notes}
                                  </p>
                                )}
                              </div>
                              <div className="text-right tabular-nums shrink-0">
                                <p className="text-sm font-bold text-[#3A1B12]">
                                  {formatCop(ord.eligibleSubtotalCop, true)}
                                </p>
                                <p className="text-xs font-bold text-[#1E754B]">
                                  +{ord.pointsCalculated}{' '}
                                  {ord.pointsCalculated === 1 ? 'punto' : 'puntos'}
                                </p>
                                {(ord.bestiePointsCalculated ?? 0) > 0 && (
                                  <p className="text-[11px] font-semibold text-[#C8437B]">
                                    +{ord.bestiePointsCalculated} Bestie
                                  </p>
                                )}
                              </div>
                            </div>

                            {canReverse && isPaid && !isReversing && !isCorrecting && (
                              <div className="flex flex-wrap gap-3 pt-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCorrectingOrder(ord);
                                    setCorrectedAmountStr(String(ord.eligibleSubtotalCop));
                                    setCorrectionReason('');
                                    setReversingOrderId(null);
                                  }}
                                  className="text-xs font-semibold text-[#3A1B12] hover:text-[#C8437B] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                                  Corregir importe
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReversingOrderId(ord.id);
                                    setCorrectingOrder(null);
                                    setPartialRefundStr('');
                                  }}
                                  className="text-xs font-semibold text-[#A43868] hover:underline inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                                  Devolución o anulación
                                </button>
                              </div>
                            )}

                            {/* Inline Order Amount Correction with Live Impact Preview */}
                            {isCorrecting && (
                              <form
                                onSubmit={handleCorrectOrderSubmit}
                                className="p-3.5 rounded-2xl bg-[#FFF7F3] border border-[#F1E3DC] space-y-2.5"
                              >
                                <p className="text-xs font-bold text-[#3A1B12]">
                                  Corregir importe elegible (recalcula compradora y Bestie)
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={correctedAmountStr}
                                    onChange={(e) =>
                                      setCorrectedAmountStr(e.target.value.replace(/[^\d]/g, ''))
                                    }
                                    placeholder="Nuevo importe COP"
                                    className="px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs font-semibold tabular-nums text-[#3A1B12]"
                                  />
                                  <input
                                    type="text"
                                    required
                                    value={correctionReason}
                                    onChange={(e) => setCorrectionReason(e.target.value)}
                                    placeholder="Motivo obligatorio (mín. 6 caracteres)"
                                    className="px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
                                  />
                                </div>
                                {correctionPreview && (
                                  <div
                                    className={`p-2.5 rounded-xl text-[11px] tabular-nums ${
                                      correctionPreview.valid
                                        ? 'bg-white border border-[#E7DDD8] text-[#3A1B12]'
                                        : 'bg-[#FFF0E4] text-[#8A2E14]'
                                    }`}
                                  >
                                    {correctionPreview.valid ? (
                                      <div className="space-y-0.5">
                                        <p>
                                          Ordinarios: {correctionPreview.previousOrdinaryPoints} →{' '}
                                          <strong>{correctionPreview.newOrdinaryPoints}</strong> (ajuste:{' '}
                                          <strong>
                                            {correctionPreview.actualBuyerDelta >= 0
                                              ? `+${correctionPreview.actualBuyerDelta}`
                                              : correctionPreview.actualBuyerDelta}{' '}
                                            puntos
                                          </strong>
                                          )
                                        </p>
                                        {correctionPreview.previousBestiePoints > 0 && (
                                          <p>
                                            Bestie: {correctionPreview.previousBestiePoints} →{' '}
                                            <strong>{correctionPreview.newBestiePoints}</strong> (ajuste:{' '}
                                            <strong>
                                              {correctionPreview.actualBestieDelta >= 0
                                                ? `+${correctionPreview.actualBestieDelta}`
                                                : correctionPreview.actualBestieDelta}{' '}
                                              puntos
                                            </strong>
                                            )
                                          </p>
                                        )}
                                        {correctionPreview.buyerShortfallPoints > 0 && (
                                          <p className="text-[#9E6B18] font-semibold">
                                            Nota: saldo acotado en 0 (faltante trazado en auditoría:{' '}
                                            {correctionPreview.buyerShortfallPoints} puntos).
                                          </p>
                                        )}
                                      </div>
                                    ) : (
                                      <p>{correctionPreview.error}</p>
                                    )}
                                  </div>
                                )}
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="submit"
                                    disabled={
                                      processingOrder ||
                                      !correctionPreview?.valid ||
                                      correctionReason.trim().length < 6
                                    }
                                    className="px-3.5 py-1.5 rounded-full bg-[#3A1B12] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    {processingOrder ? 'Corrigiendo...' : 'Aplicar corrección auditada'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setCorrectingOrder(null)}
                                    className="px-3 py-1.5 rounded-full border border-[#ECDBD2] text-xs font-semibold text-[#765A51] cursor-pointer"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </form>
                            )}

                            {/* Inline Partial/Full Reversal */}
                            {isReversing && (
                              <div className="p-3.5 rounded-2xl bg-[#FFF7F3] border border-[#F1E3DC] space-y-2.5">
                                <input
                                  type="text"
                                  value={reversalReason}
                                  onChange={(e) => setReversalReason(e.target.value)}
                                  placeholder="Motivo obligatorio para auditoría (ej. Devolución producto)"
                                  className="w-full px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
                                />
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  value={partialRefundStr}
                                  onChange={(e) =>
                                    setPartialRefundStr(e.target.value.replace(/[^\d]/g, ''))
                                  }
                                  placeholder="Devolución parcial COP (vacío = devolución total)"
                                  className="w-full px-3 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs tabular-nums text-[#3A1B12]"
                                />
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={processingOrder}
                                    onClick={() => void handleReverseOrder(ord.id, 'return')}
                                    className="px-3 py-1.5 rounded-full bg-[#C8437B] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    Confirmar devolución
                                  </button>
                                  <button
                                    type="button"
                                    disabled={processingOrder}
                                    onClick={() => void handleReverseOrder(ord.id, 'cancel')}
                                    className="px-3 py-1.5 rounded-full bg-[#3A1B12] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                  >
                                    Confirmar anulación
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReversingOrderId(null);
                                      setPartialRefundStr('');
                                    }}
                                    className="px-3 py-1.5 rounded-full border border-[#ECDBD2] text-xs font-semibold text-[#765A51] cursor-pointer"
                                  >
                                    Cerrar
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* ==================== TAB 3: PUNTOS ==================== */}
              {activeTab === 'puntos' && (
                <div className="space-y-4">
                  <div className="dulzara-points-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="tabular-nums">
                      <p className="text-xs font-bold text-[#A43868]">Saldo actual</p>
                      <p className="font-display text-2xl font-bold text-[#3A1B12]">
                        {detail.account.availablePoints}{' '}
                        {detail.account.availablePoints === 1 ? 'punto' : 'puntos'}{' '}
                        <span className="text-sm font-normal text-[#765A51]">
                          (
                          {formatCop(
                            calculatePointsCopValue(
                              detail.account.availablePoints,
                              settings.copValuePerPoint
                            ),
                            true
                          )}
                          )
                        </span>
                      </p>
                      {detail.account.reservedPoints > 0 && (
                        <p className="text-xs text-[#9E6B18] mt-0.5">
                          + {detail.account.reservedPoints} puntos reservados (protegidos)
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canDirectRedeem && onOpenDirectRedeem && currentBundle && (
                        <button
                          type="button"
                          onClick={() => onOpenDirectRedeem(currentBundle)}
                          className="px-4 py-2 rounded-full bg-[#1E754B] hover:bg-[#175D3B] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Gift className="w-3.5 h-3.5" aria-hidden="true" />
                          Usar puntos en compra
                        </button>
                      )}
                      {canAdjust && onOpenPointsEditor && currentBundle && (
                        <button
                          type="button"
                          onClick={() => onOpenPointsEditor(currentBundle)}
                          className="dulzara-btn-berry px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                          Realizar ajuste manual
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="bg-white border border-[#F1E3DC] rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#F1E3DC]">
                      <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                        Libro mayor de puntos ({detail.transactions.length})
                      </h3>
                    </div>
                    {detail.transactions.length === 0 ? (
                      <p className="p-6 text-xs text-[#765A51] text-center">
                        Sin movimientos todavía.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#F1E3DC]">
                        {detail.transactions.map((tx) => (
                          <div
                            key={tx.id}
                            className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[#3A1B12]">{tx.description}</p>
                              <p className="text-[11px] text-[#765A51]">
                                {tx.type} · {formatDateTime(tx.createdAt)}
                              </p>
                            </div>
                            <span
                              className={`font-bold tabular-nums shrink-0 ${
                                tx.pointsDelta >= 0 ? 'text-[#1E754B]' : 'text-[#C8437B]'
                              }`}
                            >
                              {tx.pointsDelta >= 0 ? `+${tx.pointsDelta}` : tx.pointsDelta}{' '}
                              {Math.abs(tx.pointsDelta) === 1 ? 'punto' : 'puntos'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ==================== TAB 4: CANJES ==================== */}
              {activeTab === 'canjes' && (
                <div className="bg-white border border-[#F1E3DC] rounded-2xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#F1E3DC] flex items-center gap-2">
                    <Gift className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Canjes y reservas ({detail.redemptions.length})
                    </h3>
                  </div>
                  {detail.redemptions.length === 0 ? (
                    <p className="p-6 text-xs text-[#765A51] text-center">
                      Esta clienta aún no ha generado códigos de canje.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F1E3DC]">
                      {detail.redemptions.map((r) => (
                        <div
                          key={r.code}
                          className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <p className="font-mono font-bold text-[#3A1B12]">{r.code}</p>
                            <p className="text-[#765A51] tabular-nums">
                              {r.pointsReserved} puntos ({formatCop(r.copValue, true)}) · Estado:{' '}
                              <strong>{r.status}</strong>
                              {r.orderId ? ` · Factura #${r.orderId}` : ''}
                            </p>
                          </div>
                          {onInspectRedemption && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onInspectRedemption(r.code);
                              }}
                              className="dulzara-btn-outline px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                            >
                              Abrir en canjes
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* ==================== TAB 5: BESTIES Y REFERIDOS ==================== */}
              {activeTab === 'besties' && (
                <div className="space-y-4">
                  <div className="bg-white border border-[#F1E3DC] rounded-2xl p-4 space-y-2 text-xs">
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Conexión Dulzara Besties 2.0
                    </h3>
                    {cachedBundle?.bestieProfile?.activeBestieName ? (
                      <div className="space-y-1">
                        <p className="text-[#C8437B] font-bold">
                          Vinculada activamente con: {cachedBundle.bestieProfile.activeBestieName}
                        </p>
                        <p className="text-[#765A51] tabular-nums">
                          Puntos Bestie este mes:{' '}
                          <strong>
                            {cachedBundle.bestieProfile.currentMonthBestiePointsEarned} puntos
                          </strong>{' '}
                          · Histórico Bestie:{' '}
                          <strong>
                            {cachedBundle.bestieProfile.lifetimeBestiePointsEarned} puntos
                          </strong>
                        </p>
                      </div>
                    ) : (
                      <p className="text-[#765A51]">
                        Sin conexión Bestie activa actualmente. Código personal:{' '}
                        <strong className="font-mono text-[#3A1B12]">
                          {detail.profile.memberCode}
                        </strong>
                      </p>
                    )}
                  </div>

                  <div className="bg-white border border-[#F1E3DC] rounded-2xl p-4 space-y-3 text-xs">
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Programa de referidos (Invita a una amiga)
                    </h3>
                    <p className="text-[#765A51]">
                      Código propio:{' '}
                      <strong className="font-mono text-[#3A1B12]">
                        {detail.account.referralCode || 'Se activa con la 1ª compra'}
                      </strong>{' '}
                      · Completados:{' '}
                      <strong>{detail.account.referralsCompletedCount}</strong>
                    </p>
                    {detail.referralReceived && (
                      <p className="text-[#A43868] bg-[#FFF4F8] px-3 py-2 rounded-xl">
                        Llegó invitada con código{' '}
                        <strong className="font-mono">
                          {detail.referralReceived.referralCode}
                        </strong>{' '}
                        (estado: {detail.referralReceived.status}).
                      </p>
                    )}
                    {detail.referralsMade.length > 0 ? (
                      <div className="divide-y divide-[#F1E3DC] border border-[#F1E3DC] rounded-xl overflow-hidden">
                        {detail.referralsMade.map((ref) => (
                          <div
                            key={ref.id}
                            className="px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <span className="font-semibold text-[#3A1B12]">
                              {ref.referredDisplayLabel}
                            </span>
                            <span className="text-[#765A51]">
                              {ref.status === 'rewarded'
                                ? `+${ref.rewardPoints} puntos`
                                : 'Pendiente 1ª compra'}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[#765A51]">Sin invitadas registradas aún.</p>
                    )}
                  </div>
                </div>
              )}

              {/* ==================== TAB 6: COMUNICACIONES Y NOTAS ==================== */}
              {activeTab === 'comunicaciones' && (
                <div className="space-y-4">
                  <div className="bg-white border border-[#F1E3DC] rounded-2xl p-4 space-y-3 text-xs">
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Seguimiento por WhatsApp
                    </h3>
                    {detail.profile.marketingOptIn ? (
                      <>
                        <p className="text-[#765A51] leading-relaxed bg-[#FFFBF8] p-3 rounded-xl border border-[#F1E3DC]">
                          {buildRepurchaseWhatsappMessage({
                            profile: detail.profile,
                            account: detail.account,
                            settings,
                          })}
                        </p>
                        <a
                          href={whatsappFollowupUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="dulzara-btn-cocoa px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          Abrir mensaje en WhatsApp
                        </a>
                      </>
                    ) : (
                      <p className="text-[#9E6B18] flex items-center gap-1.5 font-semibold">
                        <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                        Esta clienta no autorizó comunicaciones comerciales por WhatsApp.
                      </p>
                    )}
                  </div>

                  {/* Internal Admin Notes (Zero Client Visibility) */}
                  <div className="bg-white border border-[#F1E3DC] rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-base font-semibold text-[#3A1B12] flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                        Notas internas administrativas ({notes.length})
                      </h3>
                      <span className="text-[11px] text-[#765A51]">
                        Privado · Invisible para clientas
                      </span>
                    </div>

                    {canNotes && (
                      <form onSubmit={handleAddNote} className="space-y-2.5">
                        <div className="flex flex-wrap gap-2">
                          {(['general', 'comunicacion', 'incidencia', 'fraude'] as const).map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setNoteCategory(cat)}
                              className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                                noteCategory === cat
                                  ? 'bg-[#3A1B12] text-white'
                                  : 'bg-[#FFFBF8] border border-[#ECDBD2] text-[#765A51]'
                              }`}
                            >
                              {NOTE_CATEGORY_LABELS[cat]}
                            </button>
                          ))}
                        </div>
                        <textarea
                          rows={2}
                          maxLength={600}
                          value={noteContent}
                          onChange={(e) => setNoteContent(e.target.value)}
                          placeholder="Añade una nota operativa interna (ej. acordó cambio de factura o seguimiento pendiente)..."
                          className="w-full px-3.5 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-xs text-[#3A1B12] focus:outline-none focus:border-[#C8437B]"
                        />
                        <button
                          type="submit"
                          disabled={savingNote || noteContent.trim().length < 3}
                          className="dulzara-btn-berry px-4 py-2 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {savingNote ? 'Guardando...' : 'Guardar nota interna'}
                        </button>
                      </form>
                    )}

                    {notes.length === 0 ? (
                      <p className="text-xs text-[#765A51] py-2">
                        Sin notas internas registradas para esta clienta.
                      </p>
                    ) : (
                      <div className="space-y-2 pt-1">
                        {notes.map((n) => (
                          <div
                            key={n.id}
                            className="p-3 rounded-xl bg-[#FFFBF8] border border-[#F1E3DC] text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] text-[#765A51]">
                              <span className="font-bold text-[#A43868]">
                                {NOTE_CATEGORY_LABELS[n.category]}
                              </span>
                              <span>
                                {n.createdByEmail} · {formatDateTime(n.createdAt)}
                              </span>
                            </div>
                            <p className="text-[#3A1B12] leading-relaxed">{n.content}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ==================== TAB 7: HISTORIAL ADMINISTRATIVO ==================== */}
              {activeTab === 'historial' && (
                <div className="bg-white border border-[#F1E3DC] rounded-2xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#F1E3DC] flex items-center gap-2">
                    <History className="w-4 h-4 text-[#C8437B]" aria-hidden="true" />
                    <h3 className="font-display text-base font-semibold text-[#3A1B12]">
                      Ajustes, correcciones y reversiones ({adminTxHistory.length})
                    </h3>
                  </div>
                  {adminTxHistory.length === 0 ? (
                    <p className="p-6 text-xs text-[#765A51] text-center">
                      No se han realizado ajustes manuales ni reversiones sobre esta cuenta.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F1E3DC]">
                      {adminTxHistory.map((tx) => (
                        <div key={tx.id} className="px-4 py-3 text-xs space-y-0.5">
                          <div className="flex items-center justify-between gap-3">
                            <p className="font-semibold text-[#3A1B12]">{tx.description}</p>
                            <span
                              className={`font-bold tabular-nums shrink-0 ${
                                tx.pointsDelta >= 0 ? 'text-[#1E754B]' : 'text-[#C8437B]'
                              }`}
                            >
                              {tx.pointsDelta >= 0 ? `+${tx.pointsDelta}` : tx.pointsDelta}{' '}
                              {Math.abs(tx.pointsDelta) === 1 ? 'punto' : 'puntos'}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#765A51]">
                            Registrado por {tx.createdBy || 'admin'} · {formatDateTime(tx.createdAt)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
