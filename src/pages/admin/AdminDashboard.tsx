import { useEffect, useState } from 'react';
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
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import {
  AdminOrdersTab,
  AdminProvidersTab,
  AdminServicesTab,
  AdminUsersTab,
} from './AdminUsersAndOrders';
import {
  AdminAppearanceTab,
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
  | 'appearance'
  | 'settings'
  | 'logs';

export function AdminDashboard() {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [kpis, setKpis] = useState<Record<string, number>>({});
  const [series, setSeries] = useState<Array<{ day: string; orders: number; revenue: number }>>([]);

  useEffect(() => {
    if (tab === 'overview') {
      void apiFetch<{ kpis: Record<string, number>; dailySeries: typeof series }>(
        '/api/admin/reports'
      )
        .then((res) => {
          setKpis(res.kpis);
          setSeries(res.dailySeries);
        })
        .catch(() => {});
    }
  }, [tab]);

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof BarChart3 }> = [
    { id: 'overview', label: 'Overview', icon: BarChart3 },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'services', label: 'Services', icon: Package },
    { id: 'providers', label: 'Providers', icon: Server },
    { id: 'orders', label: 'Orders', icon: ShoppingBag },
    { id: 'payments', label: 'Payments', icon: CreditCard },
    { id: 'tickets', label: 'Tickets', icon: LifeBuoy },
    { id: 'appearance', label: 'Appearance & CMS', icon: Palette },
    { id: 'settings', label: 'Settings & Modules', icon: Settings },
    { id: 'logs', label: 'Logs & Backups', icon: ShieldAlert },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Super Admin Control Center</h1>
        <p className="text-xs text-slate-400">
          Manage users, services, providers, orders, payments, branding, modules, and security backups.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                active
                  ? 'brand-btn text-white shadow'
                  : 'border border-slate-800 bg-slate-900/70 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Registered Users</div>
              <div className="text-2xl font-bold mt-1">{kpis.users_count || 0}</div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Total Orders</div>
              <div className="text-2xl font-bold mt-1">{kpis.total_orders || 0}</div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Gross Order Revenue</div>
              <div className="text-2xl font-bold text-cyan-300 mt-1">
                ${Number(kpis.total_revenue || 0).toFixed(2)}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-xs text-slate-400">Pending Deposits / Tickets</div>
              <div className="text-2xl font-bold text-amber-300 mt-1">
                {kpis.pending_deposits || 0} / {kpis.open_tickets || 0}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
            <h2 className="font-bold text-sm">14-Day Activity</h2>
            {series.length === 0 ? (
              <div className="text-xs text-slate-400">No orders placed in the last 14 days yet.</div>
            ) : (
              <div className="space-y-2 text-xs">
                {series.map((d) => (
                  <div key={d.day} className="flex items-center justify-between border-t border-slate-800 pt-2">
                    <span className="font-mono">{d.day}</span>
                    <span>{d.orders} orders</span>
                    <span className="font-semibold text-emerald-300">${d.revenue.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'users' && <AdminUsersTab />}
      {tab === 'services' && <AdminServicesTab />}
      {tab === 'providers' && <AdminProvidersTab />}
      {tab === 'orders' && <AdminOrdersTab />}
      {tab === 'payments' && <AdminPaymentsTab />}
      {tab === 'tickets' && <AdminTicketsTab />}
      {tab === 'appearance' && <AdminAppearanceTab />}
      {tab === 'settings' && <AdminSettingsTab />}
      {tab === 'logs' && <AdminLogsTab />}
    </div>
  );
}
