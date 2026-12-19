import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  apiFetch,
  getAccountToken,
  getCustomerUserId,
  setAccountToken,
  setFirebaseTokenGetter,
} from '../utils/api';

export interface CloudUserProfile {
  uid: string;
  playerId: string;
  displayName: string;
  email: string;
  hasRealEmail: boolean;
  photoURL: string;
  favoritePlayerId: string;
  favoriteNick: string;
  provider?: 'google' | 'email';
}

interface MergeResult {
  mergedFichas: number;
  mergedOrders: number;
}

interface ApiAccountPayload {
  uid: string;
  playerId?: string;
  email?: string;
  hasRealEmail?: boolean;
  displayName: string;
  favoritePlayerId?: string;
  favoriteNick?: string;
}

interface AuthMeResponse {
  ok?: boolean;
  provider?: string | null;
  walletBalance?: number;
  vipTierName?: string;
  completedOrders?: number;
  account?: ApiAccountPayload | null;
}

interface AuthContextValue {
  authReady: boolean;
  user: FirebaseUser | null;
  profile: CloudUserProfile | null;
  authProvider: 'google' | 'email' | null;
  isAuthenticated: boolean;
  walletBalance: number;
  walletLoaded: boolean;
  vipTierName: string;
  completedOrders: number;
  authVersion: number;
  signingIn: boolean;
  authError: string | null;
  mergeSummary: MergeResult | null;
  dismissMergeSummary: () => void;
  clearAuthError: () => void;
  refreshAccountSummary: () => Promise<void>;
  signInWithGoogle: () => Promise<boolean>;
  registerWithEmail: (params: {
    email: string;
    password: string;
    playerId?: string;
    displayName?: string;
  }) => Promise<boolean>;
  loginWithEmail: (params: { identifier: string; password: string }) => Promise<boolean>;
  updateProfileEmail: (params: {
    email?: string;
    displayName?: string;
    playerId?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  signOutGoogle: () => Promise<void>;
  signOutAll: () => Promise<void>;
  saveFavoritePlayer: (playerId: string, nick: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function emitWelcomeToastEvent(detail: {
  displayName: string;
  email: string;
  walletBalance: number;
  isNewAccount: boolean;
  hasRealEmail: boolean;
}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('booyahdrop:welcome-login', { detail }));
}

function shouldWelcomeInSession(uid: string): boolean {
  if (typeof window === 'undefined' || !uid) return false;
  try {
    const key = `booyahdrop_welcomed_${uid}`;
    if (window.sessionStorage.getItem(key) === '1') return false;
    window.sessionStorage.setItem(key, '1');
    return true;
  } catch {
    return false;
  }
}

function clearWelcomeSessionFlag(uid?: string) {
  if (typeof window === 'undefined') return;
  try {
    if (uid) {
      window.sessionStorage.removeItem(`booyahdrop_welcomed_${uid}`);
    } else {
      for (let i = window.sessionStorage.length - 1; i >= 0; i -= 1) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith('booyahdrop_welcomed_')) {
          window.sessionStorage.removeItem(k);
        }
      }
    }
  } catch {
    // Ignorar si sessionStorage no está disponible
  }
}

function normalizeAccount(
  acct: ApiAccountPayload,
  provider: 'google' | 'email' = 'email'
): CloudUserProfile {
  const pid = acct.playerId || acct.favoritePlayerId || '';
  const email = (acct.email || '').trim();
  const hasReal =
    typeof acct.hasRealEmail === 'boolean'
      ? acct.hasRealEmail
      : Boolean(email && email.includes('@') && !email.endsWith('@booyahdrop.local'));
  return {
    uid: acct.uid,
    playerId: pid,
    displayName: acct.displayName || email.split('@')[0] || 'Jugador',
    email,
    hasRealEmail: hasReal,
    photoURL: '',
    favoritePlayerId: acct.favoritePlayerId || pid,
    favoriteNick: acct.favoriteNick || acct.displayName || '',
    provider,
  };
}

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Cerraste el selector de cuentas de Google antes de elegir tu correo.';
    case 'auth/cancelled-popup-request':
      return 'Se canceló la selección de cuenta. Intenta de nuevo.';
    case 'auth/popup-blocked':
      return 'Tu navegador bloqueó la ventana emergente de Google. Permite los popups para elegir tu correo.';
    case 'auth/network-request-failed':
      return 'Sin conexión para verificar tu cuenta de Google. Revisa tu internet e intenta otra vez.';
    case 'auth/unauthorized-domain':
      return 'Este dominio aún no está autorizado en Firebase Authentication.';
    default:
      return err instanceof Error && err.message
        ? err.message
        : 'No se pudo iniciar sesión con Google. Intenta nuevamente.';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<CloudUserProfile | null>(null);
  const [authProvider, setAuthProvider] = useState<'google' | 'email' | null>(null);
  const [walletBalance, setWalletBalance] = useState(0);
  const [walletLoaded, setWalletLoaded] = useState(false);
  const [vipTierName, setVipTierName] = useState('Bronce');
  const [completedOrders, setCompletedOrders] = useState(0);
  const [authVersion, setAuthVersion] = useState(0);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [mergeSummary, setMergeSummary] = useState<MergeResult | null>(null);

