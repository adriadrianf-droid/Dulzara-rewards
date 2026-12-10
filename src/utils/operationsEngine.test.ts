import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PROGRAM_SETTINGS,
  generateMemberCode,
  validateRegistrationInput,
} from './loyaltyRules';
import {
  buildMemberIdShareWhatsappUrl,
  buildRedemptionShareWhatsappUrl,
  buildRepurchaseWhatsappMessage,
  computeMemberSegment,
  computeOrderReversalPlan,
  computePurchaseCreditPlan,
  computeRedemptionConfirmation,
  computeRedemptionRelease,
  computeRedemptionReservation,
  evaluateMemberCommercialFlags,
  evaluateReferralQualification,
  generateBestieReferralCode,
  generateRedemptionCode,
  normalizeInvoiceKey,
  searchMemberBundles,
} from './operationsEngine';
import { AdminMemberBundle, LoyaltyAccount, ReferralRecord } from '../types/loyalty';

function makeFreshAccount(userId: string): LoyaltyAccount {
  return {
    userId,
    availablePoints: 0,
    pendingPoints: 0,
    reservedPoints: 0,
    lifetimePointsEarned: 0,
    lifetimePointsRedeemed: 0,
    qualifyingSpend12mCop: 0,
    ordersCount: 0,
    totalSpendCop: 0,
    averageTicketCop: 0,
    tierId: 'sweet',
    referralsCompletedCount: 0,
  };
}

// ============================================================================
// Scenario 1: Registro de clientas + ID único + botón WhatsApp
// ============================================================================
test('1. Registro de clientas valida datos mínimos, genera ID DUL y link WhatsApp', () => {
  const validation = validateRegistrationInput({
    displayName: 'Valentina Gómez',
    email: 'valentina@correo.co',
    whatsapp: '312 456 7890',
    password: 'ClaveSegura2026!',
    requirePassword: true,
    referredByCode: '',
    acceptedTerms: true,
  });

  assert.equal(validation.valid, true);
  assert.equal(validation.normalizedWhatsapp, '+573124567890');

  const memberCode = generateMemberCode('uidValentina991');
  assert.match(memberCode, /^DUL-[A-Z0-9]{6,12}$/);

  const waUrl = buildMemberIdShareWhatsappUrl({
    dulzaraWhatsapp: DEFAULT_PROGRAM_SETTINGS.whatsappNumber,
    displayName: 'Valentina Gómez',
    memberCode,
  });
  assert.ok(waUrl.startsWith('https://wa.me/'));
  assert.ok(decodeURIComponent(waUrl).includes(memberCode));
});

// ============================================================================
// Scenario 2: Búsqueda administrativa por nombre, correo, WhatsApp o ID
// ============================================================================
test('2. Búsqueda administrativa encuentra clientas por nombre, correo, WhatsApp e ID', () => {
  const members: AdminMemberBundle[] = [
    {
      profile: {
        uid: 'u1',
        memberCode: 'DUL-VALE001',
        displayName: 'Valentina Gómez',
        email: 'valentina@correo.co',
        whatsapp: '+573124567890',
        marketingOptIn: true,
        status: 'active',
      },
      account: makeFreshAccount('u1'),
    },
    {
      profile: {
        uid: 'u2',
        memberCode: 'DUL-SOFI002',
        displayName: 'Sofía Martínez',
        email: 'sofia@beauty.co',
        whatsapp: '+573009998877',
        marketingOptIn: false,
        status: 'active',
      },
      account: makeFreshAccount('u2'),
    },
  ];

  assert.equal(searchMemberBundles(members, 'valentina').length, 1);
  assert.equal(searchMemberBundles(members, 'sofia@beauty.co')[0].profile.uid, 'u2');
  assert.equal(searchMemberBundles(members, '300 999 8877')[0].profile.uid, 'u2');
  assert.equal(searchMemberBundles(members, 'dul-vale001')[0].profile.uid, 'u1');
});

