import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidCustomFirebaseEnv,
  resolveClientFirebaseConfig,
  resolveServerFirebaseProjectId,
  type FirebaseWebConfig,
} from './firebaseConfigResolver';

const BUNDLED_CONFIG: FirebaseWebConfig = {
  projectId: 'turing-valor-007pf',
  appId: '1:926877650868:web:86beaadbb236f916d2ece1',
  apiKey: 'AIzaSyAKbZM-TzZLRl7e-N136iCxMvy9SUNOFRw',
  authDomain: 'turing-valor-007pf.firebaseapp.com',
  firestoreDatabaseId: 'ai-studio-f9a1c526-397c-4c59-923a-d247dc2262e5',
  storageBucket: 'turing-valor-007pf.firebasestorage.app',
  messagingSenderId: '926877650868',
};

test('rejects invalid placeholder env values and falls back to bundled config', () => {
  const badEnv = {
    FIREBASE_PROJECT_ID: 'invalid-placeholder-value',
    VITE_FIREBASE_API_KEY: 'invalid-placeholder-value',
    VITE_FIREBASE_APP_ID: 'invalid-placeholder-value',
    VITE_FIREBASE_AUTH_DOMAIN: 'invalid-placeholder-value',
    VITE_FIREBASE_DATABASE_ID: 'invalid-placeholder-value',
    VITE_FIREBASE_MESSAGING_SENDER_ID: 'invalid-placeholder-value',
    VITE_FIREBASE_PROJECT_ID: 'invalid-placeholder-value',
    VITE_FIREBASE_STORAGE_BUCKET: 'invalid-placeholder-value',
  };

  assert.equal(isValidCustomFirebaseEnv(badEnv), false);

  const clientResolved = resolveClientFirebaseConfig(badEnv, BUNDLED_CONFIG);
  assert.equal(clientResolved.source, 'aistudio_provisioned_project');
  assert.equal(clientResolved.config.projectId, BUNDLED_CONFIG.projectId);
  assert.equal(
    clientResolved.config.firestoreDatabaseId,
    BUNDLED_CONFIG.firestoreDatabaseId
  );

  const serverProjectId = resolveServerFirebaseProjectId(
    badEnv,
    BUNDLED_CONFIG.projectId
  );
  assert.equal(serverProjectId, BUNDLED_CONFIG.projectId);
});

test('accepts valid custom Firebase Standard project credentials from env', () => {
  const validEnv = {
    FIREBASE_PROJECT_ID: 'dulzara-rewards',
    VITE_FIREBASE_API_KEY: 'AIzaSyD1234567890abcdefghijklmnopqrstuv',
    VITE_FIREBASE_AUTH_DOMAIN: 'dulzara-rewards.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'dulzara-rewards',
    VITE_FIREBASE_STORAGE_BUCKET: 'dulzara-rewards.firebasestorage.app',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789012',
    VITE_FIREBASE_APP_ID: '1:123456789012:web:abc123def4567890',
    VITE_FIREBASE_DATABASE_ID: '(default)',
  };

  assert.equal(isValidCustomFirebaseEnv(validEnv), true);

  const clientResolved = resolveClientFirebaseConfig(validEnv, BUNDLED_CONFIG);
  assert.equal(clientResolved.source, 'env_standard_project');
  assert.equal(clientResolved.config.projectId, 'dulzara-rewards');
  assert.equal(clientResolved.config.firestoreDatabaseId, '(default)');

  const serverProjectId = resolveServerFirebaseProjectId(
    validEnv,
    BUNDLED_CONFIG.projectId
  );
  assert.equal(serverProjectId, 'dulzara-rewards');
});

test('falls back to bundled config when env vars are empty', () => {
  const emptyEnv = {};
  const clientResolved = resolveClientFirebaseConfig(emptyEnv, BUNDLED_CONFIG);
  assert.equal(clientResolved.source, 'aistudio_provisioned_project');
  assert.equal(clientResolved.config.projectId, BUNDLED_CONFIG.projectId);
  assert.equal(
    resolveServerFirebaseProjectId(emptyEnv, BUNDLED_CONFIG.projectId),
    BUNDLED_CONFIG.projectId
  );
});
