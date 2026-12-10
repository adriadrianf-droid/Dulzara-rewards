import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildAdminOperationalTasks,
  buildCreditRewardSummaryText,
  buildSafeCsv,
  checkOperationAllowedByEmergencyControls,
  computeManualPointsAdjustmentPlan,
  computeOrderAmountCorrectionPlan,
  containsScriptOrHtmlInjection,
  getAdminRoleLabel,
  hasAdminCapability,
  hasUnsafeObjectKeys,
  matchSmartCrmGroup,
  sanitizeCsvCell,
  sanitizePlainText,
  validateStrictObjectKeys,
} from './securityGuard';
import { DEFAULT_PROGRAM_SETTINGS } from './loyaltyRules';
import { AdminMemberBundle } from '../types/loyalty';

function makeMember(overrides?: {
  uid?: string;
  ordersCount?: number;
  availablePoints?: number;
  reservedPoints?: number;
  tierId?: 'sweet' | 'glow' | 'vip';
  averageTicketCop?: number;
  daysSinceLastOrder?: number | null;
  expiringInDays?: number | null;
  referralsCompletedCount?: number;
  status?: 'active' | 'deletion_requested' | 'suspended';
  marketingOptIn?: boolean;
}): AdminMemberBundle {
  const now = Date.now();
  const lastOrderAt =
    overrides?.daysSinceLastOrder !== undefined && overrides.daysSinceLastOrder !== null
      ? new Date(now - overrides.daysSinceLastOrder * 24 * 60 * 60 * 1000)
      : undefined;
  const nextExpirationDate =
    overrides?.expiringInDays !== undefined && overrides.expiringInDays !== null
      ? new Date(now + overrides.expiringInDays * 24 * 60 * 60 * 1000)
      : undefined;

  return {
    profile: {
      uid: overrides?.uid ?? 'u_test_1',
      memberCode: 'DUL-TEST01',
      displayName: 'Sofía Martínez',
      email: 'sofia@example.com',
      whatsapp: '+573001112233',
      marketingOptIn: overrides?.marketingOptIn ?? true,
      status: overrides?.status ?? 'active',
    },
    account: {
      userId: overrides?.uid ?? 'u_test_1',
      availablePoints: overrides?.availablePoints ?? 100,
      pendingPoints: 0,
      reservedPoints: overrides?.reservedPoints ?? 0,
      lifetimePointsEarned: 200,
      lifetimePointsRedeemed: 50,
      qualifyingSpend12mCop: 150000,
      ordersCount: overrides?.ordersCount ?? 2,
      totalSpendCop: 150000,
      averageTicketCop: overrides?.averageTicketCop ?? 75000,
      lastOrderAt,
      tierId: overrides?.tierId ?? 'sweet',
      referralsCompletedCount: overrides?.referralsCompletedCount ?? 0,
      nextExpiringPoints: nextExpirationDate ? 40 : 0,
      nextExpirationDate,
    },
    bestieProfile: null,
  };
}

// ============================================================================
// 1. 4-Role RBAC Matrix Tests
// ============================================================================

test('RBAC: super_admin has full access including manage_admins and toggle_emergency', () => {
  assert.equal(hasAdminCapability('super_admin', 'manage_admins'), true);
  assert.equal(hasAdminCapability('super_admin', 'toggle_emergency'), true);
  assert.equal(hasAdminCapability('super_admin', 'export_security_report'), true);
  assert.equal(getAdminRoleLabel('super_admin'), 'Propietario');
});

test('RBAC: admin can credit, adjust, edit settings, export, but CANNOT manage admins or toggle emergency', () => {
  assert.equal(hasAdminCapability('admin', 'credit_purchase'), true);
  assert.equal(hasAdminCapability('admin', 'adjust_points'), true);
  assert.equal(hasAdminCapability('admin', 'edit_program_settings'), true);
  assert.equal(hasAdminCapability('admin', 'export_data'), true);
  assert.equal(hasAdminCapability('admin', 'manage_admins'), false);
  assert.equal(hasAdminCapability('admin', 'toggle_emergency'), false);
});

test('RBAC: operator can credit and validate redemptions, but CANNOT adjust points, reverse orders, or edit settings', () => {
  assert.equal(hasAdminCapability('operator', 'credit_purchase'), true);
  assert.equal(hasAdminCapability('operator', 'validate_redemption'), true);
  assert.equal(hasAdminCapability('operator', 'adjust_points'), false);
  assert.equal(hasAdminCapability('operator', 'reverse_or_correct_order'), false);
  assert.equal(hasAdminCapability('operator', 'edit_program_settings'), false);
  assert.equal(hasAdminCapability('operator', 'export_data'), false);
});