// ============================================================================
// Scenario 3: Acreditación administrativa de puntos ($80.000 -> 80 pts / $2.400)
// ============================================================================
test('3. Acreditación de $80.000 COP calcula 80 DulziPoints equivalentes a $2.400 COP', () => {
  const account = makeFreshAccount('u1');
  const plan = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-1045',
    eligibleSubtotalCop: 80000,
    buyerUserId: 'u1',
    buyerAccount: account,
    pendingReferral: null,
    settings: { ...DEFAULT_PROGRAM_SETTINGS, welcomeBonusPoints: 0 },
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.ordinaryPoints, 80);
  assert.equal(plan.ordinaryCopValue, 2400);
  assert.equal(plan.totalPointsToBuyer, 80);
  assert.equal(plan.invoiceDocId, 'inv_FAC1045');
  assert.equal(plan.unlocksBestieCode, true);
});

// ============================================================================
// Scenario 4: Actualización automática de saldo, compras, gasto, ticket y nivel
// ============================================================================
test('4. Cada compra actualiza saldo, conteo, gasto total, ticket promedio y segmento', () => {
  let acc = makeFreshAccount('u1');

  const first = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-2001',
    eligibleSubtotalCop: 80000,
    buyerUserId: 'u1',
    buyerAccount: acc,
    pendingReferral: null,
    settings: { ...DEFAULT_PROGRAM_SETTINGS, welcomeBonusPoints: 0 },
  });
  assert.equal(first.newOrdersCount, 1);
  assert.equal(first.newTotalSpendCop, 80000);
  assert.equal(first.newAverageTicketCop, 80000);
  assert.equal(first.newAvailablePoints, 80);
  assert.equal(first.newSegment, 'nueva');

  acc = {
    ...acc,
    availablePoints: first.newAvailablePoints,
    lifetimePointsEarned: first.newLifetimePointsEarned,
    ordersCount: first.newOrdersCount,
    totalSpendCop: first.newTotalSpendCop,
    qualifyingSpend12mCop: first.newQualifyingSpend12mCop,
    averageTicketCop: first.newAverageTicketCop,
    referralCode: generateBestieReferralCode('u1', 'Valentina'),
  };

  const second = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-2002',
    eligibleSubtotalCop: 120000,
    buyerUserId: 'u1',
    buyerAccount: acc,
    pendingReferral: null,
    settings: { ...DEFAULT_PROGRAM_SETTINGS, welcomeBonusPoints: 0 },
  });
  assert.equal(second.newOrdersCount, 2);
  assert.equal(second.newTotalSpendCop, 200000);
  assert.equal(second.newAverageTicketCop, 100000);
  assert.equal(second.newAvailablePoints, 200);
  assert.equal(second.nextTierId, 'glow');
  assert.equal(second.tierUpgraded, true);
  assert.equal(second.newSegment, 'recurrente');
});

// ============================================================================
// Scenario 5: Prevención de facturas duplicadas (misma o distinta clienta)
// ============================================================================
test('5. Prevención de facturas duplicadas normaliza IDs y bloquea registros repetidos', () => {
  const k1 = normalizeInvoiceKey('FAC-1045');
  const k2 = normalizeInvoiceKey(' fac 1045 ');
  const k3 = normalizeInvoiceKey('fac_1045');
  assert.equal(k1.valid, true);
  assert.equal(k1.docId, 'inv_FAC1045');
  assert.equal(k1.docId, k2.docId);
  assert.equal(k1.docId, k3.docId);

  // Simulated global unique invoice index (mirrors Firestore orders/{inv_...})
  const invoiceLedger = new Set<string>();
  const registerInvoice = (rawInvoice: string) => {
    const key = normalizeInvoiceKey(rawInvoice);
    if (!key.valid) throw new Error('Factura inválida');
    if (invoiceLedger.has(key.docId)) throw new Error('Factura duplicada');
    invoiceLedger.add(key.docId);
    return key.docId;
  };

  assert.equal(registerInvoice('FAC-1045'), 'inv_FAC1045');
  assert.throws(() => registerInvoice('fac 1045'), /Factura duplicada/);
});

