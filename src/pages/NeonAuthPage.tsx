import React, { useEffect, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { getNeonAuthClient } from '@/lib/neonAuth';

interface NeonUser {
  id: string;
  email: string;
  name?: string | null;
}

export function NeonAuthPage() {
  const { site } = useApp();
  const authClient = getNeonAuthClient(site?.neon_auth_url);

  const [mode, setMode] = useState<'signup' | 'signin'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [currentUser, setCurrentUser] = useState<NeonUser | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function loadSession() {
    if (!authClient) return;
    try {
      const res = await authClient.getSession();
      const u = (res as { data?: { user?: NeonUser } | null })?.data?.user ?? null;
      setCurrentUser(u);
    } catch {
      setCurrentUser(null);
    }
  }

  useEffect(() => {
    void loadSession();
  }, [site?.neon_auth_url]);

  if (!authClient) {
    return (
      <div className="max-w-md mx-auto py-8">
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-6 text-xs text-amber-800 dark:text-amber-200">
          Neon Auth is not configured yet. Run <code>neon deploy</code> and set{' '}
          <code>VITE_NEON_AUTH_URL</code> / <code>NEON_AUTH_BASE_URL</code>.
        </div>
      </div>
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!authClient) return;
    setError('');
    setStatus('');
    setLoading(true);
    try {
      if (mode === 'signup') {
        const res = await authClient.signUp.email({ email, password, name });
        const errObj = (res as { error?: { message?: string } | null })?.error;
        if (errObj) throw new Error(errObj.message || 'Sign-up failed.');
        setStatus('Account created with Neon Managed Better Auth!');
      } else {
        const res = await authClient.signIn.email({ email, password });
        const errObj = (res as { error?: { message?: string } | null })?.error;
        if (errObj) throw new Error(errObj.message || 'Sign-in failed.');
        setStatus('Signed in with Neon Managed Better Auth!');
      }
      await loadSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSignOut() {
    if (!authClient) return;
    await authClient.signOut();
    setCurrentUser(null);
    setStatus('Signed out.');
  }

  return (
    <div className="max-w-md mx-auto py-8 space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-6 space-y-5 shadow-xl dark:shadow-none">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Neon Auth (Better Auth)</h1>
          <div className="flex gap-1 text-xs">
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`px-2.5 py-1 rounded-lg ${mode === 'signup' ? 'brand-btn text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'}`}
            >
              Sign Up
            </button>
            <button
              type="button"
              onClick={() => setMode('signin')}
              className={`px-2.5 py-1 rounded-lg ${mode === 'signin' ? 'brand-btn text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'}`}
            >
              Sign In
            </button>
          </div>
        </div>

        {status && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
            {status}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {currentUser ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-1">
              <div className="text-slate-600 dark:text-slate-400">Signed in via Neon Auth as:</div>
              <div className="font-semibold text-sm text-cyan-700 dark:text-cyan-300">{currentUser.email}</div>
              {currentUser.name && <div className="text-slate-700 dark:text-slate-300">{currentUser.name}</div>}
              <div className="font-mono text-[11px] text-slate-500">ID: {currentUser.id}</div>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Sign Out
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
              </div>
            )}
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Password</label>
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
              disabled={loading}
              className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white"
            >
              {loading
                ? 'Please wait...'
                : mode === 'signup'
                ? 'Sign Up with Neon Auth'
                : 'Sign In with Neon Auth'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
