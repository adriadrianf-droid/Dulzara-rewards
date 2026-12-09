export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
  firestoreDatabaseId?: string;
}

export interface FirebaseEnvInput {
  VITE_FIREBASE_API_KEY?: string;
  VITE_FIREBASE_AUTH_DOMAIN?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_STORAGE_BUCKET?: string;
  VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  VITE_FIREBASE_APP_ID?: string;
  VITE_FIREBASE_DATABASE_ID?: string;
  FIREBASE_PROJECT_ID?: string;
}

export function isValidFirebaseApiKey(value?: string): boolean {
  const trimmed = value?.trim() ?? '';
  return /^AIza[0-9A-Za-z_-]{20,}$/.test(trimmed);
}

export function isValidFirebaseProjectId(value?: string): boolean {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || trimmed === 'remixed-project-id') return false;
  return /^[a-z][a-z0-9-]{4,29}$/.test(trimmed);
}

export function isValidFirebaseAuthDomain(value?: string): boolean {
  const trimmed = value?.trim() ?? '';
  return trimmed.includes('.') && !/\s/.test(trimmed);
}

export function isValidFirebaseAppId(value?: string): boolean {
  const trimmed = value?.trim() ?? '';
  return /^\d+:\d+:(web|ios|android):[a-zA-Z0-9]+$/.test(trimmed);
}

export function isValidFirebaseDatabaseId(value?: string): boolean {
  const trimmed = value?.trim() ?? '';
  if (!trimmed || trimmed === '(default)') return true;
  return /^[a-z][a-z0-9-]{3,62}$/.test(trimmed);
}

/**
 * Validates that custom VITE_FIREBASE_* environment variables contain real
 * Firebase web app credentials rather than placeholders or accidental text.
 */
export function isValidCustomFirebaseEnv(env: FirebaseEnvInput): boolean {
  return (
    isValidFirebaseApiKey(env.VITE_FIREBASE_API_KEY) &&
    isValidFirebaseProjectId(env.VITE_FIREBASE_PROJECT_ID) &&
    isValidFirebaseAuthDomain(env.VITE_FIREBASE_AUTH_DOMAIN) &&
    isValidFirebaseAppId(env.VITE_FIREBASE_APP_ID)
  );
}

export function resolveClientFirebaseConfig(
  env: FirebaseEnvInput,
  bundled: FirebaseWebConfig
): {
  config: FirebaseWebConfig;
  source: 'env_standard_project' | 'aistudio_provisioned_project';
} {
  if (isValidCustomFirebaseEnv(env)) {
    const rawDbId = env.VITE_FIREBASE_DATABASE_ID?.trim();
    const databaseId =
      rawDbId && isValidFirebaseDatabaseId(rawDbId) ? rawDbId : '(default)';

    return {
      config: {
        apiKey: env.VITE_FIREBASE_API_KEY!.trim(),
        authDomain: env.VITE_FIREBASE_AUTH_DOMAIN!.trim(),
        projectId: env.VITE_FIREBASE_PROJECT_ID!.trim(),
        storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
        messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
        appId: env.VITE_FIREBASE_APP_ID!.trim(),
        firestoreDatabaseId: databaseId,
      },
      source: 'env_standard_project',
    };
  }

  return {
    config: bundled,
    source: 'aistudio_provisioned_project',
  };
}

/**
 * Ensures the backend Express server verifies Firebase ID tokens against the
 * exact same Firebase project that the frontend client resolved to.
 */
export function resolveServerFirebaseProjectId(
  env: FirebaseEnvInput,
  bundledProjectId?: string
): string {
  if (isValidCustomFirebaseEnv(env)) {
    const explicitServerId = env.FIREBASE_PROJECT_ID?.trim();
    if (explicitServerId && isValidFirebaseProjectId(explicitServerId)) {
      return explicitServerId;
    }
    return env.VITE_FIREBASE_PROJECT_ID!.trim();
  }

  if (bundledProjectId && isValidFirebaseProjectId(bundledProjectId)) {
    return bundledProjectId.trim();
  }

  const fallbackServerId = env.FIREBASE_PROJECT_ID?.trim();
  if (fallbackServerId && isValidFirebaseProjectId(fallbackServerId)) {
    return fallbackServerId;
  }

  return '';
}