// ============================================================================
// Scenario 6: Registro con código de referido (0 puntos al registrarse)
// ============================================================================
test('6. Registro con código de referido queda pendiente y otorga 0 puntos sin compra', () => {
  const reg = validateRegistrationInput({
    displayName: 'Mariana Ruiz',
    email: 'mariana@correo.co',
    whatsapp: '3105556677',
    password: 'ClaveSegura2026!',
    requirePassword: true,
    referredByCode: 'bestie-val123',
    acceptedTerms: true,
  });

  assert.equal(reg.valid, true);
  assert.equal(reg.normalizedReferralCode, 'BESTIE-VAL123');

  const initialAcc = makeFreshAccount('u_new');
  assert.equal(initialAcc.availablePoints, 0);

  // Below minimum order (or $0) never activates referral reward
  const noOrderDecision = evaluateReferralQualification({
    buyerUserId: 'u_new',
    buyerOrdersCountBefore: 0,
    eligibleSubtotalCop: 0,
    referral: {
      referrerUserId: 'u_referrer',
      referredUserId: 'u_new',
      status: 'pending_first_order',
    },
    referrerMonthlyRewardedCount: 0,
  });
  assert.equal(noOrderDecision.qualified, false);
  assert.equal(noOrderDecision.referrerRewardPoints, 0);
});

// ============================================================================
// Scenario 7: Activación automática del referido en primera compra elegible + antifraude
// ============================================================================
test('7. Referido se activa en 1ª compra >= $40.000, bloquea autorreferido, tope y doble beneficio', () => {
  const pendingRef: Pick<
    ReferralRecord,
    'referrerUserId' | 'referredUserId' | 'status' | 'newCustomerBenefitGranted'
  > = {
    referrerUserId: 'u_referrer',
    referredUserId: 'u_new',
    status: 'pending_first_order',
  };

  // Valid first purchase ($50.000 COP) with pre_payment_discount mode
  const okPrePay = evaluateReferralQualification({
    buyerUserId: 'u_new',
    buyerOrdersCountBefore: 0,
    eligibleSubtotalCop: 50000,
    referral: pendingRef,
    referrerMonthlyRewardedCount: 2,
    settings: {
      ...DEFAULT_PROGRAM_SETTINGS,
      referralNewCustomerBenefitMode: 'pre_payment_discount',
    },
  });
  assert.equal(okPrePay.qualified, true);
  assert.equal(okPrePay.referrerRewardPoints, DEFAULT_PROGRAM_SETTINGS.referralReferrerPoints);
  assert.equal(okPrePay.newCustomerBonusPoints, 0); // Discount applied before payment

  // Valid first purchase with next_purchase_reward mode (grants points once for next purchase)
  const okNextPurchase = evaluateReferralQualification({
    buyerUserId: 'u_new',
    buyerOrdersCountBefore: 0,
    eligibleSubtotalCop: 50000,
    referral: pendingRef,
    referrerMonthlyRewardedCount: 0,
    settings: {
      ...DEFAULT_PROGRAM_SETTINGS,
      referralNewCustomerBenefitMode: 'next_purchase_reward',
    },
  });
  assert.equal(okNextPurchase.qualified, true);
  assert.equal(okNextPurchase.referrerRewardPoints, DEFAULT_PROGRAM_SETTINGS.referralReferrerPoints);
  assert.equal(
    okNextPurchase.newCustomerBonusPoints,
    Math.floor(
      DEFAULT_PROGRAM_SETTINGS.referralNewCustomerDiscountCop /
        DEFAULT_PROGRAM_SETTINGS.copValuePerPoint
    )
  );

  // Rejects self-referral
  const selfRef = evaluateReferralQualification({
    buyerUserId: 'u_referrer',
    buyerOrdersCountBefore: 0,
    eligibleSubtotalCop: 80000,
    referral: { ...pendingRef, referredUserId: 'u_referrer' },
    referrerMonthlyRewardedCount: 0,
  });
  assert.equal(selfRef.qualified, false);

  // Rejects already rewarded
  const alreadyRewarded = evaluateReferralQualification({
    buyerUserId: 'u_new',
    buyerOrdersCountBefore: 0,
    eligibleSubtotalCop: 80000,
    referral: { ...pendingRef, status: 'rewarded' },
    referrerMonthlyRewardedCount: 0,
  });
  assert.equal(alreadyRewarded.qualified, false);

  // Rejects monthly cap reached
  const capReached = evaluateReferralQualification({
    buyerUserId: 'u_new',
    buyerOrdersCountBefore: 0,
    eligibleSubtotalCop: 80000,
    referral: pendingRef,
    referrerMonthlyRewardedCount: DEFAULT_PROGRAM_SETTINGS.referralMonthlyCap,
  });
  assert.equal(capReached.qualified, false);

  // Rejects second purchase (not a new buyer)
  const secondOrder = evaluateReferralQualification({
    buyerUserId: 'u_new',
    buyerOrdersCountBefore: 1,
    eligibleSubtotalCop: 80000,
    referral: pendingRef,
    referrerMonthlyRewardedCount: 0,
  });
  assert.equal(secondOrder.qualified, false);
});

