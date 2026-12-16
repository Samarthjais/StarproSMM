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
import {
  AdminAppearanceTab,
  AdminChildPanelsTab,
  AdminLogsTab,
  AdminPaymentsTab,
  AdminSettingsTab,
  AdminTicketsTab,
} from './AdminOperationsAndCms';

type AdminTab =
  | 'overview'
  | 'users'
  | 'services'
  | 'providers'
  | 'orders'
  | 'payments'
  | 'tickets'
  | 'child-panels'
  | 'appearance'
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
      { id: 'users', path: '/admin/users', label: 'Users', icon: Users, perm: 'users' },
      { id: 'orders', path: '/admin/orders', label: 'Orders', icon: ShoppingBag, perm: 'orders' },
    ],
  },
  {
    label: 'Catalog & Supply',
    items: [
      { id: 'services', path: '/admin/services', label: 'Services', icon: Package, perm: 'services' },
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
  const { site, user, bootError, refreshAll } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const tab = resolveTabFromPath(location.pathname);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [kpis, setKpis] = useState<Record<string, number>>({});
  const [dbInfo, setDbInfo] = useState<{
    dialect: 'postgres' | 'sqlite';
    supabase_configured: boolean;
    supabase_host: string | null;
    supabase_linked_users: number;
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
        database?: {
          dialect: 'postgres' | 'sqlite';
          supabase_configured: boolean;
          supabase_host: string | null;
          supabase_linked_users: number;
        };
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

  async function handleAdminSignOut() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await refreshAll();
    navigate('/admin', { replace: true });
  }

  const roleLabel = user?.role === 'superadmin' ? 'Super Admin' : 'Staff';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
        />
      )}

      {/* Standalone 256px Admin Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 border-r border-slate-800 bg-slate-950 flex flex-col transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <Link to="/admin" className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg brand-btn flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4 text-white" />
            </div>
            <span className="font-bold text-sm tracking-tight text-white truncate whitespace-nowrap">
              {site?.site_name || 'StarproSMM'} Admin
            </span>
          </Link>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:bg-slate-900 hover:text-white"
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
                        ? 'brand-btn text-white'
                        : 'text-slate-300 hover:bg-slate-900 hover:text-white'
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

        <div className="p-3 border-t border-slate-800 space-y-1 shrink-0">
          <Link
            to="/"
            className="flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-slate-400 hover:bg-slate-900 hover:text-slate-200 transition-colors"
          >
            <span>Open Storefront</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </aside>

      {/* Main Standalone Admin Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Bar */}
        <header className="sticky top-0 z-30 h-16 border-b border-slate-800 bg-slate-950/90 backdrop-blur-md px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open admin menu"
              className="lg:hidden p-2 rounded-lg border border-slate-800 text-slate-300 hover:bg-slate-900"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 whitespace-nowrap hidden sm:inline">Admin Console</span>
              <span className="text-slate-600 hidden sm:inline" aria-hidden="true">/</span>
              <h1 className="font-semibold text-slate-100 truncate">{activeNav.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 whitespace-nowrap">
              <span className="font-medium text-slate-200">{user?.username}</span>
              <span aria-hidden="true">·</span>
              <span>{roleLabel}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleAdminSignOut()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-rose-500/40 hover:text-rose-300 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {bootError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              <span>{bootError}</span>
              <button
                type="button"
                onClick={() => void refreshAll()}
                className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1 font-semibold text-amber-100 hover:bg-amber-500/30 transition"
              >
                Retry Connection
              </button>
            </div>
          )}

          {!canViewActiveTab && permittedTabs.length === 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-4 text-xs text-amber-200">
              No administrative permissions are assigned to this staff account yet. Ask a Super Admin to grant section access.
            </div>
          )}

          {canViewActiveTab && tab === 'overview' && (
            <div className="space-y-6">
              {overviewError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-300">
                  {overviewError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="text-xs text-slate-400">Registered Users</div>
                  <div className="text-2xl font-bold tabular-nums mt-1.5">
                    {loadingOverview ? '—' : kpis.users_count || 0}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="text-xs text-slate-400">Total Orders</div>
                  <div className="text-2xl font-bold tabular-nums mt-1.5">
                    {loadingOverview ? '—' : kpis.total_orders || 0}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="text-xs text-slate-400">Net Order Revenue · Profit</div>
                  <div className="text-2xl font-bold text-cyan-300 tabular-nums mt-1.5">
                    {loadingOverview ? '—' : `$${Number(kpis.total_revenue || 0).toFixed(2)}`}
                  </div>
                  {!loadingOverview && (
                    <div className="text-[11px] text-emerald-400 tabular-nums mt-1">
                      Est. Profit: ${Number(kpis.total_profit || 0).toFixed(2)}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="text-xs text-slate-400">Pending Deposits · Open Tickets</div>
                  <div className="text-2xl font-bold text-amber-300 tabular-nums mt-1.5">
                    {loadingOverview
                      ? '—'
                      : `${kpis.pending_deposits || 0} / ${kpis.open_tickets || 0}`}
                  </div>
                </div>
              </div>

              {dbInfo && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="flex items-center gap-3.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-cyan-400 shrink-0">
                      <Database className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="font-semibold text-slate-100">
                        Database: {dbInfo.dialect === 'postgres' ? 'Supabase PostgreSQL' : 'Local SQLite (Preview Fallback)'}
                      </div>
                      <div className="text-slate-400 mt-0.5">
                        {dbInfo.supabase_configured
                          ? `Supabase Auth & Profile Sync active (${dbInfo.supabase_host}) · ${dbInfo.supabase_linked_users} synced accounts`
                          : 'Set DATABASE_URL, SUPABASE_URL, and SUPABASE_PUBLISHABLE_KEY in your host environment variables for cloud Supabase sync.'}
                      </div>
                    </div>
                  </div>
                  <div
                    className={`text-xs font-medium ${
                      dbInfo.dialect === 'postgres' || dbInfo.supabase_configured
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }`}
                  >
                    {dbInfo.dialect === 'postgres'
                      ? 'Cloud Postgres Connected'
                      : dbInfo.supabase_configured
                        ? 'Supabase Auth Syncing'
                        : 'Env Setup Needed'}
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
                <h2 className="font-semibold text-sm text-slate-100">14-Day Order Activity</h2>
                {series.length === 0 ? (
                  <div className="text-xs text-slate-400 py-4">
                    No orders placed in the last 14 days yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800 text-xs">
                    {series.map((d) => (
                      <div key={d.day} className="flex items-center justify-between py-2.5">
                        <span className="font-mono tabular-nums text-slate-300">{d.day}</span>
                        <span className="tabular-nums text-slate-300">{d.orders} orders</span>
                        <span className="font-mono font-semibold tabular-nums text-emerald-300">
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
          {canViewActiveTab && tab === 'providers' && <AdminProvidersTab />}
          {canViewActiveTab && tab === 'orders' && <AdminOrdersTab />}
          {canViewActiveTab && tab === 'payments' && <AdminPaymentsTab />}
          {canViewActiveTab && tab === 'tickets' && <AdminTicketsTab />}
          {canViewActiveTab && tab === 'child-panels' && <AdminChildPanelsTab />}
          {canViewActiveTab && tab === 'appearance' && <AdminAppearanceTab />}
          {canViewActiveTab && tab === 'settings' && <AdminSettingsTab />}
          {canViewActiveTab && tab === 'logs' && <AdminLogsTab />}
        </main>
      </div>
    </div>
  );
}
