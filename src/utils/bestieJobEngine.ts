import {
  BestieRewardJobRecord,
  BestieRewardJobRecipientItem,
  ProgramSettings,
} from '../types/loyalty';
import { MultiBestieRecurringRewardPlan } from './bestiesEngine';

/**
 * Maximum number of Besties credited atomically inside the main purchase transaction.
 * Beyond 35 Besties, Firestore transaction size/contention risk rises sharply, so
 * recipients are persisted into `bestieRewardJobs` and processed in resumable,
 * idempotent chunks of 20.
 */
export const BESTIE_ATOMIC_INLINE_LIMIT = 35;
export const BESTIE_JOB_CHUNK_SIZE = 20;

export function buildBestieRewardJobId(orderDocId: string): string {
  const clean = orderDocId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
  return `job_${clean}`;
}

export function buildBestieTransactionId(
  orderDocId: string,
  recipientUserId: string
): string {
  return `tx_${orderDocId}_b_${recipientUserId.slice(0, 12)}`;
}

export function buildBestieNotificationId(
  orderDocId: string,
  recipientUserId: string
): string {
  return `ntf_${orderDocId}_b_${recipientUserId.slice(0, 12)}`;
}

export function shouldUsePersistentBestieJob(eligibleRecipientsCount: number): boolean {
  return eligibleRecipientsCount > BESTIE_ATOMIC_INLINE_LIMIT;
}

export function createInitialBestieRewardJob(params: {
  orderDocId: string;
  externalOrderId: string;
  buyerUserId: string;
  buyerDisplayName: string;
  eligibleSubtotalCop: number;
  multiBestiePlan: MultiBestieRecurringRewardPlan;
  settings: Pick<
    ProgramSettings,
    | 'version'
    | 'copValuePerPoint'
    | 'bestiesCopPerPoint'
    | 'bestiesPointsPerUnit'
    | 'bestiesMaxOrderRewardPercent'
    | 'bestiesMaxOrderRewardCop'
  >;
  actorUid: string;
  actorEmail: string;
  alreadyProcessedRecipientIds?: string[];
}): Omit<BestieRewardJobRecord, 'createdAt' | 'updatedAt'> {
  const processedSet = new Set(params.alreadyProcessedRecipientIds ?? []);
  const recipients: BestieRewardJobRecipientItem[] = params.multiBestiePlan.recipients
    .filter(
      (r) =>
        r.eligible &&
        r.awardedBestiePoints > 0 &&
        Boolean(r.connectionId) &&
        Boolean(r.recipientUserId)
    )
    .map((r) => ({
      connectionId: r.connectionId!,
      recipientUserId: r.recipientUserId!,
      recipientName: (r.recipientPublicName || 'Amiga Bestie').slice(0, 80),
      pointsAwarded: Math.max(0, Math.trunc(r.awardedBestiePoints)),
      copValue: Math.max(0, Math.trunc(r.awardedBestieCopValue)),
      monthKey: r.monthKey,
      ...(r.bonusTierLabel ? { bonusTierLabel: r.bonusTierLabel.slice(0, 48) } : {}),
      ...(r.bonusMultiplierApplied && r.bonusMultiplierApplied > 1
        ? { bonusMultiplier: r.bonusMultiplierApplied }
        : {}),
    }));

  const processedIds = recipients
    .filter((r) => processedSet.has(r.recipientUserId))
    .map((r) => r.recipientUserId);
  const processedPoints = recipients
    .filter((r) => processedSet.has(r.recipientUserId))
    .reduce((acc, r) => acc + r.pointsAwarded, 0);

  const isCompleted = processedIds.length >= recipients.length;

  return {
    id: buildBestieRewardJobId(params.orderDocId),
    orderId: params.orderDocId,
    externalOrderId: params.externalOrderId.slice(0, 80),
    buyerUserId: params.buyerUserId,
    buyerDisplayName: params.buyerDisplayName.slice(0, 100),
    eligibleSubtotalCop: Math.max(0, Math.trunc(params.eligibleSubtotalCop)),
    monthKey: params.multiBestiePlan.monthKey,
    settingsVersion: Math.max(1, Math.trunc(params.settings.version ?? 1)),
    copValuePerPointSnapshot: Math.max(1, Math.trunc(params.settings.copValuePerPoint)),
    orderBudgetCopSnapshot: Math.max(0, Math.trunc(params.multiBestiePlan.orderBudgetCop ?? 0)),
    proportionalCapApplied: Boolean(params.multiBestiePlan.proportionalCapApplied),
    status: isCompleted ? 'completed' : 'pending',
    totalRecipients: recipients.length,
    processedCount: processedIds.length,
    totalPlannedPoints: recipients.reduce((acc, r) => acc + r.pointsAwarded, 0),
    processedPoints,
    recipients,
    processedRecipientIds: processedIds,
    failedRecipientIds: [],
    createdByUid: params.actorUid,
    createdByEmail: params.actorEmail.slice(0, 180),
  };
}

