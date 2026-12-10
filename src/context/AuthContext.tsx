import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  onAuthStateChanged,
  signOut,
  User,
} from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  checkAdminDocument,
  fetchPublicProgramSettings,
  getLoyaltyAccount,
  getMemberProfile,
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

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  memberLoading: boolean;
  profile: UserProfile | null;
  loyaltyAccount: LoyaltyAccount | null;
  needsOnboarding: boolean;
  isAdmin: boolean;
  adminRole: AdminRole | null;
  settings: ProgramSettings;
  refreshMemberData: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const VALID_ADMIN_ROLES = new Set<AdminRole>(['super_admin', 'admin', 'operator', 'viewer']);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [memberLoading, setMemberLoading] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loyaltyAccount, setLoyaltyAccount] = useState<LoyaltyAccount | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [settings, setSettings] = useState<ProgramSettings>(DEFAULT_PROGRAM_SETTINGS);

  const refreshSettings = useCallback(async () => {
    const loaded = await fetchPublicProgramSettings();
    setSettings(loaded);
  }, []);

  const loadUserContext = useCallback(async (firebaseUser: User) => {
    setMemberLoading(true);
    try {
      const [loadedProfile, loadedAccount, adminDoc, initialTokenResult] = await Promise.all([
        getMemberProfile(firebaseUser.uid).catch(() => null),
        getLoyaltyAccount(firebaseUser.uid).catch(() => null),
        checkAdminDocument(firebaseUser.uid).catch(() => null),
        firebaseUser.getIdTokenResult().catch(() => null),
      ]);

      let tokenResult = initialTokenResult;
      if (firebaseUser.emailVerified && initialTokenResult?.claims?.email_verified !== true) {
        tokenResult = await firebaseUser.getIdTokenResult(true).catch(() => initialTokenResult);
      }

      setProfile(loadedProfile);
      setLoyaltyAccount(loadedAccount);

      // 1. Check active status on Firestore RBAC doc (if explicitly suspended, immediately deny)
      if (adminDoc && adminDoc.active === false) {
        setIsAdmin(false);
        setAdminRole(null);
        return;
      }

      // 2. Server-verified admin check using Firebase ID token (zero hardcoded frontend emails)
      let serverAuthorized = false;
      let serverRole: AdminRole | null = null;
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

      // 3. Firebase Custom Claims check
      const rawClaimRole =
        typeof tokenResult?.claims?.role === 'string' ? tokenResult.claims.role : '';
      const claimRole: AdminRole | null =
        firebaseUser.emailVerified && VALID_ADMIN_ROLES.has(rawClaimRole as AdminRole)
          ? (rawClaimRole as AdminRole)
          : firebaseUser.emailVerified && tokenResult?.claims?.admin === true
            ? 'admin'
            : null;

      if (serverAuthorized && serverRole) {
        setIsAdmin(true);
        setAdminRole(serverRole);
      } else if (claimRole) {
        setIsAdmin(true);
        setAdminRole(claimRole);
      } else if (adminDoc && adminDoc.active !== false && firebaseUser.emailVerified) {
        setIsAdmin(true);
        setAdminRole(adminDoc.role);
      } else {
        setIsAdmin(false);
        setAdminRole(null);
      }
    } finally {
      setMemberLoading(false);
    }
  }, []);

  useEffect(() => {
    // Single lightweight real-time listener on public program settings (1 doc)
    // so admin updates propagate immediately across all open sessions without polling or logout.
    const ref = doc(db, 'settings', 'public_program');
    const unsubscribe = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          setSettings(
            normalizeProgramSettings({
              ...DEFAULT_PROGRAM_SETTINGS,
              ...(snap.data() as Partial<ProgramSettings>),
            })
          );
        } else {
          setSettings(DEFAULT_PROGRAM_SETTINGS);
        }
      },
      () => {
        void refreshSettings();
      }
    );
    return unsubscribe;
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
    await loadUserContext(auth.currentUser);
  }, [loadUserContext]);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setProfile(null);
    setLoyaltyAccount(null);
    setIsAdmin(false);
    setAdminRole(null);
  }, []);

  const needsOnboarding = Boolean(authReady && user && !memberLoading && !profile);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        memberLoading,
        profile,
        loyaltyAccount,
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
