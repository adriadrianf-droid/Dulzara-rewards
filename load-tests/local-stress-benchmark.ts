// ============================================================================
// Dulzara Rewards — Safe Local Stress & Concurrency Benchmark
// Runs strictly against local Express server (http://localhost:3000) and pure
// in-memory loyalty/Besties/capacity engines.
// ZERO production Firebase reads/writes are executed by this script!
// ============================================================================

import { performance } from 'node:perf_hooks';
import { DEFAULT_PROGRAM_SETTINGS } from '../src/utils/loyaltyRules';
import { computePurchaseCreditPlan } from '../src/utils/operationsEngine';
import {
  BESTIE_ATOMIC_INLINE_LIMIT,
  BESTIE_JOB_CHUNK_SIZE,
  applyChunkCompletionToJob,
  buildBestieJobCancellationCompensationPlan,
  createInitialBestieRewardJob,
  selectNextBestieJobChunk,
} from '../src/utils/bestieJobEngine';
import {
  CAPACITY_PRESETS,
  projectStorageByMemberScale,
  runCapacitySimulation,
} from '../src/utils/capacitySimulator';
import type { BestieConnectionRecord, BestieProfileRecord, LoyaltyAccount } from '../src/types/loyalty';

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function runHttpConcurrencyStage(url: string, concurrency: number, totalRequests: number) {
  const latencies: number[] = [];
  let okCount = 0;
  let rateLimitedCount = 0;
  let errorCount = 0;
  let retryAfterSeen = false;

  const startAll = performance.now();
  let launched = 0;

  async function worker() {
    while (launched < totalRequests) {
      const idx = launched;
      launched += 1;
      if (idx >= totalRequests) break;
      const t0 = performance.now();
      try {
        const res = await fetch(url);
        await res.text();
        const elapsed = performance.now() - t0;
        latencies.push(elapsed);
        if (res.status === 200) {
          okCount += 1;
        } else if (res.status === 429) {
          rateLimitedCount += 1;
          if (res.headers.get('retry-after')) retryAfterSeen = true;
        } else {
          errorCount += 1;
        }
      } catch {
        errorCount += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const totalSec = Math.max(0.001, (performance.now() - startAll) / 1000);
  latencies.sort((a, b) => a - b);
  const avg = latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length);

  return {
    concurrency,
    totalRequests,
    okCount,
    rateLimitedCount,
    errorCount,
    retryAfterSeen,
    rps: Number((totalRequests / totalSec).toFixed(1)),
    avgMs: Number(avg.toFixed(2)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
  };
}

function runCoreEngineStressBenchmark() {
  // 1. 5,000 purchase credit computations with 15 Besties each
  const connections15: BestieConnectionRecord[] = Array.from({ length: 15 }, (_, idx) => ({
    id: `conn_${idx}`,
    memberIds: ['buyer_1', `bestie_${idx}`],
    memberAId: 'buyer_1',
    memberAName: 'Compradora',
    memberAInitials: 'CO',
    memberBId: `bestie_${idx}`,
    memberBName: `Bestie ${idx}`,
    memberBInitials: 'BE',
    status: 'active',
    totalPointsEarnedByA: 0,
    totalPointsEarnedByB: 0,
    totalOrdersLinked: 0,
  }));

  const profiles15: Record<string, BestieProfileRecord> = {};
  for (let i = 0; i < 15; i += 1) {
    profiles15[`bestie_${i}`] = {
      userId: `bestie_${i}`,
      personalCode: `BST${String(i).padStart(4, '0')}`,
      publicName: `Bestie ${i}`,
      initials: 'BE',
      activeConnectionId: `conn_${i}`,
      activeBestieUserId: 'buyer_1',
      activeBestieName: 'Compradora',
      activeBestieInitials: 'CO',
      activeConnectionsCount: 1,
      lifetimeBestiePointsEarned: 0,
      currentMonthKey: '2026-12',
      currentMonthBestiePointsEarned: 0,
      unlinksCount: 0,
    };
  }

  const buyerAccount: LoyaltyAccount = {
    userId: 'buyer_1',
    availablePoints: 50,
    pendingPoints: 0,
    reservedPoints: 0,
    lifetimePointsEarned: 50,
    lifetimePointsRedeemed: 0,
    qualifyingSpend12mCop: 100_000,
    ordersCount: 1,
    totalSpendCop: 100_000,
    averageTicketCop: 100_000,
    tierId: 'sweet',
    referralsCompletedCount: 0,
  };

  const purchaseLatencies: number[] = [];
  let negativeBalances = 0;
  let invalidPlans = 0;

  const t0All = performance.now();
  for (let i = 0; i < 2_000; i += 1) {
    const t0 = performance.now();
    const plan = computePurchaseCreditPlan({
      invoiceNumber: `FAC-BENCH-${i}`,
      eligibleSubtotalCop: 120_000 + (i % 5) * 35_000,
      buyerUserId: 'buyer_1',
      buyerAccount,
      pendingReferral: null,
      activeBestieConnections: connections15,
      bestieProfilesByUid: profiles15,
      settings: DEFAULT_PROGRAM_SETTINGS,
    });
    purchaseLatencies.push(performance.now() - t0);
    if (!plan.valid) invalidPlans += 1;
    if (plan.newAvailablePoints < 0) negativeBalances += 1;
  }
  const purchaseElapsedMs = Number((performance.now() - t0All).toFixed(2));
  purchaseLatencies.sort((a, b) => a - b);

  // 2. 100-Besties chunked job idempotency & duplicate-retry stress test
  const connections100: BestieConnectionRecord[] = Array.from({ length: 100 }, (_, idx) => ({
    id: `conn100_${idx}`,
    memberIds: ['buyer_vip', `bestie100_${idx}`],
    memberAId: 'buyer_vip',
    memberAName: 'VIP Buyer',
    memberAInitials: 'VB',
    memberBId: `bestie100_${idx}`,
    memberBName: `Bestie ${idx}`,
    memberBInitials: 'BE',
    status: 'active',
    totalPointsEarnedByA: 0,
    totalPointsEarnedByB: 0,
    totalOrdersLinked: 0,
  }));
  const profiles100: Record<string, BestieProfileRecord> = {};
  for (let i = 0; i < 100; i += 1) {
    profiles100[`bestie100_${i}`] = {
      userId: `bestie100_${i}`,
      personalCode: `B100${String(i).padStart(3, '0')}`,
      publicName: `Bestie ${i}`,
      initials: 'BE',
      activeConnectionId: `conn100_${i}`,
      activeBestieUserId: 'buyer_vip',
      activeBestieName: 'VIP Buyer',
      activeBestieInitials: 'VB',
      activeConnectionsCount: 1,
      lifetimeBestiePointsEarned: 0,
      currentMonthKey: '2026-12',
      currentMonthBestiePointsEarned: 0,
      unlinksCount: 0,
    };
  }

  const bigPlan = computePurchaseCreditPlan({
    invoiceNumber: 'FAC-100-BESTIES',
    eligibleSubtotalCop: 400_000,
    buyerUserId: 'buyer_vip',
    buyerAccount,
    pendingReferral: null,
    activeBestieConnections: connections100,
    bestieProfilesByUid: profiles100,
    settings: { ...DEFAULT_PROGRAM_SETTINGS, bestiesMaxOrderRewardPercent: 100, bestiesMaxOrderRewardCop: 500_000 },
  });

  const inlineIds = bigPlan.multiBestieRewards.recipients
    .filter((r) => r.eligible && r.awardedBestiePoints > 0)
    .slice(0, BESTIE_ATOMIC_INLINE_LIMIT)
    .map((r) => r.recipientUserId!);

  let jobState = createInitialBestieRewardJob({
    orderDocId: 'ord_fac_100_besties',
    externalOrderId: 'FAC-100-BESTIES',
    buyerUserId: 'buyer_vip',
    buyerDisplayName: 'VIP Buyer',
    eligibleSubtotalCop: 400_000,
    multiBestiePlan: bigPlan.multiBestieRewards,
    settings: DEFAULT_PROGRAM_SETTINGS,
    actorUid: 'bench_admin',
    actorEmail: 'bench@dulzara.com',
    alreadyProcessedRecipientIds: inlineIds,
  });

  let duplicateCreditsDetected = 0;
  let chunksProcessed = 0;
  while (jobState.status !== 'completed' && chunksProcessed < 10) {
    const chunk = selectNextBestieJobChunk(jobState, BESTIE_JOB_CHUNK_SIZE);
    if (chunk.length === 0) break;
    // Deliberately inject duplicate items from the same chunk to assert idempotency
    const withDuplicates = [...chunk, ...chunk.slice(0, 5)];
    const prevPoints = jobState.processedPoints;
    const expectedAdded = chunk.reduce((acc, c) => acc + c.pointsAwarded, 0);
    const next = applyChunkCompletionToJob(jobState, withDuplicates, []);
    if (next.processedPoints - prevPoints !== expectedAdded) {
      duplicateCreditsDetected += 1;
    }
    jobState = {
      ...jobState,
      status: next.status,
      processedRecipientIds: next.processedRecipientIds,
      failedRecipientIds: next.failedRecipientIds,
      processedCount: next.processedCount,
      processedPoints: next.processedPoints,
    };
    chunksProcessed += 1;
  }

  const fullCompensation = buildBestieJobCancellationCompensationPlan(jobState);

  return {
    purchaseComputations: 2_000,
    totalElapsedMs: purchaseElapsedMs,
    p50Ms: percentile(purchaseLatencies, 50),
    p95Ms: percentile(purchaseLatencies, 95),
    p99Ms: percentile(purchaseLatencies, 99),
    invalidPlans,
    negativeBalances,
    bestie100Job: {
      totalRecipients: jobState.totalRecipients,
      processedCount: jobState.processedCount,
      chunksProcessed,
      status: jobState.status,
      duplicateCreditsDetected,
      totalPointsPlanned: jobState.totalPlannedPoints,
      totalPointsCredited: jobState.processedPoints,
      compensationExactMatch:
        fullCompensation.totalPointsToReverse === jobState.processedPoints &&
        fullCompensation.skippedPendingCount === 0,
    },
  };
}

async function main() {
  console.log('=== DULZARA REWARDS — LOCAL ISOLATED BENCHMARK (ZERO PROD FIREBASE CALLS) ===');
  const memBefore = process.memoryUsage();
  const cpuBefore = process.cpuUsage();

  // 1. Local HTTP concurrency sweep on Express /api/health
  const httpStages = [];
  for (const [concurrency, total] of [
    [10, 100],
    [50, 250],
    [100, 400],
    [250, 500],
  ]) {
    const res = await runHttpConcurrencyStage(`${BASE_URL}/api/health`, concurrency, total);
    httpStages.push(res);
  }

  // 2. Verify rate limiter returns HTTP 429 + Retry-After header when threshold is exceeded
  const rlCheck = await runHttpConcurrencyStage(
    `${BASE_URL}/api/operations/validate-purchase`,
    25,
    40
  );

  // 3. Pure financial & 100-Besties engine stress test
  const engineStats = runCoreEngineStressBenchmark();

  // 4. Capacity & storage projections across 100 -> 50,000 members
  const scaleSimulations = {
    conservative_1k: runCapacitySimulation(CAPACITY_PRESETS.conservative.inputs),
    moderate_5k: runCapacitySimulation(CAPACITY_PRESETS.moderate.inputs),
    accelerated_10k: runCapacitySimulation(CAPACITY_PRESETS.accelerated.inputs),
    storageByScale: projectStorageByMemberScale([100, 1_000, 5_000, 10_000, 25_000, 50_000], 4, 3),
  };

  const memAfter = process.memoryUsage();
  const cpuAfter = process.cpuUsage(cpuBefore);

  const report = {
    measuredAt: new Date().toISOString(),
    targetUrl: BASE_URL,
    note: 'Local isolated Express + pure engine benchmark (does NOT touch production Firebase).',
    httpHealthConcurrency: httpStages,
    rateLimitGuardCheck: {
      endpoint: '/api/operations/validate-purchase (unauthenticated burst)',
      totalRequests: rlCheck.totalRequests,
      p95Ms: rlCheck.p95Ms,
      rateLimited429Count: rlCheck.rateLimitedCount,
      retryAfterHeaderObserved: rlCheck.retryAfterSeen,
    },
    engineStress: engineStats,
    processResources: {
      rssBeforeMiB: Number((memBefore.rss / (1024 * 1024)).toFixed(1)),
      rssAfterMiB: Number((memAfter.rss / (1024 * 1024)).toFixed(1)),
      heapUsedAfterMiB: Number((memAfter.heapUsed / (1024 * 1024)).toFixed(1)),
      cpuUserMs: Number((cpuAfter.user / 1000).toFixed(1)),
      cpuSystemMs: Number((cpuAfter.system / 1000).toFixed(1)),
    },
    scaleCapacityProjections: {
      conservative_1k: {
        dau: scaleSimulations.conservative_1k.dailyActiveUsers,
        dailyReads: scaleSimulations.conservative_1k.dailyTotalReads,
        dailyWrites: scaleSimulations.conservative_1k.dailyTotalWrites,
        maxUtilPct: scaleSimulations.conservative_1k.maxUtilizationPercent,
        firstBottleneck: scaleSimulations.conservative_1k.firstBottleneck.label,
      },
      moderate_5k: {
        dau: scaleSimulations.moderate_5k.dailyActiveUsers,
        dailyReads: scaleSimulations.moderate_5k.dailyTotalReads,
        dailyWrites: scaleSimulations.moderate_5k.dailyTotalWrites,
        maxUtilPct: scaleSimulations.moderate_5k.maxUtilizationPercent,
        firstBottleneck: scaleSimulations.moderate_5k.firstBottleneck.label,
      },
      accelerated_10k: {
        dau: scaleSimulations.accelerated_10k.dailyActiveUsers,
        dailyReads: scaleSimulations.accelerated_10k.dailyTotalReads,
        dailyWrites: scaleSimulations.accelerated_10k.dailyTotalWrites,
        maxUtilPct: scaleSimulations.accelerated_10k.maxUtilizationPercent,
        firstBottleneck: scaleSimulations.accelerated_10k.firstBottleneck.label,
      },
      storageByScale: scaleSimulations.storageByScale,
    },
  };

  console.log(JSON.stringify(report, null, 2));
}

void main();
