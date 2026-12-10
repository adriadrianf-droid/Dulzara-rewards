import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BestieConnectionRecord,
  BestieProfileRecord,
  BestieRequestRecord,
  LoyaltyAccount,
  OrderRecord,
  ProgramSettings,
  ReferralRecord,
} from '../types/loyalty';
import { DEFAULT_PROGRAM_SETTINGS } from './loyaltyRules';
import {
  buildBestieConnectInviteUrl,
  buildBestieConnectionId,
  buildBestieRequestId,
  buildDefaultBestieProfile,
  buildShareStoreWithBestieUrl,
  computeBestieOrderReversal,
  computeBestieRecurringReward,
  detectSuspiciousBestiePatterns,
  evaluateBestieCooldown,
  formatPublicBestieName,
  getColombiaMonthKey,
  normalizeBestieLookupCode,
  simulateBestiesEconomicCost,
  validateBestieRequestAcceptance,
  validateBestieRequestCreation,
} from './bestiesEngine';
import {
  computeOrderReversalPlan,
  computePurchaseCreditPlan,
  normalizeInvoiceKey,
} from './operationsEngine';

function makeAccount(overrides: Partial<LoyaltyAccount> = {}): LoyaltyAccount {
  return {
    userId: 'uid-sofia',
    availablePoints: 0,
    pendingPoints: 0,
    reservedPoints: 0,
    lifetimePointsEarned: 0,
    lifetimePointsRedeemed: 0,
    qualifyingSpend12mCop: 0,
    totalSpendCop: 0,
    ordersCount: 0,
    averageTicketCop: 0,
    crmSegment: 'nueva',
    tierId: 'sweet',
    referralsCompletedCount: 0,
    referralCode: 'BESTIE-SOF123',
    ...overrides,
  };
}

function makeBestieProfile(
  overrides: Partial<BestieProfileRecord> = {}
): BestieProfileRecord {
  return {
    userId: 'uid-sofia',
    personalCode: 'DUL-SOF111',
    publicName: 'Sofía M.',
    initials: 'SM',
    activeConnectionId: '',
    activeBestieUserId: '',
    activeBestieName: '',
    activeBestieInitials: '',
    lifetimeBestiePointsEarned: 0,
    currentMonthKey: '2026-06',
    currentMonthBestiePointsEarned: 0,
    unlinksCount: 0,
    ...overrides,
  };
}

function makeActiveConnection(
  connectedAtIso = '2026-06-01T15:00:00.000Z'
): BestieConnectionRecord {
  return {
    id: buildBestieConnectionId('uid-sofia', 'uid-valentina', 1780326000000),
    memberIds: ['uid-sofia', 'uid-valentina'],
    memberAId: 'uid-sofia',
    memberAName: 'Sofía M.',
    memberAInitials: 'SM',
    memberBId: 'uid-valentina',
    memberBName: 'Valentina R.',
    memberBInitials: 'VR',
    status: 'active',
    connectedAt: connectedAtIso,
    totalPointsEarnedByA: 0,
    totalPointsEarnedByB: 0,
    totalOrdersLinked: 0,
  };
}

const BASE_SETTINGS: ProgramSettings = {
  ...DEFAULT_PROGRAM_SETTINGS,
  welcomeBonusPoints: 0,
};

// 1. Vinculación entre dos cuentas antiguas existentes
test('Escenario 1: Cuentas antiguas existentes se inicializan y vinculan sin re-registro ni pérdida de datos', () => {
  const legacySofia = buildDefaultBestieProfile(
    {
      uid: 'uid-legacy-sofia',
      memberCode: 'DUL-OLD101',
      displayName: 'Sofía Martínez',
    },
    Date.parse('2026-06-05T15:00:00Z')
  );
  const legacyValentina = buildDefaultBestieProfile(
    {
      uid: 'uid-legacy-val',
      memberCode: 'DUL-OLD202',
      displayName: 'Valentina Ríos',
    },
    Date.parse('2026-06-05T15:00:00Z')
  );

  assert.equal(legacySofia.personalCode, 'DUL-OLD101');
  assert.equal(legacySofia.publicName, 'Sofía M.');
  assert.equal(legacySofia.initials, 'SM');
  assert.equal(legacySofia.activeConnectionId, '');

  const creation = validateBestieRequestCreation({
    fromUid: legacySofia.userId,
    toUid: legacyValentina.userId,
    fromBestieProfile: legacySofia,
    toBestieProfile: legacyValentina,
    existingPendingRequests: [],
    settings: BASE_SETTINGS,
  });
  assert.equal(creation.valid, true);

  const acceptance = validateBestieRequestAcceptance({
    actorUid: legacyValentina.userId,
    request: {
      fromUserId: legacySofia.userId,
      toUserId: legacyValentina.userId,
      status: 'pending',
    },
    fromBestieProfile: legacySofia,
    toBestieProfile: legacyValentina,
    settings: BASE_SETTINGS,
  });
  assert.equal(acceptance.valid, true);
});

