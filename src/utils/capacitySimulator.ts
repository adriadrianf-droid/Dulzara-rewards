// ============================================================================
// Dulzara Rewards — Growth, Quota & Storage Capacity Simulator (Pure Math)
// Distinguishes Google AI Studio Firestore Enterprise Free Pool vs Firestore Standard
// ============================================================================

export type InfraProfileId =
  | 'ai_studio_enterprise_free'
  | 'firestore_standard_free';

export type EmailProviderProfileId = 'none' | 'brevo_free' | 'resend_free';

export interface InfraLimitsProfile {
  id: InfraProfileId;
  label: string;
  readQuotaDaily: number;
  readQuotaUnitLabel: string;
  writeQuotaDaily: number;
  writeQuotaUnitLabel: string;
  realtimeQuotaDaily: number | null;
  storageLimitMiB: number; // 1 GiB = 1024 MiB
  monthlyEgressLimitMiB: number; // 10 GiB = 10240 MiB
  authDailyActiveUsersLimit: number; // 3,000 DAU Spark Identity Platform Tier 1
  authVerificationEmailsDaily: number; // 1,000 / day
  authPasswordResetEmailsDaily: number; // 150 / day
  authCreationsPerHourPerIp: number; // 100 / hour / IP
}

export const INFRA_PROFILES: Record<InfraProfileId, InfraLimitsProfile> = {
  ai_studio_enterprise_free: {
    id: 'ai_studio_enterprise_free',
    label: 'Google AI Studio · Firestore Enterprise (Grupo de cuotas gratuitas)',
    readQuotaDaily: 50_000,
    readQuotaUnitLabel: 'unidades de lectura / día (bloques de 4 KiB)',
    writeQuotaDaily: 40_000,
    writeQuotaUnitLabel: 'unidades de escritura / día (bloques de 1 KiB)',
    realtimeQuotaDaily: 50_000,
    storageLimitMiB: 1024,
    monthlyEgressLimitMiB: 10_240,
    authDailyActiveUsersLimit: 3_000,
    authVerificationEmailsDaily: 1_000,
    authPasswordResetEmailsDaily: 150,
    authCreationsPerHourPerIp: 100,
  },
  firestore_standard_free: {
    id: 'firestore_standard_free',
    label: 'Firebase Spark · Firestore Standard gratuito',
    readQuotaDaily: 50_000,
    readQuotaUnitLabel: 'lecturas de documentos / día',
    writeQuotaDaily: 20_000,
    writeQuotaUnitLabel: 'escrituras de documentos / día',
    realtimeQuotaDaily: null,
    storageLimitMiB: 1024,
    monthlyEgressLimitMiB: 10_240,
    authDailyActiveUsersLimit: 3_000,
    authVerificationEmailsDaily: 1_000,
    authPasswordResetEmailsDaily: 150,
    authCreationsPerHourPerIp: 100,
  },
};

export const EMAIL_PROVIDER_DAILY_LIMITS: Record<
  EmailProviderProfileId,
  { label: string; dailyLimit: number; monthlyLimit: number }
> = {
  none: { label: 'Sin proveedor comercial configurado', dailyLimit: 0, monthlyLimit: 0 },
  brevo_free: { label: 'Brevo Free (SMTP/API)', dailyLimit: 300, monthlyLimit: 9_000 },
  resend_free: { label: 'Resend Free', dailyLimit: 100, monthlyLimit: 3_000 },
};

export interface CapacitySimulationInputs {
  infraProfile: InfraProfileId;
  emailProvider: EmailProviderProfileId;
  registeredMembers: number;
  dauPercent: number; // % of registered members active per day
  sessionsPerActiveMember: number;
  readsPerSession: number;
  newRegistrationsPerDay: number;
  writesPerRegistration: number;
  dailyOrders: number;
  dailyRedemptions: number;
  avgBestiesPerBuyer: number;
  writesPerOrdinaryOrder: number;
  notificationsPerOrder: number;
  dailyAuthVerifyEmails: number;
  dailyAuthResetEmails: number;
  dailyCommercialEmails: number;
  adminDailyReads: number;
  adminDailyWrites: number;
  monthlyGrowthPercent: number;
  avgOrdersPerMemberLifetime: number;
}

export const CAPACITY_PRESETS: Record<
  'conservative' | 'moderate' | 'accelerated',
  { label: string; description: string; inputs: CapacitySimulationInputs }
