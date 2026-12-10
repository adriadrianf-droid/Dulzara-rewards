import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BestieConnectionRecord,
  BestieProfileRecord,
  LoyaltyAccount,
  OrderRecord,
  ProgramSettings,
} from '../types/loyalty';
import {
  buildProgramSettingsWritePayload,
  DEFAULT_PROGRAM_SETTINGS,
  normalizeProgramSettings,
} from './loyaltyRules';
import {
  computeMultiBestieRecurringRewards,
  computeMultiBestieOrderReversal,
  getColombiaMonthKey,
  simulateMultiBestiesEconomicCost,
  validateBestieRequestCreation,
  validateBestieRequestAcceptance,
} from './bestiesEngine';
import {
  computeOrderReversalPlan,
  computePurchaseCreditPlan,
  computeSettingsDiff,
} from './operationsEngine';
import {
  buildDynamicBestieExample,
  buildDynamicFaqItems,
  buildDynamicTermsSections,
  getBestiesRateSummary,
  getEarnRateSummary,
} from './dynamicProgramCopy';
import {
  hasAdminCapability,
  validateProgramSettingsPayload,
} from './securityGuard';

function makeAccount(overrides: Partial<LoyaltyAccount> = {}): LoyaltyAccount {
  return {
    userId: 'buyer_1',
    availablePoints: 100,
    pendingPoints: 0,
    reservedPoints: 0,
    lifetimePointsEarned: 100,
    lifetimePointsRedeemed: 0,
    qualifyingSpend12mCop: 100000,
    totalSpendCop: 100000,
    ordersCount: 1,
    averageTicketCop: 100000,
    crmSegment: 'nueva',
    tierId: 'sweet',
    referralsCompletedCount: 0,
    ...overrides,
  };
}

function makeBestieProfile(
  uid: string,
  overrides: Partial<BestieProfileRecord> = {}
): BestieProfileRecord {
  return {
    userId: uid,
    personalCode: `DUL-${uid.toUpperCase()}`,
    publicName: `Amiga ${uid}`,
    initials: 'AB',
    activeConnectionId: '',
    activeBestieUserId: '',
    activeBestieName: '',
    activeBestieInitials: '',
    activeConnectionsCount: 1,
    lifetimeBestiePointsEarned: 0,
    currentMonthKey: getColombiaMonthKey(Date.UTC(2026, 6, 15, 16, 0, 0)),
    currentMonthBestiePointsEarned: 0,
    unlinksCount: 0,
    ...overrides,
  };
}

function makeConnection(
  buyerUid: string,
  friendUid: string,
  index: number,
  connectedAtMs = Date.UTC(2026, 5, 1, 12, 0, 0) + index * 1000
): BestieConnectionRecord {
  return {
    id: `conn_${buyerUid}_${friendUid}`,
    memberIds: [buyerUid, friendUid],
    memberAId: buyerUid,
    memberAName: 'Sofía M.',
    memberAInitials: 'SM',
    memberBId: friendUid,
    memberBName: `Amiga ${index + 1}`,
    memberBInitials: 'AM',
    status: 'active',
    connectedAt: new Date(connectedAtMs).toISOString(),
    totalPointsEarnedByA: 0,
    totalPointsEarnedByB: 0,
    totalOrdersLinked: 0,
    currentMonthKey: getColombiaMonthKey(Date.UTC(2026, 6, 15, 16, 0, 0)),
    currentMonthPointsEarnedByA: 0,
    currentMonthPointsEarnedByB: 0,
  };
}