  const applySummaryFromMe = useCallback((data?: AuthMeResponse | null) => {
    if (!data) return;
    if (typeof data.walletBalance === 'number') {
      setWalletBalance(data.walletBalance);
      setWalletLoaded(true);
    }
    if (typeof data.vipTierName === 'string' && data.vipTierName.trim()) {
      setVipTierName(data.vipTierName.trim());
    }
    if (typeof data.completedOrders === 'number') {
      setCompletedOrders(data.completedOrders);
    }
  }, []);

  const refreshAccountSummary = useCallback(async () => {
    const res = await apiFetch<AuthMeResponse>('/api/auth/me');
    if (res.ok) {
      applySummaryFromMe(res.data);
    }
  }, [applySummaryFromMe]);

  const restoreLegacyAccountSession = useCallback(async (): Promise<boolean> => {
    const token = getAccountToken();
    const res = await apiFetch<AuthMeResponse>('/api/auth/me');
    if (res.ok) {
      applySummaryFromMe(res.data);
    }

    if (!token) {
      return false;
    }

    if (res.ok && res.data.account && res.data.provider === 'email') {
      setProfile(normalizeAccount(res.data.account, 'email'));
      setAuthProvider('email');
      return true;
    }

    setAccountToken(null);
    return false;
  }, [applySummaryFromMe]);

