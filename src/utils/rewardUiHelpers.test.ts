import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBestiesShareUrl,
  computeRewardMilestone,
  getFriendlyGreeting,
} from './rewardUiHelpers';
import { DEFAULT_PROGRAM_SETTINGS } from './loyaltyRules';

test('computeRewardMilestone handles zero points cleanly', () => {
  const res = computeRewardMilestone(0, DEFAULT_PROGRAM_SETTINGS);
  assert.equal(res.progressPercent, 0);
  assert.equal(res.pointsRemaining, 50);
  assert.equal(res.isUnlocked, false);
  assert.match(res.headline, /50 DulziPoints/);
});

test('computeRewardMilestone computes partial progress accurately', () => {
  const res = computeRewardMilestone(35, DEFAULT_PROGRAM_SETTINGS);
  assert.equal(res.progressPercent, 70);
  assert.equal(res.pointsRemaining, 15);
  assert.equal(res.isUnlocked, false);
  assert.match(res.headline, /15 puntos/);
});

test('computeRewardMilestone unlocks at or above minimum threshold', () => {
  const res = computeRewardMilestone(75, DEFAULT_PROGRAM_SETTINGS);
  assert.equal(res.progressPercent, 100);
  assert.equal(res.pointsRemaining, 0);
  assert.equal(res.isUnlocked, true);
  assert.match(res.subline, /\$2\.250 COP/);
});

test('getFriendlyGreeting adapts to time of day', () => {
  assert.equal(getFriendlyGreeting('Valeria', 9), '¡Buenos días, Valeria!');
  assert.equal(getFriendlyGreeting('Valeria', 15), '¡Hola, Valeria!');
  assert.equal(getFriendlyGreeting('Valeria', 21), '¡Buenas noches, Valeria!');
});

test('buildBestiesShareUrl embeds referral code and link properly', () => {
  const url = buildBestiesShareUrl({
    referralCode: 'BESTIE-X7K92',
    memberCode: 'DUL-12345678',
    appOrigin: 'https://dulzara-rewards.vercel.app',
    discountCop: 2000,
  });
  assert.ok(url.startsWith('https://wa.me/?text='));
  assert.ok(decodeURIComponent(url).includes('BESTIE-X7K92'));
  assert.ok(decodeURIComponent(url).includes('?ref=BESTIE-X7K92'));
});