// 2. Vinculación entre dos cuentas sin código de referido previo
test('Escenario 2: Dos cuentas sin código de referido al registrarse pueden vincularse como Besties', () => {
  const accA = makeAccount({ userId: 'uid-a', referralCode: '', ordersCount: 2 });
  const accB = makeAccount({ userId: 'uid-b', referralCode: '', ordersCount: 1 });
  const profA = makeBestieProfile({ userId: 'uid-a', personalCode: 'DUL-AAA111' });
  const profB = makeBestieProfile({ userId: 'uid-b', personalCode: 'DUL-BBB222' });

  const validation = validateBestieRequestCreation({
    fromUid: accA.userId,
    toUid: accB.userId,
    fromBestieProfile: profA,
    toBestieProfile: profB,
    existingPendingRequests: [],
    settings: BASE_SETTINGS,
  });
  assert.equal(validation.valid, true);
  assert.equal(normalizeBestieLookupCode('  dul-bbb222 '), 'DUL-BBB222');
});

// 3. Envío, aceptación, rechazo de solicitud y bloqueo de duplicadas
test('Escenario 3: Solicitud Bestie bloquea duplicados, rechaza aceptación por remitente y rechaza solicitudes no pendientes', () => {
  const profA = makeBestieProfile({ userId: 'uid-a' });
  const profB = makeBestieProfile({ userId: 'uid-b', personalCode: 'DUL-BBB222' });

  const duplicateCheck = validateBestieRequestCreation({
    fromUid: 'uid-a',
    toUid: 'uid-b',
    fromBestieProfile: profA,
    toBestieProfile: profB,
    existingPendingRequests: [
      { fromUserId: 'uid-b', toUserId: 'uid-a', status: 'pending' },
    ],
  });
  assert.equal(duplicateCheck.valid, false);
  assert.match(duplicateCheck.error || '', /solicitud pendiente/i);

  const wrongActorAccept = validateBestieRequestAcceptance({
    actorUid: 'uid-a',
    request: { fromUserId: 'uid-a', toUserId: 'uid-b', status: 'pending' },
    fromBestieProfile: profA,
    toBestieProfile: profB,
  });
  assert.equal(wrongActorAccept.valid, false);

  const alreadyRejectedAccept = validateBestieRequestAcceptance({
    actorUid: 'uid-b',
    request: { fromUserId: 'uid-a', toUserId: 'uid-b', status: 'rejected' },
    fromBestieProfile: profA,
    toBestieProfile: profB,
  });
  assert.equal(alreadyRejectedAccept.valid, false);
  assert.equal(buildBestieRequestId('uid-a', 'uid-b'), 'breq_uid-a_uid-b');
});

// 4. Bloqueo de autorreferido / autovinculación
test('Escenario 4: Bloquea estrictamente la autovinculación Bestie', () => {
  const profA = makeBestieProfile({ userId: 'uid-sofia' });
  const selfSend = validateBestieRequestCreation({
    fromUid: 'uid-sofia',
    toUid: 'uid-sofia',
    fromBestieProfile: profA,
    toBestieProfile: profA,
    existingPendingRequests: [],
  });
  assert.equal(selfSend.valid, false);
  assert.match(selfSend.error || '', /contigo misma/i);

  const selfAccept = validateBestieRequestAcceptance({
    actorUid: 'uid-sofia',
    request: { fromUserId: 'uid-sofia', toUserId: 'uid-sofia', status: 'pending' },
    fromBestieProfile: profA,
    toBestieProfile: profA,
  });
  assert.equal(selfAccept.valid, false);
});

