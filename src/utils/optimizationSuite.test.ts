import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  AdminMemberBundle,
  BestieConnectionRecord,
  BestieProfileRecord,
  LoyaltyAccount,
  ProgramSettings,
  UserProfile,
} from '../types/loyalty';
import {
  computeMultiBestieRecurringRewards,
  resolveBestieCountBonusTier,
  simulateMultiBestiesEconomicCost,
} from './bestiesEngine';
import {
  buildProgramChangesAnnouncementDraft,
  DEFAULT_COMMUNICATION_FILTERS,
  filterCommunicationRecipients,
  isRecipientEligibleForCommunication,
  renderCommunicationMessage,
} from './communicationsEngine';
import {
  buildDynamicBestieExample,
  buildDynamicFaqItems,
  buildDynamicTermsSections,
  getBestiesRateSummary,
} from './dynamicProgramCopy';
import {
  createUnsubscribeToken,
  resolveEmailProviderStatus,
  verifyUnsubscribeToken,
} from './emailProviderHelper';
import {
  buildProgramSettingsWritePayload,
  DEFAULT_PROGRAM_SETTINGS,
  normalizeProgramSettings,
} from './loyaltyRules';
import {
  computeDirectAdminRedemptionPlan,
  computeSettingsDiff,
} from './operationsEngine';
import {
  MANUAL_ADJUSTMENT_REASON_PRESETS,
  validateProgramSettingsPayload,
} from './securityGuard';

function makeMemberBundle(overrides: {
  uid: string;
  displayName?: string;
  email?: string;
  marketingOptIn?: boolean;
  birthDate?: string;
  ordersCount?: number;
  availablePoints?: number;
  tierId?: 'sweet' | 'glow' | 'vip';
  activeConnectionsCount?: number;
  lastOrderDaysAgo?: number;
  createdDaysAgo?: number;
}): AdminMemberBundle {
  const now = Date.now();
  const profile: UserProfile = {
    uid: overrides.uid,
    displayName: overrides.displayName ?? `Clienta ${overrides.uid}`,
    email: overrides.email ?? `${overrides.uid}@example.com`,
    whatsapp: '573001234567',
    memberCode: `DUL-${overrides.uid.slice(0, 4).toUpperCase()}`,
    marketingOptIn: overrides.marketingOptIn ?? true,
    birthDate: overrides.birthDate,
    acceptedTermsVersion: '2026.2',
    status: 'active',
    createdAt:
      overrides.createdDaysAgo !== undefined
        ? new Date(now - overrides.createdDaysAgo * 86400000)
        : new Date(now - 30 * 86400000),
  };

  const account: LoyaltyAccount = {
    userId: overrides.uid,
    availablePoints: overrides.availablePoints ?? 120,
    pendingPoints: 0,
    reservedPoints: 0,
    lifetimePointsEarned: overrides.availablePoints ?? 120,
    lifetimePointsRedeemed: 0,
    qualifyingSpend12mCop: 150000,
    ordersCount: overrides.ordersCount ?? 2,
    totalSpendCop: 150000,
    averageTicketCop: 75000,
    tierId: overrides.tierId ?? 'sweet',
    referralsCompletedCount: 0,
    lastOrderAt:
      overrides.lastOrderDaysAgo !== undefined
        ? new Date(now - overrides.lastOrderDaysAgo * 86400000)
        : new Date(now - 10 * 86400000),
  };

  const bestieProfile: BestieProfileRecord | null =
    overrides.activeConnectionsCount !== undefined
      ? {
          userId: overrides.uid,
          personalCode: `DUL-${overrides.uid.slice(0, 4).toUpperCase()}`,
          publicName: profile.displayName,
          initials: 'CL',
          activeConnectionId: overrides.activeConnectionsCount > 0 ? 'conn_1' : '',
          activeBestieUserId: overrides.activeConnectionsCount > 0 ? 'other' : '',
          activeBestieName: overrides.activeConnectionsCount > 0 ? 'Amiga' : '',
          activeBestieInitials: overrides.activeConnectionsCount > 0 ? 'AM' : '',
          activeConnectionsCount: overrides.activeConnectionsCount,
          lifetimeBestiePointsEarned: 40,
          currentMonthKey: '2026-12',
          currentMonthBestiePointsEarned: 10,
          unlinksCount: 0,
        }
      : null;

  return { profile, account, bestieProfile };
}

test('Default economic settings remain untouched and Besties bonus tiers are disabled by default', () => {
  const s = normalizeProgramSettings(DEFAULT_PROGRAM_SETTINGS);
  assert.equal(s.copPerPoint, 1000);
  assert.equal(s.copValuePerPoint, 30);
  assert.equal(s.welcomeBonusPoints, 20);
  assert.equal(s.minRedeemPoints, 50);
  assert.equal(s.minRedeemOrderCop, 30000);
  assert.equal(s.maxRedeemDiscountPercent, 10);
  assert.equal(s.bestiesCopPerPoint, 2000);
  assert.equal(s.bestiesPointsPerUnit, 1);
  assert.equal(s.bestiesMaxOrderRewardPercent, 6);
  assert.equal(s.bestiesTierBonusesEnabled, false);
  assert.equal(resolveBestieCountBonusTier(20, s).matched, false);
});

