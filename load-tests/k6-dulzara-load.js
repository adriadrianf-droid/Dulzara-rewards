// ============================================================================
// Dulzara Rewards — Isolated k6 Load & Spike Test Script
// IMPORTANT: Run ONLY against local dev server (http://localhost:3000) or an
// isolated staging/Firebase Emulator environment. NEVER run against production
// Firebase quotas without explicit authorization.
// ============================================================================

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';

const errorRate = new Rate('dulzara_errors');
const healthLatency = new Trend('dulzara_health_ms');
const spaLatency = new Trend('dulzara_spa_ms');

export const options = {
  scenarios: {
    gradual_ramp: {
      executor: 'ramping-vus',
      startVUs: 10,
      stages: [
        { duration: '20s', target: 50 },
        { duration: '20s', target: 100 },
        { duration: '20s', target: 250 },
        { duration: '15s', target: 500 },
        { duration: '15s', target: 0 },
      ],
    },
    spike_test: {
      executor: 'ramping-vus',
      startTime: '95s',
      startVUs: 10,
      stages: [
        { duration: '10s', target: 500 },
        { duration: '15s', target: 1000 },
        { duration: '10s', target: 10 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
    dulzara_health_ms: ['p(95)<250', 'p(99)<500'],
    dulzara_spa_ms: ['p(95)<600'],
  },
};

export default function () {
  // 1. Public landing page (code-split SPA entry)
  const spaRes = http.get(`${BASE_URL}/`);
  spaLatency.add(spaRes.timings.duration);
  const spaOk = check(spaRes, {
    'SPA HTTP 200': (r) => r.status === 200,
    'Contains Dulzara shell': (r) => r.body && r.body.includes('root'),
  });
  errorRate.add(!spaOk);

  // 2. Backend health endpoint (does NOT touch Firestore quotas)
  const healthRes = http.get(`${BASE_URL}/api/health`);
  healthLatency.add(healthRes.timings.duration);
  const healthOk = check(healthRes, {
    'Health HTTP 200': (r) => r.status === 200,
    'Status ok': (r) => r.json('status') === 'ok',
  });
  errorRate.add(!healthOk);

  // 3. Unsubscribe token validation guard (verifies fast 400 rejection without DB hits)
  const unsubRes = http.get(`${BASE_URL}/api/communications/verify-unsubscribe?token=invalid`);
  check(unsubRes, {
    'Invalid token cleanly rejected (400 or 429)': (r) => r.status === 400 || r.status === 429,
  });

  sleep(0.5);
}
