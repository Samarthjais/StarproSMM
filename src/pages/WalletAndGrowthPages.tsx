import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Copy,
  Check,
  KeyRound,
  CreditCard,
  ShieldCheck,
  Loader2,
  ShieldOff,
  RefreshCw,
  Activity,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';
import type { CurrencyItem } from '@shared/types';

interface CustomerPaymentMethod {
  id: number;
  name: string;
  slug: string;
  type: 'manual_bank' | 'stripe' | 'coinbase' | 'paypal' | 'payeer' | 'razorpay' | 'custom';
  min_amount: number;
  max_amount: number;
  fee_pct: number;
  bonus_pct: number;
  instructions: string;
  supported_currencies?: string[];
  is_automated: boolean;
  is_configured: boolean;
  public_config?: {
    mode?: 'live' | 'sandbox';
    currency?: 'USD' | 'INR';
    key_id?: string;
    upi_id?: string;
    upi_name?: string;
    wallet_address?: string;
    wallet_network?: string;
  };
}

interface DepositHistoryRow {
  id: number;
  method_name: string;
  amount: number;
  bonus_amount: number;
  fee_amount: number;
  total_credited: number;
  original_amount?: number;
  original_currency?: string;
  exchange_rate?: number;
  converted_amount?: number;
  settlement_currency?: string;
  transaction_ref: string;
  payment_reference: string;
  proof_note: string;
  proof_image_data?: string;
  failure_reason?: string;
  status: string;
  created_at: string;
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as unknown as { Razorpay?: unknown }).Razorpay) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function depositStatusLabel(status: string, failureReason?: string): string {
  const s = status.toLowerCase();
  if (s === 'completed') return 'Approved';
  if (s === 'rejected' && failureReason && failureReason.startsWith('Reversed:')) return 'Reversed';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function defaultAmountForCurrency(cur?: CurrencyItem): string {
  if (!cur) return '500';
  const minD = Number(cur.min_deposit ?? 1);
  const maxD = Number(cur.max_deposit ?? 100000);
  const suggested =
    cur.code.toUpperCase() === 'INR' || cur.code.toUpperCase() === 'NPR'
      ? 500
      : cur.code.toUpperCase() === 'PKR' || cur.code.toUpperCase() === 'BDT'
        ? 1500
        : cur.code.toUpperCase() === 'AED'
          ? 100
          : 25;
  const clamped = Math.min(maxD, Math.max(minD, suggested));
  return String(Number(clamped.toFixed(Number(cur.decimal_places ?? 2))));
}

export function AddFundsPage() {
  const {
    user,
    site,
    currencies: ctxCurrencies,
    formatMoney,
    formatCurrencyAmount,
    refreshAll,
  } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const [methods, setMethods] = useState<CustomerPaymentMethod[]>([]);
  const [depositCurrencies, setDepositCurrencies] = useState<CurrencyItem[]>([]);
  const [selectedCurrencyCode, setSelectedCurrencyCode] = useState<string>(site?.default_currency || 'INR');
  const [banks, setBanks] = useState<Array<Record<string, unknown>>>([]);
  const [deposits, setDeposits] = useState<DepositHistoryRow[]>([]);
  const [loadingMethods, setLoadingMethods] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [methodId, setMethodId] = useState<number>(0);
  const [amount, setAmount] = useState('500');
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [proofImage, setProofImage] = useState('');
  const [proofFileName, setProofFileName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [verifyingReturn, setVerifyingReturn] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string; refCode?: string } | null>(null);

  async function loadDepositHistory() {
    setLoadingHistory(true);
    try {
      const txRes = await apiFetch<{ payments: DepositHistoryRow[] }>('/api/panel/funds/transactions');
      setDeposits(txRes.payments || []);
    } catch {
      // Keep non-fatal if only methods loaded
    } finally {
      setLoadingHistory(false);
    }
  }

  useEffect(() => {
    setLoadingMethods(true);
    void Promise.all([
      apiFetch<{
        methods: CustomerPaymentMethod[];
        banks: typeof banks;
        currencies?: CurrencyItem[];
      }>('/api/panel/funds/methods'),
      apiFetch<{ payments: DepositHistoryRow[] }>('/api/panel/funds/transactions'),
    ])
      .then(([res, txRes]) => {
        const activeDepositCurrencies =
          res.currencies && res.currencies.length > 0
            ? res.currencies
            : ctxCurrencies.filter(
                (c) => Number(c.is_active) === 1 && Number(c.deposit_enabled ?? 1) === 1
              );
        const defaultCur =
          activeDepositCurrencies.find((c) => Number(c.is_default) === 1) ||
          activeDepositCurrencies.find((c) => c.code === (site?.default_currency || 'INR')) ||
          activeDepositCurrencies[0];

        setMethods(res.methods);
        setDepositCurrencies(activeDepositCurrencies);
        if (defaultCur) {
          setSelectedCurrencyCode(defaultCur.code);
          setAmount(defaultAmountForCurrency(defaultCur));
        }
        setBanks(res.banks);
        setDeposits(txRes.payments || []);

        const curCode = defaultCur?.code || 'INR';
        const firstCompat =
          res.methods.find(
            (m) =>
              !m.supported_currencies ||
              m.supported_currencies.length === 0 ||
              m.supported_currencies.includes(curCode)
          ) || res.methods[0];
        if (firstCompat) setMethodId(Number(firstCompat.id));
      })
      .catch((err) => {
        setMsg({
          ok: false,
          text: err instanceof Error ? err.message : 'Unable to load payment methods.',
        });
      })
      .finally(() => {
        setLoadingMethods(false);
        setLoadingHistory(false);
      });
  }, []);

  useEffect(() => {
    const paymentId = Number(searchParams.get('payment_id') || 0);
    const statusParam = searchParams.get('status');
    const sessionId = searchParams.get('session_id') || undefined;
    const paypalToken = searchParams.get('token') || undefined;

    if (!paymentId || !statusParam) return;

    if (statusParam === 'cancelled') {
      void apiFetch('/api/panel/funds/verify', {
        method: 'POST',
        body: JSON.stringify({
          payment_id: paymentId,
          mark_failed: true,
          failure_reason: 'Customer cancelled checkout before completion.',
        }),
      })
        .catch(() => {})
        .finally(() => {
          setMsg({ ok: false, text: `Checkout #${paymentId} was cancelled before completion.` });
          setSearchParams({}, { replace: true });
          void loadDepositHistory();
        });
      return;
    }

    if (statusParam === 'success') {
      setVerifyingReturn(true);
      void apiFetch<{ status: string; message: string }>('/api/panel/funds/verify', {
        method: 'POST',
        body: JSON.stringify({
          payment_id: paymentId,
          session_id: sessionId,
          paypal_order_id: paypalToken,
        }),
      })
        .then(async (res) => {
          setMsg({ ok: res.status === 'completed', text: res.message });
          if (res.status === 'completed') {
            await refreshAll();
          }
          await loadDepositHistory();
        })
        .catch((err) => {
          setMsg({
            ok: false,
            text: err instanceof Error ? err.message : 'Unable to verify payment status.',
          });
        })
        .finally(() => {
          setVerifyingReturn(false);
          setSearchParams({}, { replace: true });
        });
    }
  }, [searchParams, setSearchParams, refreshAll]);

  const selectedCurrency =
    depositCurrencies.find((c) => c.code === selectedCurrencyCode) ||
    depositCurrencies[0] || {
      id: 0,
      code: 'INR',
      name: 'Indian Rupee',
      symbol: '₹',
      decimal_places: 2,
      symbol_position: 'prefix' as const,
      rate_to_usd: 84,
      min_deposit: 50,
      max_deposit: 500000,
      deposit_enabled: 1,
      is_default: 1,
      is_active: 1,
    };

  const compatibleMethods = methods.filter(
    (m) =>
      !m.supported_currencies ||
      m.supported_currencies.length === 0 ||
      m.supported_currencies.includes(selectedCurrency.code)
  );

  const selected =
    compatibleMethods.find((m) => Number(m.id) === methodId) || compatibleMethods[0];

  function handleCurrencyChange(nextCode: string) {
    setSelectedCurrencyCode(nextCode);
    setMsg(null);
    const nextCur = depositCurrencies.find((c) => c.code === nextCode);
    setAmount(defaultAmountForCurrency(nextCur));
    const nextCompatible = methods.filter(
      (m) =>
        !m.supported_currencies ||
        m.supported_currencies.length === 0 ||
        m.supported_currencies.includes(nextCode)
    );
    if (nextCompatible.length > 0 && !nextCompatible.some((m) => Number(m.id) === methodId)) {
      setMethodId(Number(nextCompatible[0].id));
    }
  }

  const numericAmount = Math.max(0, Number(amount || 0));
  const exchangeRate = selectedCurrency.code === 'USD' ? 1 : Number(selectedCurrency.rate_to_usd || 1);
  const convertedUsd =
    selectedCurrency.code === 'USD'
      ? Number(numericAmount.toFixed(2))
      : Number((numericAmount / (exchangeRate > 0 ? exchangeRate : 1)).toFixed(2));
  const feeAmount = selected ? Number(((convertedUsd * Number(selected.fee_pct || 0)) / 100).toFixed(2)) : 0;
  const bonusAmount = selected ? Number(((convertedUsd * Number(selected.bonus_pct || 0)) / 100).toFixed(2)) : 0;
  const netCreditUsd = Math.max(0, Number((convertedUsd + bonusAmount - feeAmount).toFixed(2)));

  const curMin = Number(selectedCurrency.min_deposit ?? 0);
  const curMax = Number(selectedCurrency.max_deposit ?? 500_000_000);
  const currencyOutOfRange = numericAmount <= 0 || numericAmount < curMin || numericAmount > curMax;
  const methodOutOfRange =
    Boolean(selected) &&
    (convertedUsd < Number(selected!.min_amount) - 0.01 ||
      convertedUsd > Number(selected!.max_amount) + 0.01);
  const outOfRange = currencyOutOfRange || methodOutOfRange;

  function copyValue(key: string, val: string) {
    void navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1500);
  }

  function handleReceiptFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      setProofImage('');
      setProofFileName('');
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setMsg({ ok: false, text: 'Receipt screenshot must be PNG, JPEG, or WebP format.' });
      e.target.value = '';
      return;
    }
    if (file.size > 1_400_000) {
      setMsg({ ok: false, text: 'Receipt screenshot must be under 1.4 MB.' });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProofImage(reader.result);
        setProofFileName(file.name);
      }
    };
    reader.readAsDataURL(file);
  }

  async function submitDeposit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    if (currencyOutOfRange) {
      setMsg({
        ok: false,
        text: `Amount must be between ${formatCurrencyAmount(curMin, selectedCurrency.code)} and ${formatCurrencyAmount(curMax, selectedCurrency.code)} for ${selectedCurrency.code}.`,
      });
      return;
    }
    if (methodOutOfRange) {
      setMsg({
        ok: false,
        text: `${selected.name} accepts deposits equivalent to $${selected.min_amount}–$${selected.max_amount} USD (current conversion: $${convertedUsd.toFixed(2)} USD).`,
      });
      return;
    }
    setMsg(null);
    setSubmitting(true);

    try {
      if (selected.is_automated) {
        const res = await apiFetch<{
          action: 'redirect' | 'razorpay_modal';
          paymentId: number;
          paymentReference: string;
          totalCredited: number;
          originalAmount?: number;
          originalCurrency?: string;
          exchangeRate?: number;
          checkoutUrl?: string;
          keyId?: string;
          orderId?: string;
          amountSubunits?: number;
          currency?: string;
          methodName?: string;
        }>('/api/panel/funds/checkout', {
          method: 'POST',
          body: JSON.stringify({
            method_id: Number(selected.id),
            amount: Number(amount),
            currency: selectedCurrency.code,
          }),
        });

        await loadDepositHistory();

        if (res.action === 'redirect' && res.checkoutUrl) {
          window.location.assign(res.checkoutUrl);
          return;
        }

        if (res.action === 'razorpay_modal') {
          const loaded = await loadRazorpayCheckoutScript();
          const RazorpayCtor = (
            window as unknown as {
              Razorpay?: new (opts: Record<string, unknown>) => { open: () => void };
            }
          ).Razorpay;
          if (!loaded || !RazorpayCtor) {
            throw new Error('Unable to load Razorpay Checkout script. Please check your browser connection.');
          }
          const rzp = new RazorpayCtor({
            key: res.keyId,
            amount: res.amountSubunits,
            currency: res.currency || selectedCurrency.code || 'INR',
            name: 'StarproSMM',
            description: `Wallet Deposit ${res.paymentReference || `#${res.paymentId}`} (${res.originalAmount ?? amount} ${res.originalCurrency || selectedCurrency.code})`,
            order_id: res.orderId,
            prefill: {
              email: user?.email || '',
              name: user?.username || '',
            },
            modal: {
              ondismiss: () => {
                void apiFetch('/api/panel/funds/verify', {
                  method: 'POST',
                  body: JSON.stringify({
                    payment_id: res.paymentId,
                    mark_failed: true,
                    failure_reason: 'Razorpay checkout popup dismissed.',
                  }),
                })
                  .catch(() => {})
                  .finally(() => void loadDepositHistory());
              },
            },
            handler: async (rzpResp: {
              razorpay_order_id: string;
              razorpay_payment_id: string;
              razorpay_signature: string;
            }) => {
              setVerifyingReturn(true);
              try {
                const verifyRes = await apiFetch<{ status: string; message: string }>(
                  '/api/panel/funds/verify',
                  {
                    method: 'POST',
                    body: JSON.stringify({
                      payment_id: res.paymentId,
                      razorpay_order_id: rzpResp.razorpay_order_id,
                      razorpay_payment_id: rzpResp.razorpay_payment_id,
                      razorpay_signature: rzpResp.razorpay_signature,
                    }),
                  }
                );
                setMsg({
                  ok: verifyRes.status === 'completed',
                  text: verifyRes.message,
                  refCode: res.paymentReference,
                });
                if (verifyRes.status === 'completed') {
                  await refreshAll();
                }
                await loadDepositHistory();
              } catch (verifyErr) {
                setMsg({
                  ok: false,
                  text: verifyErr instanceof Error ? verifyErr.message : 'Razorpay verification failed.',
                });
              } finally {
                setVerifyingReturn(false);
              }
            },
          });
          rzp.open();
          return;
        }
      } else {
        const res = await apiFetch<{
          paymentId: number;
          paymentReference: string;
          totalCredited: number;
          originalAmount?: number;
          originalCurrency?: string;
          exchangeRate?: number;
        }>('/api/panel/funds/deposit', {
          method: 'POST',
          body: JSON.stringify({
            method_id: Number(selected.id),
            amount: Number(amount),
            currency: selectedCurrency.code,
            transaction_ref: ref,
            proof_note: note,
            proof_image_data: proofImage || undefined,
          }),
        });
        setMsg({
          ok: true,
          refCode: res.paymentReference,
          text: `Deposit request #${res.paymentId} submitted (${formatCurrencyAmount(res.originalAmount ?? Number(amount), res.originalCurrency || selectedCurrency.code)} → $${Number(res.totalCredited).toFixed(2)} USD locked @ ${Number(res.exchangeRate ?? exchangeRate).toFixed(4)} upon admin approval).`,
        });
        setRef('');
        setNote('');
        setProofImage('');
        setProofFileName('');
        await loadDepositHistory();
      }
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Payment initiation failed.' });
      await loadDepositHistory();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-4 shadow-sm dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Add Funds</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Available Balance: <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">{formatMoney(user?.balance || 0)}</span>
              </p>
            </div>
            {verifyingReturn && (
              <span className="inline-flex items-center gap-1.5 text-xs text-cyan-700 dark:text-cyan-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Confirming payment...
              </span>
            )}
          </div>

          {msg && (
            <div
              className={`rounded-xl border p-3 text-xs space-y-1 ${
                msg.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <div>{msg.text}</div>
              {msg.refCode && (
                <div className="font-mono text-[11px] flex items-center gap-2">
                  <span>Payment Reference: {msg.refCode}</span>
                  <button
                    type="button"
                    onClick={() => copyValue('msg-ref', msg.refCode!)}
                    className="underline hover:opacity-80"
                  >
                    {copiedKey === 'msg-ref' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
            </div>
          )}

          {loadingMethods ? (
            <div className="py-6 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading payment methods...
            </div>
          ) : methods.length === 0 ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300">
              No active payment methods are currently available. Please contact support to fund your wallet.
            </div>
          ) : (
            <form onSubmit={submitDeposit} className="space-y-4">
              {depositCurrencies.length > 0 && (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs text-slate-700 dark:text-slate-300 font-medium">
                      Deposit Currency
                    </label>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      1 USD = {exchangeRate.toFixed(selectedCurrency.code === 'USD' ? 2 : 4)} {selectedCurrency.code}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {depositCurrencies.map((c) => {
                      const activeCur = c.code === selectedCurrency.code;
                      return (
                        <button
                          key={c.code}
                          type="button"
                          onClick={() => handleCurrencyChange(c.code)}
                          className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                            activeCur
                              ? 'brand-btn text-white border-transparent shadow-sm'
                              : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-cyan-500/50'
                          }`}
                        >
                          <span className="font-mono font-semibold">{c.symbol} {c.code}</span>
                          <span className={`ml-1.5 text-[10px] ${activeCur ? 'text-white/85' : 'text-slate-500 dark:text-slate-400'}`}>
                            {c.name || ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1.5">
                  Payment Method ({selectedCurrency.code})
                </label>
                {compatibleMethods.length === 0 ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                    No active payment methods accept {selectedCurrency.code}. Switch currency above to view available gateways.
                  </div>
                ) : (
                  <select
                    value={selected?.id ?? methodId}
                    onChange={(e) => setMethodId(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                  >
                    {compatibleMethods.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} (Eq. ${m.min_amount}–${m.max_amount} USD
                        {m.bonus_pct > 0 ? ` • +${m.bonus_pct}% Bonus` : ''}
                        {m.fee_pct > 0 ? ` • ${m.fee_pct}% Fee` : ''})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {selected && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3.5 text-xs text-slate-700 dark:text-slate-300 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-cyan-700 dark:text-cyan-300">
                      {selected.is_automated ? (
                        <>
                          <CreditCard className="h-3.5 w-3.5" /> Instant Automated Checkout
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-3.5 w-3.5" /> Manual Verification Deposit
                        </>
                      )}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {selectedCurrency.code} Limit: {formatCurrencyAmount(curMin, selectedCurrency.code)} – {formatCurrencyAmount(curMax, selectedCurrency.code)}
                    </span>
                  </div>
                  {selected.instructions && <p className="text-slate-700 dark:text-slate-300">{selected.instructions}</p>}
                  {selected.is_automated && !selected.is_configured && (
                    <p className="text-amber-700 dark:text-amber-300">
                      This gateway is enabled but still awaiting API credentials from the administrator.
                    </p>
                  )}
                  {selected.public_config?.upi_id && (
                    <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
                      <div>
                        <div className="text-slate-500 dark:text-slate-400 text-[11px]">
                          UPI ID {selected.public_config.upi_name ? `(${selected.public_config.upi_name})` : ''}
                        </div>
                        <div className="font-mono text-cyan-700 dark:text-cyan-300">{selected.public_config.upi_id}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyValue('upi', selected.public_config?.upi_id || '')}
                        className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-300"
                      >
                        {copiedKey === 'upi' ? <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  )}
                  {selected.public_config?.wallet_address && (
                    <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
                      <div className="min-w-0 pr-2">
                        <div className="text-slate-500 dark:text-slate-400 text-[11px]">
                          Crypto Address {selected.public_config.wallet_network ? `• ${selected.public_config.wallet_network}` : ''}
                        </div>
                        <div className="font-mono text-cyan-700 dark:text-cyan-300 truncate">{selected.public_config.wallet_address}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyValue('wallet', selected.public_config?.wallet_address || '')}
                        className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-300 shrink-0"
                      >
                        {copiedKey === 'wallet' ? <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs text-slate-700 dark:text-slate-300">
                    Payable Amount ({selectedCurrency.code} {selectedCurrency.symbol})
                  </label>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Min {formatCurrencyAmount(curMin, selectedCurrency.code)} · Max {formatCurrencyAmount(curMax, selectedCurrency.code)}
                  </span>
                </div>
                <input
                  type="number"
                  step={Number(selectedCurrency.decimal_places ?? 2) === 0 ? '1' : '0.01'}
                  min={curMin}
                  max={curMax}
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono tabular-nums text-slate-900 dark:text-white"
                />
                {currencyOutOfRange && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                    Enter an amount between {formatCurrencyAmount(curMin, selectedCurrency.code)} and {formatCurrencyAmount(curMax, selectedCurrency.code)}.
                  </p>
                )}
                {!currencyOutOfRange && methodOutOfRange && selected && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                    {selected.name} accepts deposits between ${selected.min_amount} and ${selected.max_amount} USD equivalent (yours is ${convertedUsd.toFixed(2)} USD).
                  </p>
                )}
              </div>

              {selected && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                    <span className="text-slate-600 dark:text-slate-400">
                      Locked Conversion Rate:{' '}
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        1 USD = {exchangeRate.toFixed(selectedCurrency.code === 'USD' ? 2 : 4)} {selectedCurrency.code}
                      </span>
                    </span>
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      Payable: {formatCurrencyAmount(numericAmount, selectedCurrency.code)} → ${convertedUsd.toFixed(2)} USD
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <div className="text-slate-600 dark:text-slate-400">Gateway Fee (USD)</div>
                      <div className="font-mono tabular-nums text-slate-800 dark:text-slate-200">-${feeAmount.toFixed(2)}</div>
                    </div>
                    <div>
                      <div className="text-slate-600 dark:text-slate-400">Bonus (USD)</div>
                      <div className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300">+${bonusAmount.toFixed(2)}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-slate-600 dark:text-slate-400">Wallet Credit</div>
                      <div className="font-mono tabular-nums font-bold text-cyan-700 dark:text-cyan-300">
                        ${netCreditUsd.toFixed(2)} USD
                      </div>
                      {selectedCurrency.code !== 'USD' && (
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          ≈ {formatCurrencyAmount(netCreditUsd * exchangeRate, selectedCurrency.code)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {!selected?.is_automated && (
                <>
                  <div>
                    <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1.5">
                      Transaction ID / UTR Reference *
                    </label>
                    <input
                      type="text"
                      required
                      value={ref}
                      onChange={(e) => setRef(e.target.value)}
                      placeholder="UTR-1234567890"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1.5">
                        Payment Notes (optional)
                      </label>
                      <input
                        type="text"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Sender name or timestamp"
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1.5">
                        Receipt Screenshot (optional)
                      </label>
                      <div className="flex items-center gap-2">
                        <label className="flex-1 cursor-pointer inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-xs text-slate-700 dark:text-slate-300 hover:border-cyan-500/60">
                          <Upload className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                          <span className="truncate">{proofFileName || 'Upload PNG / JPG / WebP'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={handleReceiptFileChange}
                            className="hidden"
                          />
                        </label>
                        {proofImage && (
                          <button
                            type="button"
                            onClick={() => {
                              setProofImage('');
                              setProofFileName('');
                            }}
                            className="rounded-xl border border-slate-300 dark:border-slate-700 p-2 text-slate-500 hover:text-rose-500"
                            title="Remove Receipt"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}

              <button
                type="submit"
                disabled={
                  submitting ||
                  !selected ||
                  compatibleMethods.length === 0 ||
                  outOfRange ||
                  (selected.is_automated && !selected.is_configured)
                }
                className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {submitting
                  ? 'Processing...'
                  : selected?.is_automated
                  ? `Pay ${formatCurrencyAmount(numericAmount, selectedCurrency.code)} with ${selected.name}`
                  : `Submit Deposit (${formatCurrencyAmount(numericAmount, selectedCurrency.code)})`}
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 shadow-sm dark:shadow-none">
            <h2 className="font-bold text-base text-slate-900 dark:text-white">Bank Accounts</h2>
            {banks.map((b) => (
              <div key={String(b.id)} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 text-xs space-y-1 text-slate-700 dark:text-slate-300">
                <div className="font-semibold text-cyan-700 dark:text-cyan-300">{String(b.bank_name)}</div>
                <div>Holder: {String(b.account_holder)}</div>
                <div className="flex items-center justify-between">
                  <span>Account: <span className="font-mono">{String(b.account_number)}</span></span>
                  <button
                    type="button"
                    onClick={() => copyValue(`bank-${b.id}`, String(b.account_number))}
                    className="text-slate-500 dark:text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-300"
                  >
                    {copiedKey === `bank-${b.id}` ? <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {Boolean(b.iban) && <div>IBAN: <span className="font-mono">{String(b.iban)}</span></div>}
              </div>
            ))}
            {banks.length === 0 && (
              <div className="text-xs text-slate-500 dark:text-slate-400">No bank accounts listed. Use online gateways or contact support.</div>
            )}
          </div>
        </div>
      </div>

      {/* Inline Deposit History */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 shadow-sm dark:shadow-none">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Deposit History</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Track payment references, verification statuses, and credited wallet amounts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDepositHistory()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingHistory ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
              <tr>
                <th className="p-3">Reference</th>
                <th className="p-3">Date</th>
                <th className="p-3">Method</th>
                <th className="p-3">UTR / Txn ID</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3 text-right">Credited</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
              {deposits.map((p) => {
                const origCur = (p.original_currency || 'USD').toUpperCase();
                const origAmt = Number(p.original_amount ?? p.amount);
                const lockedRate = Number(p.exchange_rate ?? 1);
                return (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="p-3 font-mono text-slate-900 dark:text-slate-100">
                      <div>{p.payment_reference || `PAY-${p.id}`}</div>
                      <div className="text-[10px] text-slate-500">#{p.id}</div>
                    </td>
                    <td className="p-3 text-slate-600 dark:text-slate-400 whitespace-nowrap font-mono text-[11px]">
                      {p.created_at}
                    </td>
                    <td className="p-3 text-slate-800 dark:text-slate-200">{p.method_name}</td>
                    <td className="p-3 font-mono text-slate-700 dark:text-slate-300 max-w-[180px]">
                      <div className="truncate">{p.transaction_ref || '-'}</div>
                      {p.failure_reason && (
                        <div className="text-[10px] font-sans text-rose-600 dark:text-rose-400 truncate" title={p.failure_reason}>
                          {p.failure_reason}
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      <div>{formatCurrencyAmount(origAmt, origCur)}</div>
                      {origCur !== 'USD' && (
                        <div className="text-[10px] text-slate-500">
                          ≈ ${Number(p.amount).toFixed(2)} USD (@ {lockedRate.toFixed(4)})
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-right font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">
                      <div>${Number(p.total_credited).toFixed(2)} USD</div>
                      <div className="text-[10px] font-normal text-slate-500">{formatMoney(p.total_credited)}</div>
                    </td>
                    <td className="p-3">
                      <StatusBadge status={p.status} label={depositStatusLabel(p.status, p.failure_reason)} />
                    </td>
                  </tr>
                );
              })}
              {!loadingHistory && deposits.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-500 dark:text-slate-400">
                    No deposit history yet. Submit a deposit or complete an online checkout above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function TransactionsPage() {
  const { formatMoney, formatCurrencyAmount } = useApp();
  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);
  const [transfers, setTransfers] = useState<Array<Record<string, unknown>>>([]);
  const [walletTransactions, setWalletTransactions] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    void apiFetch<{
      payments: typeof payments;
      transfers: typeof transfers;
      walletTransactions?: typeof walletTransactions;
    }>('/api/panel/funds/transactions')
      .then((res) => {
        setPayments(res.payments);
        setTransfers(res.transfers);
        setWalletTransactions(res.walletTransactions || []);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load transactions.');
      });
  }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Transactions & Wallet History</h1>
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {walletTransactions.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="font-semibold text-sm text-slate-900 dark:text-white">Wallet Ledger</h2>
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {walletTransactions.length} entries
            </span>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
              <tr>
                <th className="p-3">Type</th>
                <th className="p-3">Settlement (USD)</th>
                <th className="p-3">Original Currency</th>
                <th className="p-3">Before &rarr; After</th>
                <th className="p-3">Note</th>
                <th className="p-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
              {walletTransactions.map((tx) => {
                const amt = Number(tx.amount || 0);
                const origCur = String(tx.original_currency || 'USD').toUpperCase();
                const hasOrig = tx.original_amount !== null && tx.original_amount !== undefined && origCur !== 'USD';
                return (
                  <tr key={String(tx.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="p-3 font-mono text-slate-800 dark:text-slate-200">{String(tx.type)}</td>
                    <td
                      className={`p-3 font-mono tabular-nums font-semibold ${
                        amt >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      <div>
                        {amt >= 0 ? '+' : ''}
                        ${amt.toFixed(4)} USD
                      </div>
                      <div className="text-[10px] font-normal text-slate-500">
                        {formatMoney(amt)}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-slate-700 dark:text-slate-300">
                      {hasOrig ? (
                        <div>
                          <div>{formatCurrencyAmount(Number(tx.original_amount), origCur)}</div>
                          <div className="text-[10px] text-slate-500">
                            @ {Number(tx.exchange_rate || 1).toFixed(4)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="p-3 font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      ${Number(tx.balance_before || 0).toFixed(2)} &rarr;{' '}
                      ${Number(tx.balance_after || 0).toFixed(2)}
                    </td>
                    <td className="p-3 text-slate-700 dark:text-slate-300">{String(tx.note || '-')}</td>
                    <td className="p-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {String(tx.created_at).slice(0, 16)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-semibold text-sm text-slate-900 dark:text-white">Deposit Requests & Gateways</h2>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
            <tr>
              <th className="p-3">Reference</th>
              <th className="p-3">Method</th>
              <th className="p-3">Paid Amount</th>
              <th className="p-3">Bonus (USD)</th>
              <th className="p-3">Credited (USD)</th>
              <th className="p-3">UTR / Txn ID</th>
              <th className="p-3">Status</th>
              <th className="p-3">Date</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {payments.map((p) => {
              const origCur = String(p.original_currency || 'USD').toUpperCase();
              const origAmt = Number(p.original_amount ?? p.amount);
              const rate = Number(p.exchange_rate ?? 1);
              return (
                <tr key={String(p.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="p-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    <div>{String(p.payment_reference || `PAY-${p.id}`)}</div>
                    <div className="text-[10px] text-slate-500">#{String(p.id)}</div>
                  </td>
                  <td className="p-3 text-slate-900 dark:text-slate-100">{String(p.method_name)}</td>
                  <td className="p-3 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    <div>{formatCurrencyAmount(origAmt, origCur)}</div>
                    {origCur !== 'USD' && (
                      <div className="text-[10px] text-slate-500">
                        ≈ ${Number(p.amount).toFixed(2)} USD (@ {rate.toFixed(4)})
                      </div>
                    )}
                  </td>
                  <td className="p-3 font-mono tabular-nums text-emerald-700 dark:text-emerald-300">+${Number(p.bonus_amount).toFixed(2)}</td>
                  <td className="p-3 font-mono tabular-nums font-semibold text-slate-900 dark:text-white">${Number(p.total_credited).toFixed(2)} USD</td>
                  <td className="p-3 font-mono text-slate-700 dark:text-slate-300">{String(p.transaction_ref)}</td>
                  <td className="p-3"><StatusBadge status={String(p.status)} label={depositStatusLabel(String(p.status), String(p.failure_reason || ''))} /></td>
                  <td className="p-3 font-mono tabular-nums text-slate-500 dark:text-slate-400">{String(p.created_at).slice(0, 16)}</td>
                </tr>
              );
            })}
            {payments.length === 0 && (
              <tr><td colSpan={8} className="p-6 text-center text-slate-500 dark:text-slate-400">No deposits yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {transfers.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-2 shadow-sm dark:shadow-none">
          <h2 className="font-semibold text-sm text-slate-900 dark:text-white">P2P Transfers</h2>
          {transfers.map((t) => (
            <div key={String(t.id)} className="text-xs flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2 text-slate-700 dark:text-slate-300">
              <span>{String(t.sender_username)} &rarr; {String(t.receiver_username)}</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">{formatMoney(Number(t.amount))}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TransferFundsPage() {
  const { refreshAll } = useApp();
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleTransfer(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/panel/transfer-funds', {
        method: 'POST',
        body: JSON.stringify({ recipient, amount: Number(amount), note }),
      });
      setMsg({ ok: true, text: `Transferred $${amount} to ${recipient}.` });
      setRecipient('');
      setAmount('');
      setNote('');
      await refreshAll();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Transfer failed.' });
    }
  }

  return (
    <div className="max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-4 shadow-sm dark:shadow-none">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Transfer Funds</h1>
      <p className="text-xs text-slate-600 dark:text-slate-400">Send wallet balance instantly to another StarproSMM user.</p>
      {msg && (
        <div className={`rounded-xl border p-3 text-xs ${msg.ok ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'}`}>
          {msg.text}
        </div>
      )}
      <form onSubmit={handleTransfer} className="space-y-4">
        <div>
          <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Recipient Username or Email</label>
          <input type="text" required value={recipient} onChange={(e) => setRecipient(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white" />
        </div>
        <div>
          <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Amount (USD)</label>
          <input type="number" step="0.01" min={1} required value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white" />
        </div>
        <div>
          <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Note</label>
          <input type="text" value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white" />
        </div>
        <button type="submit" className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white">Send Funds</button>
      </form>
    </div>
  );
}

export function TicketsPage() {
  const [tickets, setTickets] = useState<Array<Record<string, unknown>>>([]);
  const [subjects, setSubjects] = useState<Array<{ id: number; subject: string }>>([]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [activeTicket, setActiveTicket] = useState<Record<string, unknown> | null>(null);
  const [messages, setMessages] = useState<Array<Record<string, unknown>>>([]);
  const [reply, setReply] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function loadTickets() {
    try {
      const res = await apiFetch<{ tickets: typeof tickets; subjects: typeof subjects }>(
        '/api/panel/tickets'
      );
      setTickets(res.tickets);
      setSubjects(res.subjects);
      if (!subject && res.subjects[0]) setSubject(res.subjects[0].subject);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load tickets.' });
    }
  }

  useEffect(() => {
    void loadTickets();
  }, []);

  async function openTicket(id: number) {
    setMsg(null);
    try {
      const res = await apiFetch<{ ticket: Record<string, unknown>; messages: typeof messages }>(
        `/api/panel/tickets/${id}`
      );
      setActiveTicket(res.ticket);
      setMessages(res.messages);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load ticket.' });
    }
  }

  async function createTicket(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await apiFetch<{ ticketId: number }>('/api/panel/tickets', {
        method: 'POST',
        body: JSON.stringify({ subject: subject || 'General Inquiry', message }),
      });
      setMessage('');
      setMsg({ ok: true, text: `Ticket #${res.ticketId} submitted.` });
      await loadTickets();
      await openTicket(res.ticketId);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to submit ticket.' });
    }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTicket) return;
    setMsg(null);
    try {
      await apiFetch(`/api/panel/tickets/${activeTicket.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: reply }),
      });
      setReply('');
      await openTicket(Number(activeTicket.id));
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to send reply.' });
    }
  }

  return (
    <div className="grid lg:grid-cols-12 gap-6">
      <div className="lg:col-span-5 space-y-4">
        {msg && (
          <div
            className={`rounded-xl border p-3 text-xs ${
              msg.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
            }`}
          >
            {msg.text}
          </div>
        )}
        <form onSubmit={createTicket} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 shadow-sm dark:shadow-none">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Open Support Ticket</h1>
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.subject}>{s.subject}</option>
            ))}
            <option value="General Inquiry">General Inquiry</option>
          </select>
          <textarea
            rows={4}
            required
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe your order ID or question..."
            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-sm text-slate-900 dark:text-white"
          />
          <button type="submit" className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white">
            Submit Ticket
          </button>
        </form>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2 shadow-sm dark:shadow-none">
          <h2 className="font-semibold text-sm text-slate-900 dark:text-white">Your Tickets</h2>
          {tickets.map((t) => (
            <button
              key={String(t.id)}
              type="button"
              onClick={() => openTicket(Number(t.id))}
              className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-3 hover:border-cyan-500/40 flex items-center justify-between gap-2"
            >
              <div className="truncate">
                <div className="text-xs font-semibold truncate text-slate-900 dark:text-white">#{String(t.id)} {String(t.subject)}</div>
                <div className="text-[11px] text-slate-500">{String(t.updated_at).slice(0, 16)}</div>
              </div>
              <StatusBadge status={String(t.status)} />
            </button>
          ))}
        </div>
      </div>

      <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 flex flex-col min-h-[420px] shadow-sm dark:shadow-none">
        {activeTicket ? (
          <>
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="font-bold text-slate-900 dark:text-white">#{String(activeTicket.id)} {String(activeTicket.subject)}</h2>
              </div>
              <StatusBadge status={String(activeTicket.status)} />
            </div>
            <div className="flex-1 py-4 space-y-3 overflow-y-auto">
              {messages.map((m) => (
                <div
                  key={String(m.id)}
                  className={`rounded-xl p-3 text-xs ${
                    m.is_staff ? 'bg-indigo-500/10 dark:bg-indigo-500/15 border border-indigo-500/30' : 'bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="font-semibold mb-1 text-cyan-700 dark:text-cyan-300">
                    {m.is_staff ? String(m.staff_name || 'Support') : 'You'} • {String(m.created_at).slice(0, 16)}
                  </div>
                  <div className="whitespace-pre-wrap text-slate-800 dark:text-slate-200">{String(m.message)}</div>
                </div>
              ))}
            </div>
            {activeTicket.status !== 'closed' && (
              <form onSubmit={sendReply} className="pt-3 border-t border-slate-200 dark:border-slate-800 flex gap-2">
                <input
                  type="text"
                  required
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Write a reply..."
                  className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                />
                <button type="submit" className="rounded-xl brand-btn px-4 py-2 text-xs font-semibold text-white">
                  Send
                </button>
              </form>
            )}
          </>
        ) : (
          <div className="m-auto text-xs text-slate-500 dark:text-slate-400">Select a ticket to view conversation.</div>
        )}
      </div>
    </div>
  );
}

export function AffiliatesPage() {
  const { formatMoney } = useApp();
  const [data, setData] = useState<{
    referral_code: string;
    commission_pct: number;
    clicks: number;
    signups: number;
    total_earned: number;
    commissions: Array<Record<string, unknown>>;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    void apiFetch<typeof data>('/api/panel/affiliates')
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load affiliates.'));
  }, []);

  if (error) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
        {error}
      </div>
    );
  }
  if (!data) return <div className="py-8 text-center text-slate-500 dark:text-slate-400">Loading...</div>;
  const refUrl = `${window.location.origin}/signup?ref=${data.referral_code}`;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Affiliate Program</h1>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm dark:shadow-none">
        <div>
          <div className="text-xs text-slate-600 dark:text-slate-400">Your Referral Link ({data.commission_pct}% commission on deposits)</div>
          <div className="font-mono text-sm text-cyan-700 dark:text-cyan-300 mt-1 break-all">{refUrl}</div>
        </div>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(refUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl brand-btn px-4 py-2 text-xs font-semibold text-white shrink-0"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? 'Copied' : 'Copy Link'}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Link Clicks</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{data.clicks}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Referred Signups</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">{data.signups}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Total Earned</div>
          <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 mt-1">{formatMoney(data.total_earned)}</div>
        </div>
      </div>
    </div>
  );
}

export function ChildPanelsPage() {
  const { formatMoney, currencies, refreshAll } = useApp();
  const [panels, setPanels] = useState<Array<Record<string, unknown>>>([]);
  const [price, setPrice] = useState(25);
  const [domain, setDomain] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [adminUser, setAdminUser] = useState('admin');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    try {
      const res = await apiFetch<{ panels: typeof panels; monthly_price: number }>(
        '/api/panel/child-panels'
      );
      setPanels(res.panels);
      setPrice(res.monthly_price);
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to load child panels.',
      });
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function orderPanel(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/panel/child-panels', {
        method: 'POST',
        body: JSON.stringify({ domain, currency_code: currency, admin_username: adminUser }),
      });
      setDomain('');
      setMsg({ ok: true, text: 'Child panel ordered! Activation is pending.' });
      await Promise.all([load(), refreshAll()]);
    } catch (err) {
      setMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to order child panel.',
      });
    }
  }

  return (
    <div className="grid lg:grid-cols-12 gap-6">
      <form onSubmit={orderPanel} className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-4 shadow-sm dark:shadow-none">
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Order Child Panel ({formatMoney(price)}/mo)</h1>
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
        <div>
          <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Domain</label>
          <input type="text" required value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="panel.yourdomain.com" className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white" />
        </div>
        <div>
          <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Currency</label>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white">
            {currencies.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Admin Username</label>
          <input type="text" required value={adminUser} onChange={(e) => setAdminUser(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white" />
        </div>
        <button type="submit" className="w-full rounded-xl brand-btn py-2.5 text-sm font-semibold text-white">Order Child Panel</button>
      </form>
      <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 shadow-sm dark:shadow-none">
        <h2 className="font-bold text-slate-900 dark:text-white">Your Child Panels</h2>
        {panels.map((p) => (
          <div key={String(p.id)} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 flex items-center justify-between text-xs">
            <div>
              <div className="font-semibold text-cyan-700 dark:text-cyan-300">{String(p.domain)}</div>
              <div className="text-slate-600 dark:text-slate-400">Admin: {String(p.admin_username)} • {String(p.currency_code)}</div>
            </div>
            <StatusBadge status={String(p.status)} />
          </div>
        ))}
        {panels.length === 0 && <div className="text-xs text-slate-500 dark:text-slate-400">No child panels ordered yet.</div>}
      </div>
    </div>
  );
}

interface ApiKeySummaryResponse {
  key: {
    id: number;
    label: string;
    key_prefix: string;
    status: string;
    last_used_at: string | null;
    created_at: string;
    revoked_at?: string | null;
  } | null;
  stats: {
    total_calls: number;
    error_calls: number;
  };
  logs: Array<{
    id: number;
    action: string;
    http_status: number;
    ip_address: string;
    duration_ms: number;
    outcome: string;
    error_message: string;
    created_at: string;
  }>;
}

export function AccountPage() {
  const { user, currencies, setActiveCurrencyCode, refreshAll } = useApp();
  const [firstName, setFirstName] = useState(user?.first_name || '');
  const [lastName, setLastName] = useState(user?.last_name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [currencyCode, setCurrencyCode] = useState(user?.currency_code || 'USD');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [apiSummary, setApiSummary] = useState<ApiKeySummaryResponse | null>(null);
  const [revealedKey, setRevealedKey] = useState('');
  const [copiedNewKey, setCopiedNewKey] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);

  async function loadApiSummary() {
    try {
      const res = await apiFetch<ApiKeySummaryResponse>('/api/panel/api-keys');
      setApiSummary(res);
    } catch {
      // ignore initial summary failure
    }
  }

  useEffect(() => {
    void loadApiSummary();
  }, []);

  useEffect(() => {
    if (!user) return;
    setFirstName(user.first_name || '');
    setLastName(user.last_name || '');
    setPhone(user.phone || '');
    setCurrencyCode(user.currency_code || 'USD');
  }, [user]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/panel/account', {
        method: 'PUT',
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          phone,
          currency_code: currencyCode,
          ...(newPassword ? { current_password: currentPassword, new_password: newPassword } : {}),
        }),
      });
      setActiveCurrencyCode(currencyCode);
      setCurrentPassword('');
      setNewPassword('');
      await refreshAll();
      setMsg({
        ok: true,
        text: newPassword
          ? 'Account settings saved and other active sessions signed out.'
          : 'Account settings saved.',
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Save failed.' });
    }
  }

  async function generateOrRotateKey() {
    setMsg(null);
    setKeyBusy(true);
    try {
      const res = await apiFetch<{ api_key: string; prefix: string }>('/api/panel/api-keys/generate', {
        method: 'POST',
        body: JSON.stringify({ label: 'Primary API Key' }),
      });
      setRevealedKey(res.api_key);
      setCopiedNewKey(false);
      await Promise.all([refreshAll(), loadApiSummary()]);
      setMsg({
        ok: true,
        text: 'New API v2 key generated. Copy and store it now — it will not be shown in full again.',
      });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to generate key.' });
    } finally {
      setKeyBusy(false);
    }
  }

  async function revokeActiveKey() {
    setMsg(null);
    setKeyBusy(true);
    try {
      await apiFetch('/api/panel/api-keys/revoke', { method: 'POST' });
      setRevealedKey('');
      await Promise.all([refreshAll(), loadApiSummary()]);
      setMsg({ ok: true, text: 'Active API v2 key revoked. All existing integrations using it are now blocked.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to revoke key.' });
    } finally {
      setKeyBusy(false);
    }
  }

  const keyMeta = apiSummary?.key;
  const keyStatus = keyMeta?.status || user?.api_key_status || 'none';
  const keyPrefix = keyMeta?.key_prefix || user?.api_key_prefix || 'Not generated';

  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Account & API Key Console</h1>
      {msg && (
        <div
          className={`rounded-xl border p-3 text-xs ${
            msg.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-4 shadow-sm dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">Reseller API v2 Key</span>
              <span
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                  keyStatus === 'active'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400'
                }`}
              >
                {keyStatus === 'active' ? 'Active' : keyStatus === 'revoked' ? 'Revoked' : 'Unissued'}
              </span>
            </div>
            <div className="font-mono text-xs text-cyan-700 dark:text-cyan-300">{keyPrefix}</div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums flex flex-wrap gap-x-4 gap-y-1 pt-1">
              <span>
                Last used: {keyMeta?.last_used_at ? keyMeta.last_used_at.slice(0, 19).replace('T', ' ') : 'Never'}
              </span>
              <span>Total calls: {apiSummary?.stats.total_calls ?? 0}</span>
              <span>Errors: {apiSummary?.stats.error_calls ?? 0}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={keyBusy}
              onClick={() => void generateOrRotateKey()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {keyStatus === 'active' ? 'Regenerate Key' : 'Generate Key'}
            </button>
            {keyStatus === 'active' && (
              <button
                type="button"
                disabled={keyBusy}
                onClick={() => void revokeActiveKey()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <ShieldOff className="h-3.5 w-3.5" /> Revoke Key
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadApiSummary()}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-2.5 py-2 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              title="Refresh API Usage Logs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {revealedKey && (
          <div className="rounded-xl border border-emerald-500/40 bg-slate-50 dark:bg-slate-950 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                One-Time Secret Key (Copy Now — Hashed on Server)
              </span>
              <button
                type="button"
                onClick={() => setRevealedKey('')}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 text-[11px]"
              >
                Dismiss
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2">
              <code className="font-mono text-xs text-emerald-700 dark:text-emerald-300 break-all">{revealedKey}</code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(revealedKey);
                  setCopiedNewKey(true);
                  setTimeout(() => setCopiedNewKey(false), 1800);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {copiedNewKey ? <Check className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedNewKey ? 'Copied' : 'Copy Key'}
              </button>
            </div>
          </div>
        )}

        <div className="border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <Activity className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" /> Recent API Request Logs
            </span>
            <span className="text-[11px] text-slate-500">Latest 50 requests</span>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 overflow-x-auto max-h-60">
            <table className="w-full text-left text-[11px]">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="p-2.5">Action</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">Outcome</th>
                  <th className="p-2.5 text-right">Latency</th>
                  <th className="p-2.5">IP</th>
                  <th className="p-2.5">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/60 font-mono tabular-nums">
                {(apiSummary?.logs || []).map((log) => (
                  <tr key={log.id}>
                    <td className="p-2.5 text-cyan-700 dark:text-cyan-300">{log.action}</td>
                    <td className={`p-2.5 ${log.http_status >= 400 ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}>
                      {log.http_status}
                    </td>
                    <td className="p-2.5 text-slate-700 dark:text-slate-300">
                      {log.outcome}
                      {log.error_message ? ` (${log.error_message.slice(0, 40)})` : ''}
                    </td>
                    <td className="p-2.5 text-right text-slate-600 dark:text-slate-400">{log.duration_ms}ms</td>
                    <td className="p-2.5 text-slate-500">{log.ip_address || '-'}</td>
                    <td className="p-2.5 text-slate-500">{String(log.created_at).slice(0, 19).replace('T', ' ')}</td>
                  </tr>
                ))}
                {(apiSummary?.logs || []).length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-4 text-center text-slate-500 font-sans">
                      No API v2 requests recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <form onSubmit={saveProfile} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-4 shadow-sm dark:shadow-none">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">First Name</label>
            <input type="text" value={firstName} onChange={(e) => setFirstName(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Last Name</label>
            <input type="text" value={lastName} onChange={(e) => setLastName(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Phone</label>
            <input type="text" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white" />
          </div>
          <div>
            <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Preferred Currency</label>
            <select
              value={currencyCode}
              onChange={(e) => setCurrencyCode(e.target.value)}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
            >
              {currencies.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} ({c.symbol})
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Current Password</label>
              <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white" />
            </div>
            <div>
              <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">New Password (min 8 chars)</label>
              <input type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white" />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            Changing your password automatically signs out your other active sessions.
          </p>
        </div>
        <button type="submit" className="rounded-xl brand-btn px-5 py-2.5 text-sm font-semibold text-white">Save Changes</button>
      </form>
    </div>
  );
}