// 5. Bloqueo de vinculaciones simultáneas múltiples cuando se configura límite = 1
test('Escenario 5: Bloquea tener más de 1 Bestie activa simultáneamente cuando bestiesMaxActiveConnections es 1', () => {
  const singleBestieSettings: ProgramSettings = {
    ...BASE_SETTINGS,
    bestiesMaxActiveConnections: 1,
  };
  const connectedSofia = makeBestieProfile({
    userId: 'uid-sofia',
    activeConnectionId: 'conn_existing',
    activeBestieUserId: 'uid-valentina',
    activeConnectionsCount: 1,
  });
  const freeCamila = makeBestieProfile({
    userId: 'uid-camila',
    personalCode: 'DUL-CAM333',
    activeConnectionsCount: 0,
  });

  const senderAlreadyConnected = validateBestieRequestCreation({
    fromUid: 'uid-sofia',
    toUid: 'uid-camila',
    fromBestieProfile: connectedSofia,
    toBestieProfile: freeCamila,
    existingPendingRequests: [],
    settings: singleBestieSettings,
  });
  assert.equal(senderAlreadyConnected.valid, false);
  assert.match(senderAlreadyConnected.error || '', /1 Bestie/i);

  const targetAlreadyConnected = validateBestieRequestCreation({
    fromUid: 'uid-camila',
    toUid: 'uid-sofia',
    fromBestieProfile: freeCamila,
    toBestieProfile: connectedSofia,
    existingPendingRequests: [],
    settings: singleBestieSettings,
  });
  assert.equal(targetAlreadyConnected.valid, false);
  assert.match(targetAlreadyConnected.error || '', /1 Bestie/i);
});

// 6 y 7. Acreditación administrativa automática + cálculo exacto $80.000 COP -> 80 ordinarios y 40 Bestie
test('Escenarios 6 y 7: Compra de $80.000 COP de Sofía acredita automáticamente 80 ordinarios y 40 Bestie a Valentina', () => {
  const conn = makeActiveConnection('2026-06-01T15:00:00.000Z');
  const sofiaAccount = makeAccount({ userId: 'uid-sofia', ordersCount: 1 });
  const sofiaBestie = makeBestieProfile({
    userId: 'uid-sofia',
    activeConnectionId: conn.id,
    activeBestieUserId: 'uid-valentina',
    activeBestieName: 'Valentina R.',
  });
  const valentinaBestie = makeBestieProfile({
    userId: 'uid-valentina',
    personalCode: 'DUL-VAL222',
    publicName: 'Valentina R.',
    activeConnectionId: conn.id,
    activeBestieUserId: 'uid-sofia',
    activeBestieName: 'Sofía M.',
    currentMonthKey: '2026-06',
    currentMonthBestiePointsEarned: 0,
  });

  const plan = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-8001',
    eligibleSubtotalCop: 80000,
    buyerUserId: 'uid-sofia',
    buyerAccount: sofiaAccount,
    pendingReferral: null,
    buyerBestieProfile: sofiaBestie,
    recipientBestieProfile: valentinaBestie,
    activeBestieConnection: conn,
    settings: BASE_SETTINGS,
    orderDateMs: Date.parse('2026-06-10T16:00:00.000Z'),
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.ordinaryPoints, 80);
  assert.equal(plan.ordinaryCopValue, 2400);
  assert.equal(plan.bestieReward.eligible, true);
  assert.equal(plan.bestieReward.recipientUserId, 'uid-valentina');
  assert.equal(plan.bestieReward.awardedBestiePoints, 40);
  assert.equal(plan.bestieReward.awardedBestieCopValue, 1200);
  assert.equal(plan.bestieReward.awardedBestieCopValue / 80000, 0.015);
});