test('Unlimited Besties: 20 linked Besties all earn full rewards when per-order cap is disabled', () => {
  const orderDateMs = Date.UTC(2026, 6, 15, 16, 0, 0);
  const connections: BestieConnectionRecord[] = [];
  const profiles: Record<string, BestieProfileRecord> = {};

  for (let i = 0; i < 20; i += 1) {
    const uid = `friend_${i + 1}`;
    connections.push(makeConnection('buyer_1', uid, i));
    profiles[uid] = makeBestieProfile(uid);
  }

  const uncappedSettings: ProgramSettings = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    bestiesMaxActiveConnections: 0,
    bestiesMonthlyPointsCapPerMember: 0,
    bestiesMonthlyPointsCapPerConnection: 0,
    bestiesMaxOrderRewardPercent: 0,
    bestiesMaxOrderRewardCop: 0,
  });

  const plan = computeMultiBestieRecurringRewards({
    buyerUserId: 'buyer_1',
    eligibleSubtotalCop: 80000,
    orderDateMs,
    initialReferralQualifiedOnOrder: false,
    activeConnections: connections,
    profilesByUid: profiles,
    settings: uncappedSettings,
  });

  assert.equal(plan.eligible, true);
  assert.equal(plan.eligibleRecipientsCount, 20);
  assert.equal(plan.proportionalCapApplied, false);
  // $80,000 / $2,000 = 40 points per Bestie * 20 Besties = 800 points
  assert.equal(plan.totalAwardedPoints, 800);
  assert.equal(plan.totalAwardedCopValue, 800 * 30);
  assert.ok(plan.recipients.every((r) => r.awardedBestiePoints === 40));
});

test('Proportional order budget cap distributes 6% budget fairly across 20 active Besties', () => {
  const orderDateMs = Date.UTC(2026, 6, 15, 16, 0, 0);
  const connections: BestieConnectionRecord[] = [];
  const profiles: Record<string, BestieProfileRecord> = {};

  for (let i = 0; i < 20; i += 1) {
    const uid = `friend_${i + 1}`;
    connections.push(makeConnection('buyer_1', uid, i));
    profiles[uid] = makeBestieProfile(uid);
  }

  // Default 6% order cap on $80,000 = $4,800 COP = 160 points total across 20 Besties -> 8 points each
  const plan = computeMultiBestieRecurringRewards({
    buyerUserId: 'buyer_1',
    eligibleSubtotalCop: 80000,
    orderDateMs,
    initialReferralQualifiedOnOrder: false,
    activeConnections: connections,
    profilesByUid: profiles,
    settings: DEFAULT_PROGRAM_SETTINGS,
  });

  assert.equal(plan.eligible, true);
  assert.equal(plan.proportionalCapApplied, true);
  assert.equal(plan.orderBudgetCop, 4800);
  assert.equal(plan.orderBudgetPoints, 160);
  assert.equal(plan.totalAwardedPoints, 160);
  assert.equal(plan.eligibleRecipientsCount, 20);
  assert.ok(plan.recipients.every((r) => r.awardedBestiePoints === 8));
  assert.ok(plan.proportionalCapNote && plan.proportionalCapNote.includes('160'));
});

test('Proportional cap remainder allocation never exceeds order budget even with uneven Bestie counts (30 Besties)', () => {
  const orderDateMs = Date.UTC(2026, 6, 15, 16, 0, 0);
  const connections: BestieConnectionRecord[] = [];
  const profiles: Record<string, BestieProfileRecord> = {};

  for (let i = 0; i < 30; i += 1) {
    const uid = `friend_${i + 1}`;
    connections.push(makeConnection('buyer_1', uid, i));
    profiles[uid] = makeBestieProfile(uid);
  }

  // 6% of $100,000 = $6,000 = 200 points across 30 Besties -> 20 get 7 pts, 10 get 6 pts = 200 exact
  const plan = computeMultiBestieRecurringRewards({
    buyerUserId: 'buyer_1',
    eligibleSubtotalCop: 100000,
    orderDateMs,
    initialReferralQualifiedOnOrder: false,
    activeConnections: connections,
    profilesByUid: profiles,
    settings: DEFAULT_PROGRAM_SETTINGS,
  });

  assert.equal(plan.eligible, true);
  assert.equal(plan.proportionalCapApplied, true);
  assert.equal(plan.orderBudgetPoints, 200);
  assert.equal(plan.totalAwardedPoints, 200);
  assert.equal(plan.eligibleRecipientsCount, 30);
  const sum = plan.recipients.reduce((acc, r) => acc + r.awardedBestiePoints, 0);
  assert.equal(sum, 200);
});

