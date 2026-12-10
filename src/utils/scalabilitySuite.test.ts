import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  QuotaCircuitBreaker,
  classifyServiceError,
  clearAllPrivateMemberCaches,
  getSettingsCacheTtlMs,
  isPublicSettingsCacheFresh,
  loadMemberOfflineSnapshot,
  readCachedNonAdminFlag,
  readCachedPublicSettings,
  recordClientCacheHit,
  recordClientRead,
  recordClientWrite,
  resetSessionTelemetry,
  getSessionTelemetrySnapshot,
  saveMemberOfflineSnapshot,
  withExponentialBackoff,
  writeCachedAdminCheckResult,
  writeCachedPublicSettings,
} from './resilienceEngine';
import {
  AUTH_COOLDOWN_MS,
  checkAuthThrottle,
  evaluateAntiBotCheck,
  recordAuthThrottleAttempt,
} from './authThrottle';
import {
  CAPACITY_PRESETS,
  DEFAULT_ALERT_THRESHOLDS,
  classifyUtilizationStatus,
  projectStorageByMemberScale,
  runCapacitySimulation,
} from './capacitySimulator';
import {
  BESTIE_ATOMIC_INLINE_LIMIT,
  BESTIE_JOB_CHUNK_SIZE,
  applyChunkCompletionToJob,
  buildBestieJobCancellationCompensationPlan,
  buildBestieRewardJobWritePayload,
  createInitialBestieRewardJob,
  selectNextBestieJobChunk,
  shouldUsePersistentBestieJob,
} from './bestieJobEngine';
import {
  DEFAULT_PROGRAM_SETTINGS,
  buildProgramSettingsWritePayload,
} from './loyaltyRules';
import { checkOperationAllowedByEmergencyControls } from './securityGuard';
import type { LoyaltyAccount, UserProfile } from '../types/loyalty';
import type { MultiBestieRecurringRewardPlan } from './bestiesEngine';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

test('resilienceEngine classifies quota, 429, 503, offline, auth, and permanent errors accurately', () => {
  const quota = classifyServiceError({ code: 'resource-exhausted', message: 'Quota exceeded' });
  assert.equal(quota.category, 'quota_exhausted');
  assert.equal(quota.retryable, false);
  assert.equal(quota.isDailyQuota, true);

  const rateLimited = classifyServiceError({ status: 429, message: 'Too many requests', retryAfter: '12' });
  assert.equal(rateLimited.category, 'rate_limited');
  assert.equal(rateLimited.retryable, true);
  assert.equal(rateLimited.retryAfterMs, 12_000);

  const unavailable = classifyServiceError({ status: 503, message: 'Service unavailable' });
  assert.equal(unavailable.category, 'service_unavailable');
  assert.equal(unavailable.retryable, true);

  const offline = classifyServiceError({ code: 'auth/network-request-failed', message: 'client is offline' });
  assert.equal(offline.category, 'offline');
  assert.equal(offline.retryable, true);

  const perm = classifyServiceError({ code: 'permission-denied', message: 'Missing or insufficient permissions' });
  assert.equal(perm.category, 'permission_denied');
  assert.equal(perm.retryable, false);
});

test('withExponentialBackoff retries transient 503s and never retries daily quota exhaustion', async () => {
  let transientAttempts = 0;
  const sleepCalls: number[] = [];
  const val = await withExponentialBackoff(
    async () => {
      transientAttempts += 1;
      if (transientAttempts < 3) {
        const err = Object.assign(new Error('Service unavailable'), { status: 503 });
        throw err;
      }
      return 'recovered';
    },
    {
      maxAttempts: 4,
      baseDelayMs: 100,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      random: () => 0.5,
    }
  );
  assert.equal(val, 'recovered');
  assert.equal(transientAttempts, 3);
  assert.equal(sleepCalls.length, 2);

  // Daily quota error must fail fast (1 attempt) and trip circuit breaker
  const breaker = new QuotaCircuitBreaker(30_000);
  let quotaAttempts = 0;
  await assert.rejects(
    () =>
      withExponentialBackoff(
        async () => {
          quotaAttempts += 1;
          throw Object.assign(new Error('Quota exceeded'), { code: 'resource-exhausted' });
        },
        { maxAttempts: 3, breaker, sleep: async () => undefined }
      ),
    /Quota exceeded/
  );
  assert.equal(quotaAttempts, 1);
  assert.equal(breaker.getSnapshot().status, 'open');
  assert.equal(breaker.canAttempt(), false);

  // Moves to half_open after cooldown
  const futureSnap = breaker.getSnapshot(Date.now() + 200_000);
  assert.equal(futureSnap.status, 'half_open');
  breaker.recordSuccess();
  assert.equal(breaker.getSnapshot().status, 'closed');
});

