import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  checkAdminDocument,
  fetchPublicProgramSettings,
  getLoyaltyAccount,
  getMemberProfile,
  invalidateProgramSettingsCache,
} from '../services/firestoreService';
import {
  AdminRole,
  LoyaltyAccount,
  ProgramSettings,
  UserProfile,
} from '../types/loyalty';
import { syncDocumentBrandMetadata } from '../utils/businessProfile';
import {
  DEFAULT_PROGRAM_SETTINGS,
  normalizeProgramSettings,
} from '../utils/loyaltyRules';
import {
  CircuitBreakerSnapshot,
  clearAllPrivateMemberCaches,
  firestoreQuotaBreaker,
  isPublicSettingsCacheFresh,
  loadMemberOfflineSnapshot,
  MemberOfflineSnapshot,
  readCachedNonAdminFlag,
  readCachedPublicSettings,
  recordClientCacheHit,
  saveMemberOfflineSnapshot,
  writeCachedAdminCheckResult,
} from '../utils/resilienceEngine';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  memberLoading: boolean;
  profile: UserProfile | null;
  loyaltyAccount: LoyaltyAccount | null;
  offlineSnapshot: MemberOfflineSnapshot | null;
  isOffline: boolean;
  usingOfflineData: boolean;
  circuitBreaker: CircuitBreakerSnapshot;
  needsOnboarding: boolean;
  isAdmin: boolean;
  adminRole: AdminRole | null;
  settings: ProgramSettings;
  refreshMemberData: () => Promise<void>;
  refreshSettings: (forceNetwork?: boolean) => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const VALID_ADMIN_ROLES = new Set<AdminRole>([
  'super_admin',
  'admin',
  'operator',
  'viewer',
]);