test('Per-connection monthly cap isolates one Bestie without blocking other linked Besties', () => {
  const orderDateMs = Date.UTC(2026, 6, 15, 16, 0, 0);
  const monthKey = getColombiaMonthKey(orderDateMs);
  const conn1 = {
    ...makeConnection('buyer_1', 'friend_1', 0),
    currentMonthKey: monthKey,
    currentMonthPointsEarnedByB: 50, // already at 50 cap
  };
  const conn2 = {
    ...makeConnection('buyer_1', 'friend_2', 1),
    currentMonthKey: monthKey,
    currentMonthPointsEarnedByB: 10, // 40 remaining
  };

  const settings = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    bestiesMonthlyPointsCapPerConnection: 50,
    bestiesMonthlyPointsCapPerMember: 0,
    bestiesMaxOrderRewardPercent: 0,
  });

  const plan = computeMultiBestieRecurringRewards({
    buyerUserId: 'buyer_1',
    eligibleSubtotalCop: 60000, // 30 raw points
    orderDateMs,
    initialReferralQualifiedOnOrder: false,
    activeConnections: [conn1, conn2],
    profilesByUid: {
      friend_1: makeBestieProfile('friend_1', { currentMonthKey: monthKey }),
      friend_2: makeBestieProfile('friend_2', { currentMonthKey: monthKey }),
    },
    settings,
  });

  assert.equal(plan.eligible, true);
  assert.equal(plan.eligibleRecipientsCount, 1);
  assert.equal(plan.recipients[0].recipientUserId, 'friend_2');
  assert.equal(plan.recipients[0].awardedBestiePoints, 30);
  assert.equal(plan.skippedReasons.length, 1);
  assert.ok(plan.skippedReasons[0].reason.includes('50'));
});

