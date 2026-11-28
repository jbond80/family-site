import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, jsonBody } from '../api';
import type { DemoAccount, MeResponse, SafeUser, SiteSettings } from '../types';

interface AuthContextValue {
  user: SafeUser | null;
  isAdmin: boolean;
  siteSettings: SiteSettings | null;
  demoSwitchEnabled: boolean;
  demoAccounts: DemoAccount[];
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  demoSwitch: (userId: number) => Promise<void>;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SafeUser | null>(null);
  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [demoSwitchEnabled, setDemoSwitchEnabled] = useState(false);
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    try {
      const me = await apiFetch<MeResponse>('/api/auth/me');
      setUser(me.user);
      setSiteSettings(me.siteSettings);
      setDemoSwitchEnabled(Boolean(me.demoSwitchEnabled));
      setDemoAccounts(me.demoAccounts || []);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const login = useCallback(
    async (email: string, password: string) => {
      await apiFetch('/api/auth/login', { method: 'POST', body: jsonBody({ email, password }) });
      await refreshMe();
    },
    [refreshMe],
  );

  const logout = useCallback(async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    await refreshMe();
  }, [refreshMe]);

  const demoSwitch = useCallback(
    async (userId: number) => {
      await apiFetch('/api/auth/demo-switch', { method: 'POST', body: jsonBody({ userId }) });
      await refreshMe();
    },
    [refreshMe],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin: user?.role === 'admin',
        siteSettings,
        demoSwitchEnabled,
        demoAccounts,
        loading,
        login,
        logout,
        demoSwitch,
        refreshMe,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
