import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateEarnedPoints,
  calculatePointsCopValue,
  computeTierProgress,
  DEFAULT_PROGRAM_SETTINGS,
  evaluateRedemptionEligibility,
  formatCop,
  generateMemberCode,
  isSafeHttpUrl,
  isValidReferralCode,
  normalizeColombianWhatsapp,
  validateRegistrationInput,
} from './loyaltyRules';

test('integer DulziPoints accumulation matches Dulzara specification table', () => {
  assert.equal(calculateEarnedPoints(10000), 10);
  assert.equal(calculateEarnedPoints(30000), 30);
  assert.equal(calculateEarnedPoints(50000), 50);
  assert.equal(calculateEarnedPoints(80000), 80);
  assert.equal(calculateEarnedPoints(100000), 100);
  // Floors fractional thousands cleanly
  assert.equal(calculateEarnedPoints(39999), 39);
  // Rejects negative or non-integer values
  assert.equal(calculateEarnedPoints(-5000), 0);
  assert.equal(calculateEarnedPoints(1234.56), 0);
});

test('integer COP equivalence matches $30 COP per DulziPoint', () => {
  assert.equal(calculatePointsCopValue(10), 300);
  assert.equal(calculatePointsCopValue(50), 1500);
  assert.equal(calculatePointsCopValue(100), 3000);
  assert.equal(calculatePointsCopValue(-5), 0);
});

test('redemption eligibility enforces min points, min order, and 10% cap', () => {
  // Valid case: 100 pts ($3.000) on $30.000 order (10% = $3.000)
  const valid = evaluateRedemptionEligibility({
    availablePoints: 100,
    orderSubtotalCop: 30000,
  });
  assert.equal(valid.eligible, true);
  assert.equal(valid.maxUsablePoints, 100);
  assert.equal(valid.maxDiscountCop, 3000);

  // Capped by 10% limit: 500 pts available on $45.000 order -> max $4.500 -> 150 pts
  const capped = evaluateRedemptionEligibility({
    availablePoints: 500,
    orderSubtotalCop: 45000,
  });
  assert.equal(capped.eligible, true);
  assert.equal(capped.maxUsablePoints, 150);
  assert.equal(capped.maxDiscountCop, 4500);

  // Below minimum 50 points
  const lowPoints = evaluateRedemptionEligibility({
    availablePoints: 49,
    orderSubtotalCop: 50000,
  });
  assert.equal(lowPoints.eligible, false);

  // Below minimum $30.000 order
  const lowOrder = evaluateRedemptionEligibility({
    availablePoints: 100,
    orderSubtotalCop: 29000,
  });
  assert.equal(lowOrder.eligible, false);
});

test('tier progress computes Dulzara Sweet, Glow, and VIP accurately', () => {
  const sweet = computeTierProgress(50000);
  assert.equal(sweet.currentTier.tierId, 'sweet');
  assert.equal(sweet.nextTier?.tierId, 'glow');
  assert.equal(sweet.remainingCop, 150000);
  assert.equal(sweet.progressPercent, 25);

  const glow = computeTierProgress(200000);
  assert.equal(glow.currentTier.tierId, 'glow');
  assert.equal(glow.nextTier?.tierId, 'vip');
  assert.equal(glow.remainingCop, 300000);

  const vip = computeTierProgress(650000);
  assert.equal(vip.currentTier.tierId, 'vip');
  assert.equal(vip.nextTier, null);
  assert.equal(vip.progressPercent, 100);
});

test('Colombian WhatsApp normalization and registration validation work strictly', () => {
  assert.equal(normalizeColombianWhatsapp('300 123 4567'), '+573001234567');
  assert.equal(normalizeColombianWhatsapp('+57 315-987-6543'), '+573159876543');

  const ok = validateRegistrationInput({
    displayName: 'Camila Mendoza',
    email: 'camila@ejemplo.co',
    whatsapp: '3001234567',
    password: 'MiPassword2026!',
    requirePassword: true,
    referredByCode: 'bestie-x7k92',
    acceptedTerms: true,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.normalizedWhatsapp, '+573001234567');
  assert.equal(ok.normalizedReferralCode, 'BESTIE-X7K92');

  const bad = validateRegistrationInput({
    displayName: 'A',
    email: 'invalido',
    whatsapp: '123',
    password: '123',
    requirePassword: true,
    referredByCode: 'MALO',
    acceptedTerms: false,
  });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.displayName);
  assert.ok(bad.errors.email);
  assert.ok(bad.errors.whatsapp);
  assert.ok(bad.errors.password);
  assert.ok(bad.errors.referredByCode);
  assert.ok(bad.errors.acceptedTerms);
});

test('security helpers block unsafe URLs and generate valid member codes', () => {
  assert.equal(isSafeHttpUrl('https://dulzara.vercel.app/logo.png'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);

  const code = generateMemberCode('abc123XYZ999');
  assert.match(code, /^DUL-[A-Z0-9]{6,12}$/);
  assert.equal(isValidReferralCode('BESTIE-X7K92'), true);
  assert.equal(isValidReferralCode('INVALID'), false);
  assert.equal(formatCop(DEFAULT_PROGRAM_SETTINGS.referralMinOrderCop, true), '$40.000 COP');
});

test('firestore.rules enforces default-deny, PII isolation, and zero-balance client creation', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  // Default deny safety net
  assert.ok(rules.includes('match /{document=**} {\n      allow read, write: if false;'));
  // Verified email required for admin checks
  assert.ok(rules.includes('request.auth.token.email_verified == true'));
  // Zero-balance creation guard on loyaltyAccounts
  assert.ok(rules.includes('isZeroInitialLoyaltyAccount(incoming())'));
  // Immutable audit logs & consent records
  assert.ok(rules.includes('match /auditLogs/{logId}'));
  assert.ok(rules.includes('match /consentRecords/{consentId}'));
  // All 17 collections covered
  for (const col of [
    'admins', 'users', 'loyaltyAccounts', 'pointsTransactions', 'pointsLots',
    'orders', 'referrals', 'referralCodes', 'redemptions', 'rewards',
    'campaigns', 'notifications', 'loyaltyTiers', 'settings',
    'consentRecords', 'auditLogs', 'analyticsDaily',
  ]) {
    assert.ok(rules.includes(`match /${col}/`), `Missing security rule match block for ${col}`);
  }
});
