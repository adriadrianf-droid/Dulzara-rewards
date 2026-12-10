export type UserAccountStatus = 'active' | 'deletion_requested' | 'suspended';
export type TierId = 'sweet' | 'glow' | 'vip';
export type AdminRole = 'super_admin' | 'admin' | 'operator' | 'viewer';
export type RedemptionReversalPolicy = 'clamp_and_track_debt' | 'clamp_only';
export type RoundingMode = 'floor' | 'round' | 'ceil';
export type OperationalMode = 'normal' | 'optimized' | 'high_capacity' | 'emergency';
export type BestieRewardJobStatus = 'pending' | 'processing' | 'paused' | 'completed' | 'cancelled';

export type CrmSegmentId =
  | 'nueva'
  | 'recurrente'
  | 'frecuente'
  | 'inactiva';

export type NewCustomerReferralBenefitMode =
  | 'pre_payment_discount'
  | 'next_purchase_reward';

export type PointsTransactionType =
  | 'purchase_earn'
  | 'welcome_bonus'
  | 'referral_reward'
  | 'bestie_purchase_reward'
  | 'bestie_reversal'
  | 'redemption_reserve'
  | 'redemption_confirm'
  | 'redemption_release'
  | 'expiration'
  | 'reversal'
  | 'admin_adjustment';

export type PointsStatus =
  | 'pending'
  | 'available'
  | 'reserved'
  | 'redeemed'
  | 'expired'
  | 'reversed';

export type ReferralStatus =
  | 'invited'
  | 'pending_first_order'
  | 'pending_validation'
  | 'completed'
  | 'rewarded'
  | 'rejected'
  | 'cancelled';

export type RedemptionStatus =
  | 'reserved'
  | 'confirmed'
  | 'released'
  | 'expired';

export type NotificationType =
  | 'welcome'
  | 'order'
  | 'points_pending'
  | 'points_available'
  | 'redemption'
  | 'expiring'
  | 'referral'
  | 'bestie_request'
  | 'bestie_connected'
  | 'bestie_reward'
  | 'bestie_cap_reached'
  | 'tier'
  | 'benefit'
  | 'promo'
  | 'program_update'
  | 'birthday';

export type BestieRequestStatus =
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'cancelled';

export type BestieConnectionStatus = 'active' | 'unlinked';

export type ConsentPurpose =
  | 'program_terms_and_data'
  | 'commercial_marketing'
  | 'birthday_benefit';

