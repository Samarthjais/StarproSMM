import React, { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch, setCsrfToken } from '@/lib/api';
import { SupabaseAuthCardSection } from '@/components/SupabaseAuthCardSection';
import type { AdminInstallStatus, SafeUser } from '@shared/types';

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
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-6 sm:p-8 space-y-5 shadow-sm dark:shadow-none">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Create {site?.site_name || 'StarproSMM'} Account
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
            Launch campaigns and access reseller pricing in seconds.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">First Name</label>
              <input
                type="text"
                value={form.first_name}
                onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Last Name</label>
              <input
                type="text"
                value={form.last_name}
                onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Username *</label>
            <input
              type="text"
              required
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Email *</label>
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Phone / WhatsApp</label>
              <input
                type="tel"
                placeholder="+1 555 000 0000"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Referral Code (Optional)</label>
              <input
                type="text"
                placeholder="Optional code"
                value={form.referral_code}
                onChange={(e) => setForm({ ...form, referral_code: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Password (min 8 chars) *</label>
            <input
              type="password"
              required
              minLength={8}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Confirm Password *</label>
            <input
              type="password"
              required
              value={form.confirm_password}
              onChange={(e) => setForm({ ...form, confirm_password: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              checked={form.agree}
              onChange={(e) => setForm({ ...form, agree: e.target.checked })}
            />
            <span>
              I agree to the{' '}
              <Link to="/terms" className="text-indigo-600 dark:text-cyan-400 hover:underline">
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

        <SupabaseAuthCardSection mode="signup" initialEmail={form.email} />

        <p className="text-center text-xs text-slate-600 dark:text-slate-400">
          Already have an account?{' '}
          <Link to="/login" className="text-indigo-600 dark:text-cyan-400 font-semibold hover:underline">
            Sign In
          </Link>
        </p>
        {site?.neon_auth_url && (
          <p className="text-center text-xs text-slate-600 dark:text-slate-400">
            Or{' '}
            <Link to="/neon-auth" className="text-indigo-600 dark:text-indigo-400 font-semibold hover:underline">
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
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-6 sm:p-8 space-y-5 shadow-sm dark:shadow-none">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Reset Password</h1>
        {message && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
            {message}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {tokenFromUrl ? (
          <form onSubmit={confirmReset} className="space-y-4">
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Reset Token</label>
              <input
                type="text"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">New Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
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
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Account Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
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

export function OwnerInstallPage() {
  const { site, user, loading, themeMode, toggleThemeMode, refreshAll } = useApp();
  const navigate = useNavigate();
  const [statusLoading, setStatusLoading] = useState(true);
  const [step, setStep] = useState<'verify' | 'create' | 'locked'>('create');
  const [requiresToken, setRequiresToken] = useState(false);
  const [installToken, setInstallToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [form, setForm] = useState({ username: '', email: '', password: '', confirm_password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiFetch<AdminInstallStatus>('/api/admin-install/status')
      .then((res) => {
        if (cancelled) return;
        setRequiresToken(Boolean(res.requires_token));
        if (res.locked || res.single_slot_remaining === 0) {
          setStep('locked');
        } else {
          setStep(res.requires_token ? 'verify' : 'create');
        }
      })
      .catch(() => {
        if (!cancelled) setStep('create');
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading || statusLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 flex items-center justify-center text-sm">
        Checking Admin Slot Status...
      </div>
    );
  }

  // Never show owner installation to logged-in customers or already-authenticated admins
  if (user) {
    const dest = user.role === 'superadmin' || user.role === 'staff' ? '/admin' : '/new-order';
    return <Navigate to={dest} replace />;
  }

  async function handleVerifyToken(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await apiFetch<{ verified: boolean }>('/api/admin-install/verify', {
        method: 'POST',
        body: JSON.stringify({ install_token: installToken.trim() }),
      });
      setStep('create');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed.';
      if (msg.toLowerCase().includes('permanently disabled')) {
        setStep('locked');
      }
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCompleteInstall(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (form.password !== form.confirm_password) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ csrfToken: string }>('/api/admin-install/complete', {
        method: 'POST',
        body: JSON.stringify({
          install_token: requiresToken ? installToken.trim() : '',
          username: form.username.trim(),
          email: form.email.trim(),
          password: form.password,
        }),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      setInstallToken('');
      setForm({ username: '', email: '', password: '', confirm_password: '' });
      await refreshAll();
      navigate('/admin', { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Installation failed.';
      if (msg.toLowerCase().includes('permanently disabled')) {
        setStep('locked');
      }
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  const themeToggleBtn = (
    <button
      type="button"
      onClick={toggleThemeMode}
      title={themeMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      className="fixed top-4 right-4 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shadow-sm transition"
    >
      {themeMode === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-indigo-600" />}
    </button>
  );

  if (step === 'locked') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        {themeToggleBtn}
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-7 sm:p-8 space-y-5 text-center shadow-sm dark:shadow-none">
          <div className="mx-auto h-11 w-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center text-slate-600 dark:text-slate-300">
            <Lock className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold tracking-tight">Admin Sign Up Permanently Locked</h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              The single Administrator slot has already been claimed. Nobody else can register an admin account on this deployment.
            </p>
          </div>
          <Link
            to="/admin"
            className="inline-flex items-center justify-center w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white hover:opacity-95 transition whitespace-nowrap"
          >
            Go to Admin Sign In
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
      {themeToggleBtn}
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-7 sm:p-8 space-y-6 shadow-sm dark:shadow-none">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="h-11 w-11 rounded-xl brand-btn flex items-center justify-center shrink-0">
              <ShieldCheck className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">
                {step === 'verify' ? 'Owner Verification' : 'Create Single Admin Account'}
              </h1>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                {site?.site_name || 'StarproSMM'} · 1 Admin Slot Available
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          This deployment permits <strong>1 Super Admin slot</strong>. Once you create your account, admin registration is permanently locked forever.
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {step === 'verify' ? (
          <form onSubmit={handleVerifyToken} autoComplete="off" className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Server Installation Token
              </label>
              <div className="relative">
                <input
                  type={showToken ? 'text' : 'password'}
                  required
                  autoComplete="off"
                  value={installToken}
                  onChange={(e) => setInstallToken(e.target.value)}
                  placeholder="Enter server ADMIN_SETUP_TOKEN"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? 'Hide token' : 'Show token'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 mt-1.5">
                Only the server owner with access to host environment variables can verify this step.
              </p>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60 transition"
            >
              {submitting ? 'Verifying Token...' : 'Verify Owner Token'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleCompleteInstall} autoComplete="off" className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Admin Username
              </label>
              <input
                type="text"
                required
                autoComplete="off"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                placeholder="Enter admin username"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Admin Email
              </label>
              <input
                type="email"
                required
                autoComplete="off"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="admin@yourdomain.com"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Password (minimum 8 characters)
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="Enter strong password"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Confirm Password
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
                value={form.confirm_password}
                onChange={(e) => setForm({ ...form, confirm_password: e.target.value })}
                placeholder="Re-enter password"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60 transition"
            >
              {submitting ? 'Claiming Admin Slot...' : 'Create Admin Account & Lock Setup'}
            </button>
          </form>
        )}

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          <Link to="/admin" className="text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-cyan-400 transition">
            Admin Sign In
          </Link>
          <Link to="/" className="text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-cyan-400 transition">
            Back to Storefront
          </Link>
        </div>
      </div>
    </div>
  );
}

export function AdminLoginPage() {
  const { site, user, adminInstall, themeMode, toggleThemeMode, refreshAll } = useApp();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleAdminSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: SafeUser; csrfToken: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      if (res.user.role !== 'superadmin' && res.user.role !== 'staff') {
        await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
        setError('This account does not have Super Admin or Staff privileges.');
        return;
      }
      setIdentifier('');
      setPassword('');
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

  const themeToggleBtn = (
    <button
      type="button"
      onClick={toggleThemeMode}
      title={themeMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      className="fixed top-4 right-4 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shadow-sm transition"
    >
      {themeMode === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-indigo-600" />}
    </button>
  );

  if (user && user.role !== 'superadmin' && user.role !== 'staff') {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        {themeToggleBtn}
        <div className="w-full max-w-md rounded-2xl border border-amber-500/30 bg-white dark:bg-slate-900/90 p-7 space-y-5 text-center shadow-sm dark:shadow-none">
          <div className="mx-auto h-11 w-11 rounded-xl border border-amber-500/30 bg-amber-500/10 flex items-center justify-center text-amber-600 dark:text-amber-300">
            <Lock className="h-5 w-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-bold tracking-tight">Administrator Access Required</h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              You are currently signed in as <span className="text-slate-900 dark:text-slate-200 font-semibold">{user.username}</span>.
              Sign out to authenticate with an administrator account.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void handleSwitchAccount()}
              className="rounded-xl brand-btn px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap"
            >
              Sign Out & Switch to Admin
            </button>
            <Link
              to="/new-order"
              className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Return to Storefront
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
      {themeToggleBtn}
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-7 sm:p-8 space-y-6 shadow-sm dark:shadow-none">
        <div className="flex items-center gap-3.5">
          <div className="h-11 w-11 rounded-xl brand-btn flex items-center justify-center shrink-0">
            <ShieldCheck className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Admin Console Sign In</h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {site?.site_name || 'StarproSMM'} · Restricted Management Portal
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleAdminSignIn} autoComplete="off" className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Admin ID or Email
            </label>
            <input
              type="text"
              required
              autoComplete="off"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Enter admin ID or email"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60 transition"
          >
            {submitting ? 'Verifying Credentials...' : 'Sign In to Admin Panel'}
          </button>
        </form>

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          {adminInstall.single_slot_remaining === 1 ? (
            <Link to="/admin/install" className="text-indigo-600 dark:text-cyan-400 font-semibold hover:underline transition">
              Claim Single Admin Slot
            </Link>
          ) : (
            <span className="text-slate-500">Admin setup locked</span>
          )}
          <Link to="/" className="text-slate-600 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-cyan-400 transition">
            Back to Storefront
          </Link>
        </div>
      </div>
    </div>
  );
}
