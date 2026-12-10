import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Coins,
  Copy,
  HeartHandshake,
  MessageCircle,
  PauseCircle,
  Plus,
  Search,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import { fetchActiveBestieConnectionsForUser } from '../../services/bestiesService';
import {
  checkOrderIdempotencyByInvoice,
  creditPurchaseTransaction,
} from '../../services/operationsService';
import {
  AdminMemberBundle,
  BestieConnectionRecord,
  BestieProfileRecord,
  ProgramSettings,
  ReferralRecord,
} from '../../types/loyalty';
import {
  buildWhatsappContactUrl,
  formatCop,
  formatPointsWord,
  getTierLabelFromSettings,
} from '../../utils/loyaltyRules';
import { buildDynamicBestieExample, getBestiesRateSummary } from '../../utils/dynamicProgramCopy';
import {
  computePurchaseCreditPlan,
  searchMemberBundles,
} from '../../utils/operationsEngine';
import {
  buildCreditRewardSummaryText,
  checkOperationAllowedByEmergencyControls,
} from '../../utils/securityGuard';

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createIdempotencyKey(): string {
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

type SubmitMode = 'standard' | 'another' | 'whatsapp';

interface LastCreditedSummary {
  memberName: string;
  memberWhatsapp: string;
  invoiceDisplayId: string;
  summaryText: string;
  headline: string;
}

export function AdminCreditPointsView({
  members,
  referrals,
  settings,
  actorUid,
  actorEmail,
  preselectedMemberUid,
  onClearPreselected,
  onCredited,
}: {
  members: AdminMemberBundle[];
  referrals: ReferralRecord[];
  settings: ProgramSettings;
  actorUid: string;
  actorEmail: string;
  preselectedMemberUid?: string | null;
  onClearPreselected?: () => void;
  onCredited: () => Promise<void>;
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedUid, setSelectedUid] = useState<string>(preselectedMemberUid || '');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [eligibleAmountStr, setEligibleAmountStr] = useState('');
  const [orderDate, setOrderDate] = useState(getTodayIso());
  const [referralCodeOverride, setReferralCodeOverride] = useState('');
  const [isPromotionalOrder, setIsPromotionalOrder] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [lastCredited, setLastCredited] = useState<LastCreditedSummary | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [buyerActiveBesties, setBuyerActiveBesties] = useState<BestieConnectionRecord[]>([]);
  const [loadingBuyerBesties, setLoadingBuyerBesties] = useState(false);
  const [checkingInvoice, setCheckingInvoice] = useState(false);
  const [invoiceCheckStatus, setInvoiceCheckStatus] = useState<{
    tone: 'ok' | 'exists' | 'error';
    message: string;
  } | null>(null);

  const invoiceInputRef = useRef<HTMLInputElement | null>(null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const inFlightLockRef = useRef<boolean>(false);

  const emergencyCheck = checkOperationAllowedByEmergencyControls(settings, 'credit_purchase');
  const minEarnCop = Math.max(100, settings.minEarnOrderCop ?? settings.copPerPoint ?? 1000);
  const bestiesSummary = useMemo(() => getBestiesRateSummary(settings), [settings]);
  const dynamicExample = useMemo(() => buildDynamicBestieExample(settings, 80000), [settings]);

  useEffect(() => {
    if (preselectedMemberUid) {
      setSelectedUid(preselectedMemberUid);
      setError('');
      setLastCredited(null);
    }
  }, [preselectedMemberUid]);

  // Fetch ALL active Besties of the selected buyer (unlimited multi-Besties support)
  useEffect(() => {
    if (!selectedUid) {
      setBuyerActiveBesties([]);
      return;
    }
    let cancelled = false;
    setLoadingBuyerBesties(true);
    fetchActiveBestieConnectionsForUser(selectedUid, 100)
      .then((conns) => {
        if (!cancelled) setBuyerActiveBesties(conns);
      })
      .catch(() => {
        if (!cancelled) setBuyerActiveBesties([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingBuyerBesties(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedUid]);

  // Regenerate idempotency key when core invoice fields change
  useEffect(() => {
    idempotencyKeyRef.current = createIdempotencyKey();
  }, [selectedUid, invoiceNumber, eligibleAmountStr]);

  const filteredMembers = useMemo(
    () => searchMemberBundles(members, searchQuery).slice(0, 8),
    [members, searchQuery]
  );

  const selectedBundle = useMemo(
    () => members.find((m) => m.profile.uid === selectedUid) || null,
    [members, selectedUid]
  );

  const bestieProfilesByUid = useMemo(() => {
    const map: Record<string, BestieProfileRecord | null | undefined> = {};
    for (const m of members) {
      if (m.bestieProfile) {
        map[m.profile.uid] = m.bestieProfile;
      }
    }
    return map;
  }, [members]);

  const pendingReferral = useMemo(() => {
    if (!selectedBundle) return null;
    return (
      referrals.find(
        (r) =>
          r.referredUserId === selectedBundle.profile.uid &&
          (r.status === 'pending_first_order' || r.status === 'invited')
      ) || null
    );
  }, [referrals, selectedBundle]);

  const showOptionalReferralField = Boolean(
    selectedBundle &&
      (selectedBundle.account.ordersCount ?? 0) === 0 &&
      !pendingReferral &&
      !selectedBundle.profile.referredByCode
  );

  const numericSubtotal = Number(eligibleAmountStr.replace(/[^\d]/g, '')) || 0;

  const preview = useMemo(() => {
    if (!selectedBundle) return null;
    return computePurchaseCreditPlan({
      invoiceNumber: invoiceNumber || 'FAC-PREVIEW',
      eligibleSubtotalCop: numericSubtotal,
      buyerUserId: selectedBundle.profile.uid,
      buyerAccount: selectedBundle.account,
      pendingReferral,
      buyerBestieProfile: selectedBundle.bestieProfile ?? null,
      activeBestieConnections: buyerActiveBesties,
      bestieProfilesByUid,
      isPromotionalOrder,
      settings,
      orderDateMs: Date.parse(`${orderDate}T12:00:00`) || Date.now(),
    });
  }, [
    selectedBundle,
    buyerActiveBesties,
    bestieProfilesByUid,
    invoiceNumber,
    numericSubtotal,
    pendingReferral,
    isPromotionalOrder,
    settings,
    orderDate,
  ]);

  const totalNominalCostCop = preview?.totalNominalCostCopAllAccounts ?? 0;

  const executeCredit = async (mode: SubmitMode) => {
    if (inFlightLockRef.current) return;
    setError('');

    if (!emergencyCheck.allowed) {
      setError(emergencyCheck.reason || 'Acreditación pausada temporalmente.');
      return;
    }
    if (!selectedBundle) {
      setError('Selecciona primero una clienta para acreditar sus puntos.');
      return;
    }
    if (!invoiceNumber.trim()) {
      setError('Ingresa el número único de factura o pedido.');
      return;
    }
    if (numericSubtotal < minEarnCop) {
      setError(`Ingresa un importe elegible en productos de al menos ${formatCop(minEarnCop, true)}.`);
      return;
    }

    inFlightLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await creditPurchaseTransaction({
        buyerUserId: selectedBundle.profile.uid,
        invoiceNumber: invoiceNumber.trim(),
        eligibleSubtotalCop: numericSubtotal,
        orderDate,
        referralCodeOverride: showOptionalReferralField
          ? referralCodeOverride.trim()
          : undefined,
        isPromotionalOrder,
        idempotencyKey: idempotencyKeyRef.current,
        settings,
        actorUid,
        actorEmail,
      });

      const bestiePart =
        res.bestiePointsAwarded > 0
          ? res.bestieRecipientsCount > 1
            ? ` + ${res.bestiePointsAwarded} ${formatPointsWord(res.bestiePointsAwarded)} Bestie distribuidos entre ${res.bestieRecipientsCount} Besties`
            : ` + ${res.bestiePointsAwarded} ${formatPointsWord(res.bestiePointsAwarded)} Bestie para ${res.bestieRecipientName || 'su Bestie'}`
          : '';
      const refPart = res.referralRewarded ? ' + bono referido inicial' : '';

      const summaryText = buildCreditRewardSummaryText({
        memberName: selectedBundle.profile.displayName,
        invoiceDisplayId: res.plan.invoiceDisplayId,
        eligibleSubtotalCop: res.plan.eligibleSubtotalCop,
        ordinaryPoints: res.plan.ordinaryPoints,
        totalPointsToBuyer: res.plan.totalPointsToBuyer,
        newAvailablePoints: res.plan.newAvailablePoints,
        bestiePoints: res.bestiePointsAwarded,
        bestieName:
          res.bestieRecipientsCount > 1
            ? `${res.bestieRecipientsCount} Besties`
            : res.bestieRecipientName,
        copValuePerPoint: settings.copValuePerPoint,
      });

      const pendingJobPart =
        res.bestiePendingCount && res.bestiePendingCount > 0
          ? ` Quedan ${res.bestiePendingCount} Besties en cola segura (${res.bestieJobId}); puedes reanudarlas desde Sistema y rendimiento.`
          : '';

      const creditedInfo: LastCreditedSummary = {
        memberName: selectedBundle.profile.displayName,
        memberWhatsapp: selectedBundle.profile.whatsapp,
        invoiceDisplayId: res.plan.invoiceDisplayId,
        summaryText,
        headline: `Factura #${res.plan.invoiceDisplayId} acreditada: +${res.plan.totalPointsToBuyer} DulziPoints (${formatCop(res.plan.totalCopValueToBuyer, true)}) para ${selectedBundle.profile.displayName}${refPart}${bestiePart}.${pendingJobPart}`,
      };

      setLastCredited(creditedInfo);
      setInvoiceCheckStatus(null);
      setInvoiceNumber('');
      setEligibleAmountStr('');
      setReferralCodeOverride('');
      setIsPromotionalOrder(false);
      idempotencyKeyRef.current = createIdempotencyKey();

      if (mode === 'another') {
        setTimeout(() => invoiceInputRef.current?.focus(), 60);
      }

      await onCredited();

      if (mode === 'whatsapp' && selectedBundle.profile.whatsapp) {
        const waUrl = buildWhatsappContactUrl(selectedBundle.profile.whatsapp, summaryText);
        // Safe anchor navigation (avoids window.open popup blocking in iframe)
        const a = document.createElement('a');
        a.href = waUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.click();
      }
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSubmitting(false);
      inFlightLockRef.current = false;
    }
  };

  const handleCopySummary = async () => {
    if (!lastCredited) return;
    try {
      await navigator.clipboard.writeText(lastCredited.summaryText);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
          Acreditar puntos
        </h1>
        <p className="text-sm text-[#765A51] mt-1">
          Registra en segundos una compra pagada y entregada por WhatsApp con el número de factura y el importe elegible en productos (sin domicilio).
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Minimalist Fast Form Card */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeCredit('standard');
          }}
          className="lg:col-span-7 bg-white border border-[#F1E3DC] rounded-[24px] p-5 sm:p-6 space-y-5"
        >
          {/* 1. Member Picker */}
          <div className="space-y-2.5">
            <label
              htmlFor="credit-member-search"
              className="block text-sm font-bold text-[#3A1B12]"
            >
              1. Clienta (nombre, correo, WhatsApp o ID)
            </label>
            <div className="relative">
              <Search
                className="w-4 h-4 text-[#A43868] absolute left-3.5 top-3.5"
                aria-hidden="true"
              />
              <input
                id="credit-member-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ej. Sofía, 3001234567, DUL-8A9B..."
                className="w-full pl-10 pr-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
              />
            </div>

            {selectedBundle ? (
              <div className="dulzara-points-card rounded-2xl p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white/90 text-[#C8437B] flex items-center justify-center shrink-0">
                    <UserCheck className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#3A1B12] truncate">
                      {selectedBundle.profile.displayName}{' '}
                      <span className="font-mono text-xs text-[#A43868]">
                        ({selectedBundle.profile.memberCode})
                      </span>
                    </p>
                    <p className="text-xs text-[#765A51] truncate tabular-nums">
                      {selectedBundle.profile.whatsapp} · Saldo:{' '}
                      {selectedBundle.account.availablePoints}{' '}
                      {formatPointsWord(selectedBundle.account.availablePoints)} ·{' '}
                      {getTierLabelFromSettings(selectedBundle.account.tierId, settings)}
                    </p>
                    {loadingBuyerBesties ? (
                      <p className="text-[11px] font-medium text-[#765A51] mt-0.5">
                        Detectando Besties vinculadas...
                      </p>
                    ) : buyerActiveBesties.length > 0 ? (
                      <p className="text-[11px] font-semibold text-[#C8437B] mt-0.5 inline-flex items-center gap-1">
                        <HeartHandshake className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {buyerActiveBesties.length}{' '}
                        {buyerActiveBesties.length === 1
                          ? 'Bestie activa detectada'
                          : 'Besties activas detectadas'}
                      </p>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedUid('');
                    onClearPreselected?.();
                  }}
                  className="text-xs font-semibold text-[#A43868] hover:underline shrink-0 cursor-pointer"
                >
                  Cambiar
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                {filteredMembers.length === 0 ? (
                  <p className="col-span-full text-xs text-[#765A51] py-3 text-center">
                    No hay clientas que coincidan con "{searchQuery}".
                  </p>
                ) : (
                  filteredMembers.map((m) => (
                    <button
                      key={m.profile.uid}
                      type="button"
                      onClick={() => setSelectedUid(m.profile.uid)}
                      className="text-left p-3 rounded-2xl border border-[#F1E3DC] bg-[#FFFBF8] hover:border-[#C8437B] hover:bg-[#FFF4F8] transition-colors cursor-pointer"
                    >
                      <p className="text-sm font-bold text-[#3A1B12] truncate">
                        {m.profile.displayName}
                      </p>
                      <p className="text-xs text-[#765A51] truncate tabular-nums">
                        {m.profile.memberCode} · {m.account.availablePoints}{' '}
                        {m.account.availablePoints === 1 ? 'punto' : 'puntos'}
                      </p>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* 2. Invoice + Eligible Subtotal */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="credit-invoice"
                  className="block text-sm font-bold text-[#3A1B12]"
                >
                  2. Número único de factura o pedido
                </label>
                <button
                  type="button"
                  disabled={checkingInvoice || invoiceNumber.trim().length < 2}
                  onClick={async () => {
                    setCheckingInvoice(true);
                    setInvoiceCheckStatus(null);
                    try {
                      const check = await checkOrderIdempotencyByInvoice(invoiceNumber);
                      if (!check.valid) {
                        setInvoiceCheckStatus({
                          tone: 'error',
                          message: 'Ingresa al menos 2 caracteres alfanuméricos para verificar.',
                        });
                      } else if (check.exists && check.order) {
                        setInvoiceCheckStatus({
                          tone: 'exists',
                          message: `La factura #${check.displayInvoiceId} ya fue registrada (${formatCop(check.order.eligibleSubtotalCop, true)}, estado: ${check.order.paymentStatus}). No la vuelvas a enviar.`,
                        });
                      } else {
                        setInvoiceCheckStatus({
                          tone: 'ok',
                          message: `Factura #${check.displayInvoiceId} disponible para acreditar.`,
                        });
                      }
                    } catch (err) {
                      setInvoiceCheckStatus({
                        tone: 'error',
                        message: formatFriendlyFirebaseError(err),
                      });
                    } finally {
                      setCheckingInvoice(false);
                    }
                  }}
                  className="text-[11px] font-semibold text-[#A43868] hover:underline disabled:opacity-40 cursor-pointer"
                >
                  {checkingInvoice ? 'Verificando...' : 'Verificar si ya existe'}
                </button>
              </div>
              <input
                ref={invoiceInputRef}
                id="credit-invoice"
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => {
                  setInvoiceNumber(e.target.value.toUpperCase());
                  setInvoiceCheckStatus(null);
                }}
                placeholder="Ej. FAC-1045"
                className="w-full px-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-mono text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
              />
              {invoiceCheckStatus && (
                <p
                  className={`text-[11px] font-semibold mt-1.5 ${
                    invoiceCheckStatus.tone === 'ok'
                      ? 'text-[#1E754B]'
                      : invoiceCheckStatus.tone === 'exists'
                        ? 'text-[#8A2E14]'
                        : 'text-[#A43868]'
                  }`}
                >
                  {invoiceCheckStatus.message}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="credit-amount"
                className="block text-sm font-bold text-[#3A1B12] mb-1.5"
              >
                3. Importe elegible en productos (COP)
              </label>
              <input
                id="credit-amount"
                type="text"
                inputMode="numeric"
                required
                value={eligibleAmountStr}
                onChange={(e) =>
                  setEligibleAmountStr(e.target.value.replace(/[^\d]/g, ''))
                }
                placeholder="Ej. 80000"
                className="w-full px-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-semibold tabular-nums text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
              />
              <p className="text-[11px] text-[#765A51] mt-1">
                Si la clienta usó puntos o descuentos en esta factura, ingresa solo el valor neto efectivamente pagado en productos (sin domicilio ni descuentos).
              </p>
            </div>
          </div>

          {/* 3. Date + Optional Referral */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="credit-date"
                className="block text-sm font-bold text-[#3A1B12] mb-1.5"
              >
                Fecha de la compra
              </label>
              <input
                id="credit-date"
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="w-full px-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
              />
            </div>

            {showOptionalReferralField && (
              <div>
                <label
                  htmlFor="credit-ref-code"
                  className="block text-sm font-bold text-[#3A1B12] mb-1.5"
                >
                  Código referido (solo si aplica)
                </label>
                <input
                  id="credit-ref-code"
                  type="text"
                  value={referralCodeOverride}
                  onChange={(e) =>
                    setReferralCodeOverride(e.target.value.toUpperCase())
                  }
                  placeholder="BESTIE-XXXXXX"
                  className="w-full px-4 py-2.5 rounded-2xl border border-[#ECDBD2] bg-[#FFFBF8] text-sm font-mono text-[#3A1B12] focus:outline-none focus:border-[#C8437B] focus:bg-white"
                />
              </div>
            )}
          </div>

          {settings.bestiesCompatibleWithPromos === false && (
            <label className="flex items-center gap-2.5 text-xs font-semibold text-[#765A51] cursor-pointer">
              <input
                type="checkbox"
                checked={isPromotionalOrder}
                onChange={(e) => setIsPromotionalOrder(e.target.checked)}
                className="w-4 h-4 rounded accent-[#C8437B]"
              />
              Esta compra corresponde a promoción (excluida de puntos Besties según configuración)
            </label>
          )}

          {pendingReferral && (
            <div className="dulzara-peach-card rounded-2xl p-3.5 flex items-start gap-2.5 text-xs text-[#3A1B12]">
              <HeartHandshake className="w-4 h-4 text-[#C05D39] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold">
                  Referido vinculado automáticamente ({pendingReferral.referralCode})
                </p>
                <p className="text-[#765A51] mt-0.5">
                  Si esta primera compra alcanza {formatCop(settings.referralMinOrderCop, true)}, se acreditarán +{settings.referralReferrerPoints} puntos automáticamente a quien invitó.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14]"
            >
              {error}
            </div>
          )}

          {/* Post-Credit Instant Confirmation + One-Click Copy / WhatsApp */}
          {lastCredited && (
            <div className="p-4 rounded-2xl dulzara-mint-card space-y-3 text-xs text-[#1E754B]">
              <div className="flex items-start gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{lastCredited.headline}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopySummary()}
                  className="px-3.5 py-1.5 rounded-full bg-white text-[#3A1B12] border border-[#BFE6D1] font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:border-[#1E754B]"
                >
                  {copiedSummary ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#1E754B]" aria-hidden="true" />
                      Resumen copiado
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copiar resumen de recompensas
                    </>
                  )}
                </button>
                {lastCredited.memberWhatsapp && (
                  <a
                    href={buildWhatsappContactUrl(
                      lastCredited.memberWhatsapp,
                      lastCredited.summaryText
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 rounded-full bg-[#1E754B] text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Enviar resumen por WhatsApp
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Primary & Fast Workflow Actions */}
          <div className="space-y-2.5 pt-1">
            <button
              type="submit"
              disabled={
                submitting || !selectedBundle || numericSubtotal < minEarnCop || !emergencyCheck.allowed
              }
              className="dulzara-btn-berry dulzara-cta-shine w-full min-h-[48px] px-6 py-3 rounded-full text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? 'Validando factura y acreditando...'
                : 'Confirmar compra y acreditar puntos'}
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={
                  submitting || !selectedBundle || numericSubtotal < minEarnCop || !emergencyCheck.allowed
                }
                onClick={() => void executeCredit('another')}
                className="dulzara-btn-outline px-4 py-2.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Confirmar y registrar otra
              </button>
              <button
                type="button"
                disabled={
                  submitting || !selectedBundle || numericSubtotal < minEarnCop || !emergencyCheck.allowed
                }
                onClick={() => void executeCredit('whatsapp')}
                className="px-4 py-2.5 rounded-full bg-[#E6F7EE] text-[#1E754B] border border-[#C6EAD6] hover:bg-[#D7F2E4] text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                Confirmar y abrir WhatsApp
              </button>
            </div>
          </div>
        </form>

        {/* Live Calculation & Nominal Cost Breakdown Panel */}
        <aside className="lg:col-span-5 space-y-4">
          <div className="dulzara-points-card rounded-[24px] p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2 text-[#A43868]">
              <Coins className="w-4 h-4" aria-hidden="true" />
              <h2 className="text-xs font-bold uppercase tracking-[0.12em]">
                Vista previa antes de confirmar
              </h2>
            </div>

            {selectedBundle && numericSubtotal >= minEarnCop && preview ? (
              <div className="space-y-3">
                <div className="bg-white/92 rounded-2xl p-4 space-y-2 tabular-nums">
                  <div className="flex items-center justify-between text-xs text-[#765A51]">
                    <span>Importe elegible</span>
                    <strong className="text-sm text-[#3A1B12]">
                      {formatCop(preview.eligibleSubtotalCop, true)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#765A51]">
                    <span>Puntos ordinarios obtenidos</span>
                    <strong className="text-base font-display text-[#C8437B]">
                      +{preview.ordinaryPoints}{' '}
                      {preview.ordinaryPoints === 1 ? 'DulziPoint' : 'DulziPoints'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between text-xs text-[#765A51]">
                    <span>Equivalencia compradora</span>
                    <strong className="text-sm text-[#1E754B]">
                      {formatCop(preview.ordinaryCopValue, true)}
                    </strong>
                  </div>

                  {preview.welcomeBonusPoints > 0 && (
                    <div className="pt-2 border-t border-[#F1E3DC] flex items-center justify-between text-xs text-[#9E6B18]">
                      <span>Bono 1ª compra</span>
                      <strong>
                        +{preview.welcomeBonusPoints} {formatPointsWord(preview.welcomeBonusPoints)}
                      </strong>
                    </div>
                  )}

                  {preview.campaignBonusPoints > 0 && (
                    <div className="flex items-center justify-between text-xs text-[#A43868]">
                      <span>Bono de campaña ({settings.campaignName || 'activa'})</span>
                      <strong>
                        +{preview.campaignBonusPoints}{' '}
                        {formatPointsWord(preview.campaignBonusPoints)}
                      </strong>
                    </div>
                  )}

                  {preview.newCustomerReferralPoints > 0 && (
                    <div className="flex items-center justify-between text-xs text-[#C05D39]">
                      <span>Recompensa Besties (nueva clienta)</span>
                      <strong>
                        +{preview.newCustomerReferralPoints}{' '}
                        {formatPointsWord(preview.newCustomerReferralPoints)}
                      </strong>
                    </div>
                  )}
                </div>

                <div className="bg-white/88 rounded-2xl p-4 space-y-1.5 text-xs tabular-nums">
                  <p className="font-bold text-[#3A1B12]">
                    Total a acreditar a {selectedBundle.profile.displayName.split(' ')[0]}:{' '}
                    <span className="text-[#C8437B]">
                      +{preview.totalPointsToBuyer} {formatPointsWord(preview.totalPointsToBuyer)} (
                      {formatCop(preview.totalCopValueToBuyer, true)})
                    </span>
                  </p>
                  <p className="text-[#765A51]">
                    Nuevo saldo: <strong>{preview.newAvailablePoints} puntos</strong> · Compras:{' '}
                    <strong>{preview.newOrdersCount}</strong> · Ticket prom.:{' '}
                    <strong>{formatCop(preview.newAverageTicketCop, true)}</strong>
                  </p>
                  {preview.tierUpgraded && (
                    <p className="text-[#7049A6] font-bold flex items-center gap-1 pt-1">
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      Subirá a nivel {getTierLabelFromSettings(preview.nextTierId, settings)}
                    </p>
                  )}
                  {preview.referralDecision.qualified && (
                    <p className="text-[#1E754B] font-bold pt-1">
                      Activará +{preview.referralDecision.referrerRewardPoints}{' '}
                      {formatPointsWord(preview.referralDecision.referrerRewardPoints)} por referido
                      inicial.
                    </p>
                  )}
                </div>

                {/* Multi-Besties Automatic Reward Breakdown */}
                {buyerActiveBesties.length > 0 && (
                  <div className="bg-white/92 rounded-2xl p-4 border border-[#F4C8DC] space-y-2.5 text-xs tabular-nums">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#A43868] inline-flex items-center gap-1.5">
                        <HeartHandshake className="w-3.5 h-3.5" aria-hidden="true" />
                        Besties beneficiadas ({preview.multiBestieRewards.eligibleRecipientsCount}/
                        {buyerActiveBesties.length})
                      </span>
                      {preview.multiBestieRewards.totalAwardedPoints > 0 && (
                        <strong className="text-sm font-display text-[#C8437B]">
                          +{preview.multiBestieRewards.totalAwardedPoints}{' '}
                          {formatPointsWord(preview.multiBestieRewards.totalAwardedPoints)}
                        </strong>
                      )}
                    </div>

                    {preview.multiBestieRewards.eligible &&
                    preview.multiBestieRewards.recipients.length > 0 ? (
                      <>
                        <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                          {preview.multiBestieRewards.recipients.map((rec) => (
                            <div
                              key={rec.connectionId || rec.recipientUserId}
                              className="flex items-center justify-between gap-2 py-1 border-b border-[#F6E6EE] last:border-b-0"
                            >
                              <span className="font-semibold text-[#3A1B12] truncate">
                                {rec.recipientPublicName || 'Bestie'}
                              </span>
                              <span className="text-[#C8437B] font-bold shrink-0">
                                +{rec.awardedBestiePoints}{' '}
                                {formatPointsWord(rec.awardedBestiePoints)} (
                                {formatCop(rec.awardedBestieCopValue)})
                              </span>
                            </div>
                          ))}
                        </div>

                        {preview.multiBestieRewards.proportionalCapApplied &&
                          preview.multiBestieRewards.proportionalCapNote && (
                            <p className="text-[11px] font-semibold text-[#9E5A14] bg-[#FFF8EE] rounded-xl p-2 leading-relaxed">
                              {preview.multiBestieRewards.proportionalCapNote}
                            </p>
                          )}
                      </>
                    ) : (
                      <p className="text-[11px] text-[#9E6B18]">
                        No genera puntos Bestie en esta factura:{' '}
                        {preview.multiBestieRewards.reason || 'Sin Besties elegibles para la fecha.'}
                      </p>
                    )}

                    {preview.multiBestieRewards.skippedReasons.length > 0 && (
                      <div className="pt-1.5 border-t border-[#F1E3DC] space-y-1 text-[11px] text-[#765A51]">
                        {preview.multiBestieRewards.skippedReasons.slice(0, 3).map((sk) => (
                          <p key={sk.connectionId}>
                            · {sk.recipientName}: {sk.reason}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Total Economic Emission Cost Summary (ALL accounts) */}
                <div className="bg-[#3A1B12] text-white rounded-2xl px-4 py-3 space-y-1 text-xs tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="text-white/80">Total puntos emitidos (todas las cuentas)</span>
                    <strong className="font-display">
                      {preview.totalPointsEmittedAllAccounts}{' '}
                      {formatPointsWord(preview.totalPointsEmittedAllAccounts)}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-white/80">Costo nominal total emitido</span>
                    <strong className="text-sm font-display">
                      {formatCop(totalNominalCostCop, true)} (
                      {((totalNominalCostCop / Math.max(1, preview.eligibleSubtotalCop)) * 100).toFixed(1)}
                      %)
                    </strong>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white/85 rounded-2xl p-4 text-xs text-[#765A51] leading-relaxed space-y-2">
                <p className="font-semibold text-[#3A1B12]">Ejemplo con reglas vigentes:</p>
                <p className="tabular-nums">{dynamicExample.summaryLine}</p>
                <p className="tabular-nums">
                  · Regla Besties: <strong>{bestiesSummary.maxConnectionsLabel}</strong> ·{' '}
                  {bestiesSummary.monthlyCapLabel}.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