> = {
  conservative: {
    label: 'Conservador (1.000 clientas)',
    description: 'Crecimiento orgánico estable con 1.000 clientas registradas y 8% activas diarias.',
    inputs: {
      infraProfile: 'ai_studio_enterprise_free',
      emailProvider: 'brevo_free',
      registeredMembers: 1_000,
      dauPercent: 8,
      sessionsPerActiveMember: 1.4,
      readsPerSession: 4,
      newRegistrationsPerDay: 15,
      writesPerRegistration: 5,
      dailyOrders: 35,
      dailyRedemptions: 8,
      avgBestiesPerBuyer: 2,
      writesPerOrdinaryOrder: 6,
      notificationsPerOrder: 1,
      dailyAuthVerifyEmails: 15,
      dailyAuthResetEmails: 4,
      dailyCommercialEmails: 80,
      adminDailyReads: 800,
      adminDailyWrites: 150,
      monthlyGrowthPercent: 12,
      avgOrdersPerMemberLifetime: 3,
    },
  },
  moderate: {
    label: 'Moderado (5.000 clientas)',
    description: 'Marca consolidada con 5.000 clientas, 10% DAU y campañas semanales.',
    inputs: {
      infraProfile: 'ai_studio_enterprise_free',
      emailProvider: 'brevo_free',
      registeredMembers: 5_000,
      dauPercent: 10,
      sessionsPerActiveMember: 1.6,
      readsPerSession: 4.5,
      newRegistrationsPerDay: 50,
      writesPerRegistration: 5,
      dailyOrders: 140,
      dailyRedemptions: 35,
      avgBestiesPerBuyer: 3,
      writesPerOrdinaryOrder: 6,
      notificationsPerOrder: 1,
      dailyAuthVerifyEmails: 55,
      dailyAuthResetEmails: 18,
      dailyCommercialEmails: 220,
      adminDailyReads: 2_500,
      adminDailyWrites: 450,
      monthlyGrowthPercent: 20,
      avgOrdersPerMemberLifetime: 4,
    },
  },
  accelerated: {
    label: 'Crecimiento acelerado (10.000 clientas)',
    description: 'Campañas virales Besties con 10.000 clientas, 14% DAU y alto volumen diario.',
    inputs: {
      infraProfile: 'ai_studio_enterprise_free',
      emailProvider: 'brevo_free',
      registeredMembers: 10_000,
      dauPercent: 14,
      sessionsPerActiveMember: 2.0,
      readsPerSession: 5,
      newRegistrationsPerDay: 140,
      writesPerRegistration: 5,
      dailyOrders: 360,
      dailyRedemptions: 90,
      avgBestiesPerBuyer: 5,
      writesPerOrdinaryOrder: 6,
      notificationsPerOrder: 1,
      dailyAuthVerifyEmails: 150,
      dailyAuthResetEmails: 55,
      dailyCommercialEmails: 300,
      adminDailyReads: 5_000,
      adminDailyWrites: 1_000,
      monthlyGrowthPercent: 35,
      avgOrdersPerMemberLifetime: 5,
    },
  },
};

export interface ResourceUtilizationItem {
  key:
    | 'firestore_reads'
    | 'firestore_writes'
    | 'firestore_storage'
    | 'firestore_egress'
    | 'auth_dau'
    | 'auth_verify_emails'
    | 'auth_reset_emails'
    | 'commercial_emails';
  label: string;
  used: number;
  limit: number;
  unit: string;
  percentUsed: number;
  remainingMargin: number;
  status: 'ok' | 'tracking' | 'warning' | 'risk' | 'critical';
  remediation: string;
}

export interface StorageScaleProjection {
  members: number;
  profilesMiB: number;
  ordersAndLedgerMiB: number;
  bestiesAndReferralsMiB: number;
  notificationsAndAuditMiB: number;
  indexOverheadMiB: number;
  totalMiB: number;
  percentOf1GiB: number;
}

export interface CapacitySimulationResult {
  profile: InfraLimitsProfile;
  dailyActiveUsers: number;
  dailyMemberReads: number;
  dailyTotalReads: number;
  dailyTotalWrites: number;
  estimatedStorageMiB: number;
  estimatedMonthlyEgressMiB: number;
  writesPerOrderWithBesties: number;
  utilization: ResourceUtilizationItem[];
  maxUtilizationPercent: number;
  within70PctTarget: boolean;
  firstBottleneck: ResourceUtilizationItem;
  monthsUntil70Pct: number | null;
  monthsUntil100Pct: number | null;
  estimatedBlazeMonthlyUsd: number;
  risks: string[];
  recommendations: string[];
}