test('Optional Besties count bonus tiers apply when enabled and respect per-order proportional cap', () => {
  const customSettings: ProgramSettings = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    bestiesTierBonusesEnabled: true,
    bestiesTierBonuses: [
      { minBesties: 1, multiplier: 1, bonusPoints: 0, label: 'Base (1+)' },
      { minBesties: 5, multiplier: 1.25, bonusPoints: 5, label: 'Círculo 5+' },
    ],
    bestiesMaxOrderRewardPercent: 6, // On $80,000 COP => $4,800 COP => 160 pts max across all Besties
  });

  const tier5 = resolveBestieCountBonusTier(5, customSettings);
  assert.equal(tier5.matched, true);
  assert.equal(tier5.label, 'Círculo 5+');
  assert.equal(tier5.multiplier, 1.25);

  // Single Bestie with 5 active connections: base on $80,000 is 40 pts -> *1.25 + 5 = 55 pts (under 160 cap)
  const conn: BestieConnectionRecord = {
    id: 'conn_a_b',
    memberIds: ['buyer', 'friend_1'],
    memberAId: 'buyer',
    memberBId: 'friend_1',
    memberAName: 'Compradora',
    memberBName: 'Amiga Uno',
    memberAInitials: 'CO',
    memberBInitials: 'AU',
    status: 'active',
    totalOrdersLinked: 0,
    totalPointsEarnedByA: 0,
    totalPointsEarnedByB: 0,
    currentMonthKey: '2026-12',
    currentMonthPointsEarnedByA: 0,
    currentMonthPointsEarnedByB: 0,
  };
  const profilesByUid: Record<string, BestieProfileRecord> = {
    friend_1: {
      userId: 'friend_1',
      personalCode: 'DUL-F1',
      publicName: 'Amiga Uno',
      initials: 'AU',
      activeConnectionId: 'conn_a_b',
      activeBestieUserId: 'buyer',
      activeBestieName: 'Compradora',
      activeBestieInitials: 'CO',
      activeConnectionsCount: 5,
      lifetimeBestiePointsEarned: 0,
      currentMonthKey: '2026-12',
      currentMonthBestiePointsEarned: 0,
      unlinksCount: 0,
    },
  };

  const plan = computeMultiBestieRecurringRewards({
    buyerUserId: 'buyer',
    eligibleSubtotalCop: 80000,
    orderDateMs: Date.UTC(2026, 11, 9),
    initialReferralQualifiedOnOrder: false,
    activeConnections: [conn],
    profilesByUid,
    settings: customSettings,
  });

  assert.equal(plan.eligible, true);
  assert.equal(plan.totalAwardedPoints, 55);
  assert.equal(plan.recipients[0].bonusTierLabel, 'Círculo 5+');
  assert.equal(plan.recipients[0].bonusMultiplierApplied, 1.25);

  // Simulator with 10 Besties and custom test rate still stays bounded by per-order cap
  const sim = simulateMultiBestiesEconomicCost(customSettings, 80000, 10, 45, {
    overrideBestiesPointsPerUnit: 2,
    overrideBestiesCopPerPoint: 2000,
    recipientBestiesCount: 10,
  });
  assert.equal(sim.proportionalCapTriggered, true);
  assert.ok(sim.totalBestiePointsAwarded <= 160);
  assert.equal(sim.bonusTierLabel, 'Círculo 5+');
});