test('versioned public settings cache adapts TTL by OperationalMode and isolates per-UID offline snapshots', () => {
  const local = createMemoryStorage();
  const session = createMemoryStorage();

  assert.equal(getSettingsCacheTtlMs('normal'), 10 * 60 * 1000);
  assert.equal(getSettingsCacheTtlMs('optimized'), 30 * 60 * 1000);
  assert.equal(getSettingsCacheTtlMs('high_capacity'), 45 * 60 * 1000);
  assert.equal(getSettingsCacheTtlMs('emergency'), 60 * 60 * 1000);

  const now = 1_700_000_000_000;
  const entry = writeCachedPublicSettings(
    { ...DEFAULT_PROGRAM_SETTINGS, operationalMode: 'optimized', version: 5 },
    now,
    local
  );
  const readBack = readCachedPublicSettings(local);
  assert.equal(readBack?.version, 5);
  assert.equal(isPublicSettingsCacheFresh(entry, now + 29 * 60 * 1000), true);
  assert.equal(isPublicSettingsCacheFresh(entry, now + 31 * 60 * 1000), false);

  const mockProfile: UserProfile = {
    uid: 'uid-alice',
    memberCode: 'DUL-ALICE1',
    displayName: 'Alice',
    email: 'alice@example.com',
    whatsapp: '+573001112233',
    marketingOptIn: true,
    status: 'active',
  };
  const mockAccount: LoyaltyAccount = {
    userId: 'uid-alice',
    availablePoints: 120,
    pendingPoints: 0,
    reservedPoints: 0,
    lifetimePointsEarned: 120,
    lifetimePointsRedeemed: 0,
    qualifyingSpend12mCop: 240_000,
    tierId: 'sweet',
    referralsCompletedCount: 0,
  };

  saveMemberOfflineSnapshot({ uid: 'uid-alice', profile: mockProfile, loyaltyAccount: mockAccount }, now, local);
  writeCachedAdminCheckResult('uid-alice', false, now, session);

  assert.equal(loadMemberOfflineSnapshot('uid-alice', local)?.loyaltyAccount.availablePoints, 120);
  assert.equal(loadMemberOfflineSnapshot('uid-bob', local), null);
  assert.equal(readCachedNonAdminFlag('uid-alice', now + 60_000, session), true);

  // Sign-out wipes all private member caches and non-admin flags
  clearAllPrivateMemberCaches(local, session);
  assert.equal(loadMemberOfflineSnapshot('uid-alice', local), null);
  assert.equal(readCachedNonAdminFlag('uid-alice', now + 60_000, session), false);
});

test('in-memory session telemetry tracks reads, writes, and cache hits with zero Firestore writes', () => {
  resetSessionTelemetry();
  recordClientRead(4, 'test.read');
  recordClientWrite(2, 'test.write');
  recordClientCacheHit('settings/public_program');
  const snap = getSessionTelemetrySnapshot();
  assert.equal(snap.readsEstimated, 4);
  assert.equal(snap.writesEstimated, 2);
  assert.equal(snap.cacheHits, 1);
  assert.equal(snap.recentOps.length, 3);
});