export interface PreventiveAlertThresholds {
  trackingPct: number; // default 60
  warningPct: number; // default 80
  riskPct: number; // default 90
  criticalPct: number; // default 95
}

export const DEFAULT_ALERT_THRESHOLDS: PreventiveAlertThresholds = {
  trackingPct: 60,
  warningPct: 80,
  riskPct: 90,
  criticalPct: 95,
};

export function classifyUtilizationStatus(
  percentUsed: number,
  thresholds: PreventiveAlertThresholds = DEFAULT_ALERT_THRESHOLDS
): ResourceUtilizationItem['status'] {
  if (percentUsed >= thresholds.criticalPct) return 'critical';
  if (percentUsed >= thresholds.riskPct) return 'risk';
  if (percentUsed >= thresholds.warningPct) return 'warning';
  if (percentUsed >= thresholds.trackingPct) return 'tracking';
  return 'ok';
}

/**
 * Estimates Firestore document + index storage footprint in MiB for given member scale.
 * Average measured sizes based on Dulzara Rewards schemas:
 * - users + loyaltyAccounts + consentRecords + bestieDirectory + bestieProfile ≈ 3.4 KiB / member
 * - orders + pointsTransactions + analytics ≈ 1.4 KiB / order
 * - bestieConnections + referrals + redemptions ≈ 1.8 KiB / member
 * - notifications + auditLogs ≈ 1.6 KiB / member
 * - Composite + single-field index overhead ≈ 55% of raw document bytes
 */
export function projectStorageByMemberScale(
  scales: number[] = [1_000, 5_000, 10_000, 25_000, 50_000],
  avgOrdersPerMember = 4,
  avgBestiesPerMember = 3
): StorageScaleProjection[] {
  const safeOrders = Math.max(0.5, avgOrdersPerMember);
  const safeBesties = Math.max(0, avgBestiesPerMember);

  return scales.map((members) => {
    const m = Math.max(1, Math.trunc(members));
    const profilesKiB = m * 3.4;
    const ordersAndLedgerKiB = m * safeOrders * 1.45;
    const bestiesAndReferralsKiB = m * (0.9 + safeBesties * 0.45);
    const notificationsAndAuditKiB = m * (0.8 + safeOrders * 0.35);
    const rawTotalKiB =
      profilesKiB +
      ordersAndLedgerKiB +
      bestiesAndReferralsKiB +
      notificationsAndAuditKiB;
    const indexOverheadKiB = rawTotalKiB * 0.55;
    const totalMiB = (rawTotalKiB + indexOverheadKiB) / 1024;

    return {
      members: m,
      profilesMiB: Number((profilesKiB / 1024).toFixed(2)),
      ordersAndLedgerMiB: Number((ordersAndLedgerKiB / 1024).toFixed(2)),
      bestiesAndReferralsMiB: Number((bestiesAndReferralsKiB / 1024).toFixed(2)),
      notificationsAndAuditMiB: Number((notificationsAndAuditKiB / 1024).toFixed(2)),
      indexOverheadMiB: Number((indexOverheadKiB / 1024).toFixed(2)),
      totalMiB: Number(totalMiB.toFixed(2)),
      percentOf1GiB: Number(((totalMiB / 1024) * 100).toFixed(1)),
    };
  });
}