export interface UserProfile {
  uid: string;
  memberCode: string;
  displayName: string;
  email: string;
  whatsapp: string;
  photoUrl?: string;
  birthDate?: string;
  referredByCode?: string;
  marketingOptIn: boolean;
  preferences?: string[];
  acceptedTermsVersion?: string;
  status: UserAccountStatus;
  deletionRequestedAt?: unknown;
  deletionReason?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LoyaltyAccount {
  userId: string;
  availablePoints: number;
  pendingPoints: number;
  reservedPoints: number;
  lifetimePointsEarned: number;
  lifetimePointsRedeemed: number;
  qualifyingSpend12mCop: number;
  ordersCount?: number;
  totalSpendCop?: number;
  averageTicketCop?: number;
  lastOrderAt?: unknown;
  crmSegment?: CrmSegmentId;
  tierId: TierId;
  referralCode?: string;
  referralsCompletedCount: number;
  nextExpiringPoints?: number;
  nextExpirationDate?: unknown;
  updatedAt?: unknown;
}

export interface PointsTransaction {
  id: string;
  userId: string;
  type: PointsTransactionType;
  status: PointsStatus;
  pointsDelta: number;
  copEquivalent: number;
  orderId?: string;
  bestieConnectionId?: string;
  description: string;
  expiresAt?: unknown;
  createdBy: string;
  createdAt?: unknown;
}

export interface OrderBestieRewardBreakdown {
  connectionId: string;
  recipientUserId: string;
  recipientName: string;
  pointsAwarded: number;
  copValue: number;
  monthKey: string;
  bonusTierLabel?: string;
  bonusMultiplier?: number;
}

export interface OrderRecord {
  id: string;
  externalOrderId: string;
  userId: string;
  eligibleSubtotalCop: number;
  discountCop: number;
  variableCostCop?: number;
  paymentStatus: 'pending' | 'paid' | 'refunded' | 'cancelled';
  deliveryStatus: 'pending' | 'delivered' | 'returned' | 'cancelled';
  pointsCalculated: number;
  source: 'whatsapp_manual' | 'csv_import';
  orderDate?: string;
  notes?: string;
  // Legacy single-Bestie fields preserved for backward compatibility
  bestieConnectionId?: string;
  bestieRecipientUserId?: string;
  bestiePointsCalculated?: number;
  bestieMonthKey?: string;
  // Multi-Bestie breakdown (supports unlimited Besties per buyer)
  bestieRewards?: OrderBestieRewardBreakdown[];
  bestieTotalPointsCalculated?: number;
  bestieProportionalCapApplied?: boolean;
  partialRefundCop?: number;
  isPromotionalOrder?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReferralRecord {
  id: string;
  referrerUserId: string;
  referredUserId: string;
  referralCode: string;
  referredDisplayLabel: string;
  status: ReferralStatus;
  orderId?: string;
  rewardPoints: number;
  newCustomerBenefitMode?: NewCustomerReferralBenefitMode;
  newCustomerBenefitGranted?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReferralCodeRecord {
  code: string;
  userId: string;
  active: boolean;
  createdAt?: unknown;
}

export interface BestieDirectoryEntry {
  code: string;
  userId: string;
  publicName: string;
  initials: string;
  photoUrl?: string;
  active: boolean;
  updatedAt?: unknown;
}

export interface BestieProfileRecord {
  userId: string;
  personalCode: string;
  publicName: string;
  initials: string;
  photoUrl?: string;
  // Legacy single-Bestie summary fields kept synced with latest active Bestie
  activeConnectionId: string;
  activeBestieUserId: string;
  activeBestieName: string;
  activeBestieInitials: string;
  activeBestiePhotoUrl?: string;
  // Multi-Besties active count
  activeConnectionsCount?: number;
  connectedAt?: unknown;
  lastUnlinkedAt?: unknown;
  cooldownUntil?: unknown;
  lifetimeBestiePointsEarned: number;
  currentMonthKey: string;
  currentMonthBestiePointsEarned: number;
  unlinksCount: number;
  updatedAt?: unknown;
}

export interface BestieRequestRecord {
  id: string;
  fromUserId: string;
  fromCode: string;
  fromName: string;
  fromInitials: string;
  fromPhotoUrl?: string;
  toUserId: string;
  toCode: string;
  toName: string;
  toInitials: string;
  status: BestieRequestStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BestieConnectionRecord {
  id: string;
  memberIds: string[];
  memberAId: string;
  memberAName: string;
  memberAInitials: string;
  memberAPhotoUrl?: string;
  memberBId: string;
  memberBName: string;
  memberBInitials: string;
  memberBPhotoUrl?: string;
  status: BestieConnectionStatus;
  connectedAt?: unknown;
  unlinkedAt?: unknown;
  unlinkedByUserId?: string;
  unlinkReason?: string;
  totalPointsEarnedByA: number;
  totalPointsEarnedByB: number;
  totalOrdersLinked: number;
  currentMonthKey?: string;
  currentMonthPointsEarnedByA?: number;
  currentMonthPointsEarnedByB?: number;
  updatedAt?: unknown;
}

export interface BestieRewardJobRecipientItem {
  connectionId: string;
  recipientUserId: string;
  recipientName: string;
  pointsAwarded: number;
  copValue: number;
  monthKey: string;
  bonusTierLabel?: string;
  bonusMultiplier?: number;
}

export interface BestieRewardJobRecord {
  id: string;
  orderId: string;
  externalOrderId: string;
  buyerUserId: string;
  buyerDisplayName: string;
  eligibleSubtotalCop: number;
  monthKey: string;
  settingsVersion: number;
  copValuePerPointSnapshot: number;
  orderBudgetCopSnapshot: number;
  proportionalCapApplied: boolean;
  status: BestieRewardJobStatus;
  totalRecipients: number;
  processedCount: number;
  totalPlannedPoints: number;
  processedPoints: number;
  recipients: BestieRewardJobRecipientItem[];
  processedRecipientIds: string[];
  failedRecipientIds: string[];
  lastError?: string;
  createdByUid: string;
  createdByEmail: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RedemptionRecord {
  id: string;
  userId: string;
  code: string;
  pointsReserved: number;
  copValue: number;
  status: RedemptionStatus;
  orderId?: string;
  orderSubtotalCop?: number;
  expiresAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationItem {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  read: boolean;
  createdAt?: unknown;
}

export interface LoyaltyTier {
  tierId: TierId;
  name: string;
  minSpend12mCop: number;
  pointsMultiplier?: number;
  maintenanceNote?: string;
  benefits: string[];
  active: boolean;
  sortOrder: number;
}

export interface BestieCountBonusTier {
  minBesties: number;
  multiplier: number;
  bonusPoints?: number;
  label?: string;
}

export type CommunicationCategory =
  | 'promocion'
  | 'novedades'
  | 'puntos_disponibles'
  | 'puntos_por_vencer'
  | 'recompra'
  | 'besties'
  | 'cumpleanos'
  | 'cambio_programa'
  | 'aviso_general';

export type CommunicationChannel = 'in_app' | 'email' | 'whatsapp';

export type CommunicationDeliveryStatus =
  | 'sent_confirmed'
  | 'partial'
  | 'failed'
  | 'whatsapp_prepared'
  | 'in_app_delivered';

export interface CommunicationTemplateRecord {
  id: string;
  name: string;
  category: CommunicationCategory;
  subject: string;
  body: string;
  createdByUid: string;
  createdByEmail: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommunicationLogRecord {
  id: string;
  category: CommunicationCategory;
  channels: CommunicationChannel[];
  subject: string;
  bodyPreview: string;
  audienceSummary: string;
  targetCount: number;
  inAppSentCount: number;
  emailSentCount: number;
  emailFailedCount: number;
  whatsappPreparedCount: number;
  emailProvider?: string;
  status: CommunicationDeliveryStatus;
  errorSummary?: string;
  actorUid: string;
  actorEmail: string;
  createdAt?: unknown;
}

export type BusinessDayKey =
  | 'lunes'
  | 'martes'
  | 'miercoles'
  | 'jueves'
  | 'viernes'
  | 'sabado'
  | 'domingo';

export interface BusinessDaySchedule {
  day: BusinessDayKey;
  enabled: boolean;
  /** 24-hour HH:MM format, e.g. "09:00" */
  openTime: string;
  /** 24-hour HH:MM format, e.g. "18:00" */
  closeTime: string;
}

export interface ProgramSettings {
  version: number;
  brandName: string;
  storeName?: string;
  legalEntityName?: string;
  businessCity?: string;
  logoUrl?: string;
  faviconUrl?: string;
  storeUrl: string;
  storeLinkEnabled?: boolean;
  whatsappNumber: string;
  whatsappEnabled?: boolean;
  supportEmail?: string;
  supportEmailEnabled?: boolean;
  commercialEmail?: string;
  instagramUrl?: string;
  instagramEnabled?: boolean;
  tiktokUrl?: string;
  tiktokEnabled?: boolean;
  facebookUrl?: string;
  facebookEnabled?: boolean;
  /** Optional legacy or custom short summary override; hidden unless businessHoursEnabled is true */
  businessHours?: string;
  /** Whether customer support business hours are shown publicly (default: false) */
  businessHoursEnabled?: boolean;
  /** Whether WhatsApp/support is available 24 hours a day */
  businessHours24h?: boolean;
  /** Custom per-day support schedule (Lunes–Domingo) */
  businessHoursDaily?: BusinessDaySchedule[];
  /** Editable label/message shown when 24h support mode is active */
  businessHours24hMessage?: string;
  /** Editable availability/response note for support channels */
  availabilityMessage?: string;
  /** Editable message confirming Dulzara Rewards online platform is available 24/7 */
  platformAlwaysAvailableMessage?: string;
  supportInfoText?: string;
  whatsappDefaultInquiryMessage?: string;
  whatsappDefaultMemberHelpMessage?: string;
  whatsappDefaultMemberIdMessage?: string;
  whatsappDefaultRedemptionMessage?: string;
  welcomeTitle?: string;
  welcomeSubtitle?: string;
  termsCustomFooter?: string;
  privacyCustomPolicyNote?: string;

  // 1. DulziPoints
  copPerPoint: number;
  pointsPerEarnUnit?: number;
  copValuePerPoint: number;
  welcomeBonusPoints: number;
  pointsExpirationDays: number;
  pointsRoundingMode?: RoundingMode;
  pointsGlobalMultiplier?: number;
  minEarnOrderCop?: number;

  // 2. Canjes
  minRedeemPoints: number;
  minRedeemOrderCop: number;
  maxRedeemDiscountPercent: number;
  redemptionExpiryHours?: number;
  redemptionCompatibleWithPromos?: boolean;
  maxRedemptionsPerMonth?: number;

  // 3. Dulzara Besties (Multi-Besties ilimitadas o tope configurable)
  bestiesRecurringEnabled?: boolean;
  bestiesCopPerPoint?: number;
  bestiesPointsPerUnit?: number;
  /** 0 = ilimitadas; >0 = máximo de Besties activas por clienta */
  bestiesMaxActiveConnections?: number;
  /** Legacy alias synced with bestiesMonthlyPointsCapPerMember (0 = sin límite) */
  bestiesMonthlyPointsCap?: number;
  /** 0 = sin límite mensual por conexión individual */
  bestiesMonthlyPointsCapPerConnection?: number;
  /** 0 = sin límite mensual global por clienta */
  bestiesMonthlyPointsCapPerMember?: number;
  /** Límite máximo de costo total de recompensas Bestie por compra en % del subtotal (0 = sin límite) */
  bestiesMaxOrderRewardPercent?: number;
  /** Límite máximo de costo total de recompensas Bestie por compra en COP (0 = sin límite) */
  bestiesMaxOrderRewardCop?: number;
  bestiesChangeCooldownDays?: number;
  bestiesMinOrderCop?: number;
  bestiesCompatibleWithPromos?: boolean;
  bestiesCompatibleWithReferrals?: boolean;
  bestiesMonthlyBudgetCop?: number;
  bestiesEligibilityNote?: string;
  multiBestiesConfigVersion?: number;
  /** Tabla opcional de bonificaciones adicionales por cantidad de Besties vinculadas (desactivada por defecto) */
  bestiesTierBonusesEnabled?: boolean;
  bestiesTierBonuses?: BestieCountBonusTier[];

  // 4. Referidos
  referralReferrerPoints: number;
  referralNewCustomerDiscountCop: number;
  referralNewCustomerBenefitMode?: NewCustomerReferralBenefitMode;
  referralMinOrderCop: number;
  referralMonthlyCap: number;
  referralFirstPurchaseOnly?: boolean;
  referralBenefitExpiryDays?: number;

  // 5. Niveles de fidelización
  tiersEnabled: boolean;
  tierEvaluationMonths?: number;
  tiersConfig?: LoyaltyTier[];

  // 6. Campañas, módulos y rentabilidad
  pointsModuleEnabled: boolean;
  referralsModuleEnabled: boolean;
  campaignActive?: boolean;
  campaignName?: string;
  campaignBonusPoints?: number;
  campaignMultiplier?: number;
  campaignStartsAt?: string;
  campaignEndsAt?: string;
  campaignBudgetCop?: number;
  campaignDiscountPercent?: number;
  minProfitMarginPercent?: number;

  // 7. Comunicaciones
  emailSenderName?: string;
  emailReplyTo?: string;
  emailFooterNote?: string;
  defaultAnnouncementOnSettingsSave?: boolean;

  // 8. Apariencia y textos dinámicos
  heroHeadline?: string;
  heroSubheadline?: string;
  bestiesHeadline?: string;
  publicAnnouncementText?: string;
  publicAnnouncementActive?: boolean;

  // Versionado legal dinámico
  termsVersion?: string;
  requireTermsReacceptance?: boolean;

  // Emergency, capacity & governance controls (enforced in rules & server)
  operationalMode?: OperationalMode;
  capacityAlertTrackingPct?: number;
  capacityAlertWarningPct?: number;
  capacityAlertRiskPct?: number;
  capacityAlertCriticalPct?: number;
  maintenanceMode?: boolean;
  pauseRegistrations?: boolean;
  pausePointCredits?: boolean;
  pauseRedemptions?: boolean;
  pauseBestiesLinks?: boolean;
  pauseReferrals?: boolean;
  pauseCampaigns?: boolean;
  highAdjustmentThresholdPoints?: number;
  redemptionReversalPolicy?: RedemptionReversalPolicy;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface SettingsChangeDiff {
  field: string;
  label: string;
  category: string;
  previousValue: string;
  nextValue: string;
}

export interface SettingsHistoryRecord {
  id: string;
  version: number;
  previousVersion: number;
  actorUid: string;
  actorEmail: string;
  reason: string;
  changesCount: number;
  changes: SettingsChangeDiff[];
  snapshot: ProgramSettings;
  restoredFromVersion?: number;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetCollection: string;
  targetId: string;
  reason: string;
  summary: string;
  createdAt?: unknown;
}

export interface AdminUserRecord {
  uid: string;
  email: string;
  displayName?: string;
  role: AdminRole;
  active?: boolean;
  grantedBy: string;
  revokedAt?: unknown;
  revokedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MemberNoteRecord {
  id: string;
  userId: string;
  category: 'general' | 'incidencia' | 'comunicacion' | 'fraude';
  content: string;
  createdByUid: string;
  createdByEmail: string;
  createdAt?: unknown;
}

export interface AdminTaskResolutionRecord {
  id: string;
  taskKey: string;
  taskType: string;
  priority: 'high' | 'medium' | 'low';
  status: 'resolved' | 'dismissed';
  resolutionNote: string;
  resolvedByUid: string;
  resolvedByEmail: string;
  resolvedAt?: unknown;
}

export interface SecurityEventRecord {
  id: string;
  eventType:
    | 'high_points_adjustment'
    | 'duplicate_invoice_blocked'
    | 'admin_role_changed'
    | 'admin_revoked'
    | 'emergency_toggle'
    | 'suspicious_redemption'
    | 'unauthorized_attempt'
    | 'account_suspended'
    | 'order_corrected'
    | 'data_export'
    | 'settings_updated'
    | 'settings_restored';
  severity: 'info' | 'warning' | 'critical';
  actorUid: string;
  actorEmail: string;
  targetId?: string;
  summary: string;
  createdAt?: unknown;
}

export interface AnalyticsDailyRecord {
  dateKey: string;
  newMembers: number;
  ordersCount: number;
  grossSalesCop: number;
  discountsCop: number;
  pointsIssued: number;
  ordinaryPointsIssued?: number;
  referralPointsIssued?: number;
  bestiePointsIssued?: number;
  bestieOrdersCount?: number;
  pointsRedeemed: number;
  updatedAt?: unknown;
}

export interface AdminMemberBundle {
  profile: UserProfile;
  account: LoyaltyAccount;
  bestieProfile?: BestieProfileRecord | null;
}

/**
 * Verbatim validation bounds synchronized with firebase-blueprint.json and firestore.rules
 */
export const SCHEMA_LIMITS = {
  DISPLAY_NAME_MIN: 2,
  DISPLAY_NAME_MAX: 100,
  EMAIL_MAX: 180,
  WHATSAPP_MIN: 10,
  WHATSAPP_MAX: 20,
  WHATSAPP_REGEX: /^\+?[0-9]{10,15}$/,
  MEMBER_CODE_REGEX: /^DUL-[A-Z0-9]{6,12}$/,
  REFERRAL_CODE_REGEX: /^BESTIE-[A-Z0-9]{4,10}$/,
  REDEMPTION_CODE_REGEX: /^CANJE-[A-Z0-9]{6,12}$/,
  BIRTH_DATE_REGEX: /^\d{4}-\d{2}-\d{2}$/,
  PREFERENCES_MAX: 10,
  DELETION_REASON_MAX: 300,
  LOGO_URL_MAX: 500,
  STORE_URL_MAX: 240,
  AUDIT_REASON_MAX: 300,
} as const;

export const BEAUTY_PREFERENCE_OPTIONS = [
  'Labios',
  'Cejas',
  'Pestañas',
  'Skincare',
  'Maquillaje facial',
  'Accesorios',
] as const;