test('Post-registration linking: zero retroactive rewards, no self-link, no duplicate, and zero multilevel chains', () => {
  const orderDateMs = Date.UTC(2026, 6, 10, 12, 0, 0);
  const connectedAfterOrderMs = Date.UTC(2026, 6, 12, 12, 0, 0);

  const lateConnection = makeConnection('buyer_1', 'friend_late', 0, connectedAfterOrderMs);
  // Indirect chain (friend_direct <-> friend_of_friend) must never be credited when buyer_1 buys
  const indirectConnection = makeConnection('friend_direct', 'friend_of_friend', 1, Date.UTC(2026, 5, 1));
  const validDirect = makeConnection('buyer_1', 'friend_direct', 2, Date.UTC(2026, 5, 1));

  const plan = computeMultiBestieRecurringRewards({
    buyerUserId: 'buyer_1',
    eligibleSubtotalCop: 40000,
    orderDateMs,
    initialReferralQualifiedOnOrder: false,
    activeConnections: [lateConnection, indirectConnection, validDirect],
    profilesByUid: {
      friend_late: makeBestieProfile('friend_late'),
      friend_direct: makeBestieProfile('friend_direct'),
      friend_of_friend: makeBestieProfile('friend_of_friend'),
    },
    settings: DEFAULT_PROGRAM_SETTINGS,
  });

  assert.equal(plan.eligibleRecipientsCount, 1);
  assert.equal(plan.recipients[0].recipientUserId, 'friend_direct');
  assert.equal(plan.recipients[0].awardedBestiePoints, 20);
  assert.equal(plan.skippedReasons.length, 1);
  assert.ok(plan.skippedReasons[0].reason.includes('retroactivos'));

  // Self-referral check
  const selfRes = validateBestieRequestCreation({
    fromUid: 'u1',
    toUid: 'u1',
    fromBestieProfile: makeBestieProfile('u1'),
    toBestieProfile: makeBestieProfile('u1'),
    existingPendingRequests: [],
    existingActiveConnections: [],
  });
  assert.equal(selfRes.valid, false);

  // Duplicate active connection check
  const dupRes = validateBestieRequestCreation({
    fromUid: 'buyer_1',
    toUid: 'friend_direct',
    fromBestieProfile: makeBestieProfile('buyer_1'),
    toBestieProfile: makeBestieProfile('friend_direct'),
    existingPendingRequests: [],
    existingActiveConnections: [validDirect],
  });
  assert.equal(dupRes.valid, false);

  // Acceptance allows adding a 2nd, 3rd... Bestie when unlimited (0)
  const acceptSecond = validateBestieRequestAcceptance({
    actorUid: 'friend_2',
    request: { fromUserId: 'buyer_1', toUserId: 'friend_2', status: 'pending' },
    fromBestieProfile: makeBestieProfile('buyer_1', { activeConnectionsCount: 5 }),
    toBestieProfile: makeBestieProfile('friend_2', { activeConnectionsCount: 3 }),
    existingActiveConnections: [validDirect],
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(acceptSecond.valid, true);
});

test('Multi-Bestie credit preview and full/partial cancellation reversals without negative balances', () => {
  const orderDateMs = Date.UTC(2026, 6, 20, 15, 0, 0);
  const monthKey = getColombiaMonthKey(orderDateMs);
  const conn1 = makeConnection('buyer_1', 'b1', 0);
  const conn2 = makeConnection('buyer_1', 'b2', 1);

  const preview = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-2026-88',
    eligibleSubtotalCop: 80000,
    buyerUserId: 'buyer_1',
    buyerAccount: makeAccount({ userId: 'buyer_1', ordersCount: 2, availablePoints: 50 }),
    pendingReferral: null,
    activeBestieConnections: [conn1, conn2],
    bestieProfilesByUid: {
      b1: makeBestieProfile('b1', { currentMonthKey: monthKey }),
      b2: makeBestieProfile('b2', { currentMonthKey: monthKey }),
    },
    settings: DEFAULT_PROGRAM_SETTINGS,
    orderDateMs,
  });

  assert.equal(preview.valid, true);
  assert.equal(preview.ordinaryPoints, 80);
  assert.equal(preview.multiBestieRewards.eligibleRecipientsCount, 2);
  // 40 pts each = 80 total Bestie pts (<= 160 order budget)
  assert.equal(preview.multiBestieRewards.totalAwardedPoints, 80);
  assert.equal(preview.totalPointsEmittedAllAccounts, 160);
  assert.equal(preview.totalNominalCostCopAllAccounts, 160 * 30);

  // Build recorded order and reverse 50% (partial return) + test shortfall protection on b2
  const recordedOrder: Pick<
    OrderRecord,
    | 'eligibleSubtotalCop'
    | 'pointsCalculated'
    | 'paymentStatus'
    | 'bestieRewards'
    | 'bestieConnectionId'
    | 'bestieRecipientUserId'
    | 'bestiePointsCalculated'
    | 'bestieMonthKey'
  > = {
    eligibleSubtotalCop: 80000,
    pointsCalculated: 80,
    paymentStatus: 'paid',
    bestieRewards: preview.multiBestieRewards.recipients.map((r) => ({
      connectionId: r.connectionId!,
      recipientUserId: r.recipientUserId!,
      recipientName: r.recipientPublicName!,
      pointsAwarded: r.awardedBestiePoints,
      copValue: r.awardedBestieCopValue,
      monthKey,
    })),
    bestieMonthKey: monthKey,
  };

  const reversal = computeOrderReversalPlan({
    order: recordedOrder,
    account: makeAccount({ userId: 'buyer_1', availablePoints: 130, ordersCount: 3 }),
    partialRefundCop: 40000, // 50% refund -> 40 buyer pts, 20 pts per Bestie
    bestieAccountsByUid: {
      b1: makeAccount({ userId: 'b1', availablePoints: 40 }),
      b2: makeAccount({ userId: 'b2', availablePoints: 5 }), // already redeemed most points
    },
    bestieProfilesByUid: {
      b1: makeBestieProfile('b1', { currentMonthKey: monthKey, currentMonthBestiePointsEarned: 40, lifetimeBestiePointsEarned: 40 }),
      b2: makeBestieProfile('b2', { currentMonthKey: monthKey, currentMonthBestiePointsEarned: 40, lifetimeBestiePointsEarned: 40 }),
    },
    settings: DEFAULT_PROGRAM_SETTINGS,
  });

  assert.equal(reversal.valid, true);
  assert.equal(reversal.isPartialReturn, true);
  assert.equal(reversal.pointsToDeduct, 40);
  assert.equal(reversal.multiBestieReversal.reversals.length, 2);

  const b1Rev = reversal.multiBestieReversal.reversals.find((r) => r.recipientUserId === 'b1')!;
  const b2Rev = reversal.multiBestieReversal.reversals.find((r) => r.recipientUserId === 'b2')!;
  assert.equal(b1Rev.bestiePointsToDeduct, 20);
  assert.equal(b1Rev.newBestieAvailablePoints, 20);
  assert.equal(b2Rev.bestiePointsToDeduct, 5);
  assert.equal(b2Rev.bestieShortfallPoints, 15);
  assert.equal(b2Rev.newBestieAvailablePoints, 0); // never negative!

  // Direct helper check
  const directMultiRev = computeMultiBestieOrderReversal({
    order: recordedOrder,
    refundedSubtotalCop: 80000,
    bestieAccountsByUid: {
      b1: makeAccount({ userId: 'b1', availablePoints: 40 }),
      b2: makeAccount({ userId: 'b2', availablePoints: 40 }),
    },
    bestieProfilesByUid: {
      b1: makeBestieProfile('b1', { currentMonthKey: monthKey, currentMonthBestiePointsEarned: 40, lifetimeBestiePointsEarned: 40 }),
      b2: makeBestieProfile('b2', { currentMonthKey: monthKey, currentMonthBestiePointsEarned: 40, lifetimeBestiePointsEarned: 40 }),
    },
  });
  assert.equal(directMultiRev.totalPointsToDeduct, 80);
});

