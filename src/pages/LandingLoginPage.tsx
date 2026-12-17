import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Zap, Shield, Code2, Headphones, ArrowRight, CheckCircle2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch, setCsrfToken } from '@/lib/api';
import { SupabaseAuthCardSection } from '@/components/SupabaseAuthCardSection';
import type { SafeUser } from '@shared/types';

export function LandingLoginPage() {
  const { site, user, refreshAll } = useApp();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    const dest = user.role === 'superadmin' || user.role === 'staff' ? '/admin' : '/new-order';
    return <Navigate to={dest} replace />;
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: SafeUser; csrfToken: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      if (res.csrfToken) setCsrfToken(res.csrfToken);
      await refreshAll();
      navigate(res.user.role === 'superadmin' || res.user.role === 'staff' ? '/admin' : '/new-order');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  const features = [
    {
      icon: Zap,
      title: 'Instant Automated Fulfillment',
      desc: 'Place single, bulk, drip-feed, or recurring subscription orders with real-time progress tracking.',
    },
    {
      icon: Code2,
      title: 'Reseller-Ready API v2',
      desc: 'Standard JSON REST endpoints for services, order creation, status polling, and refills.',
    },
    {
      icon: Shield,
      title: 'Hardened Security',
      desc: 'Scrypt password hashing, HttpOnly signed sessions, CSRF protection, and role-based access control.',
    },
    {
      icon: Headphones,
      title: '24/7 Ticket Support',
      desc: 'Integrated support desk with subject templates, order refill requests, and transparent refunds.',
    },
  ];

  return (
    <div className="space-y-12 py-4">
      <section className="grid lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-7 space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-1 text-xs font-medium text-cyan-700 dark:text-cyan-300">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Independent SMM Infrastructure • API v2 Ready</span>
          </div>
          <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight leading-tight text-slate-900 dark:text-white">
            Grow Every Channel Faster with <span className="brand-text">{site?.site_name || 'StarproSMM'}</span>
          </h1>
          <p className="text-slate-600 dark:text-slate-400 text-base sm:text-lg max-w-2xl">
            {site?.tagline ||
              'Fast, reliable social growth infrastructure — built for creators, agencies & resellers.'}
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/services"
              className="inline-flex items-center gap-2 rounded-xl brand-btn px-5 py-3 text-sm font-semibold text-white shadow-lg hover:opacity-95 transition"
            >
              Browse Services <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/signup"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/60 px-5 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition shadow-sm dark:shadow-none"
            >
              Create Free Account
            </Link>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-6 sm:p-7 shadow-xl dark:shadow-2xl space-y-5">
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">Sign in to {site?.site_name || 'StarproSMM'}</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Access your dashboard, orders, wallet, and API keys.
              </p>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Username or Email
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 dark:focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">Password</label>
                  <Link to="/reset-password" className="text-xs text-cyan-700 dark:text-cyan-400 hover:underline">
                    Forgot password?
                  </Link>
                </div>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white focus:border-cyan-500 dark:focus:border-cyan-400 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white shadow-md hover:opacity-95 disabled:opacity-60 transition"
              >
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>

            <SupabaseAuthCardSection mode="login" />

            {site?.registration_enabled !== false && (
              <p className="text-center text-xs text-slate-600 dark:text-slate-400">
                New to {site?.site_name || 'StarproSMM'}?{' '}
                <Link to="/signup" className="text-cyan-700 dark:text-cyan-400 font-semibold hover:underline">
                  Register an account
                </Link>
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {features.map((f) => {
          const Icon = f.icon;
          return (
            <div
              key={f.title}
              className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/50 p-5 space-y-2.5 shadow-sm dark:shadow-none"
            >
              <div className="h-10 w-10 rounded-xl brand-btn flex items-center justify-center">
                <Icon className="h-5 w-5 text-white" />
              </div>
              <h3 className="font-semibold text-sm text-slate-900 dark:text-white">{f.title}</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{f.desc}</p>
            </div>
          );
        })}
      </section>
    </div>
  );
}
