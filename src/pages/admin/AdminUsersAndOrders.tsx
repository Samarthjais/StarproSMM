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
  Lock,
  Unlock,
  Eye,
  ExternalLink,
  Search,
  Tag,
  Layers,
  RotateCcw,
  Activity,
  AlertTriangle,
  Wrench,
  CheckCircle2,
  UserCheck,
  UserX,
  Wallet,
  CreditCard,
  ShoppingBag,
  Key,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { invalidateCatalogCache } from '@/lib/catalogCache';
import { StatusBadge } from '@/components/StatusBadge';
import { useApp } from '@/context/AppContext';
import { toSafeExternalUrl } from '@/utils/safeUrl';
import { ADMIN_PERMISSIONS, type SafeUser } from '@shared/types';

interface UserDiagnosticsReport {
  summary: {
    total_users: number;
    active_users: number;
    suspended_users: number;
    duplicate_email_groups: number;
    duplicate_username_groups: number;
    duplicate_phone_groups: number;
    incomplete_count: number;
    healthy: boolean;
  };
  duplicate_emails: Array<{ email: string; count: number }>;
  duplicate_usernames: Array<{ username: string; count: number }>;
  duplicate_phones: Array<{
    normalized_phone: string;
    count: number;
    accounts: Array<{ id: number; username: string }>;
  }>;
  incomplete_users: Array<{
    id: number;
    username: string;
    email: string;
    phone: string;
    status: string;
    created_at: string;
  }>;
}

interface UserDetailPayload {
  user: SafeUser;
  summary: {
    total_deposited: number;
    pending_deposits: number;
    total_spent: number;
    orders_count: number;
    wallet_tx_count: number;
  };
  walletTransactions: Array<{
    id: number;
    type: string;
    amount: number;
    balance_before: number;
    balance_after: number;
    reference_type: string;
    reference_id: number | null;
    note: string;
    created_at: string;
  }>;
  orders: Array<{
    id: number;
    service_id: number;
    service_name: string;
    link: string;
    quantity: number;
    charge: number;
    status: string;
    created_at: string;
  }>;
  payments: Array<{
    id: number;
    method_id: number | null;
    method_name: string;
    amount: number;
    total_credited: number;
    currency_code: string;
    transaction_ref: string;
    status: string;
    proof_note: string;
    created_at: string;
  }>;
  apiKeys: Array<{
    id: number;
    label: string;
    key_prefix: string;
    status: string;
    last_used_at: string | null;
    created_at: string;
  }>;
}