// ============================================================================
// Scenario 8: Generación de código de canje y reserva temporal de puntos
// ============================================================================
test('8. Generación de código de canje reserva puntos y conserva suma available + reserved', () => {
  const code = generateRedemptionCode('A7B9C2');
  assert.match(code, /^CANJE-[A-Z0-9]{6,12}$/);

  const account: LoyaltyAccount = {
    ...makeFreshAccount('u1'),
    availablePoints: 120,
    reservedPoints: 0,
  };

  // Below minimum 50 points rejected
  const tooLow = computeRedemptionReservation({
    pointsRequested: 30,
    account,
  });
  assert.equal(tooLow.valid, false);

  // Above available points rejected (no negative balance)
  const tooHigh = computeRedemptionReservation({
    pointsRequested: 150,
    account,
  });
  assert.equal(tooHigh.valid, false);

  // Valid reservation of 100 points ($3.000 COP)
  const ok = computeRedemptionReservation({
    pointsRequested: 100,
    account,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.pointsToReserve, 100);
  assert.equal(ok.copValue, 3000);
  assert.equal(ok.newAvailablePoints, 20);
  assert.equal(ok.newReservedPoints, 100);
  assert.equal(
    ok.newAvailablePoints + ok.newReservedPoints,
    account.availablePoints + account.reservedPoints
  );

  const shareUrl = buildRedemptionShareWhatsappUrl({
    dulzaraWhatsapp: DEFAULT_PROGRAM_SETTINGS.whatsappNumber,
    displayName: 'Valentina',
    memberCode: 'DUL-VALE001',
    redemptionCode: code,
    pointsReserved: 100,
    copValue: 3000,
  });
  assert.ok(decodeURIComponent(shareUrl).includes(code));
});

// ============================================================================
// Scenario 9: Validación y confirmación de canje por parte del administrador
// ============================================================================
test('9. Validación administrativa confirma código vigente dentro del tope del 10%', () => {
  const account: LoyaltyAccount = {
    ...makeFreshAccount('u1'),
    availablePoints: 20,
    reservedPoints: 100,
    lifetimePointsRedeemed: 0,
  };
  const futureExpiry = Date.now() + 24 * 60 * 60 * 1000;

  // Fails if order subtotal is too small for 100 pts ($3.000 requires >= $30.000)
  const tooSmallOrder = computeRedemptionConfirmation({
    redemption: {
      status: 'reserved',
      pointsReserved: 100,
      copValue: 3000,
      expiresAt: futureExpiry,
    },
    account,
    orderSubtotalCop: 25000,
  });
  assert.equal(tooSmallOrder.valid, false);

  // Succeeds on $40.000 order (10% = $4.000 >= $3.000)
  const confirmed = computeRedemptionConfirmation({
    redemption: {
      status: 'reserved',
      pointsReserved: 100,
      copValue: 3000,
      expiresAt: futureExpiry,
    },
    account,
    orderSubtotalCop: 40000,
  });
  assert.equal(confirmed.valid, true);
  assert.equal(confirmed.pointsConfirmed, 100);
  assert.equal(confirmed.discountCop, 3000);
  assert.equal(confirmed.newReservedPoints, 0);
  assert.equal(confirmed.newLifetimePointsRedeemed, 100);
});

// ============================================================================
// Scenario 10: Prevención de canjes duplicados/reutilizados/vencidos y liberación
// ============================================================================
test('10. Impide reutilizar códigos confirmados o vencidos y libera reservas canceladas', () => {
  const account: LoyaltyAccount = {
    ...makeFreshAccount('u1'),
    availablePoints: 20,
    reservedPoints: 100,
  };

  // Already confirmed code cannot be reused
  const reused = computeRedemptionConfirmation({
    redemption: {
      status: 'confirmed',
      pointsReserved: 100,
      copValue: 3000,
      expiresAt: Date.now() + 100000,
    },
    account,
    orderSubtotalCop: 50000,
  });
  assert.equal(reused.valid, false);

  // Expired code cannot be confirmed
  const expired = computeRedemptionConfirmation({
    redemption: {
      status: 'reserved',
      pointsReserved: 100,
      copValue: 3000,
      expiresAt: Date.now() - 1000,
    },
    account,
    orderSubtotalCop: 50000,
  });
  assert.equal(expired.valid, false);

  // Releasing a cancelled/expired reservation returns points cleanly
  const released = computeRedemptionRelease({
    redemption: {
      status: 'reserved',
      pointsReserved: 100,
    },
    account,
  });
  assert.equal(released.valid, true);
  assert.equal(released.pointsReturned, 100);
  assert.equal(released.newAvailablePoints, 120);
  assert.equal(released.newReservedPoints, 0);

  // Cannot release twice
  const doubleRelease = computeRedemptionRelease({
    redemption: {
      status: 'released',
      pointsReserved: 100,
    },
    account: { ...account, availablePoints: 120, reservedPoints: 0 },
  });
  assert.equal(doubleRelease.valid, false);
});

// ============================================================================
// Scenario 11: Cancelación y devolución de compras sin borrar historial
// ============================================================================
test('11. Cancelación y devolución revierten puntos, gasto y nivel sin saldos negativos', () => {
  const account: LoyaltyAccount = {
    ...makeFreshAccount('u1'),
    availablePoints: 200,
    qualifyingSpend12mCop: 220000,
    totalSpendCop: 220000,
    ordersCount: 2,
    averageTicketCop: 110000,
    tierId: 'glow',
  };

  const reversal = computeOrderReversalPlan({
    order: {
      eligibleSubtotalCop: 120000,
      pointsCalculated: 120,
      paymentStatus: 'paid',
    },
    account,
  });
  assert.equal(reversal.valid, true);
  assert.equal(reversal.pointsToDeduct, 120);
  assert.equal(reversal.newAvailablePoints, 80);
  assert.equal(reversal.newOrdersCount, 1);
  assert.equal(reversal.newTotalSpendCop, 100000);
  assert.equal(reversal.newTierId, 'sweet');

  // Cannot reverse an already refunded order twice
  const doubleReversal = computeOrderReversalPlan({
    order: {
      eligibleSubtotalCop: 120000,
      pointsCalculated: 120,
      paymentStatus: 'refunded',
    },
    account,
  });
  assert.equal(doubleReversal.valid, false);
});

// ============================================================================
// Scenario 12: Cambio de nivel, indicadores comerciales y CRM sin inventar gustos
// ============================================================================
test('12. Cambio de nivel Sweet -> Glow -> VIP, segmentación CRM y mensajes reales', () => {
  const now = Date.now();
  const seventyDaysAgo = now - 70 * 24 * 60 * 60 * 1000;

  assert.equal(computeMemberSegment({ ordersCount: 0, nowMs: now }), 'nueva');
  assert.equal(computeMemberSegment({ ordersCount: 1, lastOrderAt: now, nowMs: now }), 'nueva');
  assert.equal(computeMemberSegment({ ordersCount: 2, lastOrderAt: now, nowMs: now }), 'recurrente');
  assert.equal(computeMemberSegment({ ordersCount: 4, lastOrderAt: now, nowMs: now }), 'frecuente');
  assert.equal(
    computeMemberSegment({ ordersCount: 3, lastOrderAt: seventyDaysAgo, nowMs: now }),
    'inactiva'
  );

  // Reach VIP tier ($500.000+)
  const vipPlan = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-VIP1',
    eligibleSubtotalCop: 320000,
    buyerUserId: 'u1',
    buyerAccount: {
      ...makeFreshAccount('u1'),
      qualifyingSpend12mCop: 200000,
      totalSpendCop: 200000,
      ordersCount: 3,
      tierId: 'glow',
    },
    pendingReferral: null,
  });
  assert.equal(vipPlan.nextTierId, 'vip');
  assert.equal(vipPlan.tierUpgraded, true);
  assert.equal(vipPlan.newSegment, 'frecuente');

  // CRM commercial flags + WhatsApp message uses only real balance & voluntary preferences
  const vipAcc: LoyaltyAccount = {
    ...makeFreshAccount('u1'),
    availablePoints: 120,
    ordersCount: 4,
    lastOrderAt: now,
    tierId: 'vip',
    referralsCompletedCount: 2,
  };
  const flags = evaluateMemberCommercialFlags(vipAcc);
  assert.equal(flags.hasRedeemablePoints, true);
  assert.equal(flags.isReferrer, true);

  const msgNoPrefs = buildRepurchaseWhatsappMessage({
    profile: { displayName: 'Laura', preferences: [] },
    account: vipAcc,
  });
  assert.ok(msgNoPrefs.includes('120 puntos'));
  assert.ok(!msgNoPrefs.includes('novedades hermosas'));
});

