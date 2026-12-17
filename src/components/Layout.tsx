import React, { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  ShoppingCart,
  Layers,
  ListOrdered,
  Repeat,
  CalendarClock,
  Wallet,
  ArrowLeftRight,
  LifeBuoy,
  Users,
  Globe,
  Code2,
  UserCog,
  LogOut,
  Menu,
  X,
  BookOpen,
  FileText,
  HelpCircle,
  Sparkles,
  Wrench,
  Sun,
  Moon,
  ShieldCheck,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { getSupabaseBrowserClient } from '@/lib/supabase';
import { toSafeAssetUrl, toSafeExternalUrl } from '@/utils/safeUrl';

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    site,
    user,
    adminInstall,
    themeMode,
    toggleThemeMode,
    currencies,
    activeCurrency,
    setActiveCurrencyCode,
    formatMoney,
    modules,
    bootError,
    refreshAll,
  } = useApp();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();

  const isAdmin = user?.role === 'superadmin' || user?.role === 'staff';
  const adminFooterTarget = adminInstall.single_slot_remaining === 1 ? '/admin/install' : '/admin';
  const adminFooterLabel = adminInstall.single_slot_remaining === 1 ? 'Admin Sign Up' : 'Admin Login';

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    await getSupabaseBrowserClient({
      url: site?.supabase_url || undefined,
      publishableKey: site?.supabase_publishable_key || undefined,
    })
      ?.auth.signOut()
      .catch(() => {});
    await refreshAll();
    navigate('/login');
  }

  if (site?.maintenance_mode && !isAdmin) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-8 text-center space-y-4 shadow-sm">
            <div className="mx-auto h-12 w-12 rounded-xl brand-btn flex items-center justify-center">
              <Wrench className="h-6 w-6 text-white" />
            </div>
            <h1 className="text-2xl font-bold">{site.site_name} is Under Maintenance</h1>
            <p className="text-slate-600 dark:text-slate-400 text-sm">
              We are upgrading our infrastructure to serve you faster. Please check back shortly.
            </p>
          </div>
        </div>
        <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-950 py-5 px-4 text-xs text-slate-600 dark:text-slate-400">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
            <div>
              &copy; {new Date().getFullYear()} {site?.footer_text || 'StarproSMM. All rights reserved.'}
            </div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={toggleThemeMode}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-slate-900 whitespace-nowrap transition"
              >
                {themeMode === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                <span>{themeMode === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
              </button>
              <Link
                to={adminFooterTarget}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-cyan-400 font-medium whitespace-nowrap transition"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{adminFooterLabel}</span>
              </Link>
            </div>
          </div>
        </footer>
      </div>
    );
  }

  const navItems = user
    ? [
        { to: '/new-order', label: 'New Order', icon: ShoppingCart, show: true },
        { to: '/mass-order', label: 'Mass Order', icon: Layers, show: modules.mass_order !== false },
        { to: '/services', label: 'Services', icon: Sparkles, show: true },
        { to: '/orders', label: 'Orders', icon: ListOrdered, show: true },
        { to: '/dripfeeds', label: 'Drip-feed', icon: CalendarClock, show: modules.dripfeed !== false },
        { to: '/subscriptions', label: 'Subscriptions', icon: Repeat, show: modules.subscriptions !== false },
        { to: '/add-funds', label: 'Add Funds', icon: Wallet, show: true },
        { to: '/transactions', label: 'Transactions', icon: FileText, show: true },
        { to: '/transfer-funds', label: 'Transfer Funds', icon: ArrowLeftRight, show: modules.transfer_funds !== false && site?.transfer_funds_enabled !== false },
        { to: '/tickets', label: 'Tickets', icon: LifeBuoy, show: modules.tickets !== false && site?.ticket_system_enabled !== false },
        { to: '/affiliates', label: 'Affiliates', icon: Users, show: modules.affiliates !== false && site?.referral_enabled !== false },
        { to: '/child-panels', label: 'Child Panels', icon: Globe, show: modules.child_panels !== false && site?.child_panel_enabled !== false },
        { to: '/api-docs', label: 'API v2', icon: Code2, show: modules.api_v2 !== false },
        { to: '/account', label: 'Account', icon: UserCog, show: true },
      ].filter((item) => item.show)
    : [];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 transition-colors duration-200">
      {/* Top Navbar (zero admin links per footer-only constraint) */}
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {user && (
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                className="lg:hidden p-2 rounded-lg border border-slate-300 dark:border-slate-700/60 hover:bg-slate-100 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200"
                aria-label="Toggle navigation"
              >
                {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            )}
            <Link to={user ? '/new-order' : '/'} className="flex items-center gap-2.5 shrink-0">
              {toSafeAssetUrl(site?.logo_url) ? (
                <img
                  src={toSafeAssetUrl(site?.logo_url)}
                  alt={site?.site_name || 'StarproSMM'}
                  className="h-9 max-w-[175px] object-contain"
                />
              ) : (
                <span className="text-xl font-extrabold brand-text whitespace-nowrap">
                  {site?.site_name || 'StarproSMM'}
                </span>
              )}
            </Link>
          </div>

          <nav className="hidden md:flex items-center gap-5 text-sm font-medium text-slate-700 dark:text-slate-200">
            <Link to="/services" className="hover:text-indigo-600 dark:hover:text-cyan-400 transition whitespace-nowrap">
              Services
            </Link>
            {modules.api_v2 !== false && (
              <Link to="/api-docs" className="hover:text-indigo-600 dark:hover:text-cyan-400 transition whitespace-nowrap">
                API
              </Link>
            )}
            {modules.blog !== false && (
              <Link to="/blog" className="hover:text-indigo-600 dark:hover:text-cyan-400 transition whitespace-nowrap">
                Blog
              </Link>
            )}
            <Link to="/faq" className="hover:text-indigo-600 dark:hover:text-cyan-400 transition whitespace-nowrap">
              FAQ
            </Link>
            <Link to="/terms" className="hover:text-indigo-600 dark:hover:text-cyan-400 transition whitespace-nowrap">
              Terms
            </Link>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleThemeMode}
              title={themeMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label={themeMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition shrink-0"
            >
              {themeMode === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-indigo-600" />}
            </button>

            <select
              aria-label="Currency"
              value={activeCurrency.code}
              onChange={(e) => setActiveCurrencyCode(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-slate-200 px-2.5 py-1.5 text-xs font-medium shrink-0"
            >
              {currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} ({c.symbol})
                </option>
              ))}
            </select>

            {user ? (
              <>
                <Link
                  to="/add-funds"
                  className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition whitespace-nowrap shrink-0"
                >
                  {formatMoney(user.balance)}
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700/60 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-500 dark:text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 transition shrink-0"
                  title="Sign out"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to="/login"
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition whitespace-nowrap"
                >
                  Sign In
                </Link>
                <Link
                  to="/signup"
                  className="rounded-lg brand-btn px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:opacity-95 transition whitespace-nowrap"
                >
                  Sign Up
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 py-6 flex gap-6">
        {user && (
          <aside
            className={`${
              sidebarOpen ? 'fixed inset-y-16 left-0 z-30 w-64 p-4' : 'hidden'
            } lg:block lg:static lg:w-60 shrink-0 bg-slate-50 dark:bg-slate-950 lg:bg-transparent`}
          >
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-3 space-y-1 shadow-sm dark:shadow-none">
              <div className="px-3 py-2 mb-2 border-b border-slate-200 dark:border-slate-800/60">
                <div className="text-xs text-slate-500 dark:text-slate-400">Signed in as</div>
                <div className="font-semibold truncate text-slate-900 dark:text-slate-100">{user.username}</div>
              </div>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                        isActive
                          ? 'brand-btn text-white shadow-sm'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-white'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </aside>
        )}

        <main className="flex-1 min-w-0">
          {bootError && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              <span>{bootError}</span>
              <button
                type="button"
                onClick={() => void refreshAll()}
                className="rounded-lg border border-amber-500/40 bg-amber-500/20 px-3 py-1 font-semibold text-amber-900 dark:text-amber-100 hover:bg-amber-500/30 transition"
              >
                Retry Connection
              </button>
            </div>
          )}
          {children}
        </main>
      </div>

      {/* Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-950 py-6 text-xs text-slate-600 dark:text-slate-400">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div>
            &copy; {new Date().getFullYear()} {site?.footer_text || 'StarproSMM. All rights reserved.'}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Link to="/faq" className="inline-flex items-center gap-1 hover:text-indigo-600 dark:hover:text-cyan-400 whitespace-nowrap">
              <HelpCircle className="h-3.5 w-3.5" /> FAQ
            </Link>
            <Link to="/terms" className="inline-flex items-center gap-1 hover:text-indigo-600 dark:hover:text-cyan-400 whitespace-nowrap">
              <FileText className="h-3.5 w-3.5" /> Terms
            </Link>
            {modules.blog !== false && (
              <Link to="/blog" className="inline-flex items-center gap-1 hover:text-indigo-600 dark:hover:text-cyan-400 whitespace-nowrap">
                <BookOpen className="h-3.5 w-3.5" /> Blog
              </Link>
            )}
            {site?.contact_email && (
              <a href={`mailto:${site.contact_email}`} className="hover:text-indigo-600 dark:hover:text-cyan-400">
                {site.contact_email}
              </a>
            )}
            {toSafeExternalUrl(site?.telegram_url) && (
              <a
                href={toSafeExternalUrl(site?.telegram_url)}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-indigo-600 dark:hover:text-cyan-400"
              >
                Telegram
              </a>
            )}
            {toSafeExternalUrl(site?.whatsapp_url) && (
              <a
                href={toSafeExternalUrl(site?.whatsapp_url)}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-indigo-600 dark:hover:text-cyan-400"
              >
                WhatsApp
              </a>
            )}
            <button
              type="button"
              onClick={toggleThemeMode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 whitespace-nowrap transition"
            >
              {themeMode === 'dark' ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-indigo-600" />}
              <span>{themeMode === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
            <Link
              to={adminFooterTarget}
              className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-cyan-400 whitespace-nowrap transition"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{adminFooterLabel}</span>
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
