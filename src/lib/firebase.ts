import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import bundledFirebaseConfig from '../../firebase-applet-config.json';
import { resolveClientFirebaseConfig } from '../utils/firebaseConfigResolver';

/**
 * Supports connecting an independent Firebase Standard project via VITE_FIREBASE_*
 * environment variables (e.g., on Vercel), while defaulting to the provisioned
 * independent AI Studio Firebase project in firebase-applet-config.json whenever
 * env variables are absent or malformed.
 */
const resolvedFirebase = resolveClientFirebaseConfig(
  {
    VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
    VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_STORAGE_BUCKET: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    VITE_FIREBASE_MESSAGING_SENDER_ID: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
    VITE_FIREBASE_DATABASE_ID: import.meta.env.VITE_FIREBASE_DATABASE_ID,
  },
  bundledFirebaseConfig
);

export const firebaseConfig = resolvedFirebase.config;

export const FIREBASE_RUNTIME_INFO = {
  projectId: firebaseConfig.projectId,
  databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
  source: resolvedFirebase.source,
} as const;

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// CRITICAL: Pass firestoreDatabaseId explicitly so non-default named databases work reliably.
function initFirestoreInstance(): Firestore {
  const databaseId =
    firebaseConfig.firestoreDatabaseId &&
    firebaseConfig.firestoreDatabaseId !== '(default)'
      ? firebaseConfig.firestoreDatabaseId
      : undefined;

  try {
    return databaseId
      ? initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, databaseId)
      : initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  } catch {
    return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }
}

export const db = initFirestoreInstance();

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isQuotaExceededError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg.includes('resource-exhausted') ||
    msg.toLowerCase().includes('quota exceeded')
  );
}

export function formatFriendlyFirebaseError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (isQuotaExceededError(error)) {
    return 'Se alcanzó temporalmente el límite diario de operaciones de la base de datos. Tus datos están seguros; por favor intenta más tarde.';
  }
  if (msg.includes('auth/email-already-in-use')) {
    return 'Este correo electrónico ya está registrado en Dulzara Rewards. Intenta iniciar sesión.';
  }
  if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password') || msg.includes('auth/user-not-found')) {
    return 'Correo o contraseña incorrectos. Verifica tus datos o recupera tu contraseña.';
  }
  if (msg.includes('auth/weak-password')) {
    return 'La contraseña es demasiado débil. Usa al menos 8 caracteres.';
  }
  if (msg.includes('auth/operation-not-allowed')) {
    return 'El registro con correo y contraseña aún debe habilitarse en Firebase Console (Authentication > Sign-in method > Email/Password). Mientras tanto, puedes ingresar con Google.';
  }
  if (msg.includes('auth/popup-closed-by-user')) {
    return 'Se cerró la ventana de Google antes de completar el inicio de sesión.';
  }
  if (msg.includes('auth/too-many-requests')) {
    return 'Demasiados intentos en poco tiempo. Espera unos minutos antes de volver a intentarlo.';
  }
  if (msg.includes('offline') || msg.includes('network-request-failed')) {
    return 'Sin conexión con el servidor en este momento. Verifica tu internet e intenta nuevamente.';
  }
  if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    return 'No tienes permisos para realizar esta operación.';
  }
  return 'Ocurrió un inconveniente al procesar tu solicitud. Intenta nuevamente en unos segundos.';
}

/**
 * Startup connectivity validation required by Firebase Integration guidelines.
 */
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