export function AdminUsersTab() {
  const { user: currentUser } = useApp();
  const isSuperAdmin = currentUser?.role === 'superadmin';
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | 'user' | 'staff' | 'superadmin'>('all');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'json' | null>(null);
  const [runningDiagnostics, setRunningDiagnostics] = useState(false);
  const [diagnostics, setDiagnostics] = useState<UserDiagnosticsReport | null>(null);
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

  const [detailData, setDetailData] = useState<UserDetailPayload | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailTab, setDetailTab] = useState<'profile' | 'wallet' | 'orders' | 'payments' | 'keys'>('profile');

  async function load() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (roleFilter !== 'all') params.set('role', roleFilter);
      const res = await apiFetch<{ users: SafeUser[] }>(`/api/admin/users?${params.toString()}`);
      setUsers(res.users);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load users.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [statusFilter, roleFilter]);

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
      setMsg({ ok: true, text: 'User created and persisted permanently.' });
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
      const updatedId = balDelta.userId;
      setBalDelta({ userId: 0, amount: '', type: 'credit', note: '' });
      setMsg({ ok: true, text: 'Balance adjusted and wallet ledger updated.' });
      await load();
      if (detailData && detailData.user.id === updatedId) {
        await openUserDetails(updatedId);
      }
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
          first_name: editing.first_name,
          last_name: editing.last_name,
          email: editing.email,
          phone: editing.phone,
          currency_code: editing.currency_code,
          role: editing.role,
          status: editing.status,
          permissions: editing.permissions,
          ...(editPassword ? { new_password: editPassword } : {}),
        }),
      });
      const editedId = editing.id;
      const statusMsg =
        editing.status === 'suspended'
          ? 'User suspended and active sessions signed out.'
          : editPassword
            ? 'User updated and other active sessions signed out.'
            : 'User profile updated permanently.';
      setEditing(null);
      setEditPassword('');
      setMsg({ ok: true, text: statusMsg });
      await load();
      if (detailData && detailData.user.id === editedId) {
        await openUserDetails(editedId);
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update user.' });
    }
  }

  async function toggleUserStatus(u: SafeUser) {
    setMsg(null);
    const nextStatus = u.status === 'active' ? 'suspended' : 'active';
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      setMsg({
        ok: true,
        text:
          nextStatus === 'suspended'
            ? `User #${u.id} (${u.username}) suspended and signed out.`
            : `User #${u.id} (${u.username}) reactivated.`,
      });
      await load();
      if (detailData && detailData.user.id === u.id) {
        await openUserDetails(u.id);
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to change status.' });
    }
  }

  async function openUserDetails(userId: number, initialTab: typeof detailTab = 'profile') {
    setLoadingDetails(true);
    setDetailTab(initialTab);
    try {
      const res = await apiFetch<UserDetailPayload>(`/api/admin/users/${userId}/details`);
      setDetailData(res);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load customer profile.' });
    } finally {
      setLoadingDetails(false);
    }
  }

  async function runIntegrityDiagnostics() {
    setRunningDiagnostics(true);
    setMsg(null);
    try {
      const res = await apiFetch<UserDiagnosticsReport>('/api/admin/users/diagnostics');
      setDiagnostics(res);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to run account diagnostics.' });
    } finally {
      setRunningDiagnostics(false);
    }
  }

  async function handleExportUsers(format: 'csv' | 'json') {
    setExporting(format);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/users/export?format=${format}`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || 'Export failed.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `starprosmm-users-export.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMsg({ ok: true, text: `Exported users as ${format.toUpperCase()} (credentials & hashes excluded).` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to export user data.' });
    } finally {
      setExporting(null);
    }
  }

  const hasSuperAdmin = users.some((u) => u.role === 'superadmin');

  return (
    <div className="space-y-6">
      {msg && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            msg.ok
              ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        <form onSubmit={createUser} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-sm flex items-center gap-1.5 text-slate-900 dark:text-white">
              <Plus className="h-4 w-4" /> {isSuperAdmin ? 'Create Customer / Staff' : 'Create Customer'}
            </div>
            {hasSuperAdmin && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                <Lock className="h-3 w-3" /> 1/1 Admin Slot Locked
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input required placeholder="Username" value={newForm.username} onChange={(e) => setNewForm({ ...newForm, username: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
            <input required type="email" placeholder="Email" value={newForm.email} onChange={(e) => setNewForm({ ...newForm, email: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
            <input placeholder="Phone / WhatsApp (optional)" value={newForm.phone} onChange={(e) => setNewForm({ ...newForm, phone: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
            <input required type="password" minLength={8} placeholder="Password (8+ chars)" value={newForm.password} onChange={(e) => setNewForm({ ...newForm, password: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
            <select value={isSuperAdmin ? newForm.role : 'user'} onChange={(e) => setNewForm({ ...newForm, role: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white">
              <option value="user">Customer (User)</option>
              {isSuperAdmin && <option value="staff">Staff</option>}
              {isSuperAdmin && !hasSuperAdmin && <option value="superadmin">Superadmin</option>}
            </select>
            <input type="number" step="0.01" min="0" placeholder="Initial Balance ($)" value={newForm.balance} onChange={(e) => setNewForm({ ...newForm, balance: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">Add Account</button>
        </form>

        <form onSubmit={adjustBalance} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
          <div className="font-semibold text-sm text-slate-900 dark:text-white">Adjust User Balance</div>
          <div className="grid grid-cols-2 gap-2">
            <select required value={balDelta.userId} onChange={(e) => setBalDelta({ ...balDelta, userId: Number(e.target.value) })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white">
              <option value={0}>Select user...</option>
              {users.map((u) => <option key={u.id} value={u.id}>#{u.id} {u.username} (${u.balance.toFixed(2)})</option>)}
            </select>
            <select value={balDelta.type} onChange={(e) => setBalDelta({ ...balDelta, type: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white">
              <option value="credit">Credit (+)</option>
              <option value="debit">Debit (-)</option>
            </select>
            <input required type="number" step="0.01" min="0.01" placeholder="Amount USD" value={balDelta.amount} onChange={(e) => setBalDelta({ ...balDelta, amount: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
            <input placeholder="Note" value={balDelta.note} onChange={(e) => setBalDelta({ ...balDelta, note: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <button type="submit" className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 font-semibold text-emerald-700 dark:text-emerald-300">Apply Adjustment</button>
        </form>
      </div>

      {editing && (
        <form onSubmit={saveRoleEdit} className="rounded-2xl border border-indigo-500/40 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold text-sm text-slate-900 dark:text-white">
              Edit Permanent Account #{editing.id}: {editing.username}
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Joined {editing.created_at?.slice(0, 10)}
            </span>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">First Name</label>
              <input
                value={editing.first_name || ''}
                onChange={(e) => setEditing({ ...editing, first_name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Last Name</label>
              <input
                value={editing.last_name || ''}
                onChange={(e) => setEditing({ ...editing, last_name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Email Address</label>
              <input
                type="email"
                required
                value={editing.email}
                onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Phone / WhatsApp</label>
              <input
                value={editing.phone || ''}
                onChange={(e) => setEditing({ ...editing, phone: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Preferred Currency</label>
              <input
                maxLength={6}
                value={editing.currency_code || 'INR'}
                onChange={(e) => setEditing({ ...editing, currency_code: e.target.value.toUpperCase() })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Role</label>
              <select
                value={editing.role}
                disabled={!isSuperAdmin}
                onChange={(e) => setEditing({ ...editing, role: e.target.value as SafeUser['role'] })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white disabled:opacity-60"
              >
                <option value="user">user</option>
                {isSuperAdmin && <option value="staff">staff</option>}
                {isSuperAdmin && (editing.role === 'superadmin' || !hasSuperAdmin) && (
                  <option value="superadmin">superadmin</option>
                )}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Status</label>
              <select value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value as SafeUser['status'] })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white">
                <option value="active">active</option>
                <option value="suspended">suspended</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Reset Password (optional)</label>
              <input
                type="password"
                minLength={8}
                placeholder="New password (8+ chars)"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>
          </div>
          {isSuperAdmin && editing.role === 'staff' && (
            <div className="flex flex-wrap gap-3 pt-1">
              {ADMIN_PERMISSIONS.map((perm) => (
                <label key={perm} className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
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
            <button type="submit" className="rounded-xl brand-btn px-4 py-1.5 font-semibold text-white">Save Changes</button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setEditPassword('');
              }}
              className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-1.5 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void load();
                }
              }}
              placeholder="Search #ID, username, email, phone, name..."
              className="w-64 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'suspended')}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'all' | 'user' | 'staff' | 'superadmin')}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="all">All Roles</option>
            <option value="user">Customers</option>
            <option value="staff">Staff</option>
            <option value="superadmin">Super Admin</option>
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Search</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningDiagnostics}
            onClick={() => void runIntegrityDiagnostics()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{runningDiagnostics ? 'Checking...' : 'Integrity Check'}</span>
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExportUsers('csv')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exporting === 'csv' ? 'Exporting...' : 'Export CSV'}</span>
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExportUsers('json')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exporting === 'json' ? 'Exporting...' : 'Export JSON'}</span>
          </button>
        </div>
      </div>

      {diagnostics && (
        <div
          className={`rounded-2xl border p-4 text-xs space-y-2 ${
            diagnostics.summary.healthy
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold flex items-center gap-1.5">
              {diagnostics.summary.healthy ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              )}
              <span>
                Account Integrity Audit: {diagnostics.summary.total_users} total ({diagnostics.summary.active_users} active, {diagnostics.summary.suspended_users} suspended)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDiagnostics(null)}
              className="text-slate-500 hover:text-slate-800 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {diagnostics.summary.healthy ? (
            <div>No duplicate emails, duplicate usernames, duplicate phone numbers, or incomplete user records found.</div>
          ) : (
            <div className="space-y-1">
              {diagnostics.duplicate_emails.length > 0 && (
                <div>Duplicate emails: {diagnostics.duplicate_emails.map((d) => `${d.email} (${d.count})`).join(', ')}</div>
              )}
              {diagnostics.duplicate_usernames.length > 0 && (
                <div>Duplicate usernames: {diagnostics.duplicate_usernames.map((d) => `${d.username} (${d.count})`).join(', ')}</div>
              )}
              {diagnostics.duplicate_phones.length > 0 && (
                <div>
                  Duplicate phone numbers:{' '}
                  {diagnostics.duplicate_phones
                    .map((d) => `${d.normalized_phone} [${d.accounts.map((a) => `#${a.id} ${a.username}`).join(', ')}]`)
                    .join(' | ')}
                </div>
              )}
              {diagnostics.incomplete_users.length > 0 && (
                <div>
                  Incomplete accounts: {diagnostics.incomplete_users.map((u) => `#${u.id} ${u.username}`).join(', ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
            <tr>
              <th className="p-3">User ID</th>
              <th className="p-3">Customer Details</th>
              <th className="p-3">Registered / Last Login</th>
              <th className="p-3">Wallet & Financials</th>
              <th className="p-3">Orders</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {users.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-slate-500 dark:text-slate-400">
                  No matching user accounts found.
                </td>
              </tr>
            )}
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                <td className="p-3 font-mono font-semibold text-slate-700 dark:text-slate-200">
                  <div>#{u.id}</div>
                  <div className="text-[10px] uppercase text-slate-400 mt-0.5">{u.role}</div>
                </td>
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">{u.username}</span>
                    <span className="rounded border border-slate-200 dark:border-slate-700 px-1.5 py-0.5 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                      {u.currency_code || 'INR'}
                    </span>
                    {u.supabase_uid && (
                      <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                        Supabase
                      </span>
                    )}
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">{u.email}</div>
                  {(u.first_name || u.last_name || u.phone) && (
                    <div className="text-[11px] text-slate-500">
                      {[`${u.first_name || ''} ${u.last_name || ''}`.trim(), u.phone].filter(Boolean).join(' • ')}
                    </div>
                  )}
                </td>
                <td className="p-3 tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                  <div>Joined: {u.created_at?.slice(0, 10) || '—'}</div>
                  <div>Login: {u.last_login_at ? u.last_login_at.slice(0, 16).replace('T', ' ') : 'Never'}</div>
                </td>
                <td className="p-3 tabular-nums">
                  <div className="text-emerald-600 dark:text-emerald-300 font-semibold">
                    Bal: ${u.balance.toFixed(2)}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    Dep: ${(u.total_deposited ?? 0).toFixed(2)} · Spent: ${u.spent.toFixed(2)}
                  </div>
                </td>
                <td className="p-3 tabular-nums font-medium text-slate-700 dark:text-slate-300">
                  {u.orders_count ?? 0}
                </td>
                <td className="p-3"><StatusBadge status={u.status} /></td>
                <td className="p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void openUserDetails(u.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[11px] font-medium text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20"
                    >
                      <Eye className="h-3 w-3" />
                      <span>Profile</span>
                    </button>
                    {isSuperAdmin || u.role === 'user' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(u);
                            setEditPassword('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-3 w-3" />
                          <span>Edit</span>
                        </button>
                        {u.role !== 'superadmin' && (
                          <button
                            type="button"
                            onClick={() => void toggleUserStatus(u)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] ${
                              u.status === 'active'
                                ? 'border-amber-500/30 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10'
                                : 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10'
                            }`}
                          >
                            {u.status === 'active' ? (
                              <>
                                <UserX className="h-3 w-3" />
                                <span>Suspend</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3 w-3" />
                                <span>Activate</span>
                              </>
                            )}
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-500">Superadmin only</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(detailData || loadingDetails) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl flex flex-col">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {detailData
                    ? `Customer #${detailData.user.id} — ${detailData.user.username}`
                    : 'Loading Customer Profile...'}
                </h3>
                {detailData && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {detailData.user.email} • Joined {detailData.user.created_at?.slice(0, 10)} • Status: {detailData.user.status}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailData(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-900 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {loadingDetails && !detailData ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading customer records...</div>
            ) : detailData ? (
              <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-slate-500">Wallet Balance</div>
                    <div className="text-base font-bold text-emerald-600 dark:text-emerald-300 tabular-nums mt-0.5">
                      ${detailData.user.balance.toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-slate-500">Total Deposited</div>
                    <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      ${detailData.summary.total_deposited.toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-slate-500">Total Spent</div>
                    <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      ${detailData.summary.total_spent.toFixed(2)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-slate-500">Total Orders</div>
                    <div className="text-base font-bold text-indigo-600 dark:text-cyan-300 tabular-nums mt-0.5">
                      {detailData.summary.orders_count}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
                  {[
                    { id: 'profile', label: 'Account Details', icon: ShieldCheck },
                    { id: 'wallet', label: `Wallet Ledger (${detailData.walletTransactions.length})`, icon: Wallet },
                    { id: 'orders', label: `Orders (${detailData.orders.length})`, icon: ShoppingBag },
                    { id: 'payments', label: `Deposits (${detailData.payments.length})`, icon: CreditCard },
                    { id: 'keys', label: `API Keys (${detailData.apiKeys.length})`, icon: Key },
                  ].map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDetailTab(t.id as typeof detailTab)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium ${
                          detailTab === t.id
                            ? 'brand-btn text-white'
                            : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>

                {detailTab === 'profile' && (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                      <div className="font-semibold text-slate-900 dark:text-white">Identity & Contact</div>
                      <div>Permanent User ID: <span className="font-mono font-semibold">#{detailData.user.id}</span></div>
                      <div>Username: <span className="font-semibold">{detailData.user.username}</span></div>
                      <div>Email: {detailData.user.email}</div>
                      <div>Name: {`${detailData.user.first_name || ''} ${detailData.user.last_name || ''}`.trim() || '—'}</div>
                      <div>Phone: {detailData.user.phone || '—'}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                      <div className="font-semibold text-slate-900 dark:text-white">Preferences & Security</div>
                      <div>Preferred Currency: <span className="font-mono">{detailData.user.currency_code}</span></div>
                      <div>Referral Code: <span className="font-mono">{detailData.user.referral_code}</span></div>
                      <div>Role: <span className="uppercase font-mono">{detailData.user.role}</span></div>
                      <div>Last Login: {detailData.user.last_login_at || 'Never'}</div>
                      <div>Last Updated: {detailData.user.updated_at || detailData.user.created_at}</div>
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap gap-2 pt-1">
                      {(isSuperAdmin || detailData.user.role === 'user') && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(detailData.user);
                            setEditPassword('');
                            setDetailData(null);
                          }}
                          className="rounded-xl brand-btn px-4 py-1.5 font-semibold text-white"
                        >
                          Edit Profile / Reset Password
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setBalDelta({ userId: detailData.user.id, amount: '', type: 'credit', note: '' });
                          setDetailData(null);
                        }}
                        className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-1.5 font-semibold text-emerald-700 dark:text-emerald-300"
                      >
                        Adjust Wallet Balance
                      </button>
                    </div>
                  </div>
                )}

                {detailTab === 'wallet' && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="p-2.5">ID</th>
                          <th className="p-2.5">Type</th>
                          <th className="p-2.5">Amount</th>
                          <th className="p-2.5">Before → After</th>
                          <th className="p-2.5">Note</th>
                          <th className="p-2.5">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {detailData.walletTransactions.length === 0 ? (
                          <tr><td colSpan={6} className="p-4 text-center text-slate-500">No wallet ledger transactions yet.</td></tr>
                        ) : (
                          detailData.walletTransactions.map((tx) => (
                            <tr key={tx.id}>
                              <td className="p-2.5 font-mono">#{tx.id}</td>
                              <td className="p-2.5 uppercase font-mono">{tx.type}</td>
                              <td className={`p-2.5 font-semibold tabular-nums ${Number(tx.amount) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                {Number(tx.amount) >= 0 ? '+' : ''}${Number(tx.amount).toFixed(4)}
                              </td>
                              <td className="p-2.5 tabular-nums">${Number(tx.balance_before).toFixed(2)} → ${Number(tx.balance_after).toFixed(2)}</td>
                              <td className="p-2.5">{tx.note}</td>
                              <td className="p-2.5 tabular-nums text-slate-500">{tx.created_at?.slice(0, 16)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailTab === 'orders' && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="p-2.5">Order ID</th>
                          <th className="p-2.5">Service</th>
                          <th className="p-2.5">Qty</th>
                          <th className="p-2.5">Charge</th>
                          <th className="p-2.5">Status</th>
                          <th className="p-2.5">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {detailData.orders.length === 0 ? (
                          <tr><td colSpan={6} className="p-4 text-center text-slate-500">No orders placed by this customer yet.</td></tr>
                        ) : (
                          detailData.orders.map((ord) => (
                            <tr key={ord.id}>
                              <td className="p-2.5 font-mono">#{ord.id}</td>
                              <td className="p-2.5 max-w-xs truncate">{ord.service_name}</td>
                              <td className="p-2.5 tabular-nums">{ord.quantity}</td>
                              <td className="p-2.5 tabular-nums font-semibold">${Number(ord.charge).toFixed(4)}</td>
                              <td className="p-2.5"><StatusBadge status={ord.status} /></td>
                              <td className="p-2.5 tabular-nums text-slate-500">{ord.created_at?.slice(0, 16)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailTab === 'payments' && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="p-2.5">ID</th>
                          <th className="p-2.5">Method</th>
                          <th className="p-2.5">Amount</th>
                          <th className="p-2.5">Reference</th>
                          <th className="p-2.5">Status</th>
                          <th className="p-2.5">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {detailData.payments.length === 0 ? (
                          <tr><td colSpan={6} className="p-4 text-center text-slate-500">No deposit records yet.</td></tr>
                        ) : (
                          detailData.payments.map((pay) => (
                            <tr key={pay.id}>
                              <td className="p-2.5 font-mono">#{pay.id}</td>
                              <td className="p-2.5">{pay.method_name}</td>
                              <td className="p-2.5 tabular-nums font-semibold">${Number(pay.amount).toFixed(2)} ({pay.currency_code || 'USD'})</td>
                              <td className="p-2.5 font-mono">{pay.transaction_ref || '—'}</td>
                              <td className="p-2.5"><StatusBadge status={pay.status} /></td>
                              <td className="p-2.5 tabular-nums text-slate-500">{pay.created_at?.slice(0, 16)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {detailTab === 'keys' && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="p-2.5">Key ID</th>
                          <th className="p-2.5">Label</th>
                          <th className="p-2.5">Prefix</th>
                          <th className="p-2.5">Status</th>
                          <th className="p-2.5">Last Used</th>
                          <th className="p-2.5">Created</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {detailData.apiKeys.length === 0 ? (
                          <tr><td colSpan={6} className="p-4 text-center text-slate-500">No API keys created.</td></tr>
                        ) : (
                          detailData.apiKeys.map((k) => (
                            <tr key={k.id}>
                              <td className="p-2.5 font-mono">#{k.id}</td>
                              <td className="p-2.5">{k.label}</td>
                              <td className="p-2.5 font-mono">{k.key_prefix}***</td>
                              <td className="p-2.5"><StatusBadge status={k.status} /></td>
                              <td className="p-2.5 tabular-nums text-slate-500">{k.last_used_at || 'Never'}</td>
                              <td className="p-2.5 tabular-nums text-slate-500">{k.created_at?.slice(0, 16)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

interface SameNameGroup {
  normalized_name: string;
  original_service_name: string;
  count: number;
  services: Array<{
    id: number;
    category_id: number;
    provider_id: number | null;
    provider_service_id: string | null;
    name: string;
    original_service_name: string;
    custom_service_name: string;
    rate_per_1000: number;
    provider_rate: number;
    is_active: number;
    category_name: string;
    provider_name: string | null;
  }>;
}

function escapeRegExpClient(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function AdminServicesTab() {
  const [categories, setCategories] = useState<Array<Record<string, unknown>>>([]);
  const [services, setServices] = useState<Array<Record<string, unknown>>>([]);
  const [sameNameGroups, setSameNameGroups] = useState<SameNameGroup[]>([]);
  const [catName, setCatName] = useState('');
  const [providers, setProviders] = useState<Array<Record<string, unknown>>>([]);
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState<string>('all');
  const [filterProvider, setFilterProvider] = useState<string>('all');
  const [viewSection, setViewSection] = useState<'catalog' | 'same_name'>('catalog');
  const [selectedServiceIds, setSelectedServiceIds] = useState<Set<number>>(new Set());
  const [svcPage, setSvcPage] = useState(1);
  const [svcPageSize, setSvcPageSize] = useState(50);
  const [syncingAll, setSyncingAll] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Individual service name editor modal
  const [nameEditor, setNameEditor] = useState<{
    id: number;
    currentName: string;
    originalName: string;
    customName: string;
    providerName: string;
    providerServiceId: string;
  } | null>(null);
  const [savingName, setSavingName] = useState(false);

  // Bulk rename modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState<'set_common' | 'find_replace' | 'prefix_suffix' | 'restore_original'>('find_replace');
  const [bulkCommonName, setBulkCommonName] = useState('');
  const [bulkFind, setBulkFind] = useState('');
  const [bulkReplace, setBulkReplace] = useState('');
  const [bulkCaseSensitive, setBulkCaseSensitive] = useState(false);
  const [bulkPrefix, setBulkPrefix] = useState('');
  const [bulkSuffix, setBulkSuffix] = useState('');
  const [savingBulk, setSavingBulk] = useState(false);

  const [svcForm, setSvcForm] = useState({
    category_id: 0,
    provider_id: '',
    provider_service_id: '',
    provider_rate: '0',
    margin_type: 'percentage' as 'percentage' | 'fixed',
    markup_pct: '25',
    fixed_margin: '0',
    custom_price_locked: false,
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
  const [editSvc, setEditSvc] = useState<{
    id: number;
    name: string;
    rate_per_1000: string;
    margin_type: 'percentage' | 'fixed';
    markup_pct: string;
    fixed_margin: string;
    custom_price_locked: boolean;
    sync_price: boolean;
  } | null>(null);

  async function load() {
    try {
      const [c, s, p, g] = await Promise.all([
        apiFetch<{ categories: typeof categories }>('/api/admin/categories'),
        apiFetch<{ services: typeof services }>('/api/admin/services'),
        apiFetch<{ providers: typeof providers }>('/api/admin/providers').catch(() => ({ providers: [] })),
        apiFetch<{ groups: SameNameGroup[] }>('/api/admin/services/same-name-groups').catch(() => ({ groups: [] })),
      ]);
      setCategories(c.categories);
      setServices(s.services);
      setProviders(p.providers);
      setSameNameGroups(g.groups);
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
      invalidateCatalogCache();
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
          markup_pct: Number(svcForm.markup_pct || 0),
          fixed_margin: Number(svcForm.fixed_margin || 0),
          rate_per_1000: Number(svcForm.rate_per_1000),
          min_qty: Number(svcForm.min_qty),
          max_qty: Number(svcForm.max_qty),
        }),
      });
      setSvcForm((prev) => ({ ...prev, name: '', description: '', provider_service_id: '' }));
      invalidateCatalogCache();
      setFeedback({ ok: true, text: 'Service created.' });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to create service.' });
    }
  }

  async function saveServicePricing(e: React.FormEvent) {
    e.preventDefault();
    if (!editSvc) return;
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/services/${editSvc.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          rate_per_1000: Number(editSvc.rate_per_1000),
          margin_type: editSvc.margin_type,
          markup_pct: Number(editSvc.markup_pct || 0),
          fixed_margin: Number(editSvc.fixed_margin || 0),
          custom_price_locked: editSvc.custom_price_locked,
          sync_price: editSvc.sync_price,
        }),
      });
      invalidateCatalogCache();
      setFeedback({ ok: true, text: `Service #${editSvc.id} pricing updated.` });
      setEditSvc(null);
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to update pricing.' });
    }
  }

  async function saveIndividualName(restoreOriginal: boolean) {
    if (!nameEditor) return;
    setSavingName(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ name: string; original_service_name: string }>(`/api/admin/services/${nameEditor.id}/name`, {
        method: 'PUT',
        body: JSON.stringify({
          custom_service_name: restoreOriginal ? '' : nameEditor.customName,
          restore_original: restoreOriginal,
        }),
      });
      invalidateCatalogCache();
      setFeedback({
        ok: true,
        text: restoreOriginal
          ? `Service #${nameEditor.id} restored to original name "${res.original_service_name}".`
          : `Service #${nameEditor.id} renamed to "${res.name}" (provider ID preserved).`,
      });
      setNameEditor(null);
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to save service name.' });
    } finally {
      setSavingName(false);
    }
  }

  async function applyBulkRename(e: React.FormEvent) {
    e.preventDefault();
    if (selectedServiceIds.size === 0) return;
    setSavingBulk(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ updated_count: number }>('/api/admin/services/bulk-rename', {
        method: 'POST',
        body: JSON.stringify({
          service_ids: Array.from(selectedServiceIds),
          mode: bulkMode,
          common_name: bulkCommonName,
          find_text: bulkFind,
          replace_text: bulkReplace,
          case_sensitive: bulkCaseSensitive,
          prefix: bulkPrefix,
          suffix: bulkSuffix,
        }),
      });
      invalidateCatalogCache();
      setFeedback({
        ok: true,
        text: `Bulk rename applied to ${res.updated_count} service(s). Original provider names and provider service IDs were preserved.`,
      });
      setBulkOpen(false);
      setSelectedServiceIds(new Set());
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to apply bulk rename.' });
    } finally {
      setSavingBulk(false);
    }
  }

  async function togglePriceLock(id: number, locked: boolean) {
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/services/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ custom_price_locked: !locked }),
      });
      invalidateCatalogCache();
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to toggle price lock.' });
    }
  }

  async function toggleService(id: number, active: boolean) {
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/services/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !active }),
      });
      invalidateCatalogCache();
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to update service.' });
    }
  }

  async function deleteService(id: number) {
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/services/${id}`, { method: 'DELETE' });
      invalidateCatalogCache();
      setFeedback({ ok: true, text: `Service #${id} deleted.` });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to delete service.' });
    }
  }

  async function refreshFromPermittedProviders() {
    setSyncingAll(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        synced_providers: number;
        services_updated: number;
        services_imported: number;
        services_disabled: number;
        errors: string[];
      }>('/api/admin/providers/sync-all', { method: 'POST' });
      invalidateCatalogCache();
      setFeedback({
        ok: res.errors.length === 0,
        text: `Synced ${res.synced_providers} permitted provider(s): ${res.services_updated} updated, ${res.services_imported} new imported, ${res.services_disabled} missing disabled.${
          res.errors.length > 0 ? ` Warnings: ${res.errors.slice(0, 2).join('; ')}` : ''
        }`,
      });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to sync providers.' });
    } finally {
      setSyncingAll(false);
    }
  }

  const filteredServices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter((s) => {
      if (filterCat !== 'all' && String(s.category_id) !== filterCat) return false;
      if (filterProvider === 'manual' && s.provider_id) return false;
      if (filterProvider !== 'all' && filterProvider !== 'manual' && String(s.provider_id || '') !== filterProvider) {
        return false;
      }
      if (!q) return true;
      return (
        String(s.name).toLowerCase().includes(q) ||
        String(s.original_service_name || '').toLowerCase().includes(q) ||
        String(s.custom_service_name || '').toLowerCase().includes(q) ||
        String(s.category_name).toLowerCase().includes(q) ||
        String(s.provider_name || '').toLowerCase().includes(q) ||
        String(s.provider_service_id || '').toLowerCase().includes(q) ||
        String(s.id) === q
      );
    });
  }, [services, search, filterCat, filterProvider]);

  useEffect(() => {
    setSvcPage(1);
  }, [search, filterCat, filterProvider, svcPageSize]);

  const totalSvcPages = Math.max(1, Math.ceil(filteredServices.length / svcPageSize));
  const pagedServices = useMemo(
    () => filteredServices.slice((svcPage - 1) * svcPageSize, svcPage * svcPageSize),
    [filteredServices, svcPage, svcPageSize]
  );

  function toggleRowSelection(id: number) {
    setSelectedServiceIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectVisible() {
    const visibleIds = pagedServices.map((s) => Number(s.id));
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedServiceIds.has(id));
    setSelectedServiceIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const id of visibleIds) next.delete(id);
      } else {
        for (const id of visibleIds) next.add(id);
      }
      return next;
    });
  }

  function selectAllFilteredMatches() {
    const ids = filteredServices.slice(0, 2000).map((s) => Number(s.id));
    setSelectedServiceIds(new Set(ids));
  }

  function selectAllInCategory(categoryId: string) {
    if (!categoryId || categoryId === 'all') return;
    const ids = services.filter((s) => String(s.category_id) === categoryId).slice(0, 2000).map((s) => Number(s.id));
    setSelectedServiceIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }

  function selectAllFromProvider(providerId: string) {
    if (!providerId || providerId === 'all') return;
    const ids = services
      .filter((s) => (providerId === 'manual' ? !s.provider_id : String(s.provider_id || '') === providerId))
      .slice(0, 2000)
      .map((s) => Number(s.id));
    setSelectedServiceIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }

  const bulkPreviewRows = useMemo(() => {
    const selected = services.filter((s) => selectedServiceIds.has(Number(s.id)));
    const findRegex =
      bulkMode === 'find_replace' && bulkFind
        ? new RegExp(escapeRegExpClient(bulkFind), bulkCaseSensitive ? 'g' : 'gi')
        : null;
    return selected.map((s) => {
      const id = Number(s.id);
      const current = String(s.name);
      const original = String(s.original_service_name || s.name);
      let next = current;
      if (bulkMode === 'set_common') {
        next = bulkCommonName.trim();
      } else if (bulkMode === 'find_replace' && findRegex) {
        next = current.replace(findRegex, bulkReplace).replace(/\s+/g, ' ').trim();
      } else if (bulkMode === 'prefix_suffix') {
        next = `${bulkPrefix}${current}${bulkSuffix}`.trim();
      } else if (bulkMode === 'restore_original') {
        next = original;
      }
      return {
        id,
        original,
        current,
        next,
        providerName: String(s.provider_name || 'Manual'),
        providerServiceId: String(s.provider_service_id || '-'),
        valid: next.length >= 2 && next.length <= 200,
      };
    });
  }, [services, selectedServiceIds, bulkMode, bulkCommonName, bulkFind, bulkReplace, bulkCaseSensitive, bulkPrefix, bulkSuffix]);

  const allVisibleSelected =
    pagedServices.length > 0 && pagedServices.every((s) => selectedServiceIds.has(Number(s.id)));

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            feedback.ok
              ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}
      <div className="grid lg:grid-cols-12 gap-4">
        <form onSubmit={addCategory} className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
          <div className="font-semibold text-sm text-slate-900 dark:text-white">Add Category</div>
          <input required placeholder="Category name" value={catName} onChange={(e) => setCatName(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white whitespace-nowrap shrink-0">Create Category</button>
          <div className="pt-2 space-y-1 max-h-44 overflow-y-auto text-slate-700 dark:text-slate-300">
            {categories.map((c) => (
              <div key={String(c.id)} className="flex justify-between items-center border-t border-slate-200 dark:border-slate-800 pt-1.5">
                <span>#{String(c.id)} {String(c.name)}</span>
              </div>
            ))}
          </div>
        </form>

        <form onSubmit={addService} className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
          <div className="font-semibold text-sm text-slate-900 dark:text-white">Add Service</div>
          <div className="grid sm:grid-cols-3 gap-2">
            <select value={svcForm.category_id} onChange={(e) => setSvcForm({ ...svcForm, category_id: Number(e.target.value) })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white">
              {categories.map((c) => <option key={String(c.id)} value={Number(c.id)}>{String(c.name)}</option>)}
            </select>
            <input required placeholder="Service name" value={svcForm.name} onChange={(e) => setSvcForm({ ...svcForm, name: e.target.value })} className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
            <select value={svcForm.package_type} onChange={(e) => setSvcForm({ ...svcForm, package_type: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white">
              <option value="default">Default</option>
              <option value="package">Package</option>
              <option value="custom_comments">Custom Comments</option>
              <option value="subscriptions">Subscriptions</option>
            </select>
            <input required type="number" step="0.01" placeholder="Rate / 1k" value={svcForm.rate_per_1000} onChange={(e) => setSvcForm({ ...svcForm, rate_per_1000: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
            <div className="grid grid-cols-2 gap-1.5">
              <input required type="number" placeholder="Min" value={svcForm.min_qty} onChange={(e) => setSvcForm({ ...svcForm, min_qty: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-2 text-slate-900 dark:text-white" />
              <input required type="number" placeholder="Max" value={svcForm.max_qty} onChange={(e) => setSvcForm({ ...svcForm, max_qty: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-2 text-slate-900 dark:text-white" />
            </div>
            <select
              value={svcForm.provider_id}
              onChange={(e) => setSvcForm({ ...svcForm, provider_id: e.target.value })}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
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
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            />
            <input
              type="number"
              step="0.0001"
              placeholder="Provider Cost / 1k"
              value={svcForm.provider_rate}
              onChange={(e) => setSvcForm({ ...svcForm, provider_rate: e.target.value })}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            />
          </div>
          <input placeholder="Description" value={svcForm.description} onChange={(e) => setSvcForm({ ...svcForm, description: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <div className="flex flex-wrap items-center gap-3 text-slate-700 dark:text-slate-300">
            <select
              value={svcForm.margin_type}
              onChange={(e) => setSvcForm({ ...svcForm, margin_type: e.target.value as 'percentage' | 'fixed' })}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
            >
              <option value="percentage">Markup %</option>
              <option value="fixed">Fixed Margin ($)</option>
            </select>
            {svcForm.margin_type === 'fixed' ? (
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder="Fixed +$"
                value={svcForm.fixed_margin}
                onChange={(e) => setSvcForm({ ...svcForm, fixed_margin: e.target.value })}
                className="w-28 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            ) : (
              <input
                type="number"
                step="1"
                min="0"
                placeholder="Markup %"
                value={svcForm.markup_pct}
                onChange={(e) => setSvcForm({ ...svcForm, markup_pct: e.target.value })}
                className="w-28 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            )}
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={svcForm.custom_price_locked}
                onChange={(e) => setSvcForm({ ...svcForm, custom_price_locked: e.target.checked })}
              />
              Lock Custom Price
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={svcForm.dripfeed_enabled} onChange={(e) => setSvcForm({ ...svcForm, dripfeed_enabled: e.target.checked })} /> Drip-feed</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={svcForm.refill_enabled} onChange={(e) => setSvcForm({ ...svcForm, refill_enabled: e.target.checked })} /> Refill</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={svcForm.cancel_enabled} onChange={(e) => setSvcForm({ ...svcForm, cancel_enabled: e.target.checked })} /> Cancel</label>
          </div>
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white whitespace-nowrap shrink-0">Create Service</button>
        </form>
      </div>

      {editSvc && (
        <form onSubmit={saveServicePricing} className="rounded-2xl border border-indigo-500/40 bg-white dark:bg-slate-900/90 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sm text-slate-900 dark:text-white">Edit Pricing — #{editSvc.id} {editSvc.name}</span>
            <button type="button" onClick={() => setEditSvc(null)} className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid sm:grid-cols-4 gap-2">
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Selling Rate / 1K ($)</label>
              <input
                type="number"
                step="0.0001"
                min="0"
                required
                value={editSvc.rate_per_1000}
                onChange={(e) => setEditSvc({ ...editSvc, rate_per_1000: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Margin Mode</label>
              <select
                value={editSvc.margin_type}
                onChange={(e) => setEditSvc({ ...editSvc, margin_type: e.target.value as 'percentage' | 'fixed' })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
              >
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed (+$)</option>
              </select>
            </div>
            {editSvc.margin_type === 'fixed' ? (
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1">Fixed Margin ($)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editSvc.fixed_margin}
                  onChange={(e) => setEditSvc({ ...editSvc, fixed_margin: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-white"
                />
              </div>
            ) : (
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1">Markup %</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={editSvc.markup_pct}
                  onChange={(e) => setEditSvc({ ...editSvc, markup_pct: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-slate-900 dark:text-white"
                />
              </div>
            )}
            <div className="flex flex-col justify-end gap-1.5">
              <label className="inline-flex items-center gap-1.5 text-slate-800 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={editSvc.custom_price_locked}
                  onChange={(e) => setEditSvc({ ...editSvc, custom_price_locked: e.target.checked })}
                />
                Lock Custom Selling Price
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={editSvc.sync_price}
                  onChange={(e) => setEditSvc({ ...editSvc, sync_price: e.target.checked })}
                />
                Sync Price When Unlocked
              </label>
            </div>
          </div>
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white">
            Save Pricing Settings
          </button>
        </form>
      )}

      {/* Individual Service Name Editor Modal */}
      {nameEditor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  Edit Customer-Facing Service Name (#{nameEditor.id})
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Routing IDs remain untouched: {nameEditor.providerName} • Provider Service #{nameEditor.providerServiceId}
                </p>
              </div>
              <button type="button" onClick={() => setNameEditor(null)} className="text-slate-500 hover:text-slate-900 dark:hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Original Provider Service Name (Read-only)</div>
              <div className="font-mono text-slate-900 dark:text-slate-100">{nameEditor.originalName}</div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Customer-Facing Service Name
              </label>
              <input
                value={nameEditor.customName}
                onChange={(e) => setNameEditor({ ...nameEditor, customName: e.target.value })}
                placeholder="Enter customer display name..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>

            <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 space-y-1">
              <div className="text-[11px] font-medium text-cyan-700 dark:text-cyan-300">Live Customer Preview (New Order)</div>
              <div className="font-semibold text-slate-900 dark:text-white">
                #{nameEditor.id} — {nameEditor.customName.trim() || nameEditor.originalName}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={savingName}
                onClick={() => void saveIndividualName(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Restore Original Name
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNameEditor(null)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingName || nameEditor.customName.trim().length < 2}
                  onClick={() => void saveIndividualName(false)}
                  className="rounded-xl brand-btn px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {savingName ? 'Saving...' : 'Save Name'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Rename Drawer / Modal */}
      {bulkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <form onSubmit={applyBulkRename} className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  Bulk Edit Service Names ({bulkPreviewRows.length} selected)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Original provider names & provider service IDs are preserved safely inside a single transaction.
                </p>
              </div>
              <button type="button" onClick={() => setBulkOpen(false)} className="text-slate-500 hover:text-slate-900 dark:hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'find_replace', label: 'Find & Replace' },
                  { id: 'prefix_suffix', label: 'Add Prefix / Suffix' },
                  { id: 'set_common', label: 'Apply One Common Name' },
                  { id: 'restore_original', label: 'Restore Original Names' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setBulkMode(m.id)}
                  className={`rounded-lg px-3 py-1.5 font-medium ${
                    bulkMode === m.id
                      ? 'brand-btn text-white'
                      : 'border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {bulkMode === 'find_replace' && (
              <div className="grid sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Find word / phrase</label>
                  <input
                    required
                    value={bulkFind}
                    onChange={(e) => setBulkFind(e.target.value)}
                    placeholder="e.g. [HQ] or Server 1"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Replace with</label>
                  <input
                    value={bulkReplace}
                    onChange={(e) => setBulkReplace(e.target.value)}
                    placeholder="e.g. StarPro VIP (or blank to remove)"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={bulkCaseSensitive}
                      onChange={(e) => setBulkCaseSensitive(e.target.checked)}
                    />
                    Case-sensitive match
                  </label>
                </div>
              </div>
            )}

            {bulkMode === 'prefix_suffix' && (
              <div className="grid sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Prefix (added before name)</label>
                  <input
                    value={bulkPrefix}
                    onChange={(e) => setBulkPrefix(e.target.value)}
                    placeholder="e.g. [Fast] "
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Suffix (added after name)</label>
                  <input
                    value={bulkSuffix}
                    onChange={(e) => setBulkSuffix(e.target.value)}
                    placeholder="e.g.  [Non-Drop]"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            )}

            {bulkMode === 'set_common' && (
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  New Customer-Facing Name (applied to all {bulkPreviewRows.length} selected services)
                </label>
                <input
                  required
                  value={bulkCommonName}
                  onChange={(e) => setBulkCommonName(e.target.value)}
                  placeholder="Enter shared display name..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
            )}

            {bulkMode === 'restore_original' && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300">
                All selected services will revert their customer-facing display name back to their original provider name.
              </div>
            )}

            {/* Live Preview Table */}
            <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="p-2.5">ID</th>
                    <th className="p-2.5">Provider / Remote</th>
                    <th className="p-2.5">Original Name</th>
                    <th className="p-2.5">Current Display Name</th>
                    <th className="p-2.5">New Preview Name</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                  {bulkPreviewRows.map((row) => (
                    <tr key={row.id}>
                      <td className="p-2.5 font-mono text-slate-500">#{row.id}</td>
                      <td className="p-2.5 text-slate-600 dark:text-slate-400">
                        {row.providerName} (#{row.providerServiceId})
                      </td>
                      <td className="p-2.5 text-slate-500 dark:text-slate-400 max-w-[180px] truncate" title={row.original}>
                        {row.original}
                      </td>
                      <td className="p-2.5 text-slate-700 dark:text-slate-300 max-w-[180px] truncate" title={row.current}>
                        {row.current}
                      </td>
                      <td className={`p-2.5 font-semibold max-w-[220px] truncate ${row.valid ? 'text-cyan-700 dark:text-cyan-300' : 'text-rose-600 dark:text-rose-400'}`} title={row.next}>
                        {row.next || '(invalid: too short)'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBulk || bulkPreviewRows.some((r) => !r.valid)}
                className="rounded-xl brand-btn px-4 py-2 font-semibold text-white disabled:opacity-50"
              >
                {savingBulk ? 'Applying Changes...' : `Confirm & Save ${bulkPreviewRows.length} Change(s)`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* View Switcher & Filters */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setViewSection('catalog')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
                viewSection === 'catalog'
                  ? 'brand-btn text-white'
                  : 'border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Tag className="h-3.5 w-3.5" /> Catalog & Bulk Name Editor ({services.length})
            </button>
            <button
              type="button"
              onClick={() => setViewSection('same_name')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
                viewSection === 'same_name'
                  ? 'brand-btn text-white'
                  : 'border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" /> Same-Name Services ({sameNameGroups.length} groups)
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedServiceIds.size > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setBulkOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl brand-btn px-3.5 py-2 font-semibold text-white whitespace-nowrap shrink-0"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Bulk Edit Names ({selectedServiceIds.size})
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedServiceIds(new Set())}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Clear Selection
                </button>
              </>
            )}
            <button
              type="button"
              disabled={syncingAll}
              onClick={() => void refreshFromPermittedProviders()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
              {syncingAll ? 'Syncing Providers...' : 'Refresh Synced Services'}
            </button>
          </div>
        </div>

        {viewSection === 'catalog' && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, original/custom name, provider..."
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-2 w-64 text-slate-900 dark:text-white"
              />
            </div>
            <select
              value={filterCat}
              onChange={(e) => setFilterCat(e.target.value)}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="all">All Categories ({categories.length})</option>
              {categories.map((c) => (
                <option key={String(c.id)} value={String(c.id)}>
                  {String(c.name)}
                </option>
              ))}
            </select>
            {filterCat !== 'all' && (
              <button
                type="button"
                onClick={() => selectAllInCategory(filterCat)}
                className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-2 text-[11px] font-medium text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20"
              >
                Select All in Category
              </button>
            )}
            <select
              value={filterProvider}
              onChange={(e) => setFilterProvider(e.target.value)}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="all">All Providers ({providers.length})</option>
              <option value="manual">Manual / No Provider</option>
              {providers.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.name)}
                </option>
              ))}
            </select>
            {filterProvider !== 'all' && (
              <button
                type="button"
                onClick={() => selectAllFromProvider(filterProvider)}
                className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-2 text-[11px] font-medium text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20"
              >
                Select All from Provider
              </button>
            )}
            {filteredServices.length > 0 && (
              <button
                type="button"
                onClick={selectAllFilteredMatches}
                className="rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Select All Filtered ({Math.min(filteredServices.length, 2000).toLocaleString()})
              </button>
            )}
            <select
              value={svcPageSize}
              onChange={(e) => setSvcPageSize(Number(e.target.value))}
              aria-label="Rows per page"
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-slate-900 dark:text-white ml-auto"
            >
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
              <option value={200}>200 / page</option>
            </select>
          </div>
        )}
      </div>

      {viewSection === 'same_name' ? (
        <div className="space-y-4">
          {sameNameGroups.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No duplicate original provider service names currently exist across your catalog.
            </div>
          ) : (
            sameNameGroups.map((group) => {
              const allGroupSelected = group.services.every((s) => selectedServiceIds.has(s.id));
              return (
                <div
                  key={group.normalized_name}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm text-slate-900 dark:text-white">
                        Original Provider Name: "{group.original_service_name}"
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {group.count} separate services share this original name — never merged or deleted.
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedServiceIds((prev) => {
                            const next = new Set(prev);
                            if (allGroupSelected) {
                              for (const s of group.services) next.delete(s.id);
                            } else {
                              for (const s of group.services) next.add(s.id);
                            }
                            return next;
                          });
                        }}
                        className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {allGroupSelected ? 'Deselect Group' : 'Select All Matching'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedServiceIds(new Set(group.services.map((s) => s.id)));
                          setBulkMode('set_common');
                          setBulkCommonName(group.original_service_name);
                          setBulkOpen(true);
                        }}
                        className="rounded-xl brand-btn px-3 py-1.5 font-semibold text-white"
                      >
                        Apply Common Name to Group
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                        <tr>
                          <th className="p-2.5 w-8"></th>
                          <th className="p-2.5">Internal ID</th>
                          <th className="p-2.5">Provider / Remote ID</th>
                          <th className="p-2.5">Category</th>
                          <th className="p-2.5 text-right">Rate / 1K</th>
                          <th className="p-2.5">Customer-Facing Name</th>
                          <th className="p-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {group.services.map((s) => {
                          const checked = selectedServiceIds.has(s.id);
                          return (
                            <tr key={s.id} className={checked ? 'bg-indigo-500/10' : ''}>
                              <td className="p-2.5">
                                <button type="button" onClick={() => toggleRowSelection(s.id)} className="text-cyan-600 dark:text-cyan-400">
                                  {checked ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4 text-slate-400" />}
                                </button>
                              </td>
                              <td className="p-2.5 font-mono text-slate-600 dark:text-slate-300">#{s.id}</td>
                              <td className="p-2.5">
                                <span className="font-medium text-cyan-700 dark:text-cyan-300">{s.provider_name || 'Manual'}</span>
                                <span className="ml-1.5 font-mono text-[11px] text-slate-500">#{s.provider_service_id || '-'}</span>
                              </td>
                              <td className="p-2.5 text-slate-700 dark:text-slate-300">{s.category_name}</td>
                              <td className="p-2.5 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">
                                ${Number(s.rate_per_1000).toFixed(4)}
                              </td>
                              <td className="p-2.5 font-semibold text-slate-900 dark:text-slate-100">{s.name}</td>
                              <td className="p-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setNameEditor({
                                      id: s.id,
                                      currentName: s.name,
                                      originalName: s.original_service_name || s.name,
                                      customName: s.custom_service_name || s.name,
                                      providerName: s.provider_name || 'Manual',
                                      providerServiceId: s.provider_service_id || '-',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Edit3 className="h-3 w-3 text-cyan-600 dark:text-cyan-400" /> Edit Separately
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
              <tr>
                <th className="p-3 w-8">
                  <button
                    type="button"
                    onClick={toggleSelectVisible}
                    title={allVisibleSelected ? 'Deselect visible' : 'Select all visible'}
                    className="text-cyan-600 dark:text-cyan-400"
                  >
                    {allVisibleSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4 text-slate-400" />}
                  </button>
                </th>
                <th className="p-3">ID</th>
                <th className="p-3">Service (Display & Original)</th>
                <th className="p-3">Source Provider</th>
                <th className="p-3 text-right">Cost / 1K</th>
                <th className="p-3 text-right">Retail / 1K</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
              {pagedServices.map((s) => {
                const sid = Number(s.id);
                const checked = selectedServiceIds.has(sid);
                const origName = String(s.original_service_name || s.name);
                const customName = String(s.custom_service_name || '');
                const isRenamed = Boolean(customName && customName !== origName);
                const providerInactive = Boolean(s.provider_id) && String(s.provider_status || '') !== 'active';
                const mappingUnavailable = Number(s.is_available ?? 1) === 0;
                return (
                  <tr key={sid} className={`hover:bg-slate-50 dark:hover:bg-slate-800/30 ${checked ? 'bg-indigo-500/10' : ''}`}>
                    <td className="p-3">
                      <button type="button" onClick={() => toggleRowSelection(sid)} className="text-cyan-600 dark:text-cyan-400">
                        {checked ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4 text-slate-400" />}
                      </button>
                    </td>
                    <td className="p-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">#{sid}</td>
                    <td className="p-3">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{String(s.name)}</div>
                      {isRenamed && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300 font-mono truncate max-w-[320px]" title={origName}>
                          Original: {origName}
                        </div>
                      )}
                      <div className="text-slate-600 dark:text-slate-400">
                        {String(s.category_name)} • {String(s.package_type)} • Min/Max:{' '}
                        <span className="tabular-nums">{Number(s.min_qty).toLocaleString()}–{Number(s.max_qty).toLocaleString()}</span>
                      </div>
                    </td>
                    <td className="p-3">
                      {s.provider_name ? (
                        <div>
                          <span className="text-cyan-700 dark:text-cyan-300 font-medium">{String(s.provider_name)}</span>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            Remote #{String(s.provider_service_id || '-')} •{' '}
                            {Number(s.custom_price_locked) === 1
                              ? 'Price Locked'
                              : Number(s.sync_price) === 1
                              ? s.margin_type === 'fixed'
                                ? `Fixed +$${Number(s.fixed_margin || 0).toFixed(2)}`
                                : `Auto (+${Number(s.markup_pct || 0)}%)`
                              : 'Manual price'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-500">Manual</span>
                      )}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      ${Number(s.provider_rate || 0).toFixed(4)}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">
                      ${Number(s.rate_per_1000).toFixed(4)}
                    </td>
                    <td className="p-3 space-y-1">
                      <button
                        type="button"
                        onClick={() => void toggleService(sid, Boolean(s.is_active))}
                        className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                          s.is_active ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {s.is_active ? 'Active' : 'Disabled'}
                      </button>
                      {(providerInactive || mappingUnavailable) && (
                        <div className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          {providerInactive ? 'Provider Offline' : 'Unavailable Upstream'}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setNameEditor({
                              id: sid,
                              currentName: String(s.name),
                              originalName: origName,
                              customName: customName || String(s.name),
                              providerName: String(s.provider_name || 'Manual'),
                              providerServiceId: String(s.provider_service_id || '-'),
                            })
                          }
                          title="Edit Service Name"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Tag className="h-3 w-3 text-cyan-600 dark:text-cyan-400" /> Edit Name
                        </button>
                        <button
                          type="button"
                          onClick={() => void togglePriceLock(sid, Number(s.custom_price_locked) === 1)}
                          title={Number(s.custom_price_locked) === 1 ? 'Unlock Selling Price' : 'Lock Selling Price'}
                          className={`${
                            Number(s.custom_price_locked) === 1 ? 'text-amber-600 dark:text-amber-300' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
                          }`}
                        >
                          {Number(s.custom_price_locked) === 1 ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setEditSvc({
                              id: sid,
                              name: String(s.name),
                              rate_per_1000: String(s.rate_per_1000),
                              margin_type: s.margin_type === 'fixed' ? 'fixed' : 'percentage',
                              markup_pct: String(s.markup_pct ?? 25),
                              fixed_margin: String(s.fixed_margin ?? 0),
                              custom_price_locked: Number(s.custom_price_locked) === 1,
                              sync_price: Number(s.sync_price ?? 1) === 1,
                            })
                          }
                          title="Edit Service Pricing"
                          className="text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-300"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => void deleteService(sid)} className="text-rose-600 dark:text-rose-400 hover:text-rose-500 dark:hover:text-rose-300">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredServices.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-slate-500 dark:text-slate-400">
                    No services match the current filter. Connect a provider or create a service above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {totalSvcPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
              <span className="tabular-nums">
                Showing {((svcPage - 1) * svcPageSize + 1).toLocaleString()}–{Math.min(svcPage * svcPageSize, filteredServices.length).toLocaleString()} of {filteredServices.length.toLocaleString()} services
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={svcPage <= 1}
                  onClick={() => setSvcPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="font-mono tabular-nums">Page {svcPage} / {totalSvcPages}</span>
                <button
                  type="button"
                  disabled={svcPage >= totalSvcPages}
                  onClick={() => setSvcPage((p) => Math.min(totalSvcPages, p + 1))}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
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
  const [form, setForm] = useState({
    name: '',
    api_url: '',
    api_key: '',
    api_version: 'auto',
    auto_sync_enabled: true,
    sync_interval_minutes: '15',
    default_markup_pct: '25',
    auto_disable_missing: true,
    auto_import_new: false,
  });
  const [editing, setEditing] = useState<{
    id: number;
    name: string;
    api_url: string;
    api_key: string;
    api_version: string;
    status: string;
    auto_sync_enabled: boolean;
    sync_interval_minutes: string;
    default_markup_pct: string;
    auto_disable_missing: boolean;
    auto_import_new: boolean;
  } | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  // Live catalog & provider API diagnostic runner state
  const [diagReport, setDiagReport] = useState<{
    checked_at: string;
    db_dialect: string;
    catalog_query_ms: number;
    panel_currency: string;
    summary: {
      total_categories: number;
      active_categories: number;
      secret_categories: number;
      total_services: number;
      active_services: number;
      inactive_services: number;
      custom_named_services: number;
      visible_in_new_order: number;
      hidden_total: number;
      hidden_breakdown: {
        service_inactive: number;
        category_inactive: number;
        category_secret: number;
        provider_missing: number;
        provider_inactive: number;
        mapping_unavailable: number;
      };
      repairable: {
        missing_mappings_count: number;
        undetected_format_count: number;
        currency_mismatch_count: number;
      };
    };
    providers: Array<{
      id: number;
      name: string;
      status: string;
      detected_format: string;
      balance: number;
      currency: string;
      panel_currency: string;
      currency_mismatch: boolean;
      imported_count: number;
      active_imported_count: number;
      missing_mappings_count: number;
      last_sync_error: string;
      live_probe: null | {
        checked: boolean;
        reachable: boolean;
        latency_ms: number;
        adapter: string;
        balance: number | null;
        currency: string | null;
        remote_services_count: number | null;
        unimported_count: number | null;
        error: string;
      };
    }>;
  } | null>(null);
  const [runningDiag, setRunningDiag] = useState(false);
  const [runningAutoFix, setRunningAutoFix] = useState(false);

  // Remote catalog import browser state
  const [browseProvider, setBrowseProvider] = useState<{ id: number; name: string } | null>(null);
  const [remoteServices, setRemoteServices] = useState<RemoteServiceItem[]>([]);
  const [importedIds, setImportedIds] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [remoteSearch, setRemoteSearch] = useState('');
  const [remoteCategory, setRemoteCategory] = useState('all');
  const [marginType, setMarginType] = useState<'percentage' | 'fixed'>('percentage');
  const [markupPct, setMarkupPct] = useState('25');
  const [fixedMargin, setFixedMargin] = useState('0.50');
  const [lockCustomPrices, setLockCustomPrices] = useState(false);
  const [targetCategory, setTargetCategory] = useState<string>('auto');
  const [syncPrice, setSyncPrice] = useState(true);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [importing, setImporting] = useState(false);

  async function runDiagnostics(deep = false) {
    setRunningDiag(true);
    try {
      const report = await apiFetch<NonNullable<typeof diagReport>>(
        `/api/admin/diagnostics/catalog?live=1&deep=${deep ? '1' : '0'}`
      );
      setDiagReport(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run diagnostics.');
    } finally {
      setRunningDiag(false);
    }
  }

  async function runAutoFix() {
    setRunningAutoFix(true);
    setMsg('');
    setError('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        fixed_adapters: number;
        created_mappings: number;
        synced_providers: number;
        services_updated: number;
        services_imported: number;
        errors: string[];
      }>('/api/admin/diagnostics/auto-fix', {
        method: 'POST',
        body: JSON.stringify({ fix_mappings: true, detect_adapters: true, sync_stale: true }),
      });
      invalidateCatalogCache();
      setMsg(
        `Auto-fix finished: ${res.fixed_adapters} adapter(s) detected, ${res.created_mappings} missing mapping(s) repaired, ${res.synced_providers} provider(s) synced (${res.services_updated} updated, ${res.services_imported} imported).`
      );
      if (res.errors.length > 0) {
        setError(res.errors.slice(0, 3).join(' | '));
      }
      await Promise.all([load(), runDiagnostics(false)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-fix failed.');
    } finally {
      setRunningAutoFix(false);
    }
  }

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
    void runDiagnostics(false);
  }, []);

  async function addProvider(e: React.FormEvent) {
    e.preventDefault();
    setMsg('');
    setError('');
    try {
      const res = await apiFetch<{
        id: number;
        balance?: number;
        currency?: string;
        imported_services?: number;
        warning?: string;
      }>('/api/admin/providers', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          api_url: form.api_url,
          api_key: form.api_key,
          api_version: form.api_version,
          auto_sync_enabled: form.auto_sync_enabled,
          sync_interval_minutes: Number(form.sync_interval_minutes || 15),
          default_markup_pct: Number(form.default_markup_pct || 25),
          auto_disable_missing: form.auto_disable_missing,
          auto_import_new: form.auto_import_new,
        }),
      });
      setForm({
        name: '',
        api_url: '',
        api_key: '',
        api_version: 'auto',
        auto_sync_enabled: true,
        sync_interval_minutes: '15',
        default_markup_pct: '25',
        auto_disable_missing: true,
        auto_import_new: false,
      });
      if (res.warning) {
        setMsg(`Provider #${res.id} saved, note: ${res.warning}`);
      } else {
        setMsg(
          `Provider #${res.id} connected! Balance: ${Number(res.balance || 0).toFixed(2)} ${res.currency || 'USD'}${
            res.imported_services ? ` • Imported ${res.imported_services} services automatically.` : ''
          }`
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
          api_version: editing.api_version,
          status: editing.status,
          auto_sync_enabled: editing.auto_sync_enabled,
          sync_interval_minutes: Number(editing.sync_interval_minutes || 15),
          default_markup_pct: Number(editing.default_markup_pct || 25),
          auto_disable_missing: editing.auto_disable_missing,
          auto_import_new: editing.auto_import_new,
        }),
      });
      setEditing(null);
      invalidateCatalogCache();
      setMsg('Provider settings and auto-sync schedule updated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update provider.');
    }
  }

  async function syncAllPermitted() {
    setMsg('');
    setError('');
    setSyncingAll(true);
    try {
      const res = await apiFetch<{
        checked_providers: number;
        synced_providers: number;
        services_updated: number;
        services_imported: number;
        services_disabled: number;
        orders_updated: number;
        errors: string[];
      }>('/api/admin/providers/sync-all', { method: 'POST' });
      invalidateCatalogCache();
      setMsg(
        `Refreshed ${res.synced_providers}/${res.checked_providers} providers: ${res.services_updated} services updated, ${res.services_imported} new imported, ${res.services_disabled} missing disabled, ${res.orders_updated} orders updated.`
      );
      if (res.errors.length > 0) {
        setError(res.errors.slice(0, 3).join(' | '));
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync all providers failed.');
    } finally {
      setSyncingAll(false);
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
      const res = await apiFetch<{
        updated: number;
        imported: number;
        disabled: number;
        total: number;
        missing_remote: number;
        orders_updated: number;
      }>(`/api/admin/providers/${id}/sync-services`, { method: 'POST', body: JSON.stringify({}) });
      invalidateCatalogCache();
      setMsg(
        `${name}: Synced ${res.updated}/${res.total} linked services (${res.imported} imported, ${res.disabled} missing disabled, ${res.orders_updated} orders updated).`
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

  async function importServices(importAll = false) {
    if (!browseProvider) return;
    if (!importAll && selectedIds.size === 0) return;
    setImporting(true);
    setError('');
    setMsg('');
    try {
      const chosen = importAll ? [] : remoteServices.filter((s) => selectedIds.has(s.service));
      const res = await apiFetch<{
        imported: number;
        updated: number;
        skipped: number;
        categories_created: number;
      }>(`/api/admin/providers/${browseProvider.id}/import-services`, {
        method: 'POST',
        body: JSON.stringify({
          margin_type: marginType,
          markup_pct: Number(markupPct || 0),
          fixed_margin: Number(fixedMargin || 0),
          custom_price_locked: lockCustomPrices,
          target_category_id: targetCategory === 'auto' ? 'auto' : Number(targetCategory),
          sync_price: syncPrice,
          update_existing: updateExisting,
          import_all: importAll,
          services: chosen,
        }),
      });
      invalidateCatalogCache();
      setMsg(
        `Import complete: ${res.imported} added, ${res.updated} updated, ${res.skipped} skipped (${res.categories_created} new categories created).`
      );
      const nextImported = new Set(importedIds);
      for (const s of importAll ? remoteServices : chosen) nextImported.add(s.service);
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
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-700 dark:text-cyan-300">
          {msg}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="text-slate-600 dark:text-slate-400">
          Connect external SMM API v2 providers, allow automatic refreshes, and keep catalog rates synced.
        </div>
        <button
          type="button"
          disabled={syncingAll}
          onClick={() => void syncAllPermitted()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
          {syncingAll ? 'Refreshing Providers...' : 'Sync All Permitted Providers'}
        </button>
      </div>

      <form
        onSubmit={addProvider}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none"
      >
        <div className="grid sm:grid-cols-5 gap-2">
          <input
            required
            placeholder="Provider Name (e.g. JustAnotherPanel)"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
          />
          <input
            required
            type="url"
            placeholder="API v2 URL (https://provider.com/api/v2)"
            value={form.api_url}
            onChange={(e) => setForm({ ...form, api_url: e.target.value })}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
          />
          <input
            required
            type="password"
            placeholder="Provider API Key"
            value={form.api_key}
            onChange={(e) => setForm({ ...form, api_key: e.target.value })}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
          />
          <select
            value={form.api_version}
            onChange={(e) => setForm({ ...form, api_version: e.target.value })}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
          >
            <option value="auto">Auto-Detect API</option>
            <option value="v2_form">API v2 (Form)</option>
            <option value="v2_json">API v2 (JSON)</option>
            <option value="v1_legacy">Legacy v1</option>
          </select>
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white whitespace-nowrap shrink-0">
            Connect Provider
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 dark:border-slate-800/80 pt-2.5 text-slate-700 dark:text-slate-300">
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={form.auto_sync_enabled}
              onChange={(e) => setForm({ ...form, auto_sync_enabled: e.target.checked })}
            />
            Permit Auto-Refresh
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span className="text-slate-600 dark:text-slate-400">Every</span>
            <input
              type="number"
              min="1"
              max="1440"
              value={form.sync_interval_minutes}
              onChange={(e) => setForm({ ...form, sync_interval_minutes: e.target.value })}
              className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-center tabular-nums text-slate-900 dark:text-white"
            />
            <span className="text-slate-600 dark:text-slate-400">min</span>
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span className="text-slate-600 dark:text-slate-400">Default Markup %</span>
            <input
              type="number"
              min="0"
              max="5000"
              value={form.default_markup_pct}
              onChange={(e) => setForm({ ...form, default_markup_pct: e.target.value })}
              className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-center tabular-nums text-slate-900 dark:text-white"
            />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={form.auto_disable_missing}
              onChange={(e) => setForm({ ...form, auto_disable_missing: e.target.checked })}
            />
            Disable Removed Services
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={form.auto_import_new}
              onChange={(e) => setForm({ ...form, auto_import_new: e.target.checked })}
            />
            Auto-Import All New Services
          </label>
        </div>
      </form>

      {editing && (
        <form
          onSubmit={saveEdit}
          className="rounded-2xl border border-indigo-500/40 bg-white dark:bg-slate-900/90 p-4 space-y-3 text-xs shadow-sm dark:shadow-none"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold text-sm text-slate-900 dark:text-white">Edit Provider #{editing.id}</span>
            <button type="button" onClick={() => setEditing(null)} className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid sm:grid-cols-5 gap-2">
            <input
              required
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              placeholder="Provider Name"
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            />
            <input
              required
              type="url"
              value={editing.api_url}
              onChange={(e) => setEditing({ ...editing, api_url: e.target.value })}
              placeholder="API v2 URL"
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            />
            <input
              type="password"
              value={editing.api_key}
              onChange={(e) => setEditing({ ...editing, api_key: e.target.value })}
              placeholder="New API Key (leave blank to keep)"
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            />
            <select
              value={editing.api_version}
              onChange={(e) => setEditing({ ...editing, api_version: e.target.value })}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="auto">Auto-Detect API</option>
              <option value="v2_form">API v2 (Form)</option>
              <option value="v2_json">API v2 (JSON)</option>
              <option value="v1_legacy">Legacy v1</option>
            </select>
            <select
              value={editing.status}
              onChange={(e) => setEditing({ ...editing, status: e.target.value })}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 dark:border-slate-800 pt-2.5 text-slate-700 dark:text-slate-300">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={editing.auto_sync_enabled}
                onChange={(e) => setEditing({ ...editing, auto_sync_enabled: e.target.checked })}
              />
              Permit Auto-Refresh
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-slate-600 dark:text-slate-400">Every</span>
              <input
                type="number"
                min="1"
                max="1440"
                value={editing.sync_interval_minutes}
                onChange={(e) => setEditing({ ...editing, sync_interval_minutes: e.target.value })}
                className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-center tabular-nums text-slate-900 dark:text-white"
              />
              <span className="text-slate-600 dark:text-slate-400">min</span>
            </label>
            <label className="inline-flex items-center gap-1.5">
              <span className="text-slate-600 dark:text-slate-400">Default Markup %</span>
              <input
                type="number"
                min="0"
                max="5000"
                value={editing.default_markup_pct}
                onChange={(e) => setEditing({ ...editing, default_markup_pct: e.target.value })}
                className="w-16 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-center tabular-nums text-slate-900 dark:text-white"
              />
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={editing.auto_disable_missing}
                onChange={(e) => setEditing({ ...editing, auto_disable_missing: e.target.checked })}
              />
              Disable Removed Services
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={editing.auto_import_new}
                onChange={(e) => setEditing({ ...editing, auto_import_new: e.target.checked })}
              />
              Auto-Import New Services
            </label>
          </div>
          <button type="submit" className="rounded-xl brand-btn px-4 py-2 font-semibold text-white whitespace-nowrap shrink-0">
            Save Changes
          </button>
        </form>
      )}

      {/* Live New Order Catalog & Provider API Diagnostics */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-4 text-xs shadow-sm dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <h2 className="font-semibold text-sm text-slate-900 dark:text-white">
                New Order Catalog &amp; Provider API Diagnostics
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Live database query speed, New Order service visibility, adapter detection, and provider API latency.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={runningDiag}
              onClick={() => void runDiagnostics(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runningDiag ? 'animate-spin' : ''}`} />
              {runningDiag ? 'Probing Providers...' : 'Run Full Diagnostics'}
            </button>
            <button
              type="button"
              disabled={runningAutoFix}
              onClick={() => void runAutoFix()}
              className="inline-flex items-center gap-1.5 rounded-xl brand-btn px-3.5 py-2 font-semibold text-white disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Wrench className={`h-3.5 w-3.5 ${runningAutoFix ? 'animate-spin' : ''}`} />
              {runningAutoFix ? 'Repairing...' : 'Auto-Fix Catalog & Mappings'}
            </button>
          </div>
        </div>

        {diagReport && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Visible in New Order</div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {diagReport.summary.visible_in_new_order.toLocaleString()} / {diagReport.summary.total_services.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {diagReport.summary.active_categories.toLocaleString()} active categories
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Catalog Query Latency</div>
                <div className="text-lg font-bold font-mono tabular-nums text-cyan-700 dark:text-cyan-300 mt-0.5">
                  {diagReport.catalog_query_ms} ms
                </div>
                <div className="text-[11px] text-slate-500">
                  Single-join indexed · {diagReport.db_dialect}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Hidden / Unavailable</div>
                <div className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${diagReport.summary.hidden_total > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-slate-900 dark:text-white'}`}>
                  {diagReport.summary.hidden_total.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {diagReport.summary.repairable.missing_mappings_count} missing mappings
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Custom Renamed</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {diagReport.summary.custom_named_services.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  Panel currency: {diagReport.panel_currency}
                </div>
              </div>
            </div>

            {diagReport.providers.length > 0 && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                {diagReport.providers.map((dp) => (
                  <div key={`probe-${dp.id}`} className="p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">{dp.name}</span>
                        {dp.live_probe ? (
                          dp.live_probe.reachable ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3.5 w-3.5" /> API Reachable ({dp.live_probe.latency_ms} ms)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                              <AlertTriangle className="h-3.5 w-3.5" /> {dp.live_probe.error || 'Unreachable'}
                            </span>
                          )
                        ) : null}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                        Adapter: <span className="font-mono text-slate-800 dark:text-slate-200">{dp.live_probe?.adapter || dp.detected_format || 'auto (pending)'}</span>
                        {' · '}Imported: <span className="font-mono">{dp.active_imported_count.toLocaleString()}/{dp.imported_count.toLocaleString()}</span>
                        {dp.live_probe?.remote_services_count !== null && dp.live_probe?.remote_services_count !== undefined && (
                          <>
                            {' · '}Remote: <span className="font-mono">{dp.live_probe.remote_services_count.toLocaleString()}</span>
                            {dp.live_probe.unimported_count ? ` (${dp.live_probe.unimported_count.toLocaleString()} unimported)` : ''}
                          </>
                        )}
                      </div>
                    </div>
                    {dp.currency_mismatch && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                        Provider currency ({dp.currency}) differs from panel default ({dp.panel_currency}) — verify markup/rate conversion.
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Provider Connection Diagnostics */}
      {providers.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <h2 className="font-semibold text-sm text-slate-900 dark:text-white">Provider Connection Diagnostics</h2>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Live API health, sync counts, and failure telemetry (credentials masked)
            </span>
          </div>
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
            {providers.map((p) => {
              const id = Number(p.id);
              const name = String(p.name);
              const busy = busyId === id;
              const connStatus = String(p.connection_status || 'untested');
              const lastSuccess = String(p.last_service_sync_at || p.last_sync_at || 'Never');
              const fetchedCount = Number(p.fetched_count ?? p.last_fetched_count ?? 0);
              const importedCount = Number(p.imported_count ?? p.service_count ?? 0);
              const unavailableCount = Number(p.unavailable_count ?? p.unavailable_service_count ?? 0);
              const lastErr = String(p.last_sync_error || '');
              const lastErrAt = String(p.last_sync_error_at || '');
              return (
                <div
                  key={`diag-${id}`}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">{name}</div>
                    <StatusBadge status={connStatus} />
                  </div>
                  <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 text-center">
                    <div>
                      <div className="text-[10px] text-slate-500">Fetched</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">{fetchedCount}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Imported</div>
                      <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">{importedCount}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Unavailable</div>
                      <div className={`font-mono font-semibold tabular-nums ${unavailableCount > 0 ? 'text-amber-600 dark:text-amber-300' : 'text-slate-600 dark:text-slate-400'}`}>
                        {unavailableCount}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    Last Successful Sync: <span className="font-mono text-slate-800 dark:text-slate-200">{lastSuccess}</span>
                  </div>
                  {lastErr && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-700 dark:text-rose-300 space-y-0.5">
                      <div className="flex items-center gap-1 font-semibold">
                        <AlertTriangle className="h-3 w-3 shrink-0" /> Last API Error {lastErrAt ? `(${lastErrAt})` : ''}
                      </div>
                      <div className="break-words">{lastErr}</div>
                    </div>
                  )}
                  <div className="flex gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void testProvider(id)}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> Test Connection
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void syncProviderServices(id, name)}
                      className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
                    >
                      <Download className="h-3 w-3" /> Sync Services
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
            <tr>
              <th className="p-3">Provider</th>
              <th className="p-3">API Endpoint</th>
              <th className="p-3 text-right">Balance</th>
              <th className="p-3">Auto-Sync Schedule</th>
              <th className="p-3 text-right">Services</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {providers.map((p) => {
              const id = Number(p.id);
              const name = String(p.name);
              const busy = busyId === id;
              const autoSync = Boolean(p.auto_sync_enabled) && String(p.status) === 'active';
              return (
                <tr key={id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="p-3">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{name}</div>
                    {Boolean(p.last_service_sync_at || p.last_sync_at) && (
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        Last sync: {String(p.last_service_sync_at || p.last_sync_at)}
                      </div>
                    )}
                    {Boolean(p.last_sync_error) && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5 max-w-[220px] truncate" title={String(p.last_sync_error)}>
                        Error: {String(p.last_sync_error)}
                      </div>
                    )}
                  </td>
                  <td className="p-3 max-w-[220px]">
                    <div className="font-mono text-cyan-700 dark:text-cyan-300 truncate">{String(p.api_url)}</div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Adapter: {String(p.detected_format || p.api_version || 'auto')}
                    </div>
                  </td>
                  <td className="p-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">
                    {Number(p.balance || 0).toFixed(2)} {String(p.currency || 'USD')}
                  </td>
                  <td className="p-3">
                    <div className={`font-medium tabular-nums ${autoSync ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'}`}>
                      {autoSync ? `Every ${Number(p.sync_interval_minutes || 15)}m` : 'Paused'}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      Markup +{Number(p.default_markup_pct ?? 25)}% •{' '}
                      {Boolean(p.auto_import_new) ? 'Auto-import ON' : 'Manual import'}
                    </div>
                  </td>
                  <td className="p-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {Number(p.active_service_count ?? p.service_count ?? 0)} / {Number(p.service_count || 0)}
                  </td>
                  <td className="p-3">
                    <StatusBadge status={String(p.connection_status || p.status || 'active')} />
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void testProvider(id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} /> Test Connection
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void openServiceBrowser(id, name)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-500/15 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border border-indigo-500/30 px-2 py-1 hover:bg-indigo-500/25 dark:hover:bg-indigo-500/30 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3 w-3" /> Browse & Import
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void syncProviderServices(id, name)}
                        className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/30 text-cyan-700 dark:text-cyan-300 px-2 py-1 hover:bg-cyan-500/10 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        Sync Services
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void syncProviderOrdersNow(id, name)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 px-2 py-1 hover:bg-emerald-500/10 disabled:opacity-50 whitespace-nowrap shrink-0"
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
                            api_version: String(p.api_version || 'auto'),
                            status: String(p.status || 'active'),
                            auto_sync_enabled: p.auto_sync_enabled !== undefined ? Boolean(p.auto_sync_enabled) : true,
                            sync_interval_minutes: String(p.sync_interval_minutes || 15),
                            default_markup_pct: String(p.default_markup_pct ?? 25),
                            auto_disable_missing:
                              p.auto_disable_missing !== undefined ? Boolean(p.auto_disable_missing) : true,
                            auto_import_new: Boolean(p.auto_import_new),
                          })
                        }
                        className="rounded-lg border border-slate-300 dark:border-slate-700 p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        title="Edit Provider & Auto-Sync Settings"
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
                        className="rounded-lg border border-rose-500/30 p-1 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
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
                <td colSpan={7} className="p-6 text-center text-slate-500 dark:text-slate-400">
                  No external providers connected yet. Add any standard SMM API v2 provider above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {browseProvider && (
        <div className="rounded-2xl border border-indigo-500/40 bg-white dark:bg-slate-900/90 p-4 space-y-4 text-xs shadow-sm dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                Remote Services — {browseProvider.name} ({filteredRemote.length} shown / {remoteServices.length} total)
              </h3>
              <p className="text-slate-600 dark:text-slate-400 text-[11px]">
                Choose markup %, category mode, and services to import directly into your StarproSMM catalog.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBrowseProvider(null)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Close
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-2">
            <input
              placeholder="Search ID, name, category..."
              value={remoteSearch}
              onChange={(e) => setRemoteSearch(e.target.value)}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            />
            <select
              value={remoteCategory}
              onChange={(e) => setRemoteCategory(e.target.value)}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="all">All Remote Categories ({remoteCategories.length})</option>
              {remoteCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={marginType}
              onChange={(e) => setMarginType(e.target.value as 'percentage' | 'fixed')}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="percentage">Markup %</option>
              <option value="fixed">Fixed Margin ($)</option>
            </select>
            {marginType === 'fixed' ? (
              <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">+$</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={fixedMargin}
                  onChange={(e) => setFixedMargin(e.target.value)}
                  className="w-full bg-transparent text-slate-900 dark:text-white focus:outline-none"
                />
              </div>
            ) : (
              <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">Markup %</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={markupPct}
                  onChange={(e) => setMarkupPct(e.target.value)}
                  className="w-full bg-transparent text-slate-900 dark:text-white focus:outline-none"
                />
              </div>
            )}
            <select
              value={targetCategory}
              onChange={(e) => setTargetCategory(e.target.value)}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="auto">Auto-create Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  Into: {c.name}
                </option>
              ))}
            </select>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={importing || selectedIds.size === 0}
                onClick={() => void importServices(false)}
                className="flex-1 rounded-xl brand-btn px-2.5 py-2 font-semibold text-white disabled:opacity-50 whitespace-nowrap"
              >
                {importing ? 'Importing...' : `Import (${selectedIds.size})`}
              </button>
              <button
                type="button"
                disabled={importing || remoteServices.length === 0}
                onClick={() => void importServices(true)}
                className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-2 font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap"
              >
                Import All
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-200 dark:border-slate-800 py-2">
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={selectAllFiltered}
                className="inline-flex items-center gap-1.5 text-cyan-700 dark:text-cyan-300 hover:underline font-medium"
              >
                <CheckSquare className="h-3.5 w-3.5" /> Toggle Select Filtered (max 500)
              </button>
              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={syncPrice}
                  onChange={(e) => setSyncPrice(e.target.checked)}
                />
                Auto-sync price on provider sync
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={lockCustomPrices}
                  onChange={(e) => setLockCustomPrices(e.target.checked)}
                />
                Lock imported retail prices
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={updateExisting}
                  onChange={(e) => setUpdateExisting(e.target.checked)}
                />
                Update unlocked existing services
              </label>
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="p-2.5 w-8"></th>
                  <th className="p-2.5">Remote ID</th>
                  <th className="p-2.5">Service & Category</th>
                  <th className="p-2.5">Cost / 1K</th>
                  <th className="p-2.5">Your Price / 1K</th>
                  <th className="p-2.5">Min / Max</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {filteredRemote.slice(0, 300).map((s) => {
                  const checked = selectedIds.has(s.service);
                  const already = importedIds.has(s.service);
                  const previewPrice =
                    marginType === 'fixed'
                      ? s.rate + Number(fixedMargin || 0)
                      : s.rate * (1 + Number(markupPct || 0) / 100);
                  return (
                    <tr
                      key={s.service}
                      onClick={() => toggleSelect(s.service)}
                      className={`cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-900/80 ${checked ? 'bg-indigo-500/10' : ''}`}
                    >
                      <td className="p-2.5">
                        {checked ? (
                          <CheckSquare className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                        ) : (
                          <Square className="h-4 w-4 text-slate-400 dark:text-slate-600" />
                        )}
                      </td>
                      <td className="p-2.5 font-mono text-slate-700 dark:text-slate-300">#{s.service}</td>
                      <td className="p-2.5">
                        <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          <span>{s.name}</span>
                          {already && (
                            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                              Imported
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.category} • {s.raw_type}
                        </div>
                      </td>
                      <td className="p-2.5 font-mono text-slate-700 dark:text-slate-300">${s.rate.toFixed(4)}</td>
                      <td className="p-2.5 font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                        ${previewPrice.toFixed(4)}
                      </td>
                      <td className="p-2.5 text-slate-500 dark:text-slate-400">
                        {s.min} – {s.max}
                      </td>
                    </tr>
                  );
                })}
                {filteredRemote.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-slate-500 dark:text-slate-400">
                      No remote services match your filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filteredRemote.length > 300 && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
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
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [inspectOrder, setInspectOrder] = useState<Record<string, unknown> | null>(null);
  const [editOrder, setEditOrder] = useState<{
    id: number;
    status: string;
    start_count: string;
    remains: string;
    quantity: number;
  } | null>(null);

  async function load(qOverride?: string) {
    try {
      const qVal = (qOverride !== undefined ? qOverride : search).trim();
      const [o, t] = await Promise.all([
        apiFetch<{ orders: typeof orders }>(
          `/api/admin/orders?status=${encodeURIComponent(status)}&q=${encodeURIComponent(qVal)}`
        ),
        apiFetch<{ tasks: typeof tasks }>('/api/admin/tasks'),
      ]);
      setOrders(o.orders);
      setTasks(t.tasks);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load bookings.' });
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
      setMsg({ ok: true, text: `Booking #${id} marked ${nextStatus}.` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update booking.' });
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
      setMsg({ ok: true, text: `Booking #${editOrder.id} updated.` });
      setEditOrder(null);
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to save booking changes.' });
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
        text: `Synced ${res.checked} active provider bookings: ${res.updated} updated, ${res.refunded} refunded.${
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
      setMsg({ ok: true, text: `Booking #${id} synced (${res.updated ? 'status updated' : 'no change'}).` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Booking sync failed.' });
    }
  }

  async function resendOrder(id: number) {
    setMsg(null);
    try {
      const res = await apiFetch<{ providerOrderId?: string }>(`/api/admin/orders/${id}/resend`, {
        method: 'POST',
      });
      setMsg({ ok: true, text: `Booking #${id} dispatched to provider (Remote #${res.providerOrderId}).` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Failed to dispatch booking.' });
    }
  }

  async function reconcileOrder(id: number, resolution: 'refund' | 'retry') {
    setMsg(null);
    try {
      const res = await apiFetch<{ resolution?: string; refunded_amount?: number; providerOrderId?: string }>(
        `/api/admin/orders/${id}/reconcile`,
        {
          method: 'POST',
          body: JSON.stringify({ resolution }),
        }
      );
      setMsg({
        ok: true,
        text:
          resolution === 'refund'
            ? `Booking #${id} reconciled & refunded ($${Number(res.refunded_amount || 0).toFixed(4)}).`
            : `Booking #${id} retried (Remote #${res.providerOrderId || 'pending'}).`,
      });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Reconciliation failed.' });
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
              ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold text-slate-900 dark:text-white">All Website Bookings & Customer Details</h2>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Showing {orders.length} booking record(s) with buyer identity, target link, quantity, and live status.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void load();
            }}
            className="flex items-center gap-1.5"
          >
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ID, username, email, link..."
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white w-56"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Search
            </button>
          </form>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void syncAllOrders()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync Provider Orders'}
          </button>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white"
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

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
            <tr>
              <th className="p-3">Booking</th>
              <th className="p-3">Customer Details</th>
              <th className="p-3">Service & Target Link</th>
              <th className="p-3">Qty / Rem</th>
              <th className="p-3">Charge</th>
              <th className="p-3">Provider Ref</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {orders.map((o) => {
              const orderId = Number(o.id);
              const hasRemote = Boolean(o.provider_order_id);
              const hasProvider = Boolean(o.provider_id);
              const fullName = [o.user_first_name, o.user_last_name].filter(Boolean).join(' ').trim();
              return (
                <tr key={orderId} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="p-3 whitespace-nowrap">
                    <div className="font-mono font-semibold text-slate-900 dark:text-white">#{orderId}</div>
                    <div className="text-[10px] text-slate-500 tabular-nums">
                      {String(o.created_at || '').slice(0, 16)}
                    </div>
                  </td>
                  <td className="p-3 max-w-[200px]">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">{String(o.username)}</div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">{String(o.user_email || '')}</div>
                    {(fullName || Boolean(o.user_phone)) && (
                      <div className="text-[10px] text-slate-500 truncate">
                        {[fullName, o.user_phone ? String(o.user_phone) : ''].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td className="p-3 max-w-[220px]">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{String(o.service_name)}</div>
                    <div className="text-[11px] text-indigo-600 dark:text-cyan-400 truncate font-mono" title={String(o.link || '')}>
                      {String(o.link || '')}
                    </div>
                    {Boolean(o.error_message) && (
                      <div className="text-[10px] text-rose-600 dark:text-rose-400 truncate" title={String(o.error_message)}>
                        {String(o.error_message)}
                      </div>
                    )}
                  </td>
                  <td className="p-3 tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                    <div>{Number(o.quantity).toLocaleString()}</div>
                    <div className="text-[10px] text-slate-500">Rem: {Number(o.remains ?? 0).toLocaleString()}</div>
                  </td>
                  <td className="p-3 font-mono tabular-nums text-emerald-600 dark:text-emerald-300 font-semibold">
                    ${Number(o.charge).toFixed(4)}
                  </td>
                  <td className="p-3 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                    {hasRemote ? (
                      <div className="flex items-center gap-1.5">
                        <span>#{String(o.provider_order_id)}</span>
                        <button
                          type="button"
                          onClick={() => void syncSingleOrder(orderId)}
                          className="rounded border border-slate-300 dark:border-slate-700 px-1.5 py-0.5 text-[10px] text-indigo-600 dark:text-cyan-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Sync
                        </button>
                      </div>
                    ) : hasProvider ? (
                      <div className="flex flex-wrap items-center gap-1">
                        {o.dispatch_state === 'pending_reconciliation' && (
                          <>
                            <span className="text-[10px] text-amber-600 dark:text-amber-300 block w-full">Needs reconciliation</span>
                            <button
                              type="button"
                              onClick={() => void reconcileOrder(orderId, 'refund')}
                              className="rounded border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-700 dark:text-rose-300 hover:bg-rose-500/20"
                            >
                              Refund
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void resendOrder(orderId)}
                          className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
                        >
                          <Send className="h-2.5 w-2.5" /> Resend
                        </button>
                      </div>
                    ) : (
                      <span className="text-slate-500">Manual</span>
                    )}
                  </td>
                  <td className="p-3">
                    <StatusBadge status={String(o.status)} />
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInspectOrder(o)}
                        title="View Booking & Customer Details"
                        className="rounded-lg border border-slate-300 dark:border-slate-700 p-1 text-indigo-600 dark:text-cyan-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>
                      <select
                        value={String(o.status)}
                        onChange={(e) => void setOrderStatus(orderId, e.target.value)}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-xs text-slate-900 dark:text-white"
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
                        className="rounded-lg border border-slate-300 dark:border-slate-700 p-1 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {orders.length === 0 && (
              <tr>
                <td colSpan={8} className="p-6 text-center text-slate-500 dark:text-slate-400">
                  No bookings match the current filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {inspectOrder && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 space-y-4 text-xs shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Booking #{String(inspectOrder.id)} & Customer Details
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Created {String(inspectOrder.created_at || '')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectOrder(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1">
                <div className="font-semibold text-slate-900 dark:text-white mb-1">Customer Profile</div>
                <div><span className="text-slate-500">Username:</span> <span className="font-medium text-slate-900 dark:text-slate-100">{String(inspectOrder.username)}</span></div>
                <div><span className="text-slate-500">Email:</span> <span className="font-medium text-slate-900 dark:text-slate-100">{String(inspectOrder.user_email || '—')}</span></div>
                <div>
                  <span className="text-slate-500">Full Name:</span>{' '}
                  <span className="text-slate-800 dark:text-slate-200">
                    {[inspectOrder.user_first_name, inspectOrder.user_last_name].filter(Boolean).join(' ').trim() || '—'}
                  </span>
                </div>
                <div><span className="text-slate-500">Phone:</span> <span className="text-slate-800 dark:text-slate-200">{String(inspectOrder.user_phone || '—')}</span></div>
                <div><span className="text-slate-500">Wallet Balance:</span> <span className="font-mono text-emerald-600 dark:text-emerald-300 font-semibold">${Number(inspectOrder.user_balance || 0).toFixed(2)}</span></div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1">
                <div className="font-semibold text-slate-900 dark:text-white mb-1">Booking Summary</div>
                <div><span className="text-slate-500">Service:</span> <span className="font-medium text-slate-900 dark:text-slate-100">{String(inspectOrder.service_name)}</span></div>
                <div><span className="text-slate-500">Category:</span> <span className="text-slate-800 dark:text-slate-200">{String(inspectOrder.category_name || '—')}</span></div>
                <div><span className="text-slate-500">Qty / Start / Rem:</span> <span className="font-mono text-slate-900 dark:text-slate-100">{Number(inspectOrder.quantity)} / {Number(inspectOrder.start_count ?? 0)} / {Number(inspectOrder.remains ?? 0)}</span></div>
                <div><span className="text-slate-500">Charge:</span> <span className="font-mono text-emerald-600 dark:text-emerald-300 font-semibold">${Number(inspectOrder.charge || 0).toFixed(4)}</span></div>
                <div className="flex items-center gap-1.5"><span className="text-slate-500">Status:</span> <StatusBadge status={String(inspectOrder.status)} /></div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-white">Target Link / URL</div>
              <div className="flex items-center justify-between gap-2 break-all font-mono text-[11px] text-indigo-600 dark:text-cyan-300">
                <span>{String(inspectOrder.link || '—')}</span>
                {toSafeExternalUrl(String(inspectOrder.link || '')) && (
                  <a
                    href={toSafeExternalUrl(String(inspectOrder.link || ''))}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 shrink-0 rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    Open <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              {Boolean(inspectOrder.comments) && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 mb-1">Custom Comments:</div>
                  <pre className="whitespace-pre-wrap text-[11px] text-slate-700 dark:text-slate-300">{String(inspectOrder.comments)}</pre>
                </div>
              )}
              {Boolean(inspectOrder.error_message) && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-rose-600 dark:text-rose-400">
                  Dispatch Error: {String(inspectOrder.error_message)}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInspectOrder(null)}
                className="rounded-xl brand-btn px-4 py-2 font-semibold text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {editOrder && (
        <form onSubmit={saveOrderDetails} className="rounded-2xl border border-indigo-500/40 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
          <div className="flex items-center justify-between">
            <span className="font-bold text-sm text-slate-900 dark:text-white">
              Edit Booking #{editOrder.id} (Qty: {editOrder.quantity.toLocaleString()})
            </span>
            <button type="button" onClick={() => setEditOrder(null)} className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Status</label>
              <select
                value={editOrder.status}
                onChange={(e) => setEditOrder({ ...editOrder, status: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              >
                {['pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Start Count</label>
              <input
                type="number"
                min={0}
                value={editOrder.start_count}
                onChange={(e) => setEditOrder({ ...editOrder, start_count: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Remains (max {editOrder.quantity})</label>
              <input
                type="number"
                min={0}
                max={editOrder.quantity}
                value={editOrder.remains}
                onChange={(e) => setEditOrder({ ...editOrder, remains: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="rounded-xl brand-btn px-4 py-1.5 font-semibold text-white">Save Booking</button>
            <button type="button" onClick={() => setEditOrder(null)} className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-1.5 text-slate-700 dark:text-slate-200">Cancel</button>
          </div>
        </form>
      )}

      {tasks.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-2 shadow-sm dark:shadow-none">
          <h3 className="font-semibold text-sm text-slate-900 dark:text-white">Refill & Cancel Tasks</h3>
          {tasks.map((t) => (
            <div
              key={String(t.id)}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 pt-2 text-xs"
            >
              <div>
                <span className="text-slate-800 dark:text-slate-200">
                  #{String(t.id)} • {String(t.task_type).toUpperCase()} for Booking #{String(t.order_id)} (
                  {String(t.username)})
                </span>
                {Boolean(t.note) && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{String(t.note)}</div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={String(t.status)} />
                <button
                  type="button"
                  onClick={() => void setTaskStatus(Number(t.id), 'approved')}
                  className="rounded border border-cyan-500/40 px-2 py-0.5 text-cyan-700 dark:text-cyan-300"
                >
                  Approve & Send
                </button>
                <button
                  type="button"
                  onClick={() => void setTaskStatus(Number(t.id), 'completed')}
                  className="rounded border border-emerald-500/40 px-2 py-0.5 text-emerald-700 dark:text-emerald-300"
                >
                  Complete
                </button>
                <button
                  type="button"
                  onClick={() => void setTaskStatus(Number(t.id), 'rejected')}
                  className="rounded border border-rose-500/40 px-2 py-0.5 text-rose-700 dark:text-rose-300"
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
