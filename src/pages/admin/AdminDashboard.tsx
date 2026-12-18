import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Users,
  Package,
  Server,
  ShoppingBag,
  CreditCard,
  LifeBuoy,
  Palette,
  Settings,
  ShieldAlert,
  Database,
  ShieldCheck,
  LogOut,
  Menu,
  X,
  ExternalLink,
  Layers,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Sun,
  Moon,
  Tag,
  Coins,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useApp } from '@/context/AppContext';
import type { AdminPermission } from '@shared/types';
import {
  AdminOrdersTab,
  AdminProvidersTab,
  AdminServicesTab,
  AdminUsersTab,
} from './AdminUsersAndOrders';
import { AdminServiceNamesTab } from './AdminServiceNamesTab';
import {
  AdminAppearanceTab,
  AdminChildPanelsTab,
  AdminCurrenciesTab,
  AdminLogsTab,
  AdminPaymentsTab,
  AdminSettingsTab,
  AdminTicketsTab,
} from './AdminOperationsAndCms';

type AdminTab =
  | 'overview'
  | 'users'
  | 'services'
  | 'service-names'
  | 'providers'
  | 'orders'
  | 'payments'
  | 'tickets'
  | 'child-panels'
  | 'appearance'
  | 'currencies'
  | 'settings'
  | 'logs';

interface NavItem {
  id: AdminTab;
  path: string;
  label: string;
  icon: typeof BarChart3;
  perm: AdminPermission;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    items: [
      { id: 'overview', path: '/admin', label: 'Overview', icon: BarChart3, perm: 'reports' },
      { id: 'orders', path: '/admin/orders', label: 'Bookings & Orders', icon: ShoppingBag, perm: 'orders' },
      { id: 'users', path: '/admin/users', label: 'Users', icon: Users, perm: 'users' },
    ],
  },
  {
    label: 'Catalog & Supply',
    items: [
      { id: 'services', path: '/admin/services', label: 'Services', icon: Package, perm: 'services' },
      { id: 'service-names', path: '/admin/service-names', label: 'Service Names', icon: Tag, perm: 'services' },
      { id: 'providers', path: '/admin/providers', label: 'Providers', icon: Server, perm: 'providers' },
    ],
  },
  {
    label: 'Finance & Support',
    items: [
      { id: 'payments', path: '/admin/payments', label: 'Payments', icon: CreditCard, perm: 'payments' },
      { id: 'tickets', path: '/admin/tickets', label: 'Tickets', icon: LifeBuoy, perm: 'tickets' },
      { id: 'child-panels', path: '/admin/child-panels', label: 'Child Panels', icon: Layers, perm: 'child_panels' },
    ],
  },
  {
    label: 'Platform',
    items: [
      { id: 'appearance', path: '/admin/appearance', label: 'Appearance & CMS', icon: Palette, perm: 'appearance' },
      { id: 'currencies', path: '/admin/currencies', label: 'Currency Settings', icon: Coins, perm: 'settings' },
      { id: 'settings', path: '/admin/settings', label: 'Settings & Modules', icon: Settings, perm: 'settings' },
      { id: 'logs', path: '/admin/logs', label: 'Logs & Backups', icon: ShieldAlert, perm: 'logs' },
    ],
  },
];

const ALL_TABS = NAV_GROUPS.flatMap((g) => g.items);

function resolveTabFromPath(pathname: string): AdminTab {
  const segment = pathname.replace(/^\/admin\/?/, '').split('/')[0]?.toLowerCase() || '';
  const match = ALL_TABS.find((t) => t.id === segment);
  return match ? match.id : 'overview';
}