export function runCapacitySimulation(
  raw: CapacitySimulationInputs,
  thresholds: PreventiveAlertThresholds = DEFAULT_ALERT_THRESHOLDS
): CapacitySimulationResult {
  const profile =
    INFRA_PROFILES[raw.infraProfile] ?? INFRA_PROFILES.ai_studio_enterprise_free;
  const emailProfile =
    EMAIL_PROVIDER_DAILY_LIMITS[raw.emailProvider] ??
    EMAIL_PROVIDER_DAILY_LIMITS.none;

  const members = Math.max(1, Math.trunc(raw.registeredMembers));
  const dau = Math.max(1, Math.round((members * Math.max(0.1, raw.dauPercent)) / 100));
  const sessionsPerUser = Math.max(0.5, raw.sessionsPerActiveMember);
  const readsPerSession = Math.max(1, raw.readsPerSession);

  // Enterprise billing reads in 4 KiB units (a typical Dulzara doc is ~0.5–1.5 KiB -> ~1 unit per doc read;
  // write units are 1 KiB -> a typical doc write averages ~1.15 units on Enterprise, 1.0 on Standard).
  const writeUnitFactor =
    profile.id === 'ai_studio_enterprise_free' ? 1.15 : 1.0;

  // Reads: member sessions + order/admin lookups + redemption checks
  const dailyMemberReads = Math.round(dau * sessionsPerUser * readsPerSession);
  const orderReadOverhead = Math.round(
    raw.dailyOrders * (4 + Math.min(35, Math.max(0, raw.avgBestiesPerBuyer)) * 2)
  );
  const redemptionReadOverhead = Math.round(raw.dailyRedemptions * 4);
  const dailyTotalReads = Math.round(
    dailyMemberReads +
      orderReadOverhead +
      redemptionReadOverhead +
      Math.max(0, raw.adminDailyReads)
  );

  // Writes: registrations + orders (buyer + ledger + notif + analytics + audit + 4 writes per Bestie) + redemptions + admin
  const writesPerOrderWithBesties =
    Math.max(1, raw.writesPerOrdinaryOrder) +
    Math.max(0, raw.notificationsPerOrder) +
    Math.max(0, raw.avgBestiesPerBuyer) * 4;
  const rawDailyWrites =
    Math.max(0, raw.newRegistrationsPerDay) * Math.max(1, raw.writesPerRegistration) +
    Math.max(0, raw.dailyOrders) * writesPerOrderWithBesties +
    Math.max(0, raw.dailyRedemptions) * 5 +
    Math.max(0, raw.adminDailyWrites);
  const dailyTotalWrites = Math.round(rawDailyWrites * writeUnitFactor);

  // Storage & Egress
  const [storageProj] = projectStorageByMemberScale(
    [members],
    Math.max(1, raw.avgOrdersPerMemberLifetime),
    Math.max(0, raw.avgBestiesPerBuyer)
  );
  const estimatedStorageMiB = storageProj.totalMiB;
  // Average ~1.8 KiB payload per read + response headers across 30 days
  const estimatedMonthlyEgressMiB = Number(
    (((dailyTotalReads * 1.8) / 1024) * 30).toFixed(1)
  );

  const buildItem = (
    key: ResourceUtilizationItem['key'],
    label: string,
    used: number,
    limit: number,
    unit: string,
    remediation: string
  ): ResourceUtilizationItem => {
    const safeLimit = Math.max(1, limit);
    const pct = limit <= 0 ? (used > 0 ? 100 : 0) : Number(((used / safeLimit) * 100).toFixed(1));
    return {
      key,
      label,
      used: Number(used.toFixed(1)),
      limit,
      unit,
      percentUsed: pct,
      remainingMargin: Math.max(0, Number((limit - used).toFixed(1))),
      status: classifyUtilizationStatus(pct, thresholds),
      remediation,
    };
  };

  const utilization: ResourceUtilizationItem[] = [
    buildItem(
      'firestore_reads',
      'Firestore · Lecturas diarias',
      dailyTotalReads,
      profile.readQuotaDaily,
      profile.readQuotaUnitLabel,
      'Activar Modo Optimizado/Capacidad elevada, aumentar TTL de caché de configuración y reducir refrescos en panel admin.'
    ),
    buildItem(
      'firestore_writes',
      'Firestore · Escrituras diarias',
      dailyTotalWrites,
      profile.writeQuotaDaily,
      profile.writeQuotaUnitLabel,
      'Revisar tope de Besties por compra, evitar escrituras cosméticas y evaluar plan Blaze si supera el 70% sostenido.'
    ),
    buildItem(
      'firestore_storage',
      'Firestore · Almacenamiento proyectado',
      estimatedStorageMiB,
      profile.storageLimitMiB,
      'MiB (límite 1.024 MiB = 1 GiB)',
      'Archivar notificaciones antiguas y logs técnicos secundarios sin eliminar historial financiero ni auditoría.'
    ),
    buildItem(
      'firestore_egress',
      'Firestore · Transferencia saliente mensual',
      estimatedMonthlyEgressMiB,
      profile.monthlyEgressLimitMiB,
      'MiB / mes (límite 10 GiB)',
      'Mantener paginación de 15–25 registros y caché local aislada por clienta.'
    ),
    buildItem(
      'auth_dau',
      'Firebase Auth · Clientas activas diarias (DAU)',
      dau,
      profile.authDailyActiveUsersLimit,
      'DAU (límite Spark 3.000 DAU)',
      'Migrar a plan Blaze (50.000 MAU gratuitos en Identity Platform) antes de superar 2.100 DAU.'
    ),
    buildItem(
      'auth_verify_emails',
      'Auth · Correos de verificación diarios',
      Math.max(0, raw.dailyAuthVerifyEmails),
      profile.authVerificationEmailsDaily,
      'correos / día',
      'Mantener cooldown de 60s y no reenviar verificación automáticamente en cada inicio de sesión.'
    ),
    buildItem(
      'auth_reset_emails',
      'Auth · Correos de recuperación diarios',
      Math.max(0, raw.dailyAuthResetEmails),
      profile.authPasswordResetEmailsDaily,
      'correos / día (cuota crítica Spark: 150)',
      'Mantener cooldown de 90s y considerar proveedor SMTP personalizado si los resets superan 100/día.'
    ),
  ];

  if (emailProfile.dailyLimit > 0 || raw.dailyCommercialEmails > 0) {
    utilization.push(
      buildItem(
        'commercial_emails',
        `Email comercial (${emailProfile.label})`,
        Math.max(0, raw.dailyCommercialEmails),
        emailProfile.dailyLimit,
        'correos / día',
        'Segmentar campañas en lotes diarios por debajo del límite gratuito o ampliar el plan del proveedor de correo.'
      )
    );
  }

  const sortedByUsage = [...utilization].sort(
    (a, b) => b.percentUsed - a.percentUsed
  );
  const firstBottleneck = sortedByUsage[0];
  const maxUtilizationPercent = firstBottleneck.percentUsed;
  const within70PctTarget = maxUtilizationPercent < 70;

  // Compound growth projection to 70% and 100%
  const growthRate = Math.max(0, raw.monthlyGrowthPercent) / 100;
  const computeMonthsToTarget = (targetPct: number): number | null => {
    if (maxUtilizationPercent >= targetPct) return 0;
    if (growthRate <= 0 || maxUtilizationPercent <= 0) return null;
    const months = Math.log(targetPct / maxUtilizationPercent) / Math.log(1 + growthRate);
    return Number.isFinite(months) ? Math.max(1, Math.ceil(months)) : null;
  };

  // Approximate Blaze pay-as-you-go monthly bill above free tier (USD)
  const billableReadsPerMonth = Math.max(
    0,
    (dailyTotalReads - 50_000) * 30
  );
  const billableWritesPerMonth = Math.max(
    0,
    (dailyTotalWrites - 20_000) * 30
  );
  const billableStorageGiB = Math.max(0, (estimatedStorageMiB - 1024) / 1024);
  const billableEgressGiB = Math.max(
    0,
    (estimatedMonthlyEgressMiB - 10_240) / 1024
  );
  const estimatedBlazeMonthlyUsd = Number(
    (
      (billableReadsPerMonth / 100_000) * 0.06 +
      (billableWritesPerMonth / 100_000) * 0.18 +
      billableStorageGiB * 0.18 +
      billableEgressGiB * 0.12
    ).toFixed(2)
  );

  const risks: string[] = [];
  const recommendations: string[] = [];

  for (const item of utilization) {
    if (item.percentUsed >= thresholds.riskPct) {
      risks.push(
        `${item.label} alcanza ${item.percentUsed}% del límite (${item.used.toLocaleString('es-CO')} / ${item.limit.toLocaleString('es-CO')}).`
      );
      recommendations.push(item.remediation);
    } else if (item.percentUsed >= 70) {
      risks.push(
        `${item.label} supera el objetivo operativo del 70% (${item.percentUsed}%).`
      );
    }
  }

  if (raw.avgBestiesPerBuyer > 35) {
    risks.push(
      'Promedio superior a 35 Besties por compra activa el procesamiento por lotes persistentes (bestieRewardJobs).'
    );
  }

  if (recommendations.length === 0) {
    recommendations.push(
      'Consumo saludable por debajo del 70% objetivo. Mantén el modo Normal u Optimizado y revisa este simulador mensualmente.'
    );
  }

  return {
    profile,
    dailyActiveUsers: dau,
    dailyMemberReads,
    dailyTotalReads,
    dailyTotalWrites,
    estimatedStorageMiB,
    estimatedMonthlyEgressMiB,
    writesPerOrderWithBesties,
    utilization,
    maxUtilizationPercent,
    within70PctTarget,
    firstBottleneck,
    monthsUntil70Pct: computeMonthsToTarget(70),
    monthsUntil100Pct: computeMonthsToTarget(100),
    estimatedBlazeMonthlyUsd,
    risks,
    recommendations,
  };
}