test('Global dynamic configuration updates copy, FAQ, terms, simulator, and diff without altering historical orders', () => {
  const updatedSettings = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    copValuePerPoint: 40,
    bestiesCopPerPoint: 3000,
    bestiesMaxOrderRewardPercent: 8,
    redemptionExpiryHours: 72,
    tierEvaluationMonths: 6,
    termsVersion: '2026.3',
  });

  const earn = getEarnRateSummary(updatedSettings);
  assert.equal(earn.cashbackPercent, 4); // 40 / 1000 = 4%

  const bestiesSummary = getBestiesRateSummary(updatedSettings);
  assert.ok(bestiesSummary.label.includes('$3.000'));
  assert.ok(bestiesSummary.proportionalCapLabel.includes('8%'));

  const example = buildDynamicBestieExample(updatedSettings, 90000);
  assert.equal(example.buyerPoints, 90);
  assert.equal(example.buyerCopValue, 3600);
  assert.equal(example.bestiePoints, 30);
  assert.equal(example.bestieCopValue, 1200);

  const faqs = buildDynamicFaqItems(updatedSettings);
  assert.ok(faqs.some((f) => f.a.includes('$40')));
  assert.ok(faqs.some((f) => f.a.includes('72 horas')));

  const terms = buildDynamicTermsSections(updatedSettings);
  assert.ok(terms.length >= 7);
  assert.ok(terms.some((s) => s.paragraphs.some((p) => p.includes('6 meses'))));
  assert.ok(terms.some((s) => s.paragraphs.some((p) => p.includes('2026.3'))));

  const sim = simulateMultiBestiesEconomicCost(updatedSettings, 100000, 10, 45);
  assert.equal(sim.proportionalCapTriggered, true);
  // 8% of $100,000 = $8,000 / $40 = 200 pts
  assert.equal(sim.totalBestiePointsAwarded, 200);

  const diffs = computeSettingsDiff(DEFAULT_PROGRAM_SETTINGS, updatedSettings);
  const changedFields = diffs.map((d) => d.field);
  assert.ok(changedFields.includes('copValuePerPoint'));
  assert.ok(changedFields.includes('bestiesCopPerPoint'));
  assert.ok(changedFields.includes('redemptionExpiryHours'));
  assert.ok(changedFields.includes('tierEvaluationMonths'));
  assert.ok(changedFields.includes('termsVersion'));
});

