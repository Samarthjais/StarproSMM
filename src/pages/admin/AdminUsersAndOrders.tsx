import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  RefreshCw,
  Download,
  Edit3,
  Send,
  CheckSquare,
  Square,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';
import { useApp } from '@/context/AppContext';
import { ADMIN_PERMISSIONS, type SafeUser } from '@shared/types';

export function AdminUsersTab() {
  const { user: currentUser } = useApp();
  const isSuperAdmin = currentUser?.role === 'superadmin';
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newForm, setNewForm] = useState({
    username: '',
    email: '',
    phone: '',
    password: '',
    role: 'user',
    balance: '0',
  });
  const [editing, setEditing] = useState<SafeUser | null>(null);
  const [editPassword, setEditPassword] = useState('');
  const [balDelta, setBalDelta] = useState({ userId: 0, amount: '', type: 'credit', note: '' });

  async function load() {
    try {
      const res = await apiFetch<{ users: SafeUser[] }>(
        `/api/admin/users?q=${encodeURIComponent(q)}`
      );
      setUsers(res.users);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load users.' });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          ...newForm,
          role: isSuperAdmin ? newForm.role : 'user',
          balance: Number(newForm.balance || 0),
        }),
      });
      setNewForm({ username: '', email: '', phone: '', password: '', role: 'user', balance: '0' });
      setMsg({ ok: true, text: 'User created.' });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Failed to create user.' });
    }
  }

  async function adjustBalance(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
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
      setMsg({ ok: true, text: 'Balance adjusted.' });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Adjustment failed.' });
    }
  }

  async function saveRoleEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setMsg(null);
    try {
      await apiFetch(`/api/admin/users/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          role: editing.role,
          status: editing.status,
          permissions: editing.permissions,
          ...(editPassword ? { new_password: editPassword } : {}),
        }),
      });
      setEditing(null);
      setEditPassword('');
      setMsg({
        ok: true,
        text: editPassword
          ? 'User updated and other active sessions signed out.'
          : 'User updated.',
      });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update user.' });
    }
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            msg.ok
              ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        <form onSubmit={createUser} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3 text-xs">
          <div className="font-semibold text-sm flex items-center gap-1.5">
            <Plus className="h-4 w-4" /> {isSuperAdmin ? 'Create User / Staff' : 'Create User'}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input required placeholder="Username" value={newForm.username} onChange={(e) => setNewForm({ ...newForm, username: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input required type="email" placeholder="Email" value={newForm.email} onChange={(e) => setNewForm({ ...newForm, email: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input placeholder="Phone / WhatsApp (optional)" value={newForm.phone} onChange={(e) => setNewForm({ ...newForm, phone: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <input required type="password" minLength={8} placeholder="Password (8+ chars)" value={newForm.password} onChange={(e) => setNewForm({ ...newForm, password: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
            <select value={isSuperAdmin ? newForm.role : 'user'} onChange={(e) => setNewForm({ ...newForm, role: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2">
              <option value="user">User</option>
              {isSuperAdmin && <option value="staff">Staff</option>}
              {isSuperAdmin && <option value="superadmin">Superadmin</option>}
            </select>
            <input type="number" step="0.01" min="0" placeholder="Initial Balance ($)" value={newForm.balance} onChange={(e) => setNewForm({ ...newForm, balance: e.target.value })} className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2" />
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
          <div className="font-bold text-sm">Edit Account: {editing.username}</div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Role</label>
              <select
                value={editing.role}
                disabled={!isSuperAdmin}
                onChange={(e) => setEditing({ ...editing, role: e.target.value as SafeUser['role'] })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 disabled:opacity-60"
              >
                <option value="user">user</option>
                {isSuperAdmin && <option value="staff">staff</option>}
                {isSuperAdmin && <option value="superadmin">superadmin</option>}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Status</label>
              <select value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as SafeUser['status'] })} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5">
                <option value="active">active</option>
                <option value="suspended">suspended</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Reset Password (optional)</label>
              <input
                type="password"
                minLength={8}
                placeholder="New password (8+ chars)"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5"
              />
            </div>
          </div>
          {isSuperAdmin && editing.role === 'staff' && (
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
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setEditPassword('');
              }}
              className="rounded-xl border border-slate-700 px-4 py-1.5"
            >
              Cancel
            </button>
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
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{u.username}</span>
                    {u.supabase_uid && (
                      <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                        Supabase
                      </span>
                    )}
                  </div>
                  <div className="text-slate-400">{u.email}</div>
                  {(u.first_name || u.last_name || u.phone) && (
                    <div className="text-[11px] text-slate-500">
                      {[ `${u.first_name || ''} ${u.last_name || ''}`.trim(), u.phone ].filter(Boolean).join(' • ')}
                    </div>
                  )}
                </td>
                <td className="p-3 uppercase font-mono">{u.role}</td>
                <td className="p-3 text-emerald-300 font-semibold">${u.balance.toFixed(2)}</td>
                <td className="p-3">${u.spent.toFixed(2)}</td>
                <td className="p-3"><StatusBadge status={u.status} /></td>
                <td className="p-3">
                  {isSuperAdmin || u.role === 'user' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(u);
                        setEditPassword('');
                      }}
                      className="rounded-lg border border-slate-700 px-2.5 py-1 hover:bg-slate-800"
                    >
                      Manage
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-500">Superadmin only</span>
                  )}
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
  const [providers, setProviders] = useState<Array<Record<string, unknown>>>([]);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [svcForm, setSvcForm] = useState({
    category_id: 0,
    provider_id: '',
    provider_service_id: '',
    provider_rate: '0',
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
    try {
      const [c, s, p] = await Promise.all([
        apiFetch<{ categories: typeof categories }>('/api/admin/categories'),
        apiFetch<{ services: typeof services }>('/api/admin/services'),
        apiFetch<{ providers: typeof providers }>('/api/admin/providers').catch(() => ({ providers: [] })),
      ]);
      setCategories(c.categories);
      setServices(s.services);
      setProviders(p.providers);
      if (c.categories[0] && svcForm.category_id === 0) {
        setSvcForm((prev) => ({ ...prev, category_id: Number(c.categories[0].id) }));
      }
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to load services.' });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/admin/categories', { method: 'POST', body: JSON.stringify({ name: catName }) });
      setCatName('');
      setFeedback({ ok: true, text: 'Category created.' });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to create category.' });
    }
  }

  async function addService(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/admin/services', {
        method: 'POST',
        body: JSON.stringify({
          ...svcForm,
          provider_id: svcForm.provider_id ? Number(svcForm.provider_id) : null,
          provider_service_id: svcForm.provider_service_id.trim() || null,
          provider_rate: Number(svcForm.provider_rate || 0),
          rate_per_1000: Number(svcForm.rate_per_1000),
          min_qty: Number(svcForm.min_qty),
          max_qty: Number(svcForm.max_qty),
        }),
      });
      setSvcForm((prev) => ({ ...prev, name: '', description: '', provider_service_id: '' }));
      setFeedback({ ok: true, text: 'Service created.' });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to create service.' });
    }
  }

  async function toggleService(id: number, active: boolean) {
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/services/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !active }),
      });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to update service.' });
    }
  }

  async function deleteService(id: number) {
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/services/${id}`, { method: 'DELETE' });
      setFeedback({ ok: true, text: `Service #${id} deleted.` });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to delete service.' });
    }
  }

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            feedback.ok
              ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}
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
            <select
              value={svcForm.provider_id}
              onChange={(e) => setSvcForm({ ...svcForm, provider_id: e.target.value })}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            >
              <option value="">Manual (No Provider)</option>
              {providers.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  Provider: {String(p.name)}
                </option>
              ))}
            </select>
            <input
              placeholder="Provider Service ID (optional)"
              value={svcForm.provider_service_id}
              onChange={(e) => setSvcForm({ ...svcForm, provider_service_id: e.target.value })}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            />
            <input
              type="number"
              step="0.0001"
              placeholder="Provider Cost / 1k"
              value={svcForm.provider_rate}
              onChange={(e) => setSvcForm({ ...svcForm, provider_rate: e.target.value })}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            />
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

