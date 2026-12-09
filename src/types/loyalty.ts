export type UserAccountStatus = 'active' | 'deletion_requested' | 'suspended';
export type TierId = 'sweet' | 'glow' | 'vip';
export type AdminRole = 'super_admin' | 'admin' | 'operator';

export type PointsTransactionType =
  | 'purchase_earn'
  | 'welcome_bonus'
  | 'referral_reward'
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

export type NotificationType =
  | 'welcome'
  | 'order'
  | 'points_pending'
  | 'points_available'
  | 'redemption'
  | 'expiring'
  | 'referral'
  | 'tier'
  | 'benefit'
  | 'promo';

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
  birthDate?: string;
  referredByCode?: string;
  marketingOptIn: boolean;
  preferences?: string[];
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
  description: string;
  expiresAt?: unknown;
  createdBy: string;
  createdAt?: unknown;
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
  source: 'whatsapp_manual' | 'store_webhook' | 'csv_import';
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
  benefits: string[];
  active: boolean;
  sortOrder: number;
}

export interface ProgramSettings {
  version: number;
  brandName: string;
  logoUrl?: string;
  storeUrl: string;
  whatsappNumber: string;
  copPerPoint: number;
  copValuePerPoint: number;
  welcomeBonusPoints: number;
  minRedeemPoints: number;
  minRedeemOrderCop: number;
  maxRedeemDiscountPercent: number;
  pointsExpirationDays: number;
  referralReferrerPoints: number;
  referralNewCustomerDiscountCop: number;
  referralMinOrderCop: number;
  referralMonthlyCap: number;
  tiersEnabled: boolean;
  pointsModuleEnabled: boolean;
  referralsModuleEnabled: boolean;
  updatedBy: string;
  updatedAt?: unknown;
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
  role: AdminRole;
  grantedBy: string;
  createdAt?: unknown;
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