// 8. Exactitud del cálculo recíproco ($50.000 COP -> 50 ordinarios y 25 Bestie) + redondeo hacia abajo
test('Escenario 8: Compra recíproca de $50.000 COP de Valentina acredita 50 ordinarios y 25 Bestie a Sofía (sin multinivel)', () => {
  const conn = makeActiveConnection('2026-06-01T15:00:00.000Z');
  const valentinaAccount = makeAccount({ userId: 'uid-valentina', ordersCount: 2 });
  const valentinaBestie = makeBestieProfile({
    userId: 'uid-valentina',
    activeConnectionId: conn.id,
    activeBestieUserId: 'uid-sofia',
    activeBestieName: 'Sofía M.',
  });
  const sofiaBestie = makeBestieProfile({
    userId: 'uid-sofia',
    activeConnectionId: conn.id,
    activeBestieUserId: 'uid-valentina',
    activeBestieName: 'Valentina R.',
    currentMonthKey: '2026-06',
    currentMonthBestiePointsEarned: 0,
  });

  const plan = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-5002',
    eligibleSubtotalCop: 50000,
    buyerUserId: 'uid-valentina',
    buyerAccount: valentinaAccount,
    pendingReferral: null,
    buyerBestieProfile: valentinaBestie,
    recipientBestieProfile: sofiaBestie,
    activeBestieConnection: conn,
    settings: BASE_SETTINGS,
    orderDateMs: Date.parse('2026-06-12T16:00:00.000Z'),
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.ordinaryPoints, 50);
  assert.equal(plan.bestieReward.eligible, true);
  assert.equal(plan.bestieReward.recipientUserId, 'uid-sofia');
  assert.equal(plan.bestieReward.awardedBestiePoints, 25);
  assert.equal(plan.bestieReward.awardedBestieCopValue, 750);

  // Redondeo hacia abajo con importe impar ($51.999 -> 25 puntos Bestie, no 26)
  const floorCheck = computeBestieRecurringReward({
    buyerUserId: 'uid-valentina',
    eligibleSubtotalCop: 51999,
    orderDateMs: Date.parse('2026-06-12T16:00:00.000Z'),
    initialReferralQualifiedOnOrder: false,
    buyerBestieProfile: valentinaBestie,
    recipientBestieProfile: sofiaBestie,
    activeConnection: conn,
    settings: BASE_SETTINGS,
  });
  assert.equal(floorCheck.awardedBestiePoints, 25);
});

// 9. Límite mensual configurable de 150 puntos en zona horaria Colombia (America/Bogota)
test('Escenario 9: Respeta el tope mensual configurable de 150 puntos Bestie en zona horaria Colombia y reinicia al mes siguiente', () => {
  const cappedSettings: ProgramSettings = {
    ...BASE_SETTINGS,
    bestiesMonthlyPointsCap: 150,
    bestiesMonthlyPointsCapPerMember: 150,
  };
  // 2026-07-01 03:30 UTC es todavía 2026-06-30 22:30 en Colombia (UTC-5)
  assert.equal(getColombiaMonthKey(Date.parse('2026-07-01T03:30:00.000Z')), '2026-06');
  // 2026-07-01 05:30 UTC ya es 2026-07-01 00:30 en Colombia
  assert.equal(getColombiaMonthKey(Date.parse('2026-07-01T05:30:00.000Z')), '2026-07');

  const conn = makeActiveConnection('2026-06-01T15:00:00.000Z');
  const buyerProfile = makeBestieProfile({
    userId: 'uid-sofia',
    activeConnectionId: conn.id,
    activeBestieUserId: 'uid-valentina',
  });
  const nearCapRecipient = makeBestieProfile({
    userId: 'uid-valentina',
    currentMonthKey: '2026-06',
    currentMonthBestiePointsEarned: 130,
  });

  // Compra de $80.000 generaría 40, pero solo caben 20 para llegar a 150
  const partialCap = computeBestieRecurringReward({
    buyerUserId: 'uid-sofia',
    eligibleSubtotalCop: 80000,
    orderDateMs: Date.parse('2026-07-01T03:30:00.000Z'), // Aún junio en Colombia
    initialReferralQualifiedOnOrder: false,
    buyerBestieProfile: buyerProfile,
    recipientBestieProfile: nearCapRecipient,
    activeConnection: conn,
    settings: cappedSettings,
  });
  assert.equal(partialCap.eligible, true);
  assert.equal(partialCap.monthKey, '2026-06');
  assert.equal(partialCap.rawBestiePoints, 40);
  assert.equal(partialCap.awardedBestiePoints, 20);
  assert.equal(partialCap.cappedPartially, true);
  assert.equal(partialCap.capReachedNow, true);
  assert.equal(partialCap.recipientMonthlyEarnedAfter, 150);

  // Alcanzado 150 en junio -> 0 puntos adicionales
  const fullCap = computeBestieRecurringReward({
    buyerUserId: 'uid-sofia',
    eligibleSubtotalCop: 80000,
    orderDateMs: Date.parse('2026-07-01T04:00:00.000Z'),
    initialReferralQualifiedOnOrder: false,
    buyerBestieProfile: buyerProfile,
    recipientBestieProfile: {
      ...nearCapRecipient,
      currentMonthBestiePointsEarned: 150,
    },
    activeConnection: conn,
    settings: cappedSettings,
  });
  assert.equal(fullCap.eligible, false);
  assert.equal(fullCap.awardedBestiePoints, 0);

  // El 1 de julio hora Colombia se reinicia el contador mensual
  const nextMonthReset = computeBestieRecurringReward({
    buyerUserId: 'uid-sofia',
    eligibleSubtotalCop: 80000,
    orderDateMs: Date.parse('2026-07-01T05:30:00.000Z'),
    initialReferralQualifiedOnOrder: false,
    buyerBestieProfile: buyerProfile,
    recipientBestieProfile: {
      ...nearCapRecipient,
      currentMonthBestiePointsEarned: 150,
    },
    activeConnection: conn,
    settings: cappedSettings,
  });
  assert.equal(nextMonthReset.eligible, true);
  assert.equal(nextMonthReset.monthKey, '2026-07');
  assert.equal(nextMonthReset.awardedBestiePoints, 40);
});