test('authThrottle enforces email cooldowns and anti-bot honeypot / dwell checks', () => {
  const store = createMemoryStorage();
  const t0 = 1_700_000_000_000;

  assert.equal(checkAuthThrottle('password_reset', 'ana@dulzara.com', t0, store).allowed, true);
  recordAuthThrottleAttempt('password_reset', 'ana@dulzara.com', t0, store);

  const blocked = checkAuthThrottle('password_reset', 'ana@dulzara.com', t0 + 10_000, store);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remainingSeconds, 80);

  const allowedLater = checkAuthThrottle(
    'password_reset',
    'ana@dulzara.com',
    t0 + AUTH_COOLDOWN_MS.password_reset + 1000,
    store
  );
  assert.equal(allowedLater.allowed, true);

  assert.equal(evaluateAntiBotCheck({ honeypotValue: 'http://spam.bot' }).allowed, false);
  assert.equal(evaluateAntiBotCheck({ formMountedAtMs: 1000, submittedAtMs: 1200 }).allowed, false);
  assert.equal(evaluateAntiBotCheck({ formMountedAtMs: 1000, submittedAtMs: 2500 }).allowed, true);
});

test('capacitySimulator models Enterprise vs Standard profiles, presets, and storage monotonicity', () => {
  const conservative = runCapacitySimulation(CAPACITY_PRESETS.conservative.inputs);
  const moderate = runCapacitySimulation(CAPACITY_PRESETS.moderate.inputs);
  const accelerated = runCapacitySimulation(CAPACITY_PRESETS.accelerated.inputs);

  assert.equal(conservative.within70PctTarget, true);
  assert.ok(moderate.dailyTotalReads > conservative.dailyTotalReads);
  assert.ok(accelerated.dailyTotalWrites > moderate.dailyTotalWrites);
  assert.ok(accelerated.firstBottleneck.percentUsed > conservative.firstBottleneck.percentUsed);

  const stdProfile = runCapacitySimulation({
    ...CAPACITY_PRESETS.moderate.inputs,
    infraProfile: 'firestore_standard_free',
  });
  const entWritePct =
    moderate.utilization.find((u) => u.key === 'firestore_writes')?.percentUsed ?? 0;
  const stdWritePct =
    stdProfile.utilization.find((u) => u.key === 'firestore_writes')?.percentUsed ?? 0;
  assert.ok(stdWritePct > entWritePct, 'Standard 20k write cap must show higher utilization than Enterprise 40k');

  assert.equal(classifyUtilizationStatus(50, DEFAULT_ALERT_THRESHOLDS), 'ok');
  assert.equal(classifyUtilizationStatus(65, DEFAULT_ALERT_THRESHOLDS), 'tracking');
  assert.equal(classifyUtilizationStatus(82, DEFAULT_ALERT_THRESHOLDS), 'warning');
  assert.equal(classifyUtilizationStatus(91, DEFAULT_ALERT_THRESHOLDS), 'risk');
  assert.equal(classifyUtilizationStatus(97, DEFAULT_ALERT_THRESHOLDS), 'critical');

  const storage = projectStorageByMemberScale([1_000, 5_000, 10_000, 25_000, 50_000], 4, 3);
  assert.equal(storage.length, 5);
  for (let i = 1; i < storage.length; i += 1) {
    assert.ok(storage[i].totalMiB > storage[i - 1].totalMiB);
  }
});

