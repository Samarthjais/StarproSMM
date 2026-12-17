import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound, Mail, Sparkles } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import {
  exchangeSupabaseSession,
  getSupabaseBrowserClient,
  isSupabaseBrowserConfigured,
} from '@/lib/supabase';

interface SupabaseAuthCardSectionProps {
  mode: 'login' | 'signup';
  initialEmail?: string;
}

export function SupabaseAuthCardSection({
  mode,
  initialEmail = '',
}: SupabaseAuthCardSectionProps) {
  const { site, refreshAll } = useApp();
  const navigate = useNavigate();

  const runtimeCreds = {
    url: site?.supabase_url || undefined,
    publishableKey: site?.supabase_publishable_key || undefined,
  };
  const enabled =
    site?.supabase_auth_enabled !== false &&
    (Boolean(site?.supabase_auth_enabled) || isSupabaseBrowserConfigured(runtimeCreds));

  const [expanded, setExpanded] = useState(false);
  const [authMethod, setAuthMethod] = useState<'password' | 'magic_link'>('password');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!enabled) return;
    const hash = window.location.hash || '';
    const search = window.location.search || '';
    const hasCallbackToken =
      hash.includes('access_token=') ||
      hash.includes('type=magiclink') ||
      hash.includes('type=signup') ||
      new URLSearchParams(search).has('code');

    if (!hasCallbackToken) return;

    const client = getSupabaseBrowserClient(runtimeCreds);
    if (!client) return;

    let cancelled = false;
    setExpanded(true);
    setSubmitting(true);
    setError('');

    void client.auth
      .getSession()
      .then(async ({ data, error: sessionErr }) => {
        if (cancelled) return;
        if (sessionErr) {
          setError(sessionErr.message);
          return;
        }
        const token = data.session?.access_token;
        if (!token) return;
        await exchangeSupabaseSession(token);
        if (window.location.hash) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
        await refreshAll();
        navigate('/new-order', { replace: true });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Unable to complete Supabase sign-in callback.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setSubmitting(false);
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, site?.supabase_url, site?.supabase_publishable_key]);

  if (!enabled) {
    return null;
  }

  async function handleSupabaseSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    const client = getSupabaseBrowserClient(runtimeCreds);
    if (!client) {
      setError('Supabase browser client is not configured.');
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Please enter your email address.');
      return;
    }

    setSubmitting(true);
    try {
      if (authMethod === 'magic_link') {
        const redirectTo = `${window.location.origin}${mode === 'signup' ? '/signup' : '/login'}`;
        const { error: otpErr } = await client.auth.signInWithOtp({
          email: cleanEmail,
          options: { emailRedirectTo: redirectTo },
        });
        if (otpErr) {
          throw new Error(otpErr.message);
        }
        setNotice(`Magic link sent to ${cleanEmail}. Open the link in your email to finish signing in.`);
        return;
      }

      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }

      if (mode === 'signup') {
        const { data, error: signUpErr } = await client.auth.signUp({
          email: cleanEmail,
          password,
        });
        if (signUpErr) {
          throw new Error(signUpErr.message);
        }
        if (data.session?.access_token) {
          await exchangeSupabaseSession(data.session.access_token);
          await refreshAll();
          navigate('/new-order');
          return;
        }
        setNotice(
          `Supabase account created for ${cleanEmail}. Confirm your email inbox, then sign in.`
        );
        return;
      }

      const { data, error: signInErr } = await client.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (signInErr) {
        throw new Error(signInErr.message);
      }
      if (!data.session?.access_token) {
        throw new Error('Supabase did not return an active session token. Check email confirmation.');
      }
      await exchangeSupabaseSession(data.session.access_token);
      await refreshAll();
      navigate('/new-order');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Supabase authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="pt-2 space-y-3">
      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
        <span className="shrink mx-3 text-[11px] font-medium text-slate-500">or</span>
        <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
      </div>

      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/90 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-emerald-500/50 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors whitespace-nowrap"
        >
          <Sparkles className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            {mode === 'signup' ? 'Continue with Supabase Auth' : 'Sign in with Supabase'}
          </span>
        </button>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Supabase Auth</span>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setAuthMethod('password');
                  setError('');
                  setNotice('');
                }}
                className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                  authMethod === 'password'
                    ? 'bg-slate-900 text-white dark:bg-slate-800'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Password
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMethod('magic_link');
                  setError('');
                  setNotice('');
                }}
                className={`px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                  authMethod === 'magic_link'
                    ? 'bg-slate-900 text-white dark:bg-slate-800'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Magic Link
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {notice && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              {notice}
            </div>
          )}

          <form onSubmit={handleSupabaseSubmit} className="space-y-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Supabase Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 dark:focus:border-emerald-400 focus:outline-none"
              />
            </div>

            {authMethod === 'password' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-emerald-500 dark:focus:border-emerald-400 focus:outline-none"
                />
              </div>
            )}

            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {authMethod === 'magic_link' ? (
                  <Mail className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {submitting
                    ? 'Connecting...'
                    : authMethod === 'magic_link'
                      ? 'Send Magic Link'
                      : mode === 'signup'
                        ? 'Register via Supabase'
                        : 'Sign In via Supabase'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-800 px-2.5 py-2 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