// 10. Prevención de facturas duplicadas
test('Escenario 10: Normalización de factura previene registros duplicados con distintos formatos', () => {
  const k1 = normalizeInvoiceKey('FAC-1045');
  const k2 = normalizeInvoiceKey('  fac 1045 ');
  const k3 = normalizeInvoiceKey('fac1045');
  assert.equal(k1.valid, true);
  assert.equal(k1.docId, 'inv_FAC1045');
  assert.equal(k2.docId, k1.docId);
  assert.equal(k3.docId, k1.docId);
});

// 11. Cancelación total y devolución parcial sin saldos negativos
test('Escenario 11: Cancelación total y devolución parcial revierten puntos ordinarios y Bestie sin generar saldos negativos', () => {
  const order: Pick<
    OrderRecord,
    | 'eligibleSubtotalCop'
    | 'pointsCalculated'
    | 'paymentStatus'
    | 'bestieRecipientUserId'
    | 'bestiePointsCalculated'
    | 'bestieMonthKey'
  > = {
    eligibleSubtotalCop: 80000,
    pointsCalculated: 80,
    paymentStatus: 'paid',
    bestieRecipientUserId: 'uid-valentina',
    bestiePointsCalculated: 40,
    bestieMonthKey: '2026-06',
  };

  // Devolución parcial del 50% ($40.000 COP) -> revierte 40 ordinarios y 20 Bestie
  const partialPlan = computeOrderReversalPlan({
    order,
    partialRefundCop: 40000,
    account: makeAccount({
      userId: 'uid-sofia',
      availablePoints: 80,
      qualifyingSpend12mCop: 80000,
      totalSpendCop: 80000,
      ordersCount: 1,
    }),
    bestieAccount: makeAccount({
      userId: 'uid-valentina',
      availablePoints: 40,
    }),
    bestieProfile: makeBestieProfile({
      userId: 'uid-valentina',
      currentMonthKey: '2026-06',
      currentMonthBestiePointsEarned: 40,
      lifetimeBestiePointsEarned: 40,
    }),
    settings: BASE_SETTINGS,
  });

  assert.equal(partialPlan.valid, true);
  assert.equal(partialPlan.isPartialReturn, true);
  assert.equal(partialPlan.pointsToDeduct, 40);
  assert.equal(partialPlan.newAvailablePoints, 40);
  assert.equal(partialPlan.bestieReversal.hasBestieReversal, true);
  assert.equal(partialPlan.bestieReversal.bestiePointsToDeduct, 20);
  assert.equal(partialPlan.bestieReversal.newBestieAvailablePoints, 20);
  assert.equal(partialPlan.bestieReversal.newBestieMonthEarned, 20);

  // Cancelación total cuando la Bestie ya gastó parte de sus puntos (solo tiene 10 disponibles) -> nunca negativo
  const noNegativeBestie = computeBestieOrderReversal({
    order,
    refundedSubtotalCop: 80000,
    bestieAccount: makeAccount({
      userId: 'uid-valentina',
      availablePoints: 10,
    }),
    bestieProfile: makeBestieProfile({
      userId: 'uid-valentina',
      currentMonthKey: '2026-06',
      currentMonthBestiePointsEarned: 40,
      lifetimeBestiePointsEarned: 40,
    }),
  });
  assert.equal(noNegativeBestie.bestiePointsToDeduct, 10);
  assert.equal(noNegativeBestie.bestieShortfallPoints, 30);
  assert.equal(noNegativeBestie.newBestieAvailablePoints, 0);
});

