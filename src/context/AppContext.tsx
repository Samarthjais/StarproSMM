import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type { AdminInstallStatus, CurrencyItem, PublicSiteConfig, SafeUser } from '@shared/types';
import { apiFetch, setCsrfToken } from '@/lib/api';
import { prefetchCatalog } from '@/lib/catalogCache';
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
  formatCurrencyAmount: (amount: number, currencyCode?: string, decimals?: number) => string;
  modules: Record<string, boolean>;
  news: NewsItem[];
  loading: boolean;
  bootError: string | null;
  refreshAll: () => Promise<void>;
  setUser: React.Dispatch<React.SetStateAction<SafeUser | null>>;
}

const DEFAULT_CURRENCY: CurrencyItem = {
  id: 1,
  code: 'INR',
  name: 'Indian Rupee',
  symbol: '₹',
  decimal_places: 2,
  symbol_position: 'prefix',
  rate_to_usd: 84.5,
  rate_mode: 'auto',
  min_deposit: 50,
  max_deposit: 500000,
  deposit_enabled: 1,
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
  const [currencyCode, setCurrencyCode] = useState<string>(() => {
    try {
      return (localStorage.getItem('starpro_currency') || '').trim().toUpperCase();
    } catch {
      return '';
    }
  });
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
      const nextCurrencies = boot.currencies.length ? boot.currencies : [DEFAULT_CURRENCY];
      setCurrencies(nextCurrencies);
      const serverDefault =
        nextCurrencies.find((c) => c.is_default === 1)?.code ||
        boot.site.default_currency ||
        'INR';
      const userSavedCur =
        me.user?.currency_code && nextCurrencies.some((c) => c.code === me.user!.currency_code)
          ? me.user.currency_code
          : '';
      setCurrencyCode((prev) => {
        if (userSavedCur && !prev) return userSavedCur;
        if (prev && nextCurrencies.some((c) => c.code === prev)) return prev;
        return userSavedCur || serverDefault;
      });
      const modMap: Record<string, boolean> = {};
      for (const m of boot.modules) {
        modMap[m.key] = m.enabled === 1;
      }
      setModules(modMap);
      setNews(boot.news);
      setUser(me.user);
      if (me.csrfToken) setCsrfToken(me.csrfToken);
      prefetchCatalog(me.user ? me.user.id : null);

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

  const setActiveCurrencyCode = useCallback(
    (code: string) => {
      const normalized = code.trim().toUpperCase();
      setCurrencyCode(normalized);
      try {
        localStorage.setItem('starpro_currency', normalized);
      } catch {
        // ignore storage errors
      }
      if (user) {
        void apiFetch('/api/panel/account/preferences', {
          method: 'PUT',
          body: JSON.stringify({ currency_code: normalized }),
        }).catch(() => {});
      }
    },
    [user]
  );

  const activeCurrency =
    currencies.find((c) => c.code === currencyCode) ||
    currencies.find((c) => c.is_default === 1) ||
    currencies[0] ||
    DEFAULT_CURRENCY;

  const formatCurrencyAmount = useCallback(
    (amount: number, targetCode?: string, decimalsOverride?: number) => {
      const code = (targetCode || activeCurrency.code || 'INR').toUpperCase();
      const target =
        currencies.find((c) => c.code === code) ||
        (code === 'USD'
          ? { symbol: '$', decimal_places: 2, symbol_position: 'prefix' as const }
          : activeCurrency);
      const dec =
        decimalsOverride !== undefined
          ? decimalsOverride
          : Math.min(4, Math.max(0, Number(target.decimal_places ?? 2)));
      const numStr = Number(amount || 0).toFixed(dec);
      return target.symbol_position === 'suffix'
        ? `${numStr} ${target.symbol}`
        : `${target.symbol}${numStr}`;
    },
    [currencies, activeCurrency]
  );

  const formatMoney = useCallback(
    (usdAmount: number, decimals?: number) => {
      const converted = Number(usdAmount || 0) * Number(activeCurrency.rate_to_usd || 1);
      const dec =
        decimals !== undefined
          ? decimals
          : Math.min(4, Math.max(0, Number(activeCurrency.decimal_places ?? 2)));
      const numStr = converted.toFixed(dec);
      return activeCurrency.symbol_position === 'suffix'
        ? `${numStr} ${activeCurrency.symbol}`
        : `${activeCurrency.symbol}${numStr}`;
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
        formatCurrencyAmount,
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
