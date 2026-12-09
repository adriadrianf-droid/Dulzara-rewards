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
import { auth } from '../lib/firebase';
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
import { DEFAULT_PROGRAM_SETTINGS } from '../utils/loyaltyRules';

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
      const [loadedProfile, loadedAccount, adminDoc] = await Promise.all([
        getMemberProfile(firebaseUser.uid).catch(() => null),
        getLoyaltyAccount(firebaseUser.uid).catch(() => null),
        checkAdminDocument(firebaseUser.uid).catch(() => null),
      ]);

      setProfile(loadedProfile);
      setLoyaltyAccount(loadedAccount);

      // Server-verified admin check using Firebase ID token
      let serverAuthorized = false;
      let serverRole: AdminRole | null = null;
      try {
        const token = await firebaseUser.getIdToken();
        const res = await fetch('/api/auth/verify-admin', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        });
        if (res.ok) {
          const data = await res.json();
          if (data.authorized) {
            serverAuthorized = true;
            serverRole = (data.role as AdminRole) || 'admin';
          }
        }
      } catch {
        // Fallback to verified Firestore RBAC doc check if server probe is momentarily unavailable
      }

      if (serverAuthorized) {
        setIsAdmin(true);
        setAdminRole(serverRole || 'super_admin');
      } else if (adminDoc && firebaseUser.emailVerified) {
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
    void refreshSettings();
  }, [refreshSettings]);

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