// 12. Desvinculación y periodo de espera de 30 días
test('Escenario 12: Desvinculación impone espera de 30 días y habilita reconexión después del plazo', () => {
  const unlinkTime = Date.parse('2026-06-01T12:00:00.000Z');
  const cooldownUntil = unlinkTime + 30 * 24 * 60 * 60 * 1000;
  const profAfterUnlink = makeBestieProfile({
    userId: 'uid-sofia',
    cooldownUntil,
  });
  const profOther = makeBestieProfile({ userId: 'uid-camila', personalCode: 'DUL-CAM333' });

  // Día 15: bloqueado
  const day15 = unlinkTime + 15 * 24 * 60 * 60 * 1000;
  const cd15 = evaluateBestieCooldown(profAfterUnlink, day15);
  assert.equal(cd15.inCooldown, true);
  assert.equal(cd15.remainingDays, 15);

  const blocked = validateBestieRequestCreation({
    fromUid: 'uid-sofia',
    toUid: 'uid-camila',
    fromBestieProfile: profAfterUnlink,
    toBestieProfile: profOther,
    existingPendingRequests: [],
    nowMs: day15,
  });
  assert.equal(blocked.valid, false);
  assert.match(blocked.error || '', /15 días/i);

  // Día 31: habilitado nuevamente
  const day31 = unlinkTime + 31 * 24 * 60 * 60 * 1000;
  const cd31 = evaluateBestieCooldown(profAfterUnlink, day31);
  assert.equal(cd31.inCooldown, false);

  const allowed = validateBestieRequestCreation({
    fromUid: 'uid-sofia',
    toUid: 'uid-camila',
    fromBestieProfile: profAfterUnlink,
    toBestieProfile: profOther,
    existingPendingRequests: [],
    nowMs: day31,
  });
  assert.equal(allowed.valid, true);
});

// 13. Protección de privacidad
test('Escenario 13: Nombres públicos y enlaces Bestie protegen PII (sin correo, teléfono, productos ni montos)', () => {
  const pubName = formatPublicBestieName('Sofía Martínez Gómez');
  assert.equal(pubName, 'Sofía M.');

  const inviteUrl = buildBestieConnectInviteUrl({
    personalCode: 'DUL-SOF111',
    appOrigin: 'https://rewards.dulzara.com',
    displayName: 'Sofía Martínez',
  });
  assert.match(inviteUrl, /DUL-SOF111/);
  assert.match(inviteUrl, /bestie%3DDUL-SOF111/);
  assert.doesNotMatch(inviteUrl, /@|\+57|300/);

  const storeShareUrl = buildShareStoreWithBestieUrl('https://dulzara.com');
  assert.match(storeShareUrl, /dulzara\.com/i);
});

