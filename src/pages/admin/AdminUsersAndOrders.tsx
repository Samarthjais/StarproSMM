import React, { useEffect, useState } from 'react';
import { Plus, Trash2, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';
import { ADMIN_PERMISSIONS, type SafeUser } from '@shared/types';

export function AdminUsersTab() {
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const [newForm, setNewForm] = useState({
    username: '',
    email: '',
    password: '',
    role: 'user',
    balance: '0',
  });
  const [editing, setEditing] = useState<SafeUser | null>(null);
  const [balDelta, setBalDelta] = useState({ userId: 0, amount: '', type: 'credit', note: '' });

  async function load() {
    const res = await apiFetch<{ users: SafeUser[] }>(
      `/api/admin/users?q=${encodeURIComponent(q)}`
    );
    setUsers(res.users);
  }

  useEffect(() => {
    void load();
  }, []);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({ ...newForm, balance: Number(newForm.balance || 0) }),
      });
      setNewForm({ username: '', email: '', password: '', role: 'user', balance: '0' });
      setMsg('User created.');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to create user.');
    }
  }

  async function adjustBalance(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    try {
      await apiFetch(`/api/admin/users/${balDelta.userId}/balance`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(balDelta.amount),
          type: balDelta.type,
          note: balDelta.note,
        }),
      });
      setBalDelta({ userId: 0, amount: '', type: 'credit', note: '' });
      setMsg('Balance adjusted.');
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Adjustment failed.');
    }
  }

  async function saveRoleEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    await apiFetch(`/api/admin/users/${editing.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        role: editing.role,
        status: editing.status,
        permissions: editing.permissions,
      }),
    });
    setEditing(null);
    setMsg('User updated.');
    await load();
  }

  return (
    <div className="space-y-6">
      {msg && <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-300">{msg}</div>}

      <div className="grid lg:grid-cols-2 gap-4">
        <form onSubmit={createUser} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs">
          <div className="font-semibold text-sm flex items-center gap-1.5"><Plus className="h-4 w-4" /> Create User / Staff</div>
          <div className="grid grid-cols-2 gap-2">
            <input required placeholder="Username" value={newForm.username} onChange={(e) => setNewForm({ ...newForm, username: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input required type="email" placeholder="Email" value={newForm.email} onChange={(e) => setNewForm({ ...newForm, email: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input required type="password" minLength={8} placeholder="Password (8+ chars)" value={newForm.password} onChange={(e) => setNewForm({ ...newForm, password: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <select value={newForm.role} onChange={(e) => setNewForm({ ...newForm, role: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2">
              <option value="user">User</option>
              <option value="staff">Staff</option>
              <option value="superadmin">Superadmin</option>
            </select>
          </div>
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">Add Account</button>
        </form>

        <form onSubmit={adjustBalance} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs">
          <div className="font-semibold text-sm">Adjust User Balance</div>
          <div className="grid grid-cols-2 gap-2">
            <select required value={balDelta.userId} onChange={(e) => setBalDelta({ ...balDelta, userId: Number(e.target.value) })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2">
              <option value={0}>Select user...</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.username} (${u.balance.toFixed(2)})</option>)}
            </select>
            <select value={balDelta.type} onChange={(e) => setBalDelta({ ...balDelta, type: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2">
              <option value="credit">Credit (+)</option>
              <option value="debit">Debit (-)</option>
            </select>
            <input required type="number" step="0.01" min="0.01" placeholder="Amount USD" value={balDelta.amount} onChange={(e) => setBalDelta({ ...balDelta, amount: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input placeholder="Note" value={balDelta.note} onChange={(e) => setBalDelta({ ...balDelta, note: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          </div>
          <button type="submit" className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 font-semibold text-emerald-300">Apply Adjustment</button>
        </form>
      </div>

      {editing && (
        <form onSubmit={saveRoleEdit} className="rounded-2xl border border-indigo-500/40 bg-slate-900 p-4 space-y-3 text-xs">
          <div className="font-bold text-sm">Edit Role & Permissions: {editing.username}</div>
          <div className="flex flex-wrap gap-3">
            <select value={editing.role} onChange={(e) => setEditing({ ...editing, role: e.target.value as SafeUser['role'] })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5">
              <option value="user">user</option>
              <option value="staff">staff</option>
              <option value="superadmin">superadmin</option>
            </select>
            <select value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as SafeUser['status'] })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5">
              <option value="active">active</option>
              <option value="suspended">suspended</option>
            </select>
          </div>
          {editing.role === 'staff' && (
            <div className="flex flex-wrap gap-3 pt-1">
              {ADMIN_PERMISSIONS.map((perm) => (
                <label key={perm} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editing.permissions[perm])}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        permissions: { ...editing.permissions, [perm]: e.target.checked },
                      })
                    }
                  />
                  <span>{perm}</span>
                </label>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <button type="submit" className="rounded-xl brand-btn px-4 py-1.5 font-semibold text-white">Save</button>
            <button type="button" onClick={() => setEditing(null)} className="rounded-xl border border-slate-700 px-4 py-1.5">Cancel</button>
          </div>
        </form>
      )}

      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search username/email..." className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs" />
        <button type="button" onClick={() => void load()} className="rounded-xl border border-slate-700 px-3 py-1.5 text-xs">Filter</button>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="p-3">ID</th>
              <th className="p-3">User</th>
              <th className="p-3">Role</th>
              <th className="p-3">Balance</th>
              <th className="p-3">Spent</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="p-3 font-mono">#{u.id}</td>
                <td className="p-3">
                  <div className="font-semibold">{u.username}</div>
                  <div className="text-slate-400">{u.email}</div>
                </td>
                <td className="p-3 uppercase font-mono">{u.role}</td>
                <td className="p-3 text-emerald-300 font-semibold">${u.balance.toFixed(2)}</td>
                <td className="p-3">${u.spent.toFixed(2)}</td>
                <td className="p-3"><StatusBadge status={u.status} /></td>
                <td className="p-3">
                  <button type="button" onClick={() => setEditing(u)} className="rounded-lg border border-slate-700 px-2.5 py-1 hover:bg-slate-800">
                    Manage
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminServicesTab() {
  const [categories, setCategories] = useState<Array<Record<string, unknown>>>([]);
  const [services, setServices] = useState<Array<Record<string, unknown>>>([]);
  const [catName, setCatName] = useState('');
  const [svcForm, setSvcForm] = useState({
    category_id: 0,
    name: '',
    description: '',
    package_type: 'default',
    rate_per_1000: '1.50',
    min_qty: '50',
    max_qty: '10000',
    dripfeed_enabled: true,
    refill_enabled: true,
    cancel_enabled: true,
  });

  async function load() {
    const [c, s] = await Promise.all([
      apiFetch<{ categories: typeof categories }>('/api/admin/categories'),
      apiFetch<{ services: typeof services }>('/api/admin/services'),
    ]);
    setCategories(c.categories);
    setServices(s.services);
    if (c.categories[0] && svcForm.category_id === 0) {
      setSvcForm((prev) => ({ ...prev, category_id: Number(c.categories[0].id) }));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/admin/categories', { method: 'POST', body: JSON.stringify({ name: catName }) });
    setCatName('');
    await load();
  }

  async function addService(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/admin/services', {
      method: 'POST',
      body: JSON.stringify({
        ...svcForm,
        rate_per_1000: Number(svcForm.rate_per_1000),
        min_qty: Number(svcForm.min_qty),
        max_qty: Number(svcForm.max_qty),
      }),
    });
    setSvcForm((prev) => ({ ...prev, name: '', description: '' }));
    await load();
  }

  async function toggleService(id: number, active: boolean) {
    await apiFetch(`/api/admin/services/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ is_active: !active }),
    });
    await load();
  }

  async function deleteService(id: number) {
    await apiFetch(`/api/admin/services/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-12 gap-4">
        <form onSubmit={addCategory} className="lg:col-span-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs">
          <div className="font-semibold text-sm">Add Category</div>
          <input required placeholder="Category name" value={catName} onChange={(e) => setCatName(e.target.value)} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">Create Category</button>
          <div className="pt-2 space-y-1 max-h-44 overflow-y-auto">
            {categories.map((c) => (
              <div key={String(c.id)} className="flex justify-between items-center border-t border-slate-800 pt-1.5">
                <span>#{String(c.id)} {String(c.name)}</span>
              </div>
            ))}
          </div>
        </form>

        <form onSubmit={addService} className="lg:col-span-8 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs">
          <div className="font-semibold text-sm">Add Service</div>
          <div className="grid sm:grid-cols-3 gap-2">
            <select value={svcForm.category_id} onChange={(e) => setSvcForm({ ...svcForm, category_id: Number(e.target.value) })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2">
              {categories.map((c) => <option key={String(c.id)} value={Number(c.id)}>{String(c.name)}</option>)}
            </select>
            <input required placeholder="Service name" value={svcForm.name} onChange={(e) => setSvcForm({ ...svcForm, name: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <select value={svcForm.package_type} onChange={(e) => setSvcForm({ ...svcForm, package_type: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2">
              <option value="default">Default</option>
              <option value="package">Package</option>
              <option value="custom_comments">Custom Comments</option>
              <option value="subscriptions">Subscriptions</option>
            </select>
            <input required type="number" step="0.01" placeholder="Rate / 1k" value={svcForm.rate_per_1000} onChange={(e) => setSvcForm({ ...svcForm, rate_per_1000: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <div className="grid grid-cols-2 gap-1.5">
              <input required type="number" placeholder="Min" value={svcForm.min_qty} onChange={(e) => setSvcForm({ ...svcForm, min_qty: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-2" />
              <input required type="number" placeholder="Max" value={svcForm.max_qty} onChange={(e) => setSvcForm({ ...svcForm, max_qty: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-2" />
            </div>
          </div>
          <input placeholder="Description" value={svcForm.description} onChange={(e) => setSvcForm({ ...svcForm, description: e.target.value })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={svcForm.dripfeed_enabled} onChange={(e) => setSvcForm({ ...svcForm, dripfeed_enabled: e.target.checked })} /> Drip-feed</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={svcForm.refill_enabled} onChange={(e) => setSvcForm({ ...svcForm, refill_enabled: e.target.checked })} /> Refill</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={svcForm.cancel_enabled} onChange={(e) => setSvcForm({ ...svcForm, cancel_enabled: e.target.checked })} /> Cancel</label>
          </div>
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">Create Service</button>
        </form>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="p-3">ID</th>
              <th className="p-3">Service</th>
              <th className="p-3">Type</th>
              <th className="p-3">Rate / 1K</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {services.map((s) => (
              <tr key={String(s.id)}>
                <td className="p-3 font-mono">#{String(s.id)}</td>
                <td className="p-3">
                  <div className="font-semibold">{String(s.name)}</div>
                  <div className="text-slate-400">{String(s.category_name)}</div>
                </td>
                <td className="p-3">{String(s.package_type)}</td>
                <td className="p-3 font-semibold">${Number(s.rate_per_1000).toFixed(2)}</td>
                <td className="p-3">
                  <button
                    type="button"
                    onClick={() => void toggleService(Number(s.id), Boolean(s.is_active))}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] ${s.is_active ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700 text-slate-300'}`}
                  >
                    {s.is_active ? 'Active' : 'Disabled'}
                  </button>
                </td>
                <td className="p-3">
                  <button type="button" onClick={() => void deleteService(Number(s.id))} className="text-rose-400 hover:text-rose-300">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminProvidersTab() {
  const [providers, setProviders] = useState<Array<Record<string, unknown>>>([]);
  const [form, setForm] = useState({ name: '', api_url: '', api_key: '' });
  const [msg, setMsg] = useState('');

  async function load() {
    const res = await apiFetch<{ providers: typeof providers }>('/api/admin/providers');
    setProviders(res.providers);
  }

  useEffect(() => {
    void load();
  }, []);

  async function addProvider(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/admin/providers', { method: 'POST', body: JSON.stringify(form) });
    setForm({ name: '', api_url: '', api_key: '' });
    await load();
  }

  async function testProvider(id: number) {
    setMsg('');
    try {
      const res = await apiFetch<Record<string, unknown>>(`/api/admin/providers/${id}/test`, { method: 'POST' });
      setMsg(`Provider #${id} response: ${JSON.stringify(res)}`);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Test failed.');
    }
  }

  return (
    <div className="space-y-4">
      {msg && <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-300">{msg}</div>}
      <form onSubmit={addProvider} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 grid sm:grid-cols-4 gap-2 text-xs">
        <input required placeholder="Provider Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
        <input required placeholder="API v2 URL (https://.../api/v2)" value={form.api_url} onChange={(e) => setForm({ ...form, api_url: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
        <input required placeholder="Provider API Key" value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
        <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">Add Provider</button>
      </form>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr><th className="p-3">Name</th><th className="p-3">API URL</th><th className="p-3">Balance</th><th className="p-3">Actions</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {providers.map((p) => (
              <tr key={String(p.id)}>
                <td className="p-3 font-semibold">{String(p.name)}</td>
                <td className="p-3 font-mono text-cyan-300">{String(p.api_url)}</td>
                <td className="p-3">${Number(p.balance).toFixed(2)} {String(p.currency)}</td>
                <td className="p-3 flex gap-2">
                  <button type="button" onClick={() => void testProvider(Number(p.id))} className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1">
                    <RefreshCw className="h-3 w-3" /> Check Balance
                  </button>
                  <button type="button" onClick={async () => { await apiFetch(`/api/admin/providers/${p.id}`, { method: 'DELETE' }); await load(); }} className="text-rose-400">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
            {providers.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-slate-400">No external providers connected yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminOrdersTab() {
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [tasks, setTasks] = useState<Array<Record<string, unknown>>>([]);
  const [status, setStatus] = useState('all');

  async function load() {
    const [o, t] = await Promise.all([
      apiFetch<{ orders: typeof orders }>(`/api/admin/orders?status=${status}`),
      apiFetch<{ tasks: typeof tasks }>('/api/admin/tasks'),
    ]);
    setOrders(o.orders);
    setTasks(t.tasks);
  }

  useEffect(() => {
    void load();
  }, [status]);

  async function setOrderStatus(id: number, nextStatus: string) {
    await apiFetch(`/api/admin/orders/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: nextStatus }),
    });
    await load();
  }

  async function setTaskStatus(id: number, nextStatus: string) {
    await apiFetch(`/api/admin/tasks/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: nextStatus }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">Orders Queue</h2>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs">
          {['all', 'pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded'].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr><th className="p-3">ID</th><th className="p-3">User</th><th className="p-3">Service</th><th className="p-3">Qty</th><th className="p-3">Charge</th><th className="p-3">Status</th><th className="p-3">Update</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {orders.map((o) => (
              <tr key={String(o.id)}>
                <td className="p-3 font-mono">#{String(o.id)}</td>
                <td className="p-3">{String(o.username)}</td>
                <td className="p-3 max-w-[180px] truncate">{String(o.service_name)}</td>
                <td className="p-3">{String(o.quantity)}</td>
                <td className="p-3">${Number(o.charge).toFixed(4)}</td>
                <td className="p-3"><StatusBadge status={String(o.status)} /></td>
                <td className="p-3">
                  <select
                    value={String(o.status)}
                    onChange={(e) => void setOrderStatus(Number(o.id), e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                  >
                    {['pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded'].map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {tasks.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
          <h3 className="font-semibold text-sm">Refill & Cancel Tasks</h3>
          {tasks.map((t) => (
            <div key={String(t.id)} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2 text-xs">
              <span>#{String(t.id)} • {String(t.task_type).toUpperCase()} for Order #{String(t.order_id)} ({String(t.username)})</span>
              <div className="flex items-center gap-2">
                <StatusBadge status={String(t.status)} />
                <button type="button" onClick={() => void setTaskStatus(Number(t.id), 'completed')} className="rounded border border-emerald-500/40 px-2 py-0.5 text-emerald-300">Complete</button>
                <button type="button" onClick={() => void setTaskStatus(Number(t.id), 'rejected')} className="rounded border border-rose-500/40 px-2 py-0.5 text-rose-300">Reject</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