  const syncGoogleUserSession = useCallback(async (fbUser: FirebaseUser) => {
    setFirebaseTokenGetter(() => fbUser.getIdToken());
    setAccountToken(null);
    setUser(fbUser);

    const safeEmail = (fbUser.email || '').trim().slice(0, 254);
    const safeName =
      (fbUser.displayName || safeEmail.split('@')[0] || 'Jugador').trim().slice(0, 120) ||
      'Jugador';
    const safePhoto = (fbUser.photoURL || '').trim().slice(0, 512);
    const hasRealEmail = Boolean(safeEmail && safeEmail.includes('@'));

    // Mostrar perfil de Google inmediatamente
    setProfile({
      uid: fbUser.uid,
      playerId: '',
      displayName: safeName,
      email: safeEmail,
      hasRealEmail,
      photoURL: safePhoto,
      favoritePlayerId: '',
      favoriteNick: '',
      provider: 'google',
    });
    setAuthProvider('google');

    let favPid = '';
    let favNick = '';

    // 1. Sincronizar perfil en Firestore /users/{uid} cumpliendo firestore.rules
    const userDocRef = doc(db, 'users', fbUser.uid);
    try {
      const snap = await getDoc(userDocRef);
      if (snap.exists()) {
        const existing = snap.data() as {
          displayName?: string;
          email?: string;
          photoURL?: string;
          favoritePlayerId?: string;
          favoriteNick?: string;
        };
        favPid =
          typeof existing.favoritePlayerId === 'string' && /^\d{5,16}$/.test(existing.favoritePlayerId)
            ? existing.favoritePlayerId
            : '';
        favNick =
          typeof existing.favoriteNick === 'string'
            ? existing.favoriteNick.trim().slice(0, 64)
            : '';

        if (
          fbUser.emailVerified &&
          safeEmail.length >= 3 &&
          (existing.displayName !== safeName ||
            existing.email !== safeEmail ||
            existing.photoURL !== safePhoto)
        ) {
          try {
            await updateDoc(userDocRef, {
              displayName: safeName,
              email: safeEmail,
              photoURL: safePhoto,
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.UPDATE, `users/${fbUser.uid}`);
          }
        }
      } else if (fbUser.emailVerified && safeEmail.length >= 3) {
        try {
          await setDoc(userDocRef, {
            uid: fbUser.uid,
            displayName: safeName,
            email: safeEmail,
            photoURL: safePhoto,
            favoritePlayerId: '',
            favoriteNick: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${fbUser.uid}`);
        }
      }
    } catch (err) {
      // Si la regla lanzó un error estructurado de handleFirestoreError, propagarlo al ErrorBoundary;
      // si solo falló conectividad temporal de Firestore, permitir continuar con el backend.
      if (err instanceof Error && err.message.startsWith('{"error":')) {
        throw err;
      }
      handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
    }

    // 2. Migrar Fichas, nivel VIP e historial de pedidos previos del dispositivo a fb_<uid>
    const guestUserId = getCustomerUserId();
    const mergeRes = await apiFetch<{
      ok?: boolean;
      alreadyMerged?: boolean;
      mergedFichas?: number;
      mergedOrders?: number;
    }>('/api/auth/merge-guest', {
      method: 'POST',
      body: JSON.stringify({ guestUserId }),
    });

    if (
      mergeRes.ok &&
      mergeRes.data &&
      !mergeRes.data.alreadyMerged &&
      ((mergeRes.data.mergedFichas || 0) > 0 || (mergeRes.data.mergedOrders || 0) > 0)
    ) {
      setMergeSummary({
        mergedFichas: mergeRes.data.mergedFichas || 0,
        mergedOrders: mergeRes.data.mergedOrders || 0,
      });
    }

    // 3. Sincronizar ID favorito desde Firestore al backend y traer saldo de Fichas + nivel VIP
    if (favPid && favNick) {
      await apiFetch('/api/auth/favorite-player', {
        method: 'POST',
        body: JSON.stringify({ playerId: favPid, nick: favNick }),
      });
    }

    const meRes = await apiFetch<AuthMeResponse>('/api/auth/me');
    if (meRes.ok) {
      applySummaryFromMe(meRes.data);
      if (!favPid && meRes.data.account?.favoritePlayerId) {
        favPid = meRes.data.account.favoritePlayerId;
        favNick = meRes.data.account.favoriteNick || '';
      }
    }

    const latestBalance =
      typeof meRes.data?.walletBalance === 'number' ? meRes.data.walletBalance : walletBalance;

    setProfile({
      uid: fbUser.uid,
      playerId: favPid,
      displayName: safeName,
      email: safeEmail,
      hasRealEmail,
      photoURL: safePhoto,
      favoritePlayerId: favPid,
      favoriteNick: favNick,
      provider: 'google',
    });
    setAuthProvider('google');
    setAuthVersion((v) => v + 1);

    if (shouldWelcomeInSession(fbUser.uid)) {
      emitWelcomeToastEvent({
        displayName: safeName,
        email: safeEmail,
        walletBalance: latestBalance,
        isNewAccount: false,
        hasRealEmail,
      });
      void apiFetch('/api/auth/session-welcome', {
        method: 'POST',
        body: JSON.stringify({ isNewAccount: false }),
      });
    }
  }, [applySummaryFromMe, walletBalance]);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;

      if (fbUser) {
        try {
          await syncGoogleUserSession(fbUser);
        } catch (err) {
          console.error('Error sincronizando cuenta Google:', err);
        } finally {
          if (active) setAuthReady(true);
        }
        return;
      }

      setUser(null);
      setFirebaseTokenGetter(null);
      const hasLegacy = await restoreLegacyAccountSession();
      if (!active) return;
      if (!hasLegacy) {
        setProfile(null);
        setAuthProvider(null);
      }
      setAuthReady(true);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [restoreLegacyAccountSession, syncGoogleUserSession]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleWalletEvent = (evt: Event) => {
      const custom = evt as CustomEvent<{ walletBalance?: number }>;
      if (typeof custom.detail?.walletBalance === 'number') {
        setWalletBalance(custom.detail.walletBalance);
        setWalletLoaded(true);
      } else {
        void refreshAccountSummary();
      }
    };
    window.addEventListener('booyahdrop:wallet-updated', handleWalletEvent);
    return () => {
      window.removeEventListener('booyahdrop:wallet-updated', handleWalletEvent);
    };
  }, [refreshAccountSummary]);

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    setAuthError(null);
    setSigningIn(true);
    try {
      googleProvider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, googleProvider);
      if (result.user) {
        // onAuthStateChanged sincronizará Firestore, tokens e historial
        return true;
      }
      return false;
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
      return false;
    } finally {
      setSigningIn(false);
    }
  }, []);

  const registerWithEmail = useCallback(
    async (params: {
      email: string;
      password: string;
      playerId?: string;
      displayName?: string;
    }): Promise<boolean> => {
      setAuthError(null);
      setSigningIn(true);
      const guestUserId = getCustomerUserId();

      const res = await apiFetch<{
        ok?: boolean;
        token?: string;
        error?: string;
        account?: ApiAccountPayload;
        merge?: { alreadyMerged?: boolean; mergedFichas?: number; mergedOrders?: number };
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ ...params, guestUserId }),
      });

      setSigningIn(false);

      if (!res.ok || !res.data.token || !res.data.account) {
        setAuthError(res.data.error || 'No se pudo crear tu cuenta con ese correo.');
        return false;
      }

      setAccountToken(res.data.token);
      setProfile(normalizeAccount(res.data.account, 'email'));
      setAuthProvider('email');

      if (
        res.data.merge &&
        !res.data.merge.alreadyMerged &&
        ((res.data.merge.mergedFichas || 0) > 0 || (res.data.merge.mergedOrders || 0) > 0)
      ) {
        setMergeSummary({
          mergedFichas: res.data.merge.mergedFichas || 0,
          mergedOrders: res.data.merge.mergedOrders || 0,
        });
      }

      await refreshAccountSummary();
      setAuthVersion((v) => v + 1);
      shouldWelcomeInSession(res.data.account.uid);
      emitWelcomeToastEvent({
        displayName: res.data.account.displayName,
        email: res.data.account.email || '',
        walletBalance: 0,
        isNewAccount: true,
        hasRealEmail: Boolean(res.data.account.hasRealEmail),
      });
      return true;
    },
    [refreshAccountSummary]
  );

  const loginWithEmail = useCallback(
    async (params: { identifier: string; password: string }): Promise<boolean> => {
      setAuthError(null);
      setSigningIn(true);
      const guestUserId = getCustomerUserId();

      const res = await apiFetch<{
        ok?: boolean;
        token?: string;
        error?: string;
        account?: ApiAccountPayload;
        merge?: { alreadyMerged?: boolean; mergedFichas?: number; mergedOrders?: number };
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          identifier: params.identifier,
          email: params.identifier.includes('@') ? params.identifier : undefined,
          playerId: !params.identifier.includes('@') ? params.identifier : undefined,
          password: params.password,
          guestUserId,
        }),
      });

      setSigningIn(false);

      if (!res.ok || !res.data.token || !res.data.account) {
        setAuthError(res.data.error || 'Correo o contraseña incorrectos.');
        return false;
      }

      setAccountToken(res.data.token);
      setProfile(normalizeAccount(res.data.account, 'email'));
      setAuthProvider('email');

      if (
        res.data.merge &&
        !res.data.merge.alreadyMerged &&
        ((res.data.merge.mergedFichas || 0) > 0 || (res.data.merge.mergedOrders || 0) > 0)
      ) {
        setMergeSummary({
          mergedFichas: res.data.merge.mergedFichas || 0,
          mergedOrders: res.data.merge.mergedOrders || 0,
        });
      }

      await refreshAccountSummary();
      setAuthVersion((v) => v + 1);
      shouldWelcomeInSession(res.data.account.uid);
      emitWelcomeToastEvent({
        displayName: res.data.account.displayName,
        email: res.data.account.email || '',
        walletBalance: 0,
        isNewAccount: false,
        hasRealEmail: Boolean(res.data.account.hasRealEmail),
      });
      return true;
    },
    [refreshAccountSummary]
  );

  const updateProfileEmail = useCallback(
    async (params: {
      email?: string;
      displayName?: string;
      playerId?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!getAccountToken()) {
        return { ok: false, error: 'Inicia sesión primero.' };
      }
      const res = await apiFetch<{
        ok?: boolean;
        error?: string;
        account?: ApiAccountPayload;
      }>('/api/auth/profile', {
        method: 'POST',
        body: JSON.stringify(params),
      });
      if (!res.ok || !res.data.account) {
        return { ok: false, error: res.data.error || 'No se pudo actualizar tu correo.' };
      }
      setProfile(normalizeAccount(res.data.account, 'email'));
      await refreshAccountSummary();
      setAuthVersion((v) => v + 1);
      return { ok: true };
    },
    [refreshAccountSummary]
  );

  const signOutAll = useCallback(async () => {
    setAuthError(null);
    setMergeSummary(null);
    setAccountToken(null);
    setFirebaseTokenGetter(null);
    if (auth.currentUser) {
      try {
        await signOut(auth);
      } catch (err) {
        console.warn('Error cerrando sesión Firebase:', err);
      }
    }
    clearWelcomeSessionFlag();
    setUser(null);
    setProfile(null);
    setAuthProvider(null);
    await refreshAccountSummary();
    setAuthVersion((v) => v + 1);
  }, [refreshAccountSummary]);

  const saveFavoritePlayer = useCallback(async (playerId: string, nick: string) => {
    const cleanId = playerId.replace(/\D+/g, '').trim();
    const cleanNick = nick.trim().slice(0, 64);
    if (!/^\d{5,16}$/.test(cleanId) || !cleanNick) return;

    const currentFb = auth.currentUser;
    if (currentFb) {
      await apiFetch('/api/auth/favorite-player', {
        method: 'POST',
        body: JSON.stringify({ playerId: cleanId, nick: cleanNick }),
      });

      if (currentFb.emailVerified) {
        const userDocRef = doc(db, 'users', currentFb.uid);
        try {
          await updateDoc(userDocRef, {
            favoritePlayerId: cleanId,
            favoriteNick: cleanNick,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${currentFb.uid}`);
        }
      }

      setProfile((prev) =>
        prev
          ? {
              ...prev,
              playerId: cleanId,
              favoritePlayerId: cleanId,
              favoriteNick: cleanNick,
            }
          : prev
      );
      return;
    }

    if (!getAccountToken()) return;

    await apiFetch('/api/auth/favorite-player', {
      method: 'POST',
      body: JSON.stringify({ playerId: cleanId, nick: cleanNick }),
    });

    setProfile((prev) =>
      prev
        ? {
            ...prev,
            playerId: cleanId,
            favoritePlayerId: cleanId,
            favoriteNick: cleanNick,
          }
        : prev
    );
  }, []);

  const isAuthenticated = Boolean(profile && authProvider);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        profile,
        authProvider,
        isAuthenticated,
        walletBalance,
        walletLoaded,
        vipTierName,
        completedOrders,
        authVersion,
        signingIn,
        authError,
        mergeSummary,
        dismissMergeSummary: () => setMergeSummary(null),
        clearAuthError: () => setAuthError(null),
        refreshAccountSummary,
        signInWithGoogle,
        registerWithEmail,
        loginWithEmail,
        updateProfileEmail,
        signOutGoogle: signOutAll,
        signOutAll,
        saveFavoritePlayer,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth debe utilizarse dentro de AuthProvider');
  }
  return ctx;
}