// 14. Compatibilidad con historial de referidos, no acumulación con bono inicial y exclusión pre-vinculación
test('Escenario 14: No acumula bono inicial de referido + Besties recurrente en la misma compra y excluye compras anteriores a la vinculación', () => {
  const conn = makeActiveConnection('2026-06-10T15:00:00.000Z');
  const pendingRef: Pick<
    ReferralRecord,
    'referrerUserId' | 'referredUserId' | 'status' | 'newCustomerBenefitGranted'
  > = {
    referrerUserId: 'uid-valentina',
    referredUserId: 'uid-sofia',
    status: 'pending_first_order',
    newCustomerBenefitGranted: false,
  };

  // Primera compra con referido pendiente: califica bono inicial (100 pts) y NO duplica con Besties recurrente
  const firstOrderPlan = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-9001',
    eligibleSubtotalCop: 80000,
    buyerUserId: 'uid-sofia',
    buyerAccount: makeAccount({ userId: 'uid-sofia', ordersCount: 0 }),
    pendingReferral: pendingRef,
    buyerBestieProfile: makeBestieProfile({
      userId: 'uid-sofia',
      activeConnectionId: conn.id,
      activeBestieUserId: 'uid-valentina',
    }),
    recipientBestieProfile: makeBestieProfile({
      userId: 'uid-valentina',
      activeConnectionId: conn.id,
      activeBestieUserId: 'uid-sofia',
    }),
    activeBestieConnection: conn,
    settings: BASE_SETTINGS,
    orderDateMs: Date.parse('2026-06-11T15:00:00.000Z'),
  });
  assert.equal(firstOrderPlan.referralDecision.qualified, true);
  assert.equal(firstOrderPlan.referralDecision.referrerRewardPoints, 100);
  assert.equal(firstOrderPlan.bestieReward.eligible, false);
  assert.equal(firstOrderPlan.bestieReward.awardedBestiePoints, 0);
  assert.match(firstOrderPlan.bestieReward.reason || '', /bono inicial de referido/i);

  // Compra con fecha anterior a la vinculación -> excluida de Besties
  const preConnectionReward = computeBestieRecurringReward({
    buyerUserId: 'uid-sofia',
    eligibleSubtotalCop: 80000,
    orderDateMs: Date.parse('2026-06-05T15:00:00.000Z'),
    initialReferralQualifiedOnOrder: false,
    buyerBestieProfile: makeBestieProfile({ userId: 'uid-sofia' }),
    recipientBestieProfile: makeBestieProfile({ userId: 'uid-valentina' }),
    activeConnection: conn,
    settings: BASE_SETTINGS,
  });
  assert.equal(preConnectionReward.eligible, false);
  assert.match(preConnectionReward.reason || '', /anterior a la fecha de vinculación/i);
});

// 15. Simulador económico, señales suaves antifraude y verificación estructural de firestore.rules
test('Escenario 15: Simulador económico, señales antifraude suaves y reglas Firestore endurecidas para Besties 2.0', () => {
  const sim = simulateBestiesEconomicCost(
    {
      ...BASE_SETTINGS,
      bestiesMonthlyPointsCap: 150,
      bestiesMonthlyPointsCapPerMember: 150,
      bestiesMonthlyBudgetCop: 300000,
    },
    80000
  );
  assert.equal(sim.ordinaryRatePercent, 3);
  assert.equal(sim.bestieRatePercent, 1.5);
  assert.equal(sim.combinedMaxRatePercent, 4.5);
  assert.equal(sim.sampleOrdinaryPoints, 80);
  assert.equal(sim.sampleBestiePoints, 40);
  assert.equal(sim.sampleBestieCostCop, 1200);
  assert.equal(sim.maxMonthlyLiabilityPerMemberCop, 4500);
  assert.equal(sim.estimatedMonthlyBudgetCoverageMembers, 66);

  const signals = detectSuspiciousBestiePatterns({
    profiles: [
      makeBestieProfile({ userId: 'uid-x', publicName: 'Laura P.', unlinksCount: 2 }),
    ],
    connections: [],
    requests: [
      { id: 'r1', fromUserId: 'uid-y', fromName: 'Ana M.', fromInitials: 'AM', fromCode: 'DUL-1', toUserId: 'u1', toName: 'B', toInitials: 'B', toCode: 'DUL-2', status: 'rejected' },
      { id: 'r2', fromUserId: 'uid-y', fromName: 'Ana M.', fromInitials: 'AM', fromCode: 'DUL-1', toUserId: 'u2', toName: 'C', toInitials: 'C', toCode: 'DUL-3', status: 'rejected' },
      { id: 'r3', fromUserId: 'uid-y', fromName: 'Ana M.', fromInitials: 'AM', fromCode: 'DUL-1', toUserId: 'u3', toName: 'D', toInitials: 'D', toCode: 'DUL-4', status: 'rejected' },
    ] as BestieRequestRecord[],
  });
  assert.equal(signals.length, 2);
  assert.equal(signals[0].code, 'frequent_unlinks');
  assert.equal(signals[1].code, 'repeated_rejected_requests');

  // Verificar que firestore.rules incluye protección para las 4 colecciones Besties 2.0
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesText = fs.readFileSync(rulesPath, 'utf8');
  assert.match(rulesText, /match \/bestieDirectory\/\{codeId\}/);
  assert.match(rulesText, /match \/bestieProfiles\/\{userId\}/);
  assert.match(rulesText, /match \/bestieRequests\/\{requestId\}/);
  assert.match(rulesText, /match \/bestieConnections\/\{connectionId\}/);
  assert.match(rulesText, /cooldownUntil <= request\.time/);
});
