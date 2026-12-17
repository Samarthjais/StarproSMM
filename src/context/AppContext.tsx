import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { AdminInstallStatus, CurrencyItem, PublicSiteConfig, SafeUser } from '@shared/types';
import { apiFetch, setCsrfToken } from '@/lib/api';
import { toSafeAssetUrl } from '@/utils/safeUrl';

interface ModuleItem {
  key: string;
  name: string;
  description: string;
  enabled: number;
}

interface NewsItem {
  id: number;
  badge: string;
  title: string;
  content: string;
  created_at: string;
}

type ThemeMode = 'dark' | 'light';

interface AppContextValue {
  site: PublicSiteConfig | null;
  user: SafeUser | null;
  adminInstall: AdminInstallStatus;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  toggleThemeMode: () => void;
  currencies: CurrencyItem[];
  activeCurrency: CurrencyItem;
  setActiveCurrencyCode: (code: string) => void;
  formatMoney: (usdAmount: number, decimals?: number) => string;
  modules: Record<string, boolean>;
  news: NewsItem[];
  loading: boolean;
  bootError: string | null;
  refreshAll: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<SafeUser | null>>;
}

const DEFAULT_CURRENCY: CurrencyItem = {
  id: 1,
  code: 'USD',
  symbol: '$',
  rate_to_usd: 1,
  is_default: 1,
  is_active: 1,
};

const THEME_STORAGE_KEY = 'starpro_theme';

function readStoredTheme(): ThemeMode | null {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY);
    return val === 'light' || val === 'dark' ? val : null;
  } catch {
    return null;
  }
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [site, setSite] = useState<PublicSiteConfig | null>(null);
  const [user, setUser] = useState<SafeUser | null>(null);
  const [adminInstall, setAdminInstall] = useState<AdminInstallStatus>({
    locked: true,
    single_slot_remaining: 0,
    requires_token: false,
  });
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => readStoredTheme() || 'dark');
  const [currencies, setCurrencies] = useState<CurrencyItem[]>([DEFAULT_CURRENCY]);
  const [currencyCode, setCurrencyCode] = useState<string>(
    () => localStorage.getItem('starpro_currency') || 'USD'
  );
  const [modules, setModules] = useState<Record<string, boolean>>({});
  const [news, setNews] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (themeMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [themeMode]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleThemeMode = useCallback(() => {
    setThemeModeState((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      setBootError(null);
      const [boot, me] = await Promise.all([
        apiFetch<{
          site: PublicSiteConfig;
          currencies: CurrencyItem[];
          modules: ModuleItem[];
          news: NewsItem[];
          admin_install?: AdminInstallStatus;
        }>('/api/public/bootstrap'),
        apiFetch<{ user: SafeUser | null; csrfToken: string }>('/api/auth/me'),
      ]);

      setSite(boot.site);
      if (boot.admin_install) {
        setAdminInstall(boot.admin_install);
      }
      if (!readStoredTheme()) {
        setThemeModeState(boot.site.theme_mode === 'light' ? 'light' : 'dark');
      }
      setCurrencies(boot.currencies.length ? boot.currencies : [DEFAULT_CURRENCY]);
      const modMap: Record<string, boolean> = {};
      for (const m of boot.modules) {
        modMap[m.key] = m.enabled === 1;
      }
      setModules(modMap);
      setNews(boot.news);
      setUser(me.user);
      if (me.csrfToken) setCsrfToken(me.csrfToken);

      // Apply dynamic branding to CSS variables, title, and favicon
      document.documentElement.style.setProperty('--brand-primary', boot.site.primary_color || '#6366f1');
      document.documentElement.style.setProperty('--brand-accent', boot.site.accent_color || '#06b6d4');
      document.title = boot.site.site_title || boot.site.site_name || 'StarproSMM';
      const fav = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      const safeFavicon = toSafeAssetUrl(boot.site.favicon_url);
      if (fav && safeFavicon) {
        fav.href = safeFavicon;
      }
    } catch (err) {
      setBootError(
        err instanceof Error
          ? err.message
          : 'Unable to reach the server. Please retry in a moment.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const setActiveCurrencyCode = useCallback((code: string) => {
    setCurrencyCode(code);
    localStorage.setItem('starpro_currency', code);
  }, []);

  const activeCurrency =
    currencies.find((c) => c.code === currencyCode) ||
    currencies.find((c) => c.is_default === 1) ||
    currencies[0] ||
    DEFAULT_CURRENCY;

  const formatMoney = useCallback(
    (usdAmount: number, decimals = 2) => {
      const converted = Number(usdAmount || 0) * activeCurrency.rate_to_usd;
      return `${activeCurrency.symbol}${converted.toFixed(decimals)}`;
    },
    [activeCurrency]
  );

  return (
    <AppContext.Provider
      value={{
        site,
        user,
        adminInstall,
        themeMode,
        setThemeMode,
        toggleThemeMode,
        currencies,
        activeCurrency,
        setActiveCurrencyCode,
        formatMoney,
        modules,
        news,
        loading,
        bootError,
        refreshAll,
        setUser,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