test('RBAC: viewer is strictly read-only and null role has zero capabilities', () => {
  assert.equal(hasAdminCapability('viewer', 'view_dashboard'), true);
  assert.equal(hasAdminCapability('viewer', 'search_universal'), true);
  assert.equal(hasAdminCapability('viewer', 'credit_purchase'), false);
  assert.equal(hasAdminCapability('viewer', 'adjust_points'), false);
  assert.equal(hasAdminCapability('viewer', 'manage_notes_and_tasks'), false);
  assert.equal(hasAdminCapability(null, 'view_dashboard'), false);
});

// ============================================================================
// 2. Prototype Pollution, NoSQL Operator & XSS Injection Tests
// ============================================================================

test('Security: detects prototype pollution, NoSQL $ operators, and dot-notation keys', () => {
  const protoPayload = JSON.parse('{"__proto__":{"isAdmin":true}}');
  assert.equal(hasUnsafeObjectKeys(protoPayload), true);
  assert.equal(hasUnsafeObjectKeys({ nested: { $gt: 0 } }), true);
  assert.equal(hasUnsafeObjectKeys({ 'user.role': 'super_admin' }), true);
  assert.equal(hasUnsafeObjectKeys({ constructor: { prototype: {} } }), true);
  assert.equal(hasUnsafeObjectKeys({ userId: 'abc', pointsDelta: 50 }), false);
});

test('Security: validateStrictObjectKeys rejects unknown properties', () => {
  const allowed = new Set(['userId', 'pointsDelta']);
  const ok = validateStrictObjectKeys({ userId: 'u1', pointsDelta: 20 }, allowed);
  assert.equal(ok.valid, true);

  const extra = validateStrictObjectKeys({ userId: 'u1', pointsDelta: 20, isAdmin: true }, allowed);
  assert.equal(extra.valid, false);
  assert.deepEqual(extra.unknownKeys, ['isAdmin']);
});

test('Security: detects and strips XSS/HTML script injection payloads', () => {
  assert.equal(containsScriptOrHtmlInjection('<script>alert(1)</script>'), true);
  assert.equal(containsScriptOrHtmlInjection('javascript:alert(1)'), true);
  assert.equal(containsScriptOrHtmlInjection('<img src=x onerror=alert(1)>'), true);
  assert.equal(containsScriptOrHtmlInjection('Compensación por demora #1024'), false);

  const cleaned = sanitizePlainText('<script>alert(1)</script>Nota limpia\u0000', 50);
  assert.equal(cleaned.includes('<script>'), false);
  assert.equal(cleaned.includes('\u0000'), false);
});

// ============================================================================
// 3. Excel / Sheets CSV Formula Injection Neutralization Tests
// ============================================================================