test('bestieJobEngine chunks >35 Besties idempotently, strips id for Firestore rules, and compensates only processed recipients', () => {
  assert.equal(shouldUsePersistentBestieJob(35), false);
  assert.equal(shouldUsePersistentBestieJob(36), true);

  const recipients = Array.from({ length: 60 }, (_, idx) => ({
    eligible: true,
    connectionId: `conn_${idx}`,
    recipientUserId: `user_bestie_${String(idx).padStart(3, '0')}`,
    recipientPublicName: `Bestie ${idx}`,
    rawBestiePoints: 5,
    awardedBestiePoints: 5,
    awardedBestieCopValue: 500,
    monthKey: '2026-12',
    monthlyCap: 500,
    recipientMonthlyCap: 500,
    recipientMonthlyEarnedBefore: 0,
    recipientMonthlyEarnedAfter: 5,
    capReached: false,
    capReachedNow: false,
    cappedPartially: false,
    bonusMultiplierApplied: 1,
  }));

  const multiPlan: MultiBestieRecurringRewardPlan = {
    eligible: true,
    monthKey: '2026-12',
    activeConnectionsEvaluated: 60,
    eligibleRecipientsCount: 60,
    recipients,
    totalRawPoints: 300,
    totalAwardedPoints: 300,
    totalAwardedCopValue: 30_000,
    orderBudgetPoints: 300,
    orderBudgetCop: 30_000,
    proportionalCapApplied: false,
    skippedReasons: [],
    primaryReward: recipients[0],
  };

  const inlineDoneIds = recipients.slice(0, BESTIE_ATOMIC_INLINE_LIMIT).map((r) => r.recipientUserId);
  const job = createInitialBestieRewardJob({
    orderDocId: 'ord_fac_999',
    externalOrderId: 'FAC-999',
    buyerUserId: 'buyer_1',
    buyerDisplayName: 'Camila',
    eligibleSubtotalCop: 500_000,
    multiBestiePlan: multiPlan,
    settings: DEFAULT_PROGRAM_SETTINGS,
    actorUid: 'admin_1',
    actorEmail: 'admin@dulzara.com',
    alreadyProcessedRecipientIds: inlineDoneIds,
  });

  assert.equal(job.totalRecipients, 60);
  assert.equal(job.processedCount, 35);
  assert.equal(job.status, 'pending');

  // Verify Firestore write payload strips `id`
  const payload = buildBestieRewardJobWritePayload(job, { createdAt: 'ts', updatedAt: 'ts' });
  assert.equal('id' in payload, false);

  // Select first chunk (20 of remaining 25)
  const chunk1 = selectNextBestieJobChunk(job, BESTIE_JOB_CHUNK_SIZE);
  assert.equal(chunk1.length, 20);

  // Apply chunk 1 AND verify duplicate recipient retry does NOT double-add points
  const afterChunk1 = applyChunkCompletionToJob(job, [...chunk1, chunk1[0]], []);
  assert.equal(afterChunk1.processedCount, 55);
  assert.equal(afterChunk1.processedPoints, 55 * 5);
  assert.equal(afterChunk1.remainingCount, 5);
  assert.equal(afterChunk1.status, 'processing');

  // Cancellation before last 5 are processed compensates ONLY the 55 already credited
  const compPlan = buildBestieJobCancellationCompensationPlan({
    recipients: job.recipients,
    processedRecipientIds: afterChunk1.processedRecipientIds,
  });
  assert.equal(compPlan.recipientsToCompensate.length, 55);
  assert.equal(compPlan.skippedPendingCount, 5);
  assert.equal(compPlan.totalPointsToReverse, 275);
});

test('ProgramSettings allowlist stays strictly synchronized with firestore.rules and operationalMode gates campaigns', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const match = rulesText.match(/function isValidProgramSettings\(data\)[\s\S]*?hasOnly\(\[([\s\S]*?)\]\)/);
  assert.ok(match, 'isValidProgramSettings hasOnly block must exist in firestore.rules');

  const allowedRuleKeys = new Set(
    Array.from(match[1].matchAll(/'([^']+)'/g)).map((m) => m[1])
  );
  const writePayload = buildProgramSettingsWritePayload(
    {
      ...DEFAULT_PROGRAM_SETTINGS,
      operationalMode: 'optimized',
      capacityAlertTrackingPct: 60,
      capacityAlertWarningPct: 80,
      capacityAlertRiskPct: 90,
      capacityAlertCriticalPct: 95,
    },
    'admin@dulzara.com'
  );

  for (const key of Object.keys(writePayload)) {
    assert.ok(
      allowedRuleKeys.has(key),
      `ProgramSettings key "${key}" is missing from firestore.rules isValidProgramSettings() hasOnly list`
    );
  }

  // Operational modes defer commercial campaigns in high_capacity and emergency
  assert.equal(
    checkOperationAllowedByEmergencyControls(
      { ...DEFAULT_PROGRAM_SETTINGS, operationalMode: 'normal' },
      'campaign'
    ).allowed,
    true
  );
  assert.equal(
    checkOperationAllowedByEmergencyControls(
      { ...DEFAULT_PROGRAM_SETTINGS, operationalMode: 'high_capacity' },
      'campaign'
    ).allowed,
    false
  );
  assert.equal(
    checkOperationAllowedByEmergencyControls(
      { ...DEFAULT_PROGRAM_SETTINGS, operationalMode: 'emergency' },
      'campaign'
    ).allowed,
    false
  );
});