interface RemoteServiceItem {
  service: string;
  name: string;
  type: 'default' | 'package' | 'custom_comments' | 'subscriptions';
  raw_type: string;
  category: string;
  rate: number;
  min: number;
  max: number;
  dripfeed: boolean;
  refill: boolean;
  cancel: boolean;
  description: string;
}

export function AdminProvidersTab() {
  const [providers, setProviders] = useState<Array<Record<string, unknown>>>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [form, setForm] = useState({ name: '', api_url: '', api_key: '' });
  const [editing, setEditing] = useState<{
    id: number;
    name: string;
    api_url: string;
    api_key: string;
    status: string;
  } | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  // Remote catalog import browser state
  const [browseProvider, setBrowseProvider] = useState<{ id: number; name: string } | null>(null);
  const [remoteServices, setRemoteServices] = useState<RemoteServiceItem[]>([]);
  const [importedIds, setImportedIds] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [remoteSearch, setRemoteSearch] = useState('');
  const [remoteCategory, setRemoteCategory] = useState('all');
  const [markupPct, setMarkupPct] = useState('25');
  const [targetCategory, setTargetCategory] = useState<string>('auto');
  const [syncPrice, setSyncPrice] = useState(true);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [importing, setImporting] = useState(false);

  async function load() {
    try {
      const [pRes, cRes] = await Promise.all([
        apiFetch<{ providers: typeof providers }>('/api/admin/providers'),
        apiFetch<{ categories: Array<{ id: number; name: string }> }>('/api/admin/categories').catch(
          () => ({ categories: [] })
        ),
      ]);
      setProviders(pRes.providers);
      setCategories(cRes.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load providers.');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function addProvider(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      const res = await apiFetch<{ id: number; balance?: number; currency?: string; warning?: string }>(
        '/api/admin/providers',
        { method: 'POST', body: JSON.stringify(form) }
      );
      setForm({ name: '', api_url: '', api_key: '' });
      if (res.warning) {
        setMsg(`Provider #${res.id} saved, but initial balance check returned: ${res.warning}`);
      } else {
        setMsg(
          `Provider #${res.id} connected! Balance: ${Number(res.balance || 0).toFixed(2)} ${res.currency || 'USD'}`
        );
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add provider.');
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setMsg('');
    setError('');
    try {
      await apiFetch(`/api/admin/providers/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editing.name,
          api_url: editing.api_url,
          api_key: editing.api_key || undefined,
          status: editing.status,
        }),
      });
      setEditing(null);
      setMsg('Provider settings updated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update provider.');
    }
  }

  async function testProvider(id: number) {
    setMsg('');
    setError('');
    setBusyId(id);
    try {
      const res = await apiFetch<Record<string, unknown>>(`/api/admin/providers/${id}/test`, {
        method: 'POST',
      });
      setMsg(
        `Provider #${id} connected — Balance: ${res.balance ?? 'N/A'} ${res.currency ?? 'USD'}`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Provider connection test failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function openServiceBrowser(id: number, name: string) {
    setMsg('');
    setError('');
    setBusyId(id);
    try {
      const res = await apiFetch<{ services: RemoteServiceItem[]; imported_ids: string[] }>(
        `/api/admin/providers/${id}/remote-services`
      );
      setBrowseProvider({ id, name });
      setRemoteServices(res.services);
      setImportedIds(new Set(res.imported_ids));
      setSelectedIds(new Set());
      setRemoteSearch('');
      setRemoteCategory('all');
      setMsg(`Loaded ${res.services.length} services from ${name}. Select services below to import.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load remote services.');
    } finally {
      setBusyId(null);
    }
  }

  async function syncProviderServices(id: number, name: string) {
    setMsg('');
    setError('');
    setBusyId(id);
    try {
      const res = await apiFetch<{ updated: number; total: number; missing_remote: number }>(
        `/api/admin/providers/${id}/sync-services`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setMsg(
        `${name}: Synced ${res.updated} of ${res.total} linked services (live cost, min/max & markup pricing updated).`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Service sync failed.');
    } finally {
      setBusyId(null);
    }
  }

  async function syncProviderOrdersNow(id: number, name: string) {
    setMsg('');
    setError('');
    setBusyId(id);
    try {
      const res = await apiFetch<{
        checked: number;
        updated: number;
        refunded: number;
        errors: string[];
      }>(`/api/admin/providers/${id}/sync-orders`, { method: 'POST' });
      setMsg(
        `${name}: Checked ${res.checked} active orders, updated ${res.updated}, auto-refunded ${res.refunded}.${
          res.errors.length ? ` Warnings: ${res.errors.slice(0, 2).join('; ')}` : ''
        }`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order sync failed.');
    } finally {
      setBusyId(null);
    }
  }

  const remoteCategories = useMemo(() => {
    const set = new Set<string>();
    for (const s of remoteServices) set.add(s.category || 'Uncategorized');
    return Array.from(set).sort();
  }, [remoteServices]);

  const filteredRemote = useMemo(() => {
    const q = remoteSearch.trim().toLowerCase();
    return remoteServices.filter((s) => {
      if (remoteCategory !== 'all' && s.category !== remoteCategory) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.service.toLowerCase().includes(q)
      );
    });
  }, [remoteServices, remoteSearch, remoteCategory]);

  function toggleSelect(serviceId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(serviceId)) next.delete(serviceId);
      else next.add(serviceId);
      return next;
    });
  }

  function selectAllFiltered() {
    const next = new Set(selectedIds);
    const allSelected =
      filteredRemote.length > 0 && filteredRemote.every((s) => next.has(s.service));
    if (allSelected) {
      for (const s of filteredRemote) next.delete(s.service);
    } else {
      for (const s of filteredRemote.slice(0, 500)) next.add(s.service);
    }
    setSelectedIds(next);
  }

  async function importSelectedServices() {
    if (!browseProvider || selectedIds.size === 0) return;
    setImporting(true);
    setError('');
    setMsg('');
    try {
      const chosen = remoteServices.filter((s) => selectedIds.has(s.service));
      const res = await apiFetch<{
        imported: number;
        updated: number;
        skipped: number;
        categories_created: number;
      }>(`/api/admin/providers/${browseProvider.id}/import-services`, {
        method: 'POST',
        body: JSON.stringify({
          markup_pct: Number(markupPct || 0),
          target_category_id: targetCategory === 'auto' ? 'auto' : Number(targetCategory),
          sync_price: syncPrice,
          update_existing: updateExisting,
          services: chosen,
        }),
      });
      setMsg(
        `Import complete: ${res.imported} added, ${res.updated} updated, ${res.skipped} skipped (${res.categories_created} new categories created).`
      );
      const nextImported = new Set(importedIds);
      for (const s of chosen) nextImported.add(s.service);
      setImportedIds(nextImported);
      setSelectedIds(new Set());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Service import failed.');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-4">
      {msg && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-300">
          {msg}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      <form
        onSubmit={addProvider}
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 grid sm:grid-cols-4 gap-2 text-xs"
      >
        <input
          required
          placeholder="Provider Name (e.g. JustAnotherPanel)"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
        />
        <input
          required
          type="url"
          placeholder="API v2 URL (https://provider.com/api/v2)"
          value={form.api_url}
          onChange={(e) => setForm({ ...form, api_url: e.target.value })}
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
        />
        <input
          required
          type="password"
          placeholder="Provider API Key"
          value={form.api_key}
          onChange={(e) => setForm({ ...form, api_key: e.target.value })}
          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
        />
        <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">
          Connect Provider
        </button>
      </form>

      {editing && (
        <form
          onSubmit={saveEdit}
          className="rounded-2xl border border-indigo-500/40 bg-slate-900/90 p-4 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sm">Edit Provider #{editing.id}</span>
            <button type="button" onClick={() => setEditing(null)} className="text-slate-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid sm:grid-cols-4 gap-2">
            <input
              required
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder="Provider Name"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            />
            <input
              required
              type="url"
              value={editing.api_url}
              onChange={(e) => setEditing({ ...editing, api_url: e.target.value })}
              placeholder="API v2 URL"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            />
            <input
              type="password"
              value={editing.api_key}
              onChange={(e) => setEditing({ ...editing, api_key: e.target.value })}
              placeholder="New API Key (leave blank to keep)"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            />
            <select
              value={editing.status}
              onChange={(e) => setEditing({ ...editing, status: e.target.value })}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">
            Save Changes
          </button>
        </form>
      )}

      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="p-3">Provider</th>
              <th className="p-3">API URL</th>
              <th className="p-3">Balance</th>
              <th className="p-3">Services</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {providers.map((p) => {
              const id = Number(p.id);
              const name = String(p.name);
              const busy = busyId === id;
              return (
                <tr key={id}>
                  <td className="p-3">
                    <div className="font-semibold">{name}</div>
                    {Boolean(p.last_sync_at) && (
                      <div className="text-[11px] text-slate-500">Sync: {String(p.last_sync_at)}</div>
                    )}
                  </td>
                  <td className="p-3 font-mono text-cyan-300 max-w-[220px] truncate">{String(p.api_url)}</td>
                  <td className="p-3 font-semibold text-emerald-300">
                    {Number(p.balance || 0).toFixed(2)} {String(p.currency || 'USD')}
                  </td>
                  <td className="p-3">{Number(p.service_count || 0)}</td>
                  <td className="p-3">
                    <StatusBadge status={String(p.status || 'active')} />
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void testProvider(id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1 hover:bg-slate-800 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> Balance
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void openServiceBrowser(id, name)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/20 text-indigo-200 border border-indigo-500/30 px-2 py-1 hover:bg-indigo-500/30 disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" /> Import Services
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void syncProviderServices(id, name)}
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/30 text-cyan-300 px-2 py-1 hover:bg-cyan-500/10 disabled:opacity-50"
                      >
                        Sync Prices
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void syncProviderOrdersNow(id, name)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 text-emerald-300 px-2 py-1 hover:bg-emerald-500/10 disabled:opacity-50"
                      >
                        Sync Orders
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditing({
                            id,
                            name,
                            api_url: String(p.api_url),
                            api_key: '',
                            status: String(p.status || 'active'),
                          })
                        }
                        className="rounded-lg border border-slate-700 p-1 text-slate-300 hover:bg-slate-800"
                        title="Edit Provider"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          setError('');
                          setMsg('');
                          try {
                            await apiFetch(`/api/admin/providers/${id}`, { method: 'DELETE' });
                            if (browseProvider?.id === id) setBrowseProvider(null);
                            setMsg(`Provider "${name}" deleted.`);
                            await load();
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to delete provider.');
                          }
                        }}
                        className="rounded-lg border border-rose-500/30 p-1 text-rose-400 hover:bg-rose-500/10"
                        title="Delete Provider"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {providers.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-slate-400">
                  No external providers connected yet. Add any standard SMM API v2 provider above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {browseProvider && (
        <div className="rounded-2xl border border-indigo-500/40 bg-slate-900/90 p-4 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm">
                Remote Services — {browseProvider.name} ({filteredRemote.length} shown / {remoteServices.length} total)
              </h3>
              <p className="text-slate-400 text-[11px]">
                Choose markup %, category mode, and services to import directly into your StarproSMM catalog.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBrowseProvider(null)}
              className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
            >
              Close
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2">
            <input
              placeholder="Search ID, name, category..."
              value={remoteSearch}
              onChange={(e) => setRemoteSearch(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            />
            <select
              value={remoteCategory}
              onChange={(e) => setRemoteCategory(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            >
              <option value="all">All Remote Categories ({remoteCategories.length})</option>
              {remoteCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5">
              <span className="text-slate-400 whitespace-nowrap">Markup %</span>
              <input
                type="number"
                min="0"
                step="1"
                value={markupPct}
                onChange={(e) => setMarkupPct(e.target.value)}
                className="w-full bg-transparent text-white focus:outline-none"
              />
            </div>
            <select
              value={targetCategory}
              onChange={(e) => setTargetCategory(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            >
              <option value="auto">Auto-create Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  Into: {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={importing || selectedIds.size === 0}
              onClick={() => void importSelectedServices()}
              className="rounded-xl brand-btn px-3 py-2 font-semibold text-white disabled:opacity-50"
            >
              {importing ? 'Importing...' : `Import Selected (${selectedIds.size})`}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-800 py-2">
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={selectAllFiltered}
                className="inline-flex items-center gap-1.5 text-cyan-300 hover:underline font-medium"
              >
                <CheckSquare className="h-3.5 w-3.5" /> Toggle Select Filtered (max 500)
              </button>
              <label className="inline-flex items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={syncPrice}
                  onChange={(e) => setSyncPrice(e.target.checked)}
                />
                Auto-sync price on provider sync
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={updateExisting}
                  onChange={(e) => setUpdateExisting(e.target.checked)}
                />
                Update already-imported services
              </label>
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/80">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-950 border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="p-2.5 w-8"></th>
                  <th className="p-2.5">Remote ID</th>
                  <th className="p-2.5">Service & Category</th>
                  <th className="p-2.5">Cost / 1K</th>
                  <th className="p-2.5">Your Price / 1K</th>
                  <th className="p-2.5">Min / Max</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredRemote.slice(0, 300).map((s) => {
                  const checked = selectedIds.has(s.service);
                  const already = importedIds.has(s.service);
                  const previewPrice = s.rate * (1 + Number(markupPct || 0) / 100);
                  return (
                    <tr
                      key={s.service}
                      onClick={() => toggleSelect(s.service)}
                      className={`cursor-pointer hover:bg-slate-900/80 ${checked ? 'bg-indigo-500/10' : ''}`}
                    >
                      <td className="p-2.5">
                        {checked ? (
                          <CheckSquare className="h-4 w-4 text-cyan-400" />
                        ) : (
                          <Square className="h-4 w-4 text-slate-600" />
                        )}
                      </td>
                      <td className="p-2.5 font-mono text-slate-300">#{s.service}</td>
                      <td className="p-2.5">
                        <div className="font-medium text-slate-100 flex items-center gap-2">
                          <span>{s.name}</span>
                          {already && (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                              Imported
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {s.category} • {s.raw_type}
                        </div>
                      </td>
                      <td className="p-2.5 font-mono text-slate-300">${s.rate.toFixed(4)}</td>
                      <td className="p-2.5 font-mono font-semibold text-cyan-300">
                        ${previewPrice.toFixed(4)}
                      </td>
                      <td className="p-2.5 text-slate-400">
                        {s.min} – {s.max}
                      </td>
                    </tr>
                  );
                })}
                {filteredRemote.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-slate-400">
                      No remote services match your filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filteredRemote.length > 300 && (
            <div className="text-[11px] text-slate-400">
              Showing first 300 matching services. Filter by category or search to narrow results.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AdminOrdersTab() {
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [tasks, setTasks] = useState<Array<Record<string, unknown>>>([]);
  const [status, setStatus] = useState('all');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [editOrder, setEditOrder] = useState<{
    id: number;
    status: string;
    start_count: string;
    remains: string;
    quantity: number;
  } | null>(null);

  async function load() {
    try {
      const [o, t] = await Promise.all([
        apiFetch<{ orders: typeof orders }>(`/api/admin/orders?status=${status}`),
        apiFetch<{ tasks: typeof tasks }>('/api/admin/tasks'),
      ]);
      setOrders(o.orders);
      setTasks(t.tasks);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load orders.' });
    }
  }

  useEffect(() => {
    void load();
  }, [status]);

  async function setOrderStatus(id: number, nextStatus: string) {
    setMsg(null);
    try {
      await apiFetch(`/api/admin/orders/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      setMsg({ ok: true, text: `Order #${id} marked ${nextStatus}.` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update order.' });
    }
  }

  async function saveOrderDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!editOrder) return;
    setMsg(null);
    try {
      await apiFetch(`/api/admin/orders/${editOrder.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          status: editOrder.status,
          start_count: Number(editOrder.start_count || 0),
          remains: Number(editOrder.remains || 0),
        }),
      });
      setMsg({ ok: true, text: `Order #${editOrder.id} updated.` });
      setEditOrder(null);
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to save order changes.' });
    }
  }

  async function syncAllOrders() {
    setSyncing(true);
    setMsg(null);
    try {
      const res = await apiFetch<{
        checked: number;
        updated: number;
        refunded: number;
        errors: string[];
      }>('/api/admin/orders/sync-all', { method: 'POST' });
      setMsg({
        ok: true,
        text: `Synced ${res.checked} active provider orders: ${res.updated} updated, ${res.refunded} refunded.${
          res.errors.length ? ` Warnings: ${res.errors.slice(0, 2).join('; ')}` : ''
        }`,
      });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Sync failed.' });
    } finally {
      setSyncing(false);
    }
  }

  async function syncSingleOrder(id: number) {
    setMsg(null);
    try {
      const res = await apiFetch<{ checked: number; updated: number; refunded: number }>(
        `/api/admin/orders/${id}/sync`,
        { method: 'POST' }
      );
      setMsg({ ok: true, text: `Order #${id} synced (${res.updated ? 'status updated' : 'no change'}).` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Order sync failed.' });
    }
  }

  async function resendOrder(id: number) {
    setMsg(null);
    try {
      const res = await apiFetch<{ providerOrderId?: string }>(`/api/admin/orders/${id}/resend`, {
        method: 'POST',
      });
      setMsg({ ok: true, text: `Order #${id} dispatched to provider (Remote #${res.providerOrderId}).` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Failed to dispatch order.' });
    }
  }

  async function setTaskStatus(id: number, nextStatus: string) {
    setMsg(null);
    try {
      const res = await apiFetch<{ note?: string | null }>(`/api/admin/tasks/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      setMsg({ ok: true, text: res.note || `Task #${id} marked ${nextStatus}.` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update task.' });
    }
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            msg.ok
              ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">Orders Queue</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void syncAllOrders()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Provider Orders'}
          </button>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs"
          >
            {['all', 'pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded'].map(
              (s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              )
            )}
          </select>
        </div>
      </div>
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="p-3">ID</th>
              <th className="p-3">User</th>
              <th className="p-3">Service</th>
              <th className="p-3">Qty</th>
              <th className="p-3">Charge</th>
              <th className="p-3">Provider Ref</th>
              <th className="p-3">Status</th>
              <th className="p-3">Update</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {orders.map((o) => {
              const orderId = Number(o.id);
              const hasRemote = Boolean(o.provider_order_id);
              const hasProvider = Boolean(o.provider_id);
              return (
                <tr key={orderId}>
                  <td className="p-3 font-mono">#{orderId}</td>
                  <td className="p-3">{String(o.username)}</td>
                  <td className="p-3 max-w-[180px]">
                    <div className="truncate">{String(o.service_name)}</div>
                    {Boolean(o.error_message) && (
                      <div className="text-[10px] text-rose-400 truncate" title={String(o.error_message)}>
                        {String(o.error_message)}
                      </div>
                    )}
                  </td>
                  <td className="p-3">{String(o.quantity)}</td>
                  <td className="p-3">${Number(o.charge).toFixed(4)}</td>
                  <td className="p-3 font-mono text-[11px] text-slate-300">
                    {hasRemote ? (
                      <div className="flex items-center gap-1.5">
                        <span>#{String(o.provider_order_id)}</span>
                        <button
                          type="button"
                          onClick={() => void syncSingleOrder(orderId)}
                          className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-cyan-300 hover:bg-slate-800"
                        >
                          Sync
                        </button>
                      </div>
                    ) : hasProvider ? (
                      <button
                        type="button"
                        onClick={() => void resendOrder(orderId)}
                        className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300 hover:bg-amber-500/20"
                      >
                        <Send className="h-2.5 w-2.5" /> Resend
                      </button>
                    ) : (
                      <span className="text-slate-500">Manual</span>
                    )}
                  </td>
                  <td className="p-3">
                    <StatusBadge status={String(o.status)} />
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-1.5">
                      <select
                        value={String(o.status)}
                        onChange={(e) => void setOrderStatus(orderId, e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                      >
                        {['pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded'].map(
                          (s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          )
                        )}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setEditOrder({
                            id: orderId,
                            status: String(o.status),
                            start_count: String(o.start_count ?? 0),
                            remains: String(o.remains ?? 0),
                            quantity: Number(o.quantity ?? 0),
                          })
                        }
                        title="Edit Counts & Remains"
                        className="rounded-lg border border-slate-700 p-1 text-slate-300 hover:bg-slate-800"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editOrder && (
        <form onSubmit={saveOrderDetails} className="rounded-2xl border border-indigo-500/40 bg-slate-900 p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm">
              Edit Order #{editOrder.id} (Qty: {editOrder.quantity.toLocaleString()})
            </span>
            <button type="button" onClick={() => setEditOrder(null)} className="text-slate-400 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Status</label>
              <select
                value={editOrder.status}
                onChange={(e) => setEditOrder({ ...editOrder, status: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5"
              >
                {['pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Start Count</label>
              <input
                type="number"
                min={0}
                value={editOrder.start_count}
                onChange={(e) => setEditOrder({ ...editOrder, start_count: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Remains (max {editOrder.quantity})</label>
              <input
                type="number"
                min={0}
                max={editOrder.quantity}
                value={editOrder.remains}
                onChange={(e) => setEditOrder({ ...editOrder, remains: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="rounded-xl brand-btn px-4 py-1.5 font-semibold text-white">Save Order</button>
            <button type="button" onClick={() => setEditOrder(null)} className="rounded-xl border border-slate-700 px-4 py-1.5">Cancel</button>
          </div>
        </form>
      )}

      {tasks.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-2">
          <h3 className="font-semibold text-sm">Refill & Cancel Tasks</h3>
          {tasks.map((t) => (
            <div
              key={String(t.id)}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2 text-xs"
            >
              <div>
                <span>
                  #{String(t.id)} • {String(t.task_type).toUpperCase()} for Order #{String(t.order_id)} (
                  {String(t.username)})
                </span>
                {Boolean(t.note) && (
                  <div className="text-[11px] text-slate-400 mt-0.5">{String(t.note)}</div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={String(t.status)} />
                <button
                  type="button"
                  onClick={() => void setTaskStatus(Number(t.id), 'approved')}
                  className="rounded border border-cyan-500/40 px-2 py-0.5 text-cyan-300"
                >
                  Approve & Send
                </button>
                <button
                  type="button"
                  onClick={() => void setTaskStatus(Number(t.id), 'completed')}
                  className="rounded border border-emerald-500/40 px-2 py-0.5 text-emerald-300"
                >
                  Complete
                </button>
                <button
                  type="button"
                  onClick={() => void setTaskStatus(Number(t.id), 'rejected')}
                  className="rounded border border-rose-500/40 px-2 py-0.5 text-rose-300"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