function getInitialCachedSettings(): ProgramSettings {
  const cached = readCachedPublicSettings();
  if (cached?.settings) {
    return normalizeProgramSettings(cached.settings);
  }
  return DEFAULT_PROGRAM_SETTINGS;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [memberLoading, setMemberLoading] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loyaltyAccount, setLoyaltyAccount] = useState<LoyaltyAccount | null>(null);
  const [offlineSnapshot, setOfflineSnapshot] = useState<MemberOfflineSnapshot | null>(null);
  const [usingOfflineData, setUsingOfflineData] = useState(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );
  const [circuitBreaker, setCircuitBreaker] = useState<CircuitBreakerSnapshot>(
    firestoreQuotaBreaker.getSnapshot()
  );
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [settings, setSettings] = useState<ProgramSettings>(getInitialCachedSettings);

  useEffect(() => {
    const unsubBreaker = firestoreQuotaBreaker.subscribe(setCircuitBreaker);
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      unsubBreaker();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const refreshSettings = useCallback(async (forceNetwork = false) => {
    if (forceNetwork) {
      invalidateProgramSettingsCache();
    }
    const loaded = await fetchPublicProgramSettings({ forceNetwork });
    setSettings(loaded);
  }, []);

  const loadUserContext = useCallback(
    async (firebaseUser: User, options?: { forceAdminCheck?: boolean }) => {
      setMemberLoading(true);
      const cachedMember = loadMemberOfflineSnapshot(firebaseUser.uid);
      if (cachedMember) {
        setOfflineSnapshot(cachedMember);
      }

      const browserOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;
      const breakerBlocked = !firestoreQuotaBreaker.canAttempt();

      if (browserOffline || breakerBlocked) {
        if (cachedMember) {
          setProfile(cachedMember.profile);
          setLoyaltyAccount(cachedMember.loyaltyAccount);
          setUsingOfflineData(true);
        }
        setMemberLoading(false);
        return;
      }

      try {
        const onAdminRoute =
          typeof window !== 'undefined' &&
          window.location.pathname.startsWith('/admin');
        const skipAdminDocRead =
          !options?.forceAdminCheck &&
          !onAdminRoute &&
          readCachedNonAdminFlag(firebaseUser.uid);

        if (skipAdminDocRead) {
          recordClientCacheHit(`admins/${firebaseUser.uid} (non-admin session cache)`);
        }

        const [loadedProfile, loadedAccount, adminDoc, initialTokenResult] =
          await Promise.all([
            getMemberProfile(firebaseUser.uid).catch(() => null),
            getLoyaltyAccount(firebaseUser.uid).catch(() => null),
            skipAdminDocRead
              ? Promise.resolve(null)
              : checkAdminDocument(firebaseUser.uid).catch(() => null),
            firebaseUser.getIdTokenResult().catch(() => null),
          ]);

        let tokenResult = initialTokenResult;
        if (
          firebaseUser.emailVerified &&
          initialTokenResult?.claims?.email_verified !== true
        ) {
          tokenResult = await firebaseUser
            .getIdTokenResult(true)
            .catch(() => initialTokenResult);
        }

        if (loadedProfile && loadedAccount) {
          setProfile(loadedProfile);
          setLoyaltyAccount(loadedAccount);
          setUsingOfflineData(false);
          const saved = saveMemberOfflineSnapshot({
            uid: firebaseUser.uid,
            profile: loadedProfile,
            loyaltyAccount: loadedAccount,
            bestieSummary: cachedMember?.bestieSummary ?? null,
          });
          setOfflineSnapshot(saved);
        } else if (!loadedProfile && !loadedAccount && cachedMember && !firestoreQuotaBreaker.canAttempt()) {
          // Quota tripped during load: gracefully keep read-only offline snapshot
          setProfile(cachedMember.profile);
          setLoyaltyAccount(cachedMember.loyaltyAccount);
          setUsingOfflineData(true);
        } else {
          setProfile(loadedProfile);
          setLoyaltyAccount(loadedAccount);
          setUsingOfflineData(false);
        }

        // 1. Check active status on Firestore RBAC doc (if explicitly suspended, immediately deny)
        if (adminDoc && adminDoc.active === false) {
          setIsAdmin(false);
          setAdminRole(null);
          writeCachedAdminCheckResult(firebaseUser.uid, false);
          return;
        }

        // 2. Firebase Custom Claims check (0 Firestore reads)
        const rawClaimRole =
          typeof tokenResult?.claims?.role === 'string'
            ? tokenResult.claims.role
            : '';
        const claimRole: AdminRole | null =
          firebaseUser.emailVerified &&
          VALID_ADMIN_ROLES.has(rawClaimRole as AdminRole)
            ? (rawClaimRole as AdminRole)
            : firebaseUser.emailVerified && tokenResult?.claims?.admin === true
              ? 'admin'
              : null;

        // 3. Server-verified admin check ONLY when on /admin or if user has an adminDoc/claim (saves unnecessary API traffic for normal members)
        let serverAuthorized = false;
        let serverRole: AdminRole | null = null;
        if (onAdminRoute || adminDoc || claimRole || options?.forceAdminCheck) {
          try {
            const token = tokenResult?.token || (await firebaseUser.getIdToken());
            const res = await fetch('/api/auth/verify-admin', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
            });
            if (res.ok) {
              const data = await res.json();
              if (data.authorized && VALID_ADMIN_ROLES.has(data.role as AdminRole)) {
                serverAuthorized = true;
                serverRole = data.role as AdminRole;
              }
            }
          } catch {
            // Static hosting without Express backend — rely on Custom Claims or verified Firestore RBAC doc
          }
        }

        if (serverAuthorized && serverRole) {
          setIsAdmin(true);
          setAdminRole(serverRole);
          writeCachedAdminCheckResult(firebaseUser.uid, true);
        } else if (claimRole) {
          setIsAdmin(true);
          setAdminRole(claimRole);
          writeCachedAdminCheckResult(firebaseUser.uid, true);
        } else if (
          adminDoc &&
          adminDoc.active !== false &&
          firebaseUser.emailVerified
        ) {
          setIsAdmin(true);
          setAdminRole(adminDoc.role);
          writeCachedAdminCheckResult(firebaseUser.uid, true);
        } else {
          setIsAdmin(false);
          setAdminRole(null);
          writeCachedAdminCheckResult(firebaseUser.uid, false);
        }
      } finally {
        setMemberLoading(false);
      }
    },
    []
  );

  // Versioned TTL cache for settings/public_program (replaces permanent onSnapshot listener
  // that burned real-time update units on every public visitor and member session).
  useEffect(() => {
    const cached = readCachedPublicSettings();
    if (cached && isPublicSettingsCacheFresh(cached)) {
      recordClientCacheHit('settings/public_program (versioned local cache)');
      setSettings(normalizeProgramSettings(cached.settings));
    } else {
      void refreshSettings(false);
    }

    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const latest = readCachedPublicSettings();
      if (!isPublicSettingsCacheFresh(latest)) {
        void refreshSettings(false);
      }
    };

    const handleStorageSync = (event: StorageEvent) => {
      if (event.key === 'dulzara_public_settings_cache_v2' && event.newValue) {
        const updated = readCachedPublicSettings();
        if (updated?.settings) {
          setSettings(normalizeProgramSettings(updated.settings));
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('storage', handleStorageSync);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('storage', handleStorageSync);
    };
  }, [refreshSettings]);

  useEffect(() => {
    syncDocumentBrandMetadata(settings);
  }, [settings]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        await loadUserContext(nextUser);
      } else {
        setProfile(null);
        setLoyaltyAccount(null);
        setOfflineSnapshot(null);
        setUsingOfflineData(false);
        setIsAdmin(false);
        setAdminRole(null);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [loadUserContext]);

  const refreshMemberData = useCallback(async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload().catch(() => undefined);
    await auth.currentUser.getIdToken(true).catch(() => undefined);
    setUser(auth.currentUser);
    await loadUserContext(auth.currentUser, { forceAdminCheck: true });
  }, [loadUserContext]);

  const signOutUser = useCallback(async () => {
    clearAllPrivateMemberCaches();
    await signOut(auth);
    setProfile(null);
    setLoyaltyAccount(null);
    setOfflineSnapshot(null);
    setUsingOfflineData(false);
    setIsAdmin(false);
    setAdminRole(null);
  }, []);

  const needsOnboarding = Boolean(
    authReady && user && !memberLoading && !profile && !usingOfflineData
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        memberLoading,
        profile,
        loyaltyAccount,
        offlineSnapshot,
        isOffline,
        usingOfflineData,
        circuitBreaker,
        needsOnboarding,
        isAdmin,
        adminRole,
        settings,
        refreshMemberData,
        refreshSettings,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe utilizarse dentro de AuthProvider.');
  }
  return ctx;
}