test('CSV security: neutralizes leading =, +, -, @ formulas and preserves valid Spanish text', () => {
  assert.equal(sanitizeCsvCell('=CMD|\' /C calc\'!A0'), `"'=CMD|' /C calc'!A0"`);
  assert.equal(sanitizeCsvCell('+1+1'), `"'` + `+1+1"`);
  assert.equal(sanitizeCsvCell('-2+3'), `"'-2+3"`);
  assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('Sofía "Dulzara"'), `"Sofía ""Dulzara"""`);

  const csv = buildSafeCsv(['Nombre', 'Formula'], [['Valeria', '=HYPERLINK("http://evil")']]);
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`));
});

// ============================================================================
// 4. Emergency Controls & Maintenance Enforcement Tests
// ============================================================================

test('Emergency controls: global maintenance blocks all protected operations', () => {
  const settings = { ...DEFAULT_PROGRAM_SETTINGS, maintenanceMode: true };
  assert.equal(checkOperationAllowedByEmergencyControls(settings, 'registration').allowed, false);
  assert.equal(checkOperationAllowedByEmergencyControls(settings, 'credit_purchase').allowed, false);
  assert.equal(checkOperationAllowedByEmergencyControls(settings, 'redemption').allowed, false);
  assert.equal(checkOperationAllowedByEmergencyControls(settings, 'besties_link').allowed, false);
});

test('Emergency controls: granular pauses isolate only the paused module', () => {
  const settings = { ...DEFAULT_PROGRAM_SETTINGS, pauseRedemptions: true };
  assert.equal(checkOperationAllowedByEmergencyControls(settings, 'redemption').allowed, false);
  assert.equal(checkOperationAllowedByEmergencyControls(settings, 'credit_purchase').allowed, true);
  assert.equal(checkOperationAllowedByEmergencyControls(settings, 'registration').allowed, true);
});

// ============================================================================
// 5. Dynamic Manual DulziPoints Editor Tests (Reserved Protection + Threshold)
// ============================================================================

test('Points editor: protects reserved points and prevents negative available balances', () => {
  const plan = computeManualPointsAdjustmentPlan({
    account: { availablePoints: 40, reservedPoints: 100, lifetimePointsEarned: 200 },
    pointsDelta: -60,
    reason: 'Corrección de ajuste previo',
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(plan.valid, false);
  assert.ok(plan.error?.includes('reservados'));
});

test('Points editor: enforces mandatory reason, blocks XSS, and flags reinforced confirmation above threshold', () => {
  const shortReason = computeManualPointsAdjustmentPlan({
    account: { availablePoints: 50, reservedPoints: 0, lifetimePointsEarned: 50 },
    pointsDelta: 25,
    reason: 'ok',
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(shortReason.valid, false);

  const xssReason = computeManualPointsAdjustmentPlan({
    account: { availablePoints: 50, reservedPoints: 0, lifetimePointsEarned: 50 },
    pointsDelta: 25,
    reason: '<script>alert(1)</script> motivo',
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(xssReason.valid, false);

  const highPlan = computeManualPointsAdjustmentPlan({
    account: { availablePoints: 50, reservedPoints: 0, lifetimePointsEarned: 50 },
    pointsDelta: 250,
    reason: 'Compensación especial autorizada por gerencia',
    settings: { ...DEFAULT_PROGRAM_SETTINGS, highAdjustmentThresholdPoints: 200 },
  });
  assert.equal(highPlan.valid, true);
  assert.equal(highPlan.newAvailablePoints, 300);
  assert.equal(highPlan.requiresReinforcedConfirmation, true);
  assert.equal(highPlan.copImpact, 250 * DEFAULT_PROGRAM_SETTINGS.copValuePerPoint);
});

// ============================================================================
// 6. Order Amount Correction Math Tests (Buyer + Bestie, Zero Negative Balances)
// ============================================================================

test('Order correction: recalculates buyer and Bestie deltas accurately and clamps shortfall safely', () => {
  // Lowering from $80.000 (80 pts, 40 Bestie) to $50.000 (50 pts, 25 Bestie) when buyer only has 20 pts left
  const plan = computeOrderAmountCorrectionPlan({
    order: {
      eligibleSubtotalCop: 80000,
      pointsCalculated: 80,
      paymentStatus: 'paid',
      bestieRecipientUserId: 'u_bestie',
      bestiePointsCalculated: 40,
    },
    newEligibleSubtotalCop: 50000,
    buyerAvailablePoints: 20,
    bestieAvailablePoints: 100,
    settings: DEFAULT_PROGRAM_SETTINGS,
  });
  assert.equal(plan.valid, true);
  assert.equal(plan.ordinaryPointsDelta, -30);
  assert.equal(plan.actualBuyerDelta, -20);
  assert.equal(plan.buyerShortfallPoints, 10);
  assert.equal(plan.bestiePointsDelta, -15);
  assert.equal(plan.actualBestieDelta, -15);
  assert.equal(plan.bestieShortfallPoints, 0);
});

test('Order correction: rejects non-paid orders and unchanged amounts', () => {
  const refunded = computeOrderAmountCorrectionPlan({
    order: {
      eligibleSubtotalCop: 80000,
      pointsCalculated: 80,
      paymentStatus: 'refunded',
    },
    newEligibleSubtotalCop: 60000,
    buyerAvailablePoints: 80,
  });
  assert.equal(refunded.valid, false);

  const same = computeOrderAmountCorrectionPlan({
    order: {
      eligibleSubtotalCop: 80000,
      pointsCalculated: 80,
      paymentStatus: 'paid',
    },
    newEligibleSubtotalCop: 80000,
    buyerAvailablePoints: 80,
  });
  assert.equal(same.valid, false);
});

// ============================================================================
// 7. Smart CRM 12-Group Dynamic Matching Tests
// ============================================================================

test('Smart CRM: matches all key commercial groups accurately', () => {
  const mSinSegunda = makeMember({ ordersCount: 1, daysSinceLastOrder: 10 });
  const mFrecuente = makeMember({ ordersCount: 5, daysSinceLastOrder: 5, tierId: 'vip' });
  const mInactiva30 = makeMember({ ordersCount: 2, daysSinceLastOrder: 40 });
  const mInactiva60 = makeMember({ ordersCount: 2, daysSinceLastOrder: 70 });
  const mInactiva90 = makeMember({ ordersCount: 2, daysSinceLastOrder: 110 });
  const mCanjeListo = makeMember({ availablePoints: 150, expiringInDays: 12 });
  const mReferente = makeMember({ referralsCompletedCount: 2 });

  assert.equal(matchSmartCrmGroup(mSinSegunda, 'sin_segunda_compra'), true);
  assert.equal(matchSmartCrmGroup(mFrecuente, 'frecuentes'), true);
  assert.equal(matchSmartCrmGroup(mFrecuente, 'vip'), true);
  assert.equal(matchSmartCrmGroup(mInactiva30, 'inactivas_30'), true);
  assert.equal(matchSmartCrmGroup(mInactiva60, 'inactivas_60'), true);
  assert.equal(matchSmartCrmGroup(mInactiva90, 'inactivas_90'), true);
  assert.equal(matchSmartCrmGroup(mCanjeListo, 'canje_listo'), true);
  assert.equal(matchSmartCrmGroup(mCanjeListo, 'por_vencer'), true);
  assert.equal(matchSmartCrmGroup(mReferente, 'mejores_referentes'), true);
});

// ============================================================================
// 8. Operational Task Center Deduplication, Priority & WhatsApp Summary Tests
// ============================================================================

test('Tasks center: prioritizes high tasks first, deduplicates, and filters resolved taskKeys', () => {
  const now = Date.now();
  const tasks = buildAdminOperationalTasks({
    members: [makeMember({ uid: 'u_del', status: 'deletion_requested' })],
    redemptions: [
      {
        id: 'red_exp1',
        code: 'CANJE-EXP1',
        userId: 'u_1',
        pointsReserved: 100,
        copValue: 3000,
        status: 'reserved',
        expiresAt: new Date(now + 4 * 60 * 60 * 1000),
      },
      {
        id: 'red_ok1',
        code: 'CANJE-OK1',
        userId: 'u_2',
        pointsReserved: 100,
        copValue: 3000,
        status: 'reserved',
        expiresAt: new Date(now + 40 * 60 * 60 * 1000),
      },
    ],
    referrals: [],
    bestieRequests: [],
    bestieConnections: [],
    settings: DEFAULT_PROGRAM_SETTINGS,
    resolvedTaskKeys: new Set(['red_pend_CANJE-OK1']),
    nowMs: now,
  });

  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].priority, 'high');
  assert.equal(tasks[1].priority, 'high');
  assert.equal(tasks.some((t) => t.taskKey === 'red_pend_CANJE-OK1'), false);
});

test('WhatsApp reward summary uses full Spanish words (punto/puntos) and includes Bestie bonus', () => {
  const txt = buildCreditRewardSummaryText({
    memberName: 'Sofía Martínez',
    invoiceDisplayId: 'FAC-1045',
    eligibleSubtotalCop: 80000,
    ordinaryPoints: 80,
    totalPointsToBuyer: 80,
    newAvailablePoints: 180,
    bestiePoints: 40,
    bestieName: 'Valentina',
    copValuePerPoint: 30,
  });
  assert.ok(txt.includes('FAC-1045'));
  assert.ok(txt.includes('+80 DulziPoints'));
  assert.ok(txt.includes('+40 puntos'));
  assert.equal(/\bpts?\b/i.test(txt), false);
});

// ============================================================================
// 9. Static Security Architecture & Firestore Rules Contract Assertions
// ============================================================================

test('Security contract: AuthContext has zero hardcoded bootstrap admin emails', () => {
  const authContextCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src/context/AuthContext.tsx'),
    'utf8'
  );
  assert.equal(authContextCode.includes('BOOTSTRAP_ADMIN_EMAILS'), false);
  assert.equal(authContextCode.includes('dulzara.bq@gmail.com'), false);
});

test('Security contract: firestore.rules enforces 4-role RBAC, active suspension, and append-only securityEvents', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(rules.includes('function isOwnerAdmin()'));
  assert.ok(rules.includes('function isFullAdmin()'));
  assert.ok(rules.includes('function isAnyActiveAdmin()'));
  assert.ok(rules.includes('function hasActiveAdminDoc()'));
  assert.ok(rules.includes('.data.active == true'));
  assert.ok(rules.includes('match /memberNotes/{noteId}'));
  assert.ok(rules.includes('match /adminTaskResolutions/{taskId}'));
  assert.ok(rules.includes('match /securityEvents/{eventId}'));
});

test('Security contract: server.ts sets CSP, Permissions-Policy, and strict same-origin guard without wildcard CORS', () => {
  const serverCode = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(serverCode.includes('Content-Security-Policy'));
  assert.ok(serverCode.includes('Permissions-Policy'));
  assert.ok(serverCode.includes('/api/operations/validate-adjustment'));
  assert.ok(serverCode.includes('/api/operations/validate-order-correction'));
  assert.equal(serverCode.includes("Access-Control-Allow-Origin', '*'"), false);
});