// ============================================================================
// Scenario 13: Protección contra modificaciones no autorizadas e independencia Store
// ============================================================================
test('13. Reglas Firestore y servidor bloquean autocreditación y eliminan acoplamiento con Store', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const serverCode = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  // Members can NEVER create or modify /orders
  assert.ok(rules.includes('match /orders/{orderId}'));
  assert.ok(rules.includes('&& isValidOrderRecord(incoming())\n        && isAdmin()'));
  assert.ok(!rules.includes("'store_webhook'"));

  // Members can NEVER inflate availablePoints + reservedPoints
  assert.ok(
    rules.includes(
      "incoming().diff(existing()).affectedKeys().hasOnly(['availablePoints', 'reservedPoints', 'updatedAt'])"
    )
  );
  assert.ok(
    rules.includes(
      'incoming().availablePoints + incoming().reservedPoints == existing().availablePoints + existing().reservedPoints'
    )
  );

  // Members can NEVER confirm a redemption code (only admin can confirm; owner can only release)
  assert.ok(rules.includes("existing().status == 'reserved'"));
  assert.ok(rules.includes("incoming().status == 'released'"));

  // Members can NEVER create purchase_earn or referral_reward transactions
  assert.ok(rules.includes("incoming().type == 'redemption_reserve'"));
  assert.ok(rules.includes("incoming().type == 'redemption_release'"));

  // Server has NO obsolete Dulzara Store order-sync webhook
  assert.ok(!serverCode.includes('dulzara-store/order-sync'));
  assert.ok(serverCode.includes('/api/operations/validate-credit'));
});