test('Direct admin redemption planner validates limits, authorization, and deterministic invoice ID', () => {
  const account = {
    availablePoints: 500,
    reservedPoints: 0,
    lifetimePointsRedeemed: 0,
  };

  // Reject missing customer authorization
  const noAuth = computeDirectAdminRedemptionPlan({
    invoiceNumber: 'FAC-1050',
    orderSubtotalCop: 100000,
    pointsToUse: 100,
    customerAuthorized: false,
    account,
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(noAuth.valid, false);
  assert.match(noAuth.error || '', /autorizó/i);

  // Reject exceeding 10% cap on $100,000 ($10,000 COP => max 333 points at $30/pt)
  const overCap = computeDirectAdminRedemptionPlan({
    invoiceNumber: 'FAC-1050',
    orderSubtotalCop: 100000,
    pointsToUse: 400,
    customerAuthorized: true,
    account,
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(overCap.valid, false);
  assert.match(overCap.error || '', /10%/);

  // Reject below minRedeemOrderCop ($40,000)
  const lowOrder = computeDirectAdminRedemptionPlan({
    invoiceNumber: 'FAC-1050',
    orderSubtotalCop: 25000,
    pointsToUse: 50,
    customerAuthorized: true,
    account,
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(lowOrder.valid, false);

  // Valid direct redemption: 200 pts on $100,000 => -$6,000 COP, final payable $94,000, remaining 300 pts
  const ok = computeDirectAdminRedemptionPlan({
    invoiceNumber: 'FAC-1050',
    orderSubtotalCop: 100000,
    pointsToUse: 200,
    customerAuthorized: true,
    account,
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.discountCop, 6000);
  assert.equal(ok.finalPayableCop, 94000);
  assert.equal(ok.remainingAvailablePoints, 300);
  assert.equal(ok.redemptionDocId, 'DIRECT-FAC1050');
  assert.match(ok.redemptionCode, /^DIRECT-[A-Z0-9]{4,24}$/);
});

test('Manual adjustment reason presets include the exact 7 requested extraordinary motives', () => {
  const labels = MANUAL_ADJUSTMENT_REASON_PRESETS.map((p) => p.label);
  assert.deepEqual(labels, [
    'Corrección de errores',
    'Bonificación especial',
    'Compensación a una clienta',
    'Premio promocional',
    'Devolución',
    'Cancelación',
    'Otro motivo personalizado',
  ]);
});

test('Communications engine strictly enforces marketingOptIn, birthday voluntary date, filters, and personalization', () => {
  const now = new Date('2026-12-09T15:00:00Z');
  const mOptInBirthday = makeMemberBundle({
    uid: 'u1',
    displayName: 'Camila Torres',
    marketingOptIn: true,
    birthDate: '1998-12-09',
    availablePoints: 250,
    ordersCount: 3,
    tierId: 'glow',
    activeConnectionsCount: 2,
  });
  const mNoOptIn = makeMemberBundle({
    uid: 'u2',
    displayName: 'Laura Ruiz',
    marketingOptIn: false,
    birthDate: '1995-12-09',
    availablePoints: 300,
    ordersCount: 1,
    tierId: 'sweet',
    activeConnectionsCount: 0,
  });
  const mNoBirthDate = makeMemberBundle({
    uid: 'u3',
    displayName: 'Sofía Mejía',
    marketingOptIn: true,
    birthDate: undefined,
    availablePoints: 60,
    ordersCount: 0,
    tierId: 'sweet',
    activeConnectionsCount: 0,
  });

  // Commercial promotion MUST exclude marketingOptIn === false
  assert.equal(isRecipientEligibleForCommunication(mNoOptIn, 'promocion').eligible, false);
  assert.equal(isRecipientEligibleForCommunication(mOptInBirthday, 'promocion').eligible, true);

  // Birthday category MUST require both marketingOptIn AND voluntary birthDate
  assert.equal(isRecipientEligibleForCommunication(mNoBirthDate, 'cumpleanos').eligible, false);
  assert.equal(isRecipientEligibleForCommunication(mOptInBirthday, 'cumpleanos').eligible, true);

  // Program update (informational) can reach active accounts regardless of marketingOptIn
  assert.equal(isRecipientEligibleForCommunication(mNoOptIn, 'cambio_programa').eligible, true);

  // Segment filter: birthday today + commercial promo
  const birthdayMatches = filterCommunicationRecipients({
    members: [mOptInBirthday, mNoOptIn, mNoBirthDate],
    category: 'cumpleanos',
    filters: {
      ...DEFAULT_COMMUNICATION_FILTERS,
      birthdayFilter: 'today',
      pointsFilter: 'can_redeem',
    },
    settings: DEFAULT_PROGRAM_SETTINGS,
    nowMs: now.getTime(),
  });
  assert.equal(birthdayMatches.eligible.length, 1);
  assert.equal(birthdayMatches.eligible[0].profile.uid, 'u1');
  assert.equal(birthdayMatches.excludedByConsentCount, 1);

  // Personalization tokens render real member data and dynamic settings value
  const renderedSubject = renderCommunicationMessage(
    'Hola {{nombre}} — Nivel {{nivel}}',
    mOptInBirthday,
    DEFAULT_PROGRAM_SETTINGS
  );
  const renderedBody = renderCommunicationMessage(
    'Tienes {{saldo_puntos}} DulziPoints ({{equivalencia_cop}}) y {{besties_activas}} Besties.',
    mOptInBirthday,
    DEFAULT_PROGRAM_SETTINGS
  );
  assert.equal(renderedSubject, 'Hola Camila — Nivel Dulzara Glow');
  assert.match(renderedBody, /250 DulziPoints/);
  assert.match(renderedBody, /\$7\.500 COP/);
  assert.match(renderedBody, /2 Besties/);

  // Announcement draft from settings diff
  const changed = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    copValuePerPoint: 40,
  });
  const diff = computeSettingsDiff(DEFAULT_PROGRAM_SETTINGS, changed);
  const draft = buildProgramChangesAnnouncementDraft(diff, changed, 'Ajuste valor punto');
  assert.match(draft.body, /\$40 COP/);
});

test('Email provider helper is honest when unconfigured and HMAC unsubscribe tokens reject tampering/expiry', () => {
  const unconfigured = resolveEmailProviderStatus({});
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.provider, 'none');

  const brevoReady = resolveEmailProviderStatus({
    EMAIL_PROVIDER: 'brevo',
    BREVO_API_KEY: 'xkeysib-test-key',
    EMAIL_FROM_ADDRESS: 'hola@dulzara.com',
  });
  assert.equal(brevoReady.configured, true);
  assert.equal(brevoReady.provider, 'brevo');

  const secret = 'test-signing-secret-dulzara-2026';
  const token = createUnsubscribeToken({
    uid: 'user_abc123',
    email: 'camila@example.com',
    secret,
    nowMs: 1_700_000_000_000,
    ttlDays: 30,
  });

  const verified = verifyUnsubscribeToken(
    token,
    secret,
    1_700_000_000_000 + 86400_000
  );
  assert.equal(verified.valid, true);
  assert.equal(verified.uid, 'user_abc123');

  // Tampered token must fail
  const tampered = verifyUnsubscribeToken(
    `${token.slice(0, -3)}xxx`,
    secret,
    1_700_000_000_000 + 86400_000
  );
  assert.equal(tampered.valid, false);

  // Expired token must fail
  const expired = verifyUnsubscribeToken(
    token,
    secret,
    1_700_000_000_000 + 35 * 86400_000
  );
  assert.equal(expired.valid, false);
});

test('Global dynamic copy reflects copValuePerPoint and bestiesCopPerPoint changes everywhere', () => {
  const custom = normalizeProgramSettings({
    ...DEFAULT_PROGRAM_SETTINGS,
    copValuePerPoint: 40,
    bestiesCopPerPoint: 2500,
    bestiesTierBonusesEnabled: true,
    bestiesTierBonuses: [
      { minBesties: 5, multiplier: 1.2, bonusPoints: 0, label: '5+ Besties' },
    ],
  });

  const bestiesSummary = getBestiesRateSummary(custom);
  assert.match(bestiesSummary.label, /\$2\.500 COP/);
  assert.ok(bestiesSummary.bonusTiersLabel);
  assert.match(bestiesSummary.bonusTiersLabel, /1\.2x/);

  const example = buildDynamicBestieExample(custom, 100000);
  assert.equal(example.buyerPoints, 100);
  assert.equal(example.buyerCopValue, 4000);
  assert.equal(example.bestiePoints, 40);
  assert.equal(example.bestieCopValue, 1600);

  const faqs = buildDynamicFaqItems(custom);
  assert.ok(faqs.some((f) => f.a.includes('$40 COP')));
  const terms = buildDynamicTermsSections(custom);
  assert.ok(terms.some((sec) => sec.paragraphs.some((p) => p.includes('$40 COP'))));

  const validation = validateProgramSettingsPayload(custom);
  assert.equal(validation.valid, true);
});

test('buildProgramSettingsWritePayload keys strictly match firestore.rules isValidProgramSettings allowlist', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const fnStart = rulesText.indexOf('function isValidProgramSettings(data)');
  assert.ok(fnStart > 0);
  const onlyStart = rulesText.indexOf('data.keys().hasOnly([', fnStart);
  const onlyEnd = rulesText.indexOf('])', onlyStart);
  const allowlistBlock = rulesText.slice(onlyStart, onlyEnd);
  const allowedKeys = new Set(
    Array.from(allowlistBlock.matchAll(/'([^']+)'/g)).map((m) => m[1])
  );

  const payload = buildProgramSettingsWritePayload(
    normalizeProgramSettings({
      ...DEFAULT_PROGRAM_SETTINGS,
      bestiesTierBonusesEnabled: true,
      emailSenderName: 'Dulzara Club',
      emailReplyTo: 'hola@dulzara.com',
      emailFooterNote: 'Nota prueba',
      defaultAnnouncementOnSettingsSave: false,
      heroHeadline: 'Titular prueba',
      heroSubheadline: 'Subtitulo prueba',
      bestiesHeadline: 'Titular besties',
      publicAnnouncementText: 'Aviso prueba',
      publicAnnouncementActive: true,
    }),
    'admin@dulzara.com'
  );

  for (const key of Object.keys(payload)) {
    assert.ok(
      allowedKeys.has(key),
      `Key "${key}" emitted by buildProgramSettingsWritePayload is missing from firestore.rules isValidProgramSettings allowlist!`
    );
  }
});
