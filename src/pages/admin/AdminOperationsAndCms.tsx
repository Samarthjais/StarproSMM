import React, { useEffect, useState } from 'react';
import { Check, X, Upload, Download, Database, Trash2, Settings2, Plus, Copy } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';
import { useApp } from '@/context/AppContext';

interface AdminPaymentMethod {
  id: number;
  name: string;
  slug: string;
  type: 'manual_bank' | 'stripe' | 'coinbase' | 'paypal' | 'payeer' | 'razorpay' | 'custom';
  min_amount: number;
  max_amount: number;
  fee_pct: number;
  bonus_pct: number;
  instructions: string;
  is_active: boolean;
  sort_order: number;
  is_automated: boolean;
  is_configured: boolean;
  public_config: {
    mode?: 'live' | 'sandbox';
    currency?: 'USD' | 'INR';
    publishable_key?: string;
    key_id?: string;
    client_id?: string;
    upi_id?: string;
    upi_name?: string;
    wallet_address?: string;
    wallet_network?: string;
  };
  secrets_status: {
    secret_key_set?: boolean;
    webhook_secret_set?: boolean;
    key_secret_set?: boolean;
    client_secret_set?: boolean;
    api_key_set?: boolean;
  };
}

interface MethodEditorState {
  id: number | null;
  name: string;
  type: AdminPaymentMethod['type'];
  min_amount: string;
  max_amount: string;
  fee_pct: string;
  bonus_pct: string;
  sort_order: string;
  is_active: boolean;
  instructions: string;
  mode: 'live' | 'sandbox';
  currency: 'USD' | 'INR';
  publishable_key: string;
  secret_key: string;
  webhook_secret: string;
  key_id: string;
  key_secret: string;
  client_id: string;
  client_secret: string;
  api_key: string;
  upi_id: string;
  upi_name: string;
  wallet_address: string;
  wallet_network: string;
  secrets_status?: AdminPaymentMethod['secrets_status'];
}

function emptyEditor(type: AdminPaymentMethod['type'] = 'stripe'): MethodEditorState {
  const defaults: Record<AdminPaymentMethod['type'], { name: string; instructions: string }> = {
    stripe: {
      name: 'Stripe Card / Apple Pay',
      instructions: 'Pay securely by debit or credit card via Stripe Checkout. Funds are credited automatically.',
    },
    razorpay: {
      name: 'Razorpay (UPI / Cards / NetBanking)',
      instructions: 'Pay instantly via UPI, Cards, or NetBanking with Razorpay.',
    },
    paypal: {
      name: 'PayPal Checkout',
      instructions: 'Pay via PayPal balance or linked card. Wallet is credited upon completion.',
    },
    coinbase: {
      name: 'Coinbase Commerce (Crypto)',
      instructions: 'Pay with BTC, ETH, USDC, or LTC via Coinbase Commerce. Credited after confirmation.',
    },
    manual_bank: {
      name: 'Bank Transfer',
      instructions: 'Transfer to one of the bank accounts shown and submit your reference ID.',
    },
    payeer: {
      name: 'Payeer Transfer',
      instructions: 'Send funds to our Payeer account and enter your transaction ID.',
    },
    custom: {
      name: 'UPI / Direct Crypto Wallet',
      instructions: 'Transfer directly to the listed UPI ID or crypto wallet and submit your transaction reference.',
    },
  };
  return {
    id: null,
    name: defaults[type].name,
    type,
    min_amount: '5',
    max_amount: '5000',
    fee_pct: '0',
    bonus_pct: '0',
    sort_order: '10',
    is_active: true,
    instructions: defaults[type].instructions,
    mode: 'live',
    currency: 'USD',
    publishable_key: '',
    secret_key: '',
    webhook_secret: '',
    key_id: '',
    key_secret: '',
    client_id: '',
    client_secret: '',
    api_key: '',
    upi_id: '',
    upi_name: '',
    wallet_address: '',
    wallet_network: '',
  };
}