test('Settings validation blocks invalid bounds/XSS, flags margin risk, and RBAC protects settings updates', () => {
  const invalid = validateProgramSettingsPayload({
    ...DEFAULT_PROGRAM_SETTINGS,
    brandName: '<script>alert(1)</script>',
    storeUrl: 'javascript:alert(1)',
    copValuePerPoint: 0,
    maxRedeemDiscountPercent: 90,
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 4);

  const riskyUnlimited = validateProgramSettingsPayload({
    ...DEFAULT_PROGRAM_SETTINGS,
    bestiesMaxActiveConnections: 0,
    bestiesMaxOrderRewardPercent: 0,
    bestiesMaxOrderRewardCop: 0,
  });
  assert.equal(riskyUnlimited.valid, true);
  assert.ok(riskyUnlimited.warnings.length >= 1);

  assert.equal(hasAdminCapability('super_admin', 'edit_program_settings'), true);
  assert.equal(hasAdminCapability('admin', 'edit_program_settings'), true);
  assert.equal(hasAdminCapability('operator', 'edit_program_settings'), false);
  assert.equal(hasAdminCapability('viewer', 'edit_program_settings'), false);
});

test('Settings validation blocks invalid whatsappNumber and buildProgramSettingsWritePayload matches firestore.rules 100%', () => {
  const shortWhatsapp = validateProgramSettingsPayload({
    ...DEFAULT_PROGRAM_SETTINGS,
    whatsappNumber: '300123',
  });
  assert.equal(shortWhatsapp.valid, false);
  assert.ok(shortWhatsapp.errors.some((e) => e.toLowerCase().includes('whatsapp')));

  const validWhatsapp = validateProgramSettingsPayload({
    ...DEFAULT_PROGRAM_SETTINGS,
    whatsappNumber: '+573105551234',
  });
  assert.equal(validWhatsapp.valid, true);

  // Even when handed corrupted / NaN values, buildProgramSettingsWritePayload produces valid finite Firestore values
  const payload = buildProgramSettingsWritePayload(
    {
      ...DEFAULT_PROGRAM_SETTINGS,
      version: Number.NaN,
      welcomeBonusPoints: Number.NaN,
      minRedeemPoints: Number.NaN,
      pointsGlobalMultiplier: Number.NaN,
      campaignDiscountPercent: Number.NaN,
      whatsappNumber: '',
    },
    'dulzara.bq@gmail.com'
  );

  // Parse firestore.rules isValidProgramSettings hasAll / hasOnly to guarantee exact schema sync
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const match = rulesText.match(
    /function isValidProgramSettings\(data\)[\s\S]*?hasAll\(\[([\s\S]*?)\]\)[\s\S]*?hasOnly\(\[([\s\S]*?)\]\)/
  );
  assert.ok(match, 'isValidProgramSettings should exist in firestore.rules');
  const parseList = (block: string) =>
    [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const hasAllKeys = parseList(match[1]);
  const hasOnlyKeys = new Set(parseList(match[2]));

  const payloadKeysWithUpdatedAt = new Set([...Object.keys(payload), 'updatedAt']);
  for (const key of hasAllKeys) {
    assert.ok(
      payloadKeysWithUpdatedAt.has(key),
      `Missing required firestore.rules key: ${key}`
    );
  }
  for (const key of payloadKeysWithUpdatedAt) {
    assert.ok(
      hasOnlyKeys.has(key),
      `Unexpected key not allowed by firestore.rules hasOnly: ${key}`
    );
  }

  // Verify zero NaN or undefined values exist anywhere in the serialized payload
  for (const [k, v] of Object.entries(payload)) {
    assert.notEqual(v, undefined, `Field ${k} must not be undefined`);
    if (typeof v === 'number') {
      assert.ok(Number.isFinite(v), `Numeric field ${k} must be finite`);
    }
  }
  assert.equal(typeof payload.whatsappNumber, 'string');
  assert.ok((payload.whatsappNumber as string).length >= 10);
  assert.ok(Number.isInteger(payload.version) && (payload.version as number) >= 1);
});

