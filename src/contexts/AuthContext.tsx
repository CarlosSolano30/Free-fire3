import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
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
  photoURL: string;
  favoritePlayerId: string;
  favoriteNick: string;
  provider?: 'player_id';
}

interface MergeResult {
  mergedFichas: number;
  mergedOrders: number;
}

interface AuthContextValue {
  authReady: boolean;
  user: null;
  profile: CloudUserProfile | null;
  authProvider: 'player_id' | null;
  isAuthenticated: boolean;
  authVersion: number;
  signingIn: boolean;
  authError: string | null;
  mergeSummary: MergeResult | null;
  dismissMergeSummary: () => void;
  clearAuthError: () => void;
  registerWithPlayerId: (params: {
    playerId: string;
    password: string;
    displayName?: string;
  }) => Promise<boolean>;
  loginWithPlayerId: (params: { playerId: string; password: string }) => Promise<boolean>;
  signOutGoogle: () => Promise<void>;
  signOutAll: () => Promise<void>;
  saveFavoritePlayer: (playerId: string, nick: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<CloudUserProfile | null>(null);
  const [authProvider, setAuthProvider] = useState<'player_id' | null>(null);
  const [authVersion, setAuthVersion] = useState(0);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [mergeSummary, setMergeSummary] = useState<MergeResult | null>(null);

  const restoreAccountSession = useCallback(async () => {
    setFirebaseTokenGetter(null);
    const token = getAccountToken();
    if (!token) {
      setProfile(null);
      setAuthProvider(null);
      setAuthReady(true);
      return;
    }

    const res = await apiFetch<{
      ok?: boolean;
      account?: {
        uid: string;
        playerId?: string;
        email?: string;
        displayName: string;
        favoritePlayerId?: string;
        favoriteNick?: string;
      } | null;
    }>('/api/auth/me');

    if (res.ok && res.data.account) {
      const pid = res.data.account.playerId || res.data.account.favoritePlayerId || '';
      setProfile({
        uid: res.data.account.uid,
        playerId: pid,
        displayName: res.data.account.displayName,
        email: res.data.account.email || pid,
        photoURL: '',
        favoritePlayerId: pid,
        favoriteNick: res.data.account.favoriteNick || res.data.account.displayName,
        provider: 'player_id',
      });
      setAuthProvider('player_id');
    } else {
      setAccountToken(null);
      setProfile(null);
      setAuthProvider(null);
    }
    setAuthReady(true);
  }, []);

  useEffect(() => {
    void restoreAccountSession();
  }, [restoreAccountSession]);

  const registerWithPlayerId = useCallback(
    async (params: {
      playerId: string;
      password: string;
      displayName?: string;
    }): Promise<boolean> => {
      setAuthError(null);
      setSigningIn(true);
      const guestUserId = getCustomerUserId();

      const res = await apiFetch<{
        ok?: boolean;
        token?: string;
        error?: string;
        account?: {
          uid: string;
          playerId: string;
          email?: string;
          displayName: string;
          favoritePlayerId?: string;
          favoriteNick?: string;
        };
        merge?: { alreadyMerged?: boolean; mergedFichas?: number; mergedOrders?: number };
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ ...params, guestUserId }),
      });

      setSigningIn(false);

      if (!res.ok || !res.data.token || !res.data.account) {
        setAuthError(res.data.error || 'No se pudo crear tu cuenta con ese ID.');
        return false;
      }

      setAccountToken(res.data.token);
      const pid = res.data.account.playerId || res.data.account.favoritePlayerId || '';
      setProfile({
        uid: res.data.account.uid,
        playerId: pid,
        displayName: res.data.account.displayName,
        email: pid,
        photoURL: '',
        favoritePlayerId: pid,
        favoriteNick: res.data.account.favoriteNick || res.data.account.displayName,
        provider: 'player_id',
      });
      setAuthProvider('player_id');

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

      setAuthVersion((v) => v + 1);
      return true;
    },
    []
  );

  const loginWithPlayerId = useCallback(
    async (params: { playerId: string; password: string }): Promise<boolean> => {
      setAuthError(null);
      setSigningIn(true);
      const guestUserId = getCustomerUserId();

      const res = await apiFetch<{
        ok?: boolean;
        token?: string;
        error?: string;
        account?: {
          uid: string;
          playerId?: string;
          email?: string;
          displayName: string;
          favoritePlayerId?: string;
          favoriteNick?: string;
        };
        merge?: { alreadyMerged?: boolean; mergedFichas?: number; mergedOrders?: number };
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ ...params, guestUserId }),
      });

      setSigningIn(false);

      if (!res.ok || !res.data.token || !res.data.account) {
        setAuthError(res.data.error || 'ID de Free Fire o contraseña incorrectos.');
        return false;
      }

      setAccountToken(res.data.token);
      const pid = res.data.account.playerId || res.data.account.favoritePlayerId || '';
      setProfile({
        uid: res.data.account.uid,
        playerId: pid,
        displayName: res.data.account.displayName,
        email: pid,
        photoURL: '',
        favoritePlayerId: pid,
        favoriteNick: res.data.account.favoriteNick || res.data.account.displayName,
        provider: 'player_id',
      });
      setAuthProvider('player_id');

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

      setAuthVersion((v) => v + 1);
      return true;
    },
    []
  );

  const signOutAll = useCallback(async () => {
    setAuthError(null);
    setMergeSummary(null);
    setAccountToken(null);
    setProfile(null);
    setAuthProvider(null);
    setAuthVersion((v) => v + 1);
  }, []);

  const saveFavoritePlayer = useCallback(async (playerId: string, nick: string) => {
    const cleanId = playerId.replace(/\D+/g, '').trim();
    const cleanNick = nick.trim().slice(0, 64);
    if (!/^\d{5,16}$/.test(cleanId) || !cleanNick || !getAccountToken()) return;

    await apiFetch('/api/auth/favorite-player', {
      method: 'POST',
      body: JSON.stringify({ playerId: cleanId, nick: cleanNick }),
    });

    setProfile((prev) =>
      prev
        ? {
            ...prev,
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
        user: null,
        profile,
        authProvider,
        isAuthenticated,
        authVersion,
        signingIn,
        authError,
        mergeSummary,
        dismissMergeSummary: () => setMergeSummary(null),
        clearAuthError: () => setAuthError(null),
        registerWithPlayerId,
        loginWithPlayerId,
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