export function AdminDashboard() {
  const { site, user, themeMode, toggleThemeMode, bootError, refreshAll } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const tab = resolveTabFromPath(location.pathname);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [kpis, setKpis] = useState<Record<string, number>>({});
  const [dbInfo, setDbInfo] = useState<{
    dialect: 'postgres' | 'sqlite';
    supabase_configured: boolean;
    supabase_auth_sync_enabled?: boolean;
    supabase_project_id?: string | null;
    supabase_host: string | null;
    supabase_has_publishable_key?: boolean;
    supabase_has_service_role?: boolean;
    supabase_jwks_configured?: boolean;
    supabase_linked_users: number;
    secrets?: {
      has_database_url: boolean;
      has_pg_password: boolean;
      has_supabase_project_id: boolean;
      has_publishable_key: boolean;
      has_secret_key: boolean;
      strict_postgres: boolean;
      has_session_secret?: boolean;
      has_encryption_key?: boolean;
    };
    pg?: {
      configured: boolean;
      connected: boolean;
      source: 'database_url' | 'pg_params' | 'none';
      host: string | null;
      port: number | null;
      database: string | null;
      user: string | null;
      strictMode: boolean;
      lastError: string | null;
      lastCheckedAt: string | null;
      latencyMs: number | null;
    };
    persistence?: {
      dialect: 'postgres' | 'sqlite';
      persistent: boolean;
      ephemeral: boolean;
      storage_location: string;
      warnings: string[];
    };
  } | null>(null);
  const [testingPg, setTestingPg] = useState(false);
  const [testingSupabase, setTestingSupabase] = useState(false);
  const [verifyingSchema, setVerifyingSchema] = useState(false);
  const [schemaInfo, setSchemaInfo] = useState<{
    ok: boolean;
    target: 'postgres' | 'sqlite';
    active_dialect: 'postgres' | 'sqlite';
    postgres_configured: boolean;
    postgres_reachable: boolean;
    applied_migrations: Array<{ version: number; name: string; applied_at: string }>;
    expected_migration_version: number;
    missing_tables: string[];
    present_tables: string[];
    profiles_table_ready: boolean;
    profiles_rls_enabled: boolean | null;
    supabase_linked_users: number;
    error: string | null;
  } | null>(null);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pgTestFeedback, setPgTestFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [series, setSeries] = useState<Array<{ day: string; orders: number; revenue: number }>>([]);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState('');

  const hasPerm = (perm: AdminPermission): boolean => {
    if (!user) return false;
    if (user.role === 'superadmin' || user.permissions?.all) return true;
    return Boolean(user.permissions?.[perm]);
  };

  const visibleNavGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => hasPerm(item.perm)),
  })).filter((group) => group.items.length > 0);

  const permittedTabs = visibleNavGroups.flatMap((g) => g.items);
  const activeNav = ALL_TABS.find((t) => t.id === tab) || ALL_TABS[0];
  const canViewActiveTab = hasPerm(activeNav.perm);

  useEffect(() => {
    if (!canViewActiveTab && permittedTabs.length > 0) {
      navigate(permittedTabs[0].path, { replace: true });
    }
  }, [canViewActiveTab, permittedTabs, navigate]);

  useEffect(() => {
    if (tab === 'overview' && canViewActiveTab) {
      setLoadingOverview(true);
      setOverviewError('');
      void apiFetch<{
        kpis: Record<string, number>;
        database?: NonNullable<typeof dbInfo>;
        dailySeries: typeof series;
      }>('/api/admin/reports')
        .then((res) => {
          setKpis(res.kpis);
          setDbInfo(res.database || null);
          setSeries(res.dailySeries);
        })
        .catch((err) => {
          setOverviewError(
            err instanceof Error ? err.message : 'Unable to load dashboard analytics.'
          );
        })
        .finally(() => setLoadingOverview(false));
    }
  }, [tab, canViewActiveTab]);

  async function handleTestPooler() {
    setTestingPg(true);
    setPgTestFeedback(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        version: string | null;
        diagnostics: NonNullable<NonNullable<typeof dbInfo>['pg']>;
        restartRequired: boolean;
      }>('/api/admin/database/test', { method: 'POST' });

      setDbInfo((prev) => (prev ? { ...prev, pg: res.diagnostics } : prev));
      if (res.ok) {
        const ms = res.diagnostics.latencyMs !== null ? `${res.diagnostics.latencyMs}ms` : 'ok';
        const ver = res.version ? `${res.version}, ` : '';
        const restartNote = res.restartRequired
          ? ' Restart the server to switch active traffic to PostgreSQL.'
          : '';
        setPgTestFeedback({
          ok: true,
          message: `Pooler verified (${ver}${ms}).${restartNote}`,
        });
      } else {
        setPgTestFeedback({
          ok: false,
          message: res.diagnostics.lastError || 'Pooler connection test failed.',
        });
      }
    } catch (err) {
      setPgTestFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to run pooler connection test.',
      });
    } finally {
      setTestingPg(false);
    }
  }

  async function handleVerifySchema() {
    setVerifyingSchema(true);
    setPgTestFeedback(null);
    try {
      const res = await apiFetch<NonNullable<typeof schemaInfo>>('/api/admin/database/verify', {
        method: 'POST',
      });
      setSchemaInfo(res);
      const latestMig = res.applied_migrations.reduce((m, r) => Math.max(m, r.version), 0);
      if (res.ok) {
        const targetLabel = res.target === 'postgres' ? 'Supabase PostgreSQL' : 'Local SQLite';
        const rlsLabel =
          res.target === 'postgres'
            ? res.profiles_table_ready
              ? `, profiles RLS ${res.profiles_rls_enabled ? 'enabled' : 'disabled'}`
              : ', profiles table optional (run schema.sql if needed)'
            : '';
        setPgTestFeedback({
          ok: true,
          message: `Schema verified on ${targetLabel}: ${res.present_tables.length} core tables present, migrations v${latestMig}/${res.expected_migration_version}${rlsLabel}.`,
        });
      } else {
        setPgTestFeedback({
          ok: false,
          message: res.error || 'Database schema verification found missing tables or migrations.',
        });
      }
    } catch (err) {
      setPgTestFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to verify database schema.',
      });
    } finally {
      setVerifyingSchema(false);
    }
  }

  function handleCopyEnvKey(text: string) {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(text);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === text ? null : prev));
    }, 1800);
  }

  async function handleTestSupabase() {
    setTestingSupabase(true);
    setPgTestFeedback(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        project_id: string | null;
        project_host: string | null;
        auth_reachable: boolean;
        jwks_reachable: boolean;
        email_auth_enabled: boolean | null;
        signup_enabled: boolean | null;
        latency_ms: number | null;
        error: string | null;
      }>('/api/admin/supabase/test', { method: 'POST' });

      if (res.ok) {
        const ms = res.latency_ms !== null ? `${res.latency_ms}ms` : 'ok';
        const jwks = res.jwks_reachable ? 'JWKS verified' : 'JWKS unavailable';
        const auth = res.email_auth_enabled ? 'Email Auth active' : 'Auth API online';
        setPgTestFeedback({
          ok: true,
          message: `Supabase API verified (${res.project_host || res.project_id}, ${auth}, ${jwks}, ${ms}).`,
        });
      } else {
        setPgTestFeedback({
          ok: false,
          message: res.error || 'Supabase API connection test failed.',
        });
      }
    } catch (err) {
      setPgTestFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to test Supabase API connection.',
      });
    } finally {
      setTestingSupabase(false);
    }
  }

  async function handleAdminSignOut() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await refreshAll();
    navigate('/admin', { replace: true });
  }

  const roleLabel = user?.role === 'superadmin' ? 'Super Admin' : 'Staff';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex transition-colors duration-200">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
        />
      )}

      {/* Standalone 256px Admin Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <Link to="/admin" className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg brand-btn flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4 text-white" />
            </div>
            <span className="font-bold text-sm tracking-tight text-slate-900 dark:text-white truncate whitespace-nowrap">
              {site?.site_name || 'StarproSMM'} Admin
            </span>
          </Link>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {visibleNavGroups.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-medium text-slate-500">
                {group.label}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    end={item.id === 'overview'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'brand-btn text-white shadow-sm'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1 shrink-0">
          <Link
            to="/"
            className="flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            <span>Open Storefront</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </aside>

      {/* Main Standalone Admin Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Bar */}
        <header className="sticky top-0 z-30 h-16 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open admin menu"
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 whitespace-nowrap hidden sm:inline">Admin Console</span>
              <span className="text-slate-400 dark:text-slate-600 hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">{activeNav.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
              <span className="font-medium text-slate-900 dark:text-slate-200">{user?.username}</span>
              <span aria-hidden="true">·</span>
              <span>{roleLabel}</span>
            </div>
            <button
              type="button"
              onClick={toggleThemeMode}
              title={themeMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {themeMode === 'dark' ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-indigo-600" />}
              <span className="hidden sm:inline">{themeMode === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleAdminSignOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-rose-500/40 hover:text-rose-600 dark:hover:text-rose-300 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {bootError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              <span>{bootError}</span>
              <button
                type="button"
                onClick={() => void refreshAll()}
                className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1 font-semibold text-amber-900 dark:text-amber-100 hover:bg-amber-500/30 transition"
              >
                Retry Connection
              </button>
            </div>
          )}

          {!canViewActiveTab && permittedTabs.length === 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-4 text-xs text-amber-800 dark:text-amber-200">
              No administrative permissions are assigned to this staff account yet. Ask a Super Admin to grant section access.
            </div>
          )}

          {canViewActiveTab && tab === 'overview' && (
            <div className="space-y-6">
              {overviewError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
                  {overviewError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 shadow-sm dark:shadow-none">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Registered Users</div>
                  <div className="text-2xl font-bold tabular-nums mt-1.5 text-slate-900 dark:text-white">
                    {loadingOverview ? '—' : kpis.users_count || 0}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 shadow-sm dark:shadow-none">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Total Bookings / Orders</div>
                  <div className="text-2xl font-bold tabular-nums mt-1.5 text-slate-900 dark:text-white">
                    {loadingOverview ? '—' : kpis.total_orders || 0}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 shadow-sm dark:shadow-none">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Net Order Revenue · Profit</div>
                  <div className="text-2xl font-bold text-indigo-600 dark:text-cyan-300 tabular-nums mt-1.5">
                    {loadingOverview ? '—' : `$${Number(kpis.total_revenue || 0).toFixed(2)}`}
                  </div>
                  {!loadingOverview && (
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">
                      Est. Profit: ${Number(kpis.total_profit || 0).toFixed(2)}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 shadow-sm dark:shadow-none">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Pending Deposits · Open Tickets</div>
                  <div className="text-2xl font-bold text-amber-600 dark:text-amber-300 tabular-nums mt-1.5">
                    {loadingOverview
                      ? '—'
                      : `${kpis.pending_deposits || 0} / ${kpis.open_tickets || 0}`}
                  </div>
                </div>
              </div>

              {dbInfo && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-4 text-xs shadow-sm dark:shadow-none">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-indigo-600 dark:text-cyan-400 shrink-0">
                        <Database className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            Engine: {dbInfo.dialect === 'postgres' ? 'Supabase PostgreSQL' : 'Local SQLite (Preview Fallback)'}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              dbInfo.dialect === 'postgres' && dbInfo.pg?.connected
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-300'
                            }`}
                          >
                            {dbInfo.dialect === 'postgres' && dbInfo.pg?.connected ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>
                              {dbInfo.dialect === 'postgres' && dbInfo.pg?.connected
                                ? 'Pooler Connected'
                                : dbInfo.pg?.configured
                                  ? 'Pooler Fallback Active'
                                  : 'Credentials Required'}
                            </span>
                          </span>
                        </div>

                        {dbInfo.pg && (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 dark:text-slate-400">
                            <span className="font-mono tabular-nums text-slate-800 dark:text-slate-300">
                              {dbInfo.pg.host || '—'}:{dbInfo.pg.port ?? 5432} / {dbInfo.pg.database || 'postgres'}
                            </span>
                            <span className="font-mono text-slate-600 dark:text-slate-400">
                              user: {dbInfo.pg.user || '—'}
                            </span>
                            <span>
                              source:{' '}
                              <span className="text-slate-800 dark:text-slate-300">
                                {dbInfo.pg.source === 'database_url'
                                  ? 'DATABASE_URL'
                                  : dbInfo.pg.source === 'pg_params'
                                    ? 'PG params'
                                    : 'Default template'}
                              </span>
                            </span>
                            {dbInfo.pg.latencyMs !== null && (
                              <span className="tabular-nums text-emerald-600 dark:text-emerald-400">
                                latency: {dbInfo.pg.latencyMs}ms
                              </span>
                            )}
                            {dbInfo.pg.strictMode && (
                              <span className="text-indigo-600 dark:text-cyan-300">strict mode</span>
                            )}
                          </div>
                        )}

                        <div className="text-slate-600 dark:text-slate-400">
                          {dbInfo.supabase_host || dbInfo.supabase_project_id
                            ? `Supabase Project ${dbInfo.supabase_project_id || dbInfo.supabase_host} · ${
                                dbInfo.supabase_configured
                                  ? `Auth Sync active (${dbInfo.supabase_linked_users} synced accounts)`
                                  : dbInfo.supabase_has_publishable_key
                                    ? 'Publishable key loaded (Auth Sync disabled in env)'
                                    : 'Add SUPABASE_PUBLISHABLE_KEY to enable Supabase API'
                              }`
                            : 'Set SUPABASE_PROJECT_ID, SUPABASE_PUBLISHABLE_KEY, and PGPASSWORD (or DATABASE_URL) in environment secrets for full cloud persistence.'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={testingSupabase}
                        onClick={() => void handleTestSupabase()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-emerald-500/50 hover:text-emerald-600 dark:hover:text-emerald-300 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${testingSupabase ? 'animate-spin' : ''}`} />
                        <span>{testingSupabase ? 'Testing Supabase…' : 'Test Supabase API'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={testingPg}
                        onClick={() => void handleTestPooler()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-cyan-500/50 hover:text-indigo-600 dark:hover:text-cyan-300 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${testingPg ? 'animate-spin' : ''}`} />
                        <span>{testingPg ? 'Testing Pooler…' : 'Test Pooler Connection'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={verifyingSchema}
                        onClick={() => void handleVerifySchema()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-indigo-400/50 hover:text-indigo-600 dark:hover:text-indigo-300 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${verifyingSchema ? 'animate-spin' : ''}`} />
                        <span>{verifyingSchema ? 'Verifying Schema…' : 'Verify Schema'}</span>
                      </button>
                    </div>
                  </div>

                  {dbInfo.secrets && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                          {dbInfo.secrets.has_supabase_project_id && dbInfo.secrets.has_publishable_key ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-500 dark:text-amber-300 shrink-0" />
                          )}
                          <span>
                            Public Keys:{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {dbInfo.secrets.has_supabase_project_id && dbInfo.secrets.has_publishable_key
                                ? 'Configured'
                                : 'Missing'}
                            </span>
                          </span>
                        </span>

                        <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                          {dbInfo.secrets.has_pg_password || dbInfo.secrets.has_database_url ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-500 dark:text-amber-300 shrink-0" />
                          )}
                          <span>
                            Postgres Secret:{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {dbInfo.secrets.has_database_url
                                ? 'DATABASE_URL Set'
                                : dbInfo.secrets.has_pg_password
                                  ? 'PGPASSWORD Set'
                                  : 'Required for Cloud DB'}
                            </span>
                          </span>
                        </span>

                        <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                          {dbInfo.secrets.has_secret_key ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                          )}
                          <span>
                            Service Key:{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {dbInfo.secrets.has_secret_key ? 'Set' : 'Optional (Admin Sync)'}
                            </span>
                          </span>
                        </span>

                        <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                          {dbInfo.secrets.has_session_secret ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-500 dark:text-amber-300 shrink-0" />
                          )}
                          <span>
                            Session Secret:{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {dbInfo.secrets.has_session_secret ? 'Configured (32+ chars)' : 'Unset (Required in Prod)'}
                            </span>
                          </span>
                        </span>

                        <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                          {dbInfo.secrets.has_encryption_key ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-500 dark:text-amber-300 shrink-0" />
                          )}
                          <span>
                            Encryption Key:{' '}
                            <span className="text-slate-500 dark:text-slate-400">
                              {dbInfo.secrets.has_encryption_key ? 'Configured (32+ chars)' : 'Unset (Required in Prod)'}
                            </span>
                          </span>
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowSetupGuide((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-cyan-400 hover:text-indigo-500 dark:hover:text-cyan-300 whitespace-nowrap"
                      >
                        <span>{showSetupGuide ? 'Hide Setup Guide' : 'Secrets & SQL Setup Guide'}</span>
                        {showSetupGuide ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  )}

                  {showSetupGuide && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2.5 text-[11px] text-slate-700 dark:text-slate-300">
                      <div className="font-medium text-slate-900 dark:text-slate-200">
                        Environment Secrets Checklist (Set in AI Studio Secrets or Vercel Env Vars)
                      </div>
                      <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
                        {[
                          {
                            envVar: 'PGPASSWORD',
                            desc: 'Supabase Database password for Session Pooler persistence (or provide full DATABASE_URL).',
                            ready: Boolean(dbInfo.secrets?.has_pg_password || dbInfo.secrets?.has_database_url),
                          },
                          {
                            envVar: 'SUPABASE_SECRET_KEY',
                            desc: 'Optional Supabase sb_secret key for backend admin user creation and profile metadata sync.',
                            ready: Boolean(dbInfo.secrets?.has_secret_key),
                          },
                          {
                            envVar: 'DB_STRICT_POSTGRES=true',
                            desc: 'Optional strict production flag that disables local SQLite fallback when deploying to Vercel.',
                            ready: Boolean(dbInfo.secrets?.strict_postgres),
                          },
                        ].map((row) => (
                          <div
                            key={row.envVar}
                            className="py-2 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <code className="font-mono text-indigo-600 dark:text-cyan-300">{row.envVar}</code>
                                <span className="text-slate-400 dark:text-slate-500">·</span>
                                <span className={row.ready ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-300'}>
                                  {row.ready ? 'Configured' : 'Not set'}
                                </span>
                              </div>
                              <div className="text-slate-500 dark:text-slate-400">{row.desc}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopyEnvKey(row.envVar)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px] text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
                            >
                              {copiedKey === row.envVar ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-500 dark:text-emerald-400" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copy Key</span>
                                </>
                              )}
                            </button>
                          </div>
                        ))}
                      </div>
                      <p className="text-slate-600 dark:text-slate-400">
                        After adding <code className="font-mono text-slate-900 dark:text-slate-200">PGPASSWORD</code>, restart the server so startup migrations (v1–v5) run automatically, or execute <code className="font-mono text-slate-900 dark:text-slate-200">schema.sql</code> inside the Supabase SQL Editor to enable <code className="font-mono text-slate-900 dark:text-slate-200">public.profiles</code> RLS policies, then run <span className="text-slate-900 dark:text-slate-200 font-medium">Verify Schema</span>.
                      </p>
                    </div>
                  )}

                  {schemaInfo && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-700 dark:text-slate-300 tabular-nums">
                      <span>
                        Schema Target:{' '}
                        <span className="font-medium text-slate-900 dark:text-white">
                          {schemaInfo.target === 'postgres' ? 'Supabase PostgreSQL' : 'Local SQLite'}
                        </span>
                      </span>
                      <span>
                        Core Tables:{' '}
                        <span className="font-mono text-emerald-600 dark:text-emerald-400">
                          {schemaInfo.present_tables.length}/{schemaInfo.present_tables.length + schemaInfo.missing_tables.length}
                        </span>
                      </span>
                      <span>
                        Migrations:{' '}
                        <span className="font-mono text-indigo-600 dark:text-cyan-300">
                          v{schemaInfo.applied_migrations.reduce((m, r) => Math.max(m, r.version), 0)} / v{schemaInfo.expected_migration_version}
                        </span>
                      </span>
                      {schemaInfo.target === 'postgres' && (
                        <span>
                          Profiles RLS:{' '}
                          <span className={schemaInfo.profiles_rls_enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-300'}>
                            {schemaInfo.profiles_table_ready
                              ? schemaInfo.profiles_rls_enabled
                                ? 'Enabled'
                                : 'Disabled'
                              : 'Not Created'}
                          </span>
                        </span>
                      )}
                    </div>
                  )}

                  {dbInfo.persistence && dbInfo.persistence.warnings.length > 0 && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 space-y-1 text-amber-900 dark:text-amber-200">
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                        <span>Production Persistence Warning ({dbInfo.persistence.storage_location})</span>
                      </div>
                      <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                        {dbInfo.persistence.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {(pgTestFeedback || (!dbInfo.pg?.connected && dbInfo.pg?.lastError)) && (
                    <div
                      className={`rounded-lg border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                        pgTestFeedback
                          ? pgTestFeedback.ok
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                            : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                          : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                      }`}
                    >
                      <span>
                        {pgTestFeedback
                          ? pgTestFeedback.message
                          : `${dbInfo.pg?.lastError} Set PGPASSWORD or DATABASE_URL in environment secrets.`}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3 shadow-sm dark:shadow-none">
                <h2 className="font-semibold text-sm text-slate-900 dark:text-slate-100">14-Day Order Activity</h2>
                {series.length === 0 ? (
                  <div className="text-xs text-slate-500 dark:text-slate-400 py-4">
                    No orders placed in the last 14 days yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {series.map((d) => (
                      <div key={d.day} className="flex items-center justify-between py-2.5">
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">{d.day}</span>
                        <span className="tabular-nums text-slate-700 dark:text-slate-300">{d.orders} orders</span>
                        <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-300">
                          ${d.revenue.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {canViewActiveTab && tab === 'users' && <AdminUsersTab />}
          {canViewActiveTab && tab === 'services' && <AdminServicesTab />}
          {canViewActiveTab && tab === 'service-names' && <AdminServiceNamesTab />}
          {canViewActiveTab && tab === 'providers' && <AdminProvidersTab />}
          {canViewActiveTab && tab === 'orders' && <AdminOrdersTab />}
          {canViewActiveTab && tab === 'payments' && <AdminPaymentsTab />}
          {canViewActiveTab && tab === 'tickets' && <AdminTicketsTab />}
          {canViewActiveTab && tab === 'child-panels' && <AdminChildPanelsTab />}
          {canViewActiveTab && tab === 'appearance' && <AdminAppearanceTab />}
          {canViewActiveTab && tab === 'currencies' && <AdminCurrenciesTab />}
          {canViewActiveTab && tab === 'settings' && <AdminSettingsTab />}
          {canViewActiveTab && tab === 'logs' && <AdminLogsTab />}
        </main>
      </div>
    </div>
  );
}
