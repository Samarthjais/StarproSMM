import React, { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch, setCsrfToken } from '@/lib/api';
import type { SafeUser } from '@shared/types';

export function SignupPage() {
  const { site, user, refreshAll } = useApp();
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const [form, setForm] = useState({
    username: '',
    email: '',
    first_name: '',
    last_name: '',
    phone: '',
    password: '',
    confirm_password: '',
    referral_code: params.get('ref') || '',
    agree: true,
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const ref = params.get('ref');
    if (ref) {
      void apiFetch('/api/public/referral-click', {
        method: 'POST',
        body: JSON.stringify({ code: ref }),
      }).catch(() => {});
    }
  }, [params]);

  if (user) return <Navigate to="/new-order" replace />;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (form.password !== form.confirm_password) {
      setError('Passwords do not match.');
      return;
    }
    if (!form.agree) {
      setError('Please accept the Terms of Service.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: SafeUser; csrfToken: string }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          username: form.username,
          email: form.email,
          first_name: form.first_name,
          last_name: form.last_name,
          phone: form.phone,
          password: form.password,
          referral_code: form.referral_code,
        }),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      await refreshAll();
      navigate('/new-order');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signup failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-md mx-auto py-8">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6 sm:p-8 space-y-5">
        <div>
          <h1 className="text-2xl font-bold">Create {site?.site_name || 'StarproSMM'} Account</h1>
          <p className="text-xs text-slate-400 mt-1">
            Launch campaigns and access reseller pricing in seconds.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">First Name</label>
              <input
                type="text"
                value={form.first_name}
                onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Last Name</label>
              <input
                type="text"
                value={form.last_name}
                onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Username *</label>
            <input
              type="text"
              required
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Email *</label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Password (min 8 chars) *</label>
            <input
              type="password"
              required
              minLength={8}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Confirm Password *</label>
            <input
              type="password"
              required
              value={form.confirm_password}
              onChange={(e) => setForm({ ...form, confirm_password: e.target.value })}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm focus:border-cyan-400 focus:outline-none"
            />
          </div>
          {form.referral_code && (
            <div>
              <label className="block text-xs text-slate-300 mb-1">Referral Code</label>
              <input
                type="text"
                value={form.referral_code}
                onChange={(e) => setForm({ ...form, referral_code: e.target.value })}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
          )}
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={form.agree}
              onChange={(e) => setForm({ ...form, agree: e.target.checked })}
            />
            <span>
              I agree to the{' '}
              <Link to="/terms" className="text-cyan-400 hover:underline">
                Terms of Service
              </Link>
            </span>
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
          >
            {submitting ? 'Creating Account...' : 'Create Account'}
          </button>
        </form>
        <p className="text-center text-xs text-slate-400">
          Already have an account?{' '}
          <Link to="/login" className="text-cyan-400 font-semibold hover:underline">
            Sign In
          </Link>
        </p>
        {site?.neon_auth_url && (
          <p className="text-center text-xs text-slate-400">
            Or{' '}
            <Link to="/neon-auth" className="text-indigo-400 font-semibold hover:underline">
              Sign up with Neon Managed Better Auth &rarr;
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const tokenFromUrl = params.get('token') || '';
  const [email, setEmail] = useState('');
  const [token, setToken] = useState(tokenFromUrl);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function requestReset(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password/request', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset request.');
    }
  }

  async function confirmReset(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await apiFetch('/api/auth/reset-password/confirm', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      });
      setMessage('Password updated successfully. You can now sign in.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
    }
  }

  return (
    <div className="max-w-md mx-auto py-8">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6 sm:p-8 space-y-5">
        <h1 className="text-xl font-bold">Reset Password</h1>
        {message && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
            {message}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        {tokenFromUrl ? (
          <form onSubmit={confirmReset} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Reset Token</label>
              <input
                type="text"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">New Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white"
            >
              Update Password
            </button>
          </form>
        ) : (
          <form onSubmit={requestReset} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Account Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white"
            >
              Send Reset Link
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function SetupAdminPage() {
  const { site, refreshAll } = useApp();
  const navigate = useNavigate();
  const [form, setForm] = useState({ username: 'samjais', email: 'samjais@starprosmm.live', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (site && !site.needs_admin_setup) {
    return <Navigate to="/admin" replace />;
  }

  async function handleSetup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ csrfToken: string }>('/api/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      await refreshAll();
      navigate('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-md mx-auto py-8">
      <div className="rounded-2xl border border-indigo-500/30 bg-slate-900/90 p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl brand-btn flex items-center justify-center">
            <ShieldCheck className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold">Super Admin Bootstrap</h1>
            <p className="text-xs text-slate-400">
              One-time setup for {site?.site_name || 'StarproSMM'} Admin Control Center.
            </p>
          </div>
        </div>
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}
        <form onSubmit={handleSetup} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Admin Username</label>
            <input
              type="text"
              required
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Admin Email</label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Strong Password (min 8 chars)</label>
            <input
              type="password"
              required
              minLength={8}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white"
          >
            {submitting ? 'Creating Super Admin...' : 'Create Super Admin & Continue'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function AdminLoginPage() {
  const { site, user, refreshAll } = useApp();
  const [identifier, setIdentifier] = useState('samjais');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (site?.needs_admin_setup) {
    return <SetupAdminPage />;
  }

  async function handleAdminSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: SafeUser; csrfToken: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      if (res.user.role !== 'superadmin' && res.user.role !== 'staff') {
        await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
        setError('This account does not have Super Admin or Staff privileges.');
        return;
      }
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin sign in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSwitchAccount() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    await refreshAll();
  }

  if (user && user.role !== 'superadmin' && user.role !== 'staff') {
    return (
      <div className="max-w-md mx-auto py-10">
        <div className="rounded-2xl border border-amber-500/30 bg-slate-900/90 p-6 space-y-4 text-center">
          <h1 className="text-xl font-bold">Super Admin Access Required</h1>
          <p className="text-xs text-slate-400">
            You are currently signed in as <span className="text-slate-200 font-semibold">{user.username}</span>.
            Sign out to log in with your Super Admin credentials.
          </p>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => void handleSwitchAccount()}
              className="rounded-xl brand-btn px-4 py-2 text-xs font-semibold text-white"
            >
              Sign Out & Switch to Admin
            </button>
            <Link
              to="/new-order"
              className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold hover:bg-slate-800"
            >
              Back to Panel
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto py-10">
      <div className="rounded-2xl border border-indigo-500/30 bg-slate-900/90 p-6 sm:p-8 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl brand-btn flex items-center justify-center">
            <ShieldCheck className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold">Super Admin Portal</h1>
            <p className="text-xs text-slate-400">
              {site?.site_name || 'StarproSMM'} Control Center
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleAdminSignIn} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Admin User ID or Email
            </label>
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="samjais"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white shadow-md hover:opacity-95 disabled:opacity-60 transition"
          >
            {submitting ? 'Signing in...' : 'Sign In to Super Admin'}
          </button>
        </form>
      </div>
    </div>
  );
}