export function AdminPaymentsTab() {
  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);
  const [methods, setMethods] = useState<AdminPaymentMethod[]>([]);
  const [banks, setBanks] = useState<Array<Record<string, unknown>>>([]);
  const [bankForm, setBankForm] = useState({ bank_name: '', account_holder: '', account_number: '', iban: '' });
  const [editor, setEditor] = useState<MethodEditorState | null>(null);
  const [savingMethod, setSavingMethod] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      const [p, m, b] = await Promise.all([
        apiFetch<{ payments: typeof payments }>('/api/admin/payments'),
        apiFetch<{ methods: AdminPaymentMethod[] }>('/api/admin/payment-methods'),
        apiFetch<{ banks: typeof banks }>('/api/admin/bank-accounts'),
      ]);
      setPayments(p.payments);
      setMethods(m.methods);
      setBanks(b.banks);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load payment records.' });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function actPayment(id: number, action: 'approve' | 'reject') {
    setMsg(null);
    try {
      await apiFetch(`/api/admin/payments/${id}/${action}`, { method: 'POST' });
      setMsg({ ok: true, text: `Deposit #${id} ${action}d.` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : `Unable to ${action} payment.` });
    }
  }

  async function toggleMethod(id: number, active: boolean) {
    setMsg(null);
    try {
      await apiFetch(`/api/admin/payment-methods/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: !active }),
      });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update gateway.' });
    }
  }

  function openEditMethod(m: AdminPaymentMethod) {
    setEditor({
      id: m.id,
      name: m.name,
      type: m.type,
      min_amount: String(m.min_amount),
      max_amount: String(m.max_amount),
      fee_pct: String(m.fee_pct),
      bonus_pct: String(m.bonus_pct),
      sort_order: String(m.sort_order),
      is_active: m.is_active,
      instructions: m.instructions || '',
      mode: m.public_config?.mode || 'live',
      currency: m.public_config?.currency || 'USD',
      publishable_key: m.public_config?.publishable_key || '',
      secret_key: '',
      webhook_secret: '',
      key_id: m.public_config?.key_id || '',
      key_secret: '',
      client_id: m.public_config?.client_id || '',
      client_secret: '',
      api_key: '',
      upi_id: m.public_config?.upi_id || '',
      upi_name: m.public_config?.upi_name || '',
      wallet_address: m.public_config?.wallet_address || '',
      wallet_network: m.public_config?.wallet_network || '',
      secrets_status: m.secrets_status,
    });
  }

  async function saveMethod(e: React.FormEvent) {
    e.preventDefault();
    if (!editor) return;
    setSavingMethod(true);
    setMsg(null);

    const payload = {
      name: editor.name,
      type: editor.type,
      min_amount: Number(editor.min_amount),
      max_amount: Number(editor.max_amount),
      fee_pct: Number(editor.fee_pct || 0),
      bonus_pct: Number(editor.bonus_pct || 0),
      sort_order: Number(editor.sort_order || 10),
      is_active: editor.is_active,
      instructions: editor.instructions,
      config: {
        mode: editor.mode,
        currency: editor.currency,
        publishable_key: editor.publishable_key,
        secret_key: editor.secret_key || undefined,
        webhook_secret: editor.webhook_secret || undefined,
        key_id: editor.key_id,
        key_secret: editor.key_secret || undefined,
        client_id: editor.client_id,
        client_secret: editor.client_secret || undefined,
        api_key: editor.api_key || undefined,
        upi_id: editor.upi_id,
        upi_name: editor.upi_name,
        wallet_address: editor.wallet_address,
        wallet_network: editor.wallet_network,
      },
    };

    try {
      if (editor.id) {
        await apiFetch(`/api/admin/payment-methods/${editor.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setMsg({ ok: true, text: `Gateway "${editor.name}" saved.` });
      } else {
        await apiFetch('/api/admin/payment-methods', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setMsg({ ok: true, text: `Gateway "${editor.name}" created.` });
      }
      setEditor(null);
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to save payment gateway.' });
    } finally {
      setSavingMethod(false);
    }
  }

  async function deleteMethod(id: number, name: string) {
    setMsg(null);
    try {
      await apiFetch(`/api/admin/payment-methods/${id}`, { method: 'DELETE' });
      if (editor?.id === id) setEditor(null);
      setMsg({ ok: true, text: `Payment method "${name}" deleted.` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to delete payment method.' });
    }
  }

  async function addBank(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/admin/bank-accounts', { method: 'POST', body: JSON.stringify(bankForm) });
      setBankForm({ bank_name: '', account_holder: '', account_number: '', iban: '' });
      setMsg({ ok: true, text: 'Bank account added.' });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to add bank account.' });
    }
  }

  async function deleteBank(id: unknown) {
    setMsg(null);
    try {
      await apiFetch(`/api/admin/bank-accounts/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to remove bank account.' });
    }
  }

  const webhookBase = typeof window !== 'undefined' ? window.location.origin : '';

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

      {/* Payment Gateways Configuration Panel */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-4 text-xs shadow-sm dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold text-sm text-slate-900 dark:text-white">Payment Gateways & Methods</h2>
            <p className="text-slate-600 dark:text-slate-400 text-[11px]">
              Configure Stripe, Razorpay, PayPal, Coinbase Commerce, UPI, Crypto Wallets, or Bank Transfer.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(['stripe', 'razorpay', 'paypal', 'coinbase', 'custom'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setEditor(emptyEditor(t))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 hover:border-cyan-500/50 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3 w-3 text-cyan-600 dark:text-cyan-400" /> Add {t === 'custom' ? 'UPI / Crypto' : t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
              <tr>
                <th className="p-3">Gateway</th>
                <th className="p-3">Type</th>
                <th className="p-3 text-right">Limits (USD)</th>
                <th className="p-3 text-right">Fee / Bonus</th>
                <th className="p-3">Credentials</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
              {methods.map((m) => (
                <tr key={m.id} className="hover:bg-slate-100 dark:hover:bg-slate-900/60">
                  <td className="p-3 font-semibold text-slate-900 dark:text-slate-100">{m.name}</td>
                  <td className="p-3 font-mono text-slate-700 dark:text-slate-300">{m.type}</td>
                  <td className="p-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    ${m.min_amount.toFixed(0)} – ${m.max_amount.toFixed(0)}
                  </td>
                  <td className="p-3 text-right font-mono tabular-nums">
                    <span className="text-slate-500 dark:text-slate-400">{m.fee_pct}% fee</span> /{' '}
                    <span className="text-emerald-700 dark:text-emerald-300">+{m.bonus_pct}%</span>
                  </td>
                  <td className="p-3">
                    {m.is_automated ? (
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          m.is_configured
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {m.is_configured ? 'Keys Configured' : 'Needs API Keys'}
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">Manual Review</span>
                    )}
                  </td>
                  <td className="p-3">
                    <button
                      type="button"
                      onClick={() => void toggleMethod(m.id, m.is_active)}
                      className={`rounded-md px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                        m.is_active ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {m.is_active ? 'Enabled' : 'Disabled'}
                    </button>
                  </td>
                  <td className="p-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditMethod(m)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <Settings2 className="h-3 w-3 text-cyan-600 dark:text-cyan-400" /> Configure
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteMethod(m.id, m.name)}
                        className="rounded-lg border border-rose-500/30 p-1 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                        title="Delete Gateway"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {editor && (
          <form onSubmit={saveMethod} className="rounded-xl border border-indigo-500/40 bg-slate-50 dark:bg-slate-950 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-sm text-cyan-700 dark:text-cyan-300">
                {editor.id ? `Configure Gateway #${editor.id} (${editor.type})` : `New ${editor.type} Gateway`}
              </div>
              <button type="button" onClick={() => setEditor(null)} className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Display Name</label>
                <input
                  required
                  value={editor.name}
                  onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Min (USD)</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  value={editor.min_amount}
                  onChange={(e) => setEditor({ ...editor, min_amount: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 tabular-nums text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Max (USD)</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  value={editor.max_amount}
                  onChange={(e) => setEditor({ ...editor, max_amount: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 tabular-nums text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Fee %</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={editor.fee_pct}
                  onChange={(e) => setEditor({ ...editor, fee_pct: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 tabular-nums text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Bonus %</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={editor.bonus_pct}
                  onChange={(e) => setEditor({ ...editor, bonus_pct: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 tabular-nums text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {editor.type === 'stripe' && (
              <div className="grid sm:grid-cols-3 gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Stripe Publishable Key (optional)</label>
                  <input
                    value={editor.publishable_key}
                    onChange={(e) => setEditor({ ...editor, publishable_key: e.target.value })}
                    placeholder="pk_live_..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Stripe Secret Key {editor.secrets_status?.secret_key_set ? '(Saved)' : '*'}
                  </label>
                  <input
                    type="password"
                    value={editor.secret_key}
                    onChange={(e) => setEditor({ ...editor, secret_key: e.target.value })}
                    placeholder={editor.secrets_status?.secret_key_set ? 'Saved — leave blank to keep' : 'sk_live_...'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Webhook Signing Secret {editor.secrets_status?.webhook_secret_set ? '(Saved)' : ''}
                  </label>
                  <input
                    type="password"
                    value={editor.webhook_secret}
                    onChange={(e) => setEditor({ ...editor, webhook_secret: e.target.value })}
                    placeholder={editor.secrets_status?.webhook_secret_set ? 'Saved — leave blank to keep' : 'whsec_...'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                {editor.id && (
                  <div className="sm:col-span-3 flex items-center justify-between rounded-lg bg-slate-100 dark:bg-slate-900 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="font-mono truncate">
                      Webhook URL: {webhookBase}/api/webhooks/stripe/{editor.id}
                    </span>
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard?.writeText(`${webhookBase}/api/webhooks/stripe/${editor.id}`)}
                      className="inline-flex items-center gap-1 text-cyan-700 dark:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
                    >
                      <Copy className="h-3 w-3" /> Copy
                    </button>
                  </div>
                )}
              </div>
            )}

            {editor.type === 'razorpay' && (
              <div className="grid sm:grid-cols-4 gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Razorpay Key ID *</label>
                  <input
                    value={editor.key_id}
                    onChange={(e) => setEditor({ ...editor, key_id: e.target.value })}
                    placeholder="rzp_live_..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Razorpay Key Secret {editor.secrets_status?.key_secret_set ? '(Saved)' : '*'}
                  </label>
                  <input
                    type="password"
                    value={editor.key_secret}
                    onChange={(e) => setEditor({ ...editor, key_secret: e.target.value })}
                    placeholder={editor.secrets_status?.key_secret_set ? 'Saved — leave blank to keep' : 'Key Secret'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Webhook Secret {editor.secrets_status?.webhook_secret_set ? '(Saved)' : ''}
                  </label>
                  <input
                    type="password"
                    value={editor.webhook_secret}
                    onChange={(e) => setEditor({ ...editor, webhook_secret: e.target.value })}
                    placeholder={editor.secrets_status?.webhook_secret_set ? 'Saved — leave blank to keep' : 'Optional webhook secret'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Checkout Currency</label>
                  <select
                    value={editor.currency}
                    onChange={(e) => setEditor({ ...editor, currency: e.target.value as 'USD' | 'INR' })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                  >
                    <option value="USD">USD</option>
                    <option value="INR">INR (auto-converted)</option>
                  </select>
                </div>
                {editor.id && (
                  <div className="sm:col-span-4 flex items-center justify-between rounded-lg bg-slate-100 dark:bg-slate-900 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="font-mono truncate">
                      Webhook URL: {webhookBase}/api/webhooks/razorpay/{editor.id}
                    </span>
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard?.writeText(`${webhookBase}/api/webhooks/razorpay/${editor.id}`)}
                      className="inline-flex items-center gap-1 text-cyan-700 dark:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
                    >
                      <Copy className="h-3 w-3" /> Copy
                    </button>
                  </div>
                )}
              </div>
            )}

            {editor.type === 'paypal' && (
              <div className="grid sm:grid-cols-3 gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Environment</label>
                  <select
                    value={editor.mode}
                    onChange={(e) => setEditor({ ...editor, mode: e.target.value as 'live' | 'sandbox' })}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                  >
                    <option value="live">Live Production</option>
                    <option value="sandbox">Sandbox Testing</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">PayPal Client ID *</label>
                  <input
                    value={editor.client_id}
                    onChange={(e) => setEditor({ ...editor, client_id: e.target.value })}
                    placeholder="PayPal Client ID"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    PayPal Client Secret {editor.secrets_status?.client_secret_set ? '(Saved)' : '*'}
                  </label>
                  <input
                    type="password"
                    value={editor.client_secret}
                    onChange={(e) => setEditor({ ...editor, client_secret: e.target.value })}
                    placeholder={editor.secrets_status?.client_secret_set ? 'Saved — leave blank to keep' : 'PayPal Secret'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            )}

            {editor.type === 'coinbase' && (
              <div className="grid sm:grid-cols-2 gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Coinbase Commerce API Key {editor.secrets_status?.api_key_set ? '(Saved)' : '*'}
                  </label>
                  <input
                    type="password"
                    value={editor.api_key}
                    onChange={(e) => setEditor({ ...editor, api_key: e.target.value })}
                    placeholder={editor.secrets_status?.api_key_set ? 'Saved — leave blank to keep' : 'Coinbase API Key'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Webhook Shared Secret {editor.secrets_status?.webhook_secret_set ? '(Saved)' : ''}
                  </label>
                  <input
                    type="password"
                    value={editor.webhook_secret}
                    onChange={(e) => setEditor({ ...editor, webhook_secret: e.target.value })}
                    placeholder={editor.secrets_status?.webhook_secret_set ? 'Saved — leave blank to keep' : 'Webhook Shared Secret'}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                {editor.id && (
                  <div className="sm:col-span-2 flex items-center justify-between rounded-lg bg-slate-100 dark:bg-slate-900 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="font-mono truncate">
                      Webhook URL: {webhookBase}/api/webhooks/coinbase/{editor.id}
                    </span>
                    <button
                      type="button"
                      onClick={() => void navigator.clipboard?.writeText(`${webhookBase}/api/webhooks/coinbase/${editor.id}`)}
                      className="inline-flex items-center gap-1 text-cyan-700 dark:text-cyan-300 hover:underline whitespace-nowrap shrink-0"
                    >
                      <Copy className="h-3 w-3" /> Copy
                    </button>
                  </div>
                )}
              </div>
            )}

            {(editor.type === 'custom' || editor.type === 'manual_bank' || editor.type === 'payeer') && (
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">UPI ID (optional)</label>
                  <input
                    value={editor.upi_id}
                    onChange={(e) => setEditor({ ...editor, upi_id: e.target.value })}
                    placeholder="merchant@upi"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">UPI Payee Name</label>
                  <input
                    value={editor.upi_name}
                    onChange={(e) => setEditor({ ...editor, upi_name: e.target.value })}
                    placeholder="StarproSMM"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Crypto Wallet Address</label>
                  <input
                    value={editor.wallet_address}
                    onChange={(e) => setEditor({ ...editor, wallet_address: e.target.value })}
                    placeholder="T... / 0x..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Crypto Network</label>
                  <input
                    value={editor.wallet_network}
                    onChange={(e) => setEditor({ ...editor, wallet_network: e.target.value })}
                    placeholder="USDT (TRC20)"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Customer Instructions</label>
              <textarea
                rows={2}
                value={editor.instructions}
                onChange={(e) => setEditor({ ...editor, instructions: e.target.value })}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={editor.is_active}
                  onChange={(e) => setEditor({ ...editor, is_active: e.target.checked })}
                />
                Show on customer Add Funds page
              </label>
              <button
                type="submit"
                disabled={savingMethod}
                className="rounded-xl brand-btn px-4 py-2 font-semibold text-white disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {savingMethod ? 'Saving...' : 'Save Gateway Configuration'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Deposit History & Approvals */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
            <tr>
              <th className="p-3">ID</th>
              <th className="p-3">User</th>
              <th className="p-3">Method</th>
              <th className="p-3 text-right">Amount</th>
              <th className="p-3 text-right">Credited</th>
              <th className="p-3">Ref</th>
              <th className="p-3">Status</th>
              <th className="p-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {payments.map((p) => (
              <tr key={String(p.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                <td className="p-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">#{String(p.id)}</td>
                <td className="p-3 text-slate-900 dark:text-slate-100">{String(p.username)}</td>
                <td className="p-3 text-slate-700 dark:text-slate-300">{String(p.method_name)}</td>
                <td className="p-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">${Number(p.amount).toFixed(2)}</td>
                <td className="p-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-300 font-semibold">
                  ${Number(p.total_credited).toFixed(2)}
                </td>
                <td className="p-3 font-mono max-w-[180px] truncate text-slate-700 dark:text-slate-300">{String(p.transaction_ref)}</td>
                <td className="p-3"><StatusBadge status={String(p.status)} /></td>
                <td className="p-3">
                  {p.status === 'pending' && (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void actPayment(Number(p.id), 'approve')}
                        className="rounded-lg bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 px-2 py-1 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <Check className="h-3 w-3" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void actPayment(Number(p.id), 'reject')}
                        className="rounded-lg bg-rose-500/15 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300 px-2 py-1 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                      >
                        <X className="h-3 w-3" /> Reject
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {payments.length === 0 && (
              <tr>
                <td colSpan={8} className="p-6 text-center text-slate-500 dark:text-slate-400">
                  No deposits recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Bank Accounts */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
        <div className="font-semibold text-sm text-slate-900 dark:text-white">Bank Accounts (for Manual Bank Transfers)</div>
        <form onSubmit={addBank} className="grid sm:grid-cols-5 gap-2">
          <input required placeholder="Bank Name" value={bankForm.bank_name} onChange={(e) => setBankForm({ ...bankForm, bank_name: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <input required placeholder="Account Holder" value={bankForm.account_holder} onChange={(e) => setBankForm({ ...bankForm, account_holder: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <input required placeholder="Account Number" value={bankForm.account_number} onChange={(e) => setBankForm({ ...bankForm, account_number: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <input placeholder="IBAN / Routing" value={bankForm.iban} onChange={(e) => setBankForm({ ...bankForm, iban: e.target.value })} className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <button type="submit" className="rounded-xl brand-btn py-2 px-4 font-semibold text-white whitespace-nowrap shrink-0">Add Bank Account</button>
        </form>
        {banks.map((b) => (
          <div key={String(b.id)} className="flex justify-between items-center border-t border-slate-200 dark:border-slate-800 pt-2 text-slate-700 dark:text-slate-300">
            <span>{String(b.bank_name)} — {String(b.account_holder)} — <span className="font-mono">{String(b.account_number)}</span></span>
            <button type="button" onClick={() => void deleteBank(b.id)} className="text-rose-600 dark:text-rose-400"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminTicketsTab() {
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [selected, setSelected] = useState<Record<string, unknown> | null>(null);
  const [messages, setMessages] = useState<Array<Record<string, unknown>>>([]);
  const [reply, setReply] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      const res = await apiFetch<{ tickets: typeof tickets }>('/api/admin/tickets');
      setTickets(res.tickets);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load tickets.' });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function open(id: number) {
    setMsg(null);
    try {
      const res = await apiFetch<{ ticket: Record<string, unknown>; messages: typeof messages }>(`/api/admin/tickets/${id}`);
      setSelected(res.ticket);
      setMessages(res.messages);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to open ticket.' });
    }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setMsg(null);
    try {
      await apiFetch(`/api/admin/tickets/${selected.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: reply }),
      });
      setReply('');
      await open(Number(selected.id));
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to send reply.' });
    }
  }

  async function closeTicket() {
    if (!selected) return;
    setMsg(null);
    try {
      await apiFetch(`/api/admin/tickets/${selected.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'closed' }),
      });
      setMsg({ ok: true, text: `Ticket #${selected.id} closed.` });
      await open(Number(selected.id));
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to close ticket.' });
    }
  }

  return (
    <div className="space-y-4">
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
      <div className="grid lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 space-y-2">
          {tickets.map((t) => (
            <button key={String(t.id)} type="button" onClick={() => void open(Number(t.id))} className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3 flex justify-between items-center text-xs shadow-sm dark:shadow-none hover:border-cyan-500/40">
              <div className="truncate">
                <div className="font-semibold truncate text-slate-900 dark:text-white">#{String(t.id)} {String(t.subject)}</div>
                <div className="text-slate-500 dark:text-slate-400">{String(t.username)}</div>
              </div>
              <StatusBadge status={String(t.status)} />
            </button>
          ))}
          {tickets.length === 0 && <div className="text-xs text-slate-500 dark:text-slate-400">No support tickets.</div>}
        </div>
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 flex flex-col min-h-[360px] shadow-sm dark:shadow-none">
          {selected ? (
            <>
              <div className="flex justify-between items-center pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="font-bold text-sm text-slate-900 dark:text-white">#{String(selected.id)} {String(selected.subject)}</div>
                <button type="button" onClick={() => void closeTicket()} className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800">Close Ticket</button>
              </div>
              <div className="flex-1 py-3 space-y-2 overflow-y-auto text-xs">
                {messages.map((m) => (
                  <div key={String(m.id)} className={`rounded-xl p-3 ${m.is_staff ? 'bg-indigo-500/10 dark:bg-indigo-500/15 border border-indigo-500/30' : 'bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800'}`}>
                    <div className="font-semibold text-cyan-700 dark:text-cyan-300 mb-1">{m.is_staff ? String(m.staff_name) : String(selected.username)}</div>
                    <div className="text-slate-800 dark:text-slate-200">{String(m.message)}</div>
                  </div>
                ))}
              </div>
              <form onSubmit={sendReply} className="pt-3 border-t border-slate-200 dark:border-slate-800 flex gap-2">
                <input required value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Staff reply..." className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white" />
                <button type="submit" className="rounded-xl brand-btn px-4 py-2 text-xs font-semibold text-white">Send</button>
              </form>
            </>
          ) : (
            <div className="m-auto text-xs text-slate-500 dark:text-slate-400">Select a ticket to reply.</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminAppearanceTab() {
  const { setThemeMode, refreshAll } = useApp();
  const [pages, setPages] = useState<Array<{ slug: string; title: string; content: string }>>([]);
  const [posts, setPosts] = useState<Array<Record<string, unknown>>>([]);
  const [news, setNews] = useState<Array<Record<string, unknown>>>([]);
  const [brand, setBrand] = useState<Record<string, string>>({});
  const [newsForm, setNewsForm] = useState({ badge: 'Update', title: '', content: '' });
  const [blogForm, setBlogForm] = useState({ title: '', excerpt: '', content: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      const [cms, st] = await Promise.all([
        apiFetch<{ pages: typeof pages; posts: typeof posts; news: typeof news }>('/api/admin/cms'),
        apiFetch<{ settings: Record<string, string> }>('/api/admin/settings'),
      ]);
      setPages(cms.pages);
      setPosts(cms.posts);
      setNews(cms.news);
      setBrand(st.settings);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load CMS settings.' });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function saveBranding(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(brand) });
      if (brand.theme_mode === 'light' || brand.theme_mode === 'dark') {
        setThemeMode(brand.theme_mode);
      }
      await refreshAll();
      setMsg({ ok: true, text: 'Branding & default theme saved.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to save branding.' });
    }
  }

  async function uploadAsset(target: 'logo_url' | 'favicon_url', file: File) {
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append('target', target);
      fd.append('file', file);
      const res = await apiFetch<{ url: string }>('/api/admin/settings/upload', {
        method: 'POST',
        body: fd,
      });
      setBrand((prev) => ({ ...prev, [target]: res.url }));
      await refreshAll();
      setMsg({ ok: true, text: `Uploaded ${target}.` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Upload failed.' });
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

      <form onSubmit={saveBranding} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-4 text-xs shadow-sm dark:shadow-none">
        <div className="font-bold text-sm text-slate-900 dark:text-white">Brand Identity & Theme</div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Website Name</label>
            <input value={brand.site_name || ''} onChange={(e) => setBrand({ ...brand, site_name: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">SEO Page Title</label>
            <input value={brand.site_title || ''} onChange={(e) => setBrand({ ...brand, site_title: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Tagline</label>
            <input value={brand.tagline || ''} onChange={(e) => setBrand({ ...brand, tagline: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Footer Text</label>
            <input value={brand.footer_text || ''} onChange={(e) => setBrand({ ...brand, footer_text: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Default Website UI Theme</label>
            <select
              value={brand.theme_mode === 'light' ? 'light' : 'dark'}
              onChange={(e) => setBrand({ ...brand, theme_mode: e.target.value })}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="dark">Dark Mode (Default)</option>
              <option value="light">Light Mode</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Primary Color</label>
              <input type="color" value={brand.primary_color || '#6366f1'} onChange={(e) => setBrand({ ...brand, primary_color: e.target.value })} className="h-9 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-1" />
            </div>
            <div>
              <label className="block text-slate-600 dark:text-slate-400 mb-1">Accent Color</label>
              <input type="color" value={brand.accent_color || '#06b6d4'} onChange={(e) => setBrand({ ...brand, accent_color: e.target.value })} className="h-9 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-1" />
            </div>
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Upload Logo (PNG/WEBP/JPG)</label>
            <label className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200">
              <Upload className="h-3.5 w-3.5" /> Choose Logo
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void uploadAsset('logo_url', e.target.files[0])} />
            </label>
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Upload Favicon</label>
            <label className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200">
              <Upload className="h-3.5 w-3.5" /> Choose Favicon
              <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void uploadAsset('favicon_url', e.target.files[0])} />
            </label>
          </div>
        </div>
        <button type="submit" className="rounded-xl brand-btn px-5 py-2 font-semibold text-white">Save Branding & Theme</button>
      </form>

      {/* CMS Pages */}
      <div className="grid lg:grid-cols-2 gap-4">
        {pages.map((p) => (
          <div key={p.slug} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2 text-xs shadow-sm dark:shadow-none">
            <div className="font-bold text-slate-900 dark:text-white">Page: /{p.slug}</div>
            <input
              value={p.title}
              onChange={(e) => setPages((prev) => prev.map((x) => (x.slug === p.slug ? { ...x, title: e.target.value } : x)))}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            />
            <textarea
              rows={5}
              value={p.content}
              onChange={(e) => setPages((prev) => prev.map((x) => (x.slug === p.slug ? { ...x, content: e.target.value } : x)))}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 font-mono text-slate-900 dark:text-white"
            />
            <button
              type="button"
              onClick={async () => {
                setMsg(null);
                try {
                  await apiFetch(`/api/admin/pages/${p.slug}`, { method: 'PUT', body: JSON.stringify(p) });
                  setMsg({ ok: true, text: `Saved /${p.slug}.` });
                } catch (err) {
                  setMsg({ ok: false, text: err instanceof Error ? err.message : `Unable to save /${p.slug}.` });
                }
              }}
              className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-1.5 text-cyan-700 dark:text-cyan-300"
            >
              Save /{p.slug}
            </button>
          </div>
        ))}
      </div>

      {/* Announcements & Blog */}
      <div className="grid lg:grid-cols-2 gap-4 text-xs">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 shadow-sm dark:shadow-none">
          <div className="font-bold text-sm text-slate-900 dark:text-white">Publish Announcement</div>
          <input placeholder="Badge (e.g. Update)" value={newsForm.badge} onChange={(e) => setNewsForm({ ...newsForm, badge: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <input placeholder="Title" value={newsForm.title} onChange={(e) => setNewsForm({ ...newsForm, title: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <textarea rows={2} placeholder="Message" value={newsForm.content} onChange={(e) => setNewsForm({ ...newsForm, content: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 text-slate-900 dark:text-white" />
          <button
            type="button"
            onClick={async () => {
              setMsg(null);
              try {
                await apiFetch('/api/admin/news', { method: 'POST', body: JSON.stringify(newsForm) });
                setNewsForm({ badge: 'Update', title: '', content: '' });
                setMsg({ ok: true, text: 'Announcement published.' });
                await load();
              } catch (err) {
                setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to post announcement.' });
              }
            }}
            className="rounded-xl brand-btn px-4 py-2 font-semibold text-white"
          >
            Post Announcement
          </button>
          {news.map((n) => (
            <div key={String(n.id)} className="flex justify-between items-center border-t border-slate-200 dark:border-slate-800 pt-2 text-slate-700 dark:text-slate-300">
              <span>{String(n.title)}</span>
              <button
                type="button"
                onClick={async () => {
                  setMsg(null);
                  try {
                    await apiFetch(`/api/admin/news/${n.id}`, { method: 'DELETE' });
                    await load();
                  } catch (err) {
                    setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to delete announcement.' });
                  }
                }}
                className="text-rose-600 dark:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 shadow-sm dark:shadow-none">
          <div className="font-bold text-sm text-slate-900 dark:text-white">Publish Blog Post</div>
          <input placeholder="Post Title" value={blogForm.title} onChange={(e) => setBlogForm({ ...blogForm, title: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <input placeholder="Short Excerpt" value={blogForm.excerpt} onChange={(e) => setBlogForm({ ...blogForm, excerpt: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          <textarea rows={2} placeholder="HTML / Content" value={blogForm.content} onChange={(e) => setBlogForm({ ...blogForm, content: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 text-slate-900 dark:text-white" />
          <button
            type="button"
            onClick={async () => {
              setMsg(null);
              try {
                await apiFetch('/api/admin/blog', { method: 'POST', body: JSON.stringify(blogForm) });
                setBlogForm({ title: '', excerpt: '', content: '' });
                setMsg({ ok: true, text: 'Blog post published.' });
                await load();
              } catch (err) {
                setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to publish blog post.' });
              }
            }}
            className="rounded-xl brand-btn px-4 py-2 font-semibold text-white"
          >
            Publish Post
          </button>
          {posts.map((p) => (
            <div key={String(p.id)} className="flex justify-between items-center border-t border-slate-200 dark:border-slate-800 pt-2 text-slate-700 dark:text-slate-300">
              <span>{String(p.title)}</span>
              <button
                type="button"
                onClick={async () => {
                  setMsg(null);
                  try {
                    await apiFetch(`/api/admin/blog/${p.id}`, { method: 'DELETE' });
                    await load();
                  } catch (err) {
                    setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to delete blog post.' });
                  }
                }}
                className="text-rose-600 dark:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminSettingsTab() {
  const { refreshAll } = useApp();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [modules, setModules] = useState<Array<{ key: string; name: string; description: string; enabled: number }>>([]);
  const [smtpPassInput, setSmtpPassInput] = useState('');
  const [testEmail, setTestEmail] = useState('');
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      const res = await apiFetch<{ settings: Record<string, string>; modules: typeof modules }>('/api/admin/settings');
      setSettings(res.settings);
      setModules(res.modules);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load settings.' });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const payload: Record<string, string> = { ...settings };
      delete payload.smtp_pass_configured;
      if (smtpPassInput.trim()) {
        payload.smtp_pass = smtpPassInput.trim();
      }
      await apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) });
      setSmtpPassInput('');
      await Promise.all([load(), refreshAll()]);
      setMsg({ ok: true, text: 'Settings updated.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update settings.' });
    }
  }

  async function runTestSmtp() {
    if (!testEmail.trim()) {
      setMsg({ ok: false, text: 'Enter a recipient email address to test SMTP.' });
      return;
    }
    setTestingSmtp(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ sent?: boolean; reason?: string; error?: string }>('/api/admin/settings/test-smtp', {
        method: 'POST',
        body: JSON.stringify({ to: testEmail.trim() }),
      });
      if (res.sent) {
        setMsg({ ok: true, text: `Test email sent to ${testEmail.trim()}.` });
      } else {
        setMsg({ ok: false, text: res.reason || res.error || 'SMTP test did not deliver email.' });
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'SMTP test failed.' });
    } finally {
      setTestingSmtp(false);
    }
  }

  async function toggleModule(key: string, enabled: boolean) {
    setMsg(null);
    try {
      await apiFetch(`/api/admin/modules/${key}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !enabled }),
      });
      await Promise.all([load(), refreshAll()]);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update module.' });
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
      <form onSubmit={save} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-4 text-xs shadow-sm dark:shadow-none">
        <div className="font-bold text-sm text-slate-900 dark:text-white">General, Contact, Social & SMTP Settings</div>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Contact Email</label>
            <input value={settings.contact_email || ''} onChange={(e) => setSettings({ ...settings, contact_email: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Support Phone</label>
            <input value={settings.support_phone || ''} onChange={(e) => setSettings({ ...settings, support_phone: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Telegram URL</label>
            <input value={settings.telegram_url || ''} onChange={(e) => setSettings({ ...settings, telegram_url: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">WhatsApp URL</label>
            <input value={settings.whatsapp_url || ''} onChange={(e) => setSettings({ ...settings, whatsapp_url: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Instagram URL</label>
            <input value={settings.instagram_url || ''} onChange={(e) => setSettings({ ...settings, instagram_url: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Referral Commission (%)</label>
            <input type="number" step="0.1" min="0" value={settings.referral_commission_pct || '5'} onChange={(e) => setSettings({ ...settings, referral_commission_pct: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">Child Panel Price ($/mo)</label>
            <input type="number" step="0.01" min="1" value={settings.child_panel_price || '25'} onChange={(e) => setSettings({ ...settings, child_panel_price: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">SMTP Host</label>
            <input value={settings.smtp_host || ''} onChange={(e) => setSettings({ ...settings, smtp_host: e.target.value })} placeholder="smtp.example.com" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">SMTP Port</label>
            <input type="number" value={settings.smtp_port || '587'} onChange={(e) => setSettings({ ...settings, smtp_port: e.target.value })} placeholder="587" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">SMTP User</label>
            <input value={settings.smtp_user || ''} onChange={(e) => setSettings({ ...settings, smtp_user: e.target.value })} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">SMTP Password</label>
            <input
              type="password"
              value={smtpPassInput}
              onChange={(e) => setSmtpPassInput(e.target.value)}
              placeholder={settings.smtp_pass_configured === '1' ? 'Configured (leave blank to keep)' : 'Enter SMTP password'}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            />
          </div>
          <div>
            <label className="block text-slate-600 dark:text-slate-400 mb-1">SMTP From Address</label>
            <input value={settings.smtp_from || ''} onChange={(e) => setSettings({ ...settings, smtp_from: e.target.value })} placeholder="no-reply@example.com" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white" />
          </div>
        </div>
        <div className="flex flex-wrap gap-4 pt-1 text-slate-700 dark:text-slate-300">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={settings.registration_enabled !== '0'} onChange={(e) => setSettings({ ...settings, registration_enabled: e.target.checked ? '1' : '0' })} />
            <span>Allow New Registrations</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={settings.ticket_system_enabled !== '0'} onChange={(e) => setSettings({ ...settings, ticket_system_enabled: e.target.checked ? '1' : '0' })} />
            <span>Support Tickets</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={settings.transfer_funds_enabled !== '0'} onChange={(e) => setSettings({ ...settings, transfer_funds_enabled: e.target.checked ? '1' : '0' })} />
            <span>Fund Transfers</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={settings.referral_enabled !== '0'} onChange={(e) => setSettings({ ...settings, referral_enabled: e.target.checked ? '1' : '0' })} />
            <span>Affiliates</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={settings.child_panel_enabled !== '0'} onChange={(e) => setSettings({ ...settings, child_panel_enabled: e.target.checked ? '1' : '0' })} />
            <span>Child Panels</span>
          </label>
          <label className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
            <input type="checkbox" checked={settings.maintenance_mode === '1'} onChange={(e) => setSettings({ ...settings, maintenance_mode: e.target.checked ? '1' : '0' })} />
            <span>Maintenance Mode</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button type="submit" className="rounded-xl brand-btn px-5 py-2 font-semibold text-white">Save Settings</button>
          <div className="flex items-center gap-2">
            <input
              type="email"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="test@example.com"
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 w-52 text-slate-900 dark:text-white"
            />
            <button
              type="button"
              disabled={testingSmtp}
              onClick={() => void runTestSmtp()}
              className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
            >
              {testingSmtp ? 'Sending...' : 'Send Test Email'}
            </button>
          </div>
        </div>
      </form>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 text-xs shadow-sm dark:shadow-none">
        <div className="font-bold text-sm text-slate-900 dark:text-white">Platform Modules</div>
        <div className="grid sm:grid-cols-2 gap-3">
          {modules.map((m) => (
            <div key={m.key} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">{m.name}</div>
                <div className="text-slate-600 dark:text-slate-400">{m.description}</div>
              </div>
              <button type="button" onClick={() => void toggleModule(m.key, m.enabled === 1)} className={`rounded-full px-3 py-1 shrink-0 ${m.enabled === 1 ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'}`}>
                {m.enabled === 1 ? 'ON' : 'OFF'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminChildPanelsTab() {
  const [panels, setPanels] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch<{ panels: typeof panels }>('/api/admin/child-panels');
      setPanels(res.panels);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load child panels.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function updateStatus(id: number, status: string) {
    setMsg(null);
    try {
      await apiFetch(`/api/admin/child-panels/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      setMsg({ ok: true, text: `Child panel #${id} marked ${status}.` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to update child panel.' });
    }
  }

  return (
    <div className="space-y-4">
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
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
            <tr>
              <th className="p-3">ID</th>
              <th className="p-3">Domain</th>
              <th className="p-3">Owner</th>
              <th className="p-3">Admin User</th>
              <th className="p-3">Currency</th>
              <th className="p-3">Price</th>
              <th className="p-3">Status</th>
              <th className="p-3">Created</th>
              <th className="p-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {panels.map((p) => {
              const panelId = Number(p.id);
              return (
                <tr key={panelId} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="p-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">#{panelId}</td>
                  <td className="p-3 font-semibold text-cyan-700 dark:text-cyan-300">{String(p.domain)}</td>
                  <td className="p-3 text-slate-800 dark:text-slate-200">{String(p.username)}</td>
                  <td className="p-3 font-mono text-slate-700 dark:text-slate-300">{String(p.admin_username)}</td>
                  <td className="p-3 text-slate-700 dark:text-slate-300">{String(p.currency_code)}</td>
                  <td className="p-3 tabular-nums text-slate-800 dark:text-slate-200">${Number(p.price_monthly).toFixed(2)}/mo</td>
                  <td className="p-3"><StatusBadge status={String(p.status)} /></td>
                  <td className="p-3 text-slate-500 dark:text-slate-400 tabular-nums">{String(p.created_at).slice(0, 10)}</td>
                  <td className="p-3">
                    <select
                      value={String(p.status)}
                      onChange={(e) => void updateStatus(panelId, e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-xs text-slate-900 dark:text-white"
                    >
                      {['pending', 'active', 'suspended', 'canceled'].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
            {!loading && panels.length === 0 && (
              <tr>
                <td colSpan={9} className="p-6 text-center text-slate-500 dark:text-slate-400">
                  No child panel orders submitted yet.
                </td>
              </tr>
            )}
            {loading && panels.length === 0 && (
              <tr>
                <td colSpan={9} className="p-6 text-center text-slate-500 dark:text-slate-400">
                  Loading child panels...
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminLogsTab() {
  const [activity, setActivity] = useState<Array<Record<string, unknown>>>([]);
  const [guard, setGuard] = useState<Array<Record<string, unknown>>>([]);
  const [backups, setBackups] = useState<Array<{ filename: string; size: number; created_at: string }>>([]);
  const [dialect, setDialect] = useState<'sqlite' | 'postgres'>('sqlite');
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      const [logs, bks] = await Promise.all([
        apiFetch<{ activity: typeof activity; guard: typeof guard }>('/api/admin/logs'),
        apiFetch<{ backups: typeof backups; dialect?: 'sqlite' | 'postgres' }>('/api/admin/backups'),
      ]);
      setActivity(logs.activity);
      setGuard(logs.guard);
      setBackups(bks.backups);
      if (bks.dialect) setDialect(bks.dialect);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load logs and backups.' });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function createBackup() {
    setCreating(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ filename: string }>('/api/admin/backups', { method: 'POST' });
      setMsg({ ok: true, text: `Snapshot created: ${res.filename}` });
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to create snapshot.' });
    } finally {
      setCreating(false);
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
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
        <div className="flex items-center justify-between gap-3">
          <div className="font-bold text-sm flex items-center gap-2 text-slate-900 dark:text-white">
            <Database className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <span>{dialect === 'postgres' ? 'Database Snapshots (PostgreSQL JSON)' : 'Database Backups (SQLite)'}</span>
          </div>
          <button
            type="button"
            disabled={creating}
            onClick={() => void createBackup()}
            className="rounded-xl brand-btn px-3.5 py-2 font-semibold text-white disabled:opacity-60"
          >
            {creating
              ? 'Creating...'
              : dialect === 'postgres'
                ? 'Export JSON Snapshot'
                : 'Create SQLite Snapshot'}
          </button>
        </div>
        {backups.map((b) => (
          <div key={b.filename} className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 pt-2 text-slate-700 dark:text-slate-300">
            <span className="font-mono">{b.filename} ({(b.size / 1024).toFixed(1)} KB)</span>
            <a href={`/api/admin/backups/${b.filename}`} download={b.filename} className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 hover:underline">
              <Download className="h-3.5 w-3.5" /> Download
            </a>
          </div>
        ))}
        {backups.length === 0 && <div className="text-slate-500 dark:text-slate-400">No backups created yet.</div>}
      </div>

      <div className="grid lg:grid-cols-2 gap-4 text-xs">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2 max-h-96 overflow-y-auto shadow-sm dark:shadow-none">
          <div className="font-bold text-sm text-slate-900 dark:text-white">Security Guard Logs</div>
          {guard.map((g) => (
            <div key={String(g.id)} className="border-t border-slate-200 dark:border-slate-800 pt-2">
              <div className="flex justify-between">
                <span className="font-semibold text-amber-700 dark:text-amber-300">{String(g.event_type)}</span>
                <span className="text-slate-500">{String(g.created_at).slice(0, 16)}</span>
              </div>
              <div className="text-slate-600 dark:text-slate-400">{String(g.details)} ({String(g.ip_address)})</div>
            </div>
          ))}
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2 max-h-96 overflow-y-auto shadow-sm dark:shadow-none">
          <div className="font-bold text-sm text-slate-900 dark:text-white">Activity Logs</div>
          {activity.map((a) => (
            <div key={String(a.id)} className="border-t border-slate-200 dark:border-slate-800 pt-2">
              <div className="flex justify-between">
                <span className="font-semibold text-cyan-700 dark:text-cyan-300">{String(a.action)}</span>
                <span className="text-slate-500">{String(a.created_at).slice(0, 16)}</span>
              </div>
              <div className="text-slate-600 dark:text-slate-400">{String(a.username || 'system')}: {String(a.details)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