/**
 * Strips document `id` before writing to Firestore so `isValidBestieRewardJob` allowlist passes strictly.
 */
export function buildBestieRewardJobWritePayload(
  job: Omit<BestieRewardJobRecord, 'createdAt' | 'updatedAt'>,
  timestamps: { createdAt: unknown; updatedAt: unknown }
): Record<string, unknown> {
  const { id: _ignoreId, ...rest } = job;
  return {
    ...rest,
    createdAt: timestamps.createdAt,
    updatedAt: timestamps.updatedAt,
  };
}

export function selectNextBestieJobChunk(
  job: Pick<BestieRewardJobRecord, 'status' | 'recipients' | 'processedRecipientIds'>,
  chunkSize = BESTIE_JOB_CHUNK_SIZE
): BestieRewardJobRecipientItem[] {
  if (job.status === 'completed' || job.status === 'cancelled') {
    return [];
  }
  const doneSet = new Set(job.processedRecipientIds ?? []);
  const pending = (job.recipients ?? []).filter(
    (r) => !doneSet.has(r.recipientUserId)
  );
  return pending.slice(0, Math.max(1, Math.min(50, Math.trunc(chunkSize))));
}

export function applyChunkCompletionToJob(
  job: Pick<
    BestieRewardJobRecord,
    | 'status'
    | 'recipients'
    | 'processedRecipientIds'
    | 'failedRecipientIds'
    | 'processedPoints'
    | 'totalRecipients'
  >,
  newlyProcessed: BestieRewardJobRecipientItem[],
  failedIds: string[] = [],
  lastError?: string
): {
  status: BestieRewardJobRecord['status'];
  processedRecipientIds: string[];
  failedRecipientIds: string[];
  processedCount: number;
  processedPoints: number;
  remainingCount: number;
  lastError?: string;
} {
  const doneSet = new Set(job.processedRecipientIds ?? []);
  let addedPoints = 0;
  for (const item of newlyProcessed) {
    if (!doneSet.has(item.recipientUserId)) {
      doneSet.add(item.recipientUserId);
      addedPoints += Math.max(0, Math.trunc(item.pointsAwarded));
    }
  }
  const failSet = new Set(job.failedRecipientIds ?? []);
  for (const fid of failedIds) {
    if (!doneSet.has(fid)) failSet.add(fid);
  }
  for (const okId of doneSet) {
    failSet.delete(okId);
  }

  const processedRecipientIds = Array.from(doneSet);
  const failedRecipientIds = Array.from(failSet);
  const total = Math.max(job.totalRecipients, (job.recipients ?? []).length);
  const remainingCount = Math.max(0, total - processedRecipientIds.length);
  const nextStatus: BestieRewardJobRecord['status'] =
    job.status === 'cancelled'
      ? 'cancelled'
      : remainingCount === 0
        ? 'completed'
        : failedRecipientIds.length > 0
          ? 'paused'
          : 'processing';

  return {
    status: nextStatus,
    processedRecipientIds,
    failedRecipientIds,
    processedCount: processedRecipientIds.length,
    processedPoints: Math.max(0, Math.trunc(job.processedPoints)) + addedPoints,
    remainingCount,
    ...(lastError ? { lastError: lastError.slice(0, 300) } : {}),
  };
}

/**
 * Computes exact compensation when an order is cancelled while a Bestie job is
 * pending or partially processed: only already-credited recipients are reversed,
 * and pending recipients are cancelled without ever receiving points.
 */
export function buildBestieJobCancellationCompensationPlan(
  job: Pick<BestieRewardJobRecord, 'recipients' | 'processedRecipientIds'>
): {
  recipientsToCompensate: BestieRewardJobRecipientItem[];
  skippedPendingCount: number;
  totalPointsToReverse: number;
} {
  const doneSet = new Set(job.processedRecipientIds ?? []);
  const recipientsToCompensate = (job.recipients ?? []).filter((r) =>
    doneSet.has(r.recipientUserId)
  );
  const skippedPendingCount = Math.max(
    0,
    (job.recipients ?? []).length - recipientsToCompensate.length
  );
  const totalPointsToReverse = recipientsToCompensate.reduce(
    (acc, r) => acc + Math.max(0, Math.trunc(r.pointsAwarded)),
    0
  );
  return {
    recipientsToCompensate,
    skippedPendingCount,
    totalPointsToReverse,
  };
}
