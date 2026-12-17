import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bell, RefreshCw, Search, XCircle } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { StatusBadge } from '@/components/StatusBadge';

interface Category {
  id: number;
  name: string;
}

interface Service {
  id: number;
  category_id: number;
  category_name: string;
  name: string;
  description: string;
  package_type: 'default' | 'package' | 'custom_comments' | 'subscriptions';
  rate_per_1000: number;
  min_qty: number;
  max_qty: number;
  dripfeed_enabled: number;
  refill_enabled: number;
  cancel_enabled: number;
  speed_badge: string;
}

export function NewOrderPage() {
  const { user, formatMoney, news, refreshAll } = useApp();
  const [params] = useSearchParams();
  const preselectId = Number(params.get('service') || 0);

  const [categories, setCategories] = useState<Category[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [stats, setStats] = useState({ total_orders: 0, active_orders: 0, completed_orders: 0, open_tickets: 0 });
  const [catId, setCatId] = useState<number>(0);
  const [serviceId, setServiceId] = useState<number>(0);

  const [link, setLink] = useState('');
  const [quantity, setQuantity] = useState<number>(100);
  const [comments, setComments] = useState('');
  const [isDripfeed, setIsDripfeed] = useState(false);
  const [runs, setRuns] = useState(2);
  const [interval, setIntervalMin] = useState(60);
  const [subUsername, setSubUsername] = useState('');
  const [subPosts, setSubPosts] = useState(5);
  const [subMin, setSubMin] = useState(50);
  const [subMax, setSubMax] = useState(100);
  const [subDelay, setSubDelay] = useState(5);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void Promise.all([
      apiFetch<{ categories: Category[]; services: Service[] }>('/api/panel/services'),
      apiFetch<{ stats: typeof stats }>('/api/panel/overview'),
    ])
      .then(([svcData, ovData]) => {
        setCategories(svcData.categories);
        setServices(svcData.services);
        setStats(ovData.stats);

        const initialSvc =
          svcData.services.find((s) => s.id === preselectId) || svcData.services[0];
        if (initialSvc) {
          setCatId(initialSvc.category_id);
          setServiceId(initialSvc.id);
          setQuantity(initialSvc.min_qty);
          setSubMin(initialSvc.min_qty);
          setSubMax(Math.min(initialSvc.max_qty, initialSvc.min_qty * 2));
        } else if (svcData.categories[0]) {
          setCatId(svcData.categories[0].id);
        }
      })
      .catch((err) => {
        setFeedback({
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to load services.',
        });
      });
  }, [preselectId]);

  const catServices = useMemo(
    () => services.filter((s) => s.category_id === catId),
    [services, catId]
  );

  const selectedService = useMemo(
    () => services.find((s) => s.id === serviceId) || catServices[0] || null,
    [services, serviceId, catServices]
  );

  useEffect(() => {
    if (catServices.length > 0 && !catServices.some((s) => s.id === serviceId)) {
      const first = catServices[0];
      setServiceId(first.id);
      setQuantity(first.min_qty);
      setSubMin(first.min_qty);
      setSubMax(Math.min(first.max_qty, first.min_qty * 2));
      setIsDripfeed(false);
    }
  }, [catServices, serviceId]);

  const estimatedChargeUsd = useMemo(() => {
    if (!selectedService) return 0;
    if (selectedService.package_type === 'package') return selectedService.rate_per_1000;
    if (selectedService.package_type === 'custom_comments') {
      const count = comments
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean).length;
      return (count / 1000) * selectedService.rate_per_1000;
    }
    if (selectedService.package_type === 'subscriptions') {
      return ((subPosts * subMax) / 1000) * selectedService.rate_per_1000;
    }
    const totalQty = isDripfeed ? quantity * runs : quantity;
    return (totalQty / 1000) * selectedService.rate_per_1000;
  }, [selectedService, quantity, comments, isDripfeed, runs, subPosts, subMax]);

  async function handleOrderSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedService) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ orderId: number; charge: number }>('/api/panel/orders', {
        method: 'POST',
        body: JSON.stringify({
          service_id: selectedService.id,
          link: selectedService.package_type === 'subscriptions' ? subUsername : link,
          quantity,
          comments,
          is_dripfeed: isDripfeed && selectedService.dripfeed_enabled === 1,
          runs,
          interval,
          sub_username: subUsername,
          sub_posts: subPosts,
          sub_min: subMin,
          sub_max: subMax,
          sub_delay: subDelay,
        }),
      });
      setFeedback({
        type: 'ok',
        text: `Order #${res.orderId} placed! Charged ${formatMoney(res.charge)}.`,
      });
      setLink('');
      setComments('');
      setSubUsername('');
      const [, ovData] = await Promise.all([
        refreshAll(),
        apiFetch<{ stats: typeof stats }>('/api/panel/overview'),
      ]);
      setStats(ovData.stats);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to place order.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Available Balance</div>
          <div className="text-xl font-bold text-emerald-700 dark:text-emerald-300 mt-1">
            {formatMoney(user?.balance || 0)}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Total Spent</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">{formatMoney(user?.spent || 0)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Active Orders</div>
          <div className="text-xl font-bold text-cyan-700 dark:text-cyan-300 mt-1">{stats.active_orders}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Total Orders</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">{stats.total_orders}</div>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 sm:p-6 space-y-4 shadow-sm dark:shadow-none">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">New Order</h1>

          {feedback && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <form onSubmit={handleOrderSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Category</label>
              <select
                value={catId}
                onChange={(e) => setCatId(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Service</label>
              <select
                value={selectedService?.id || ''}
                onChange={(e) => {
                  const next = services.find((s) => s.id === Number(e.target.value));
                  setServiceId(Number(e.target.value));
                  if (next) {
                    setQuantity(next.min_qty);
                    setSubMin(next.min_qty);
                    setSubMax(Math.min(next.max_qty, next.min_qty * 2));
                  }
                  setIsDripfeed(false);
                  setFeedback(null);
                }}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
              >
                {catServices.map((s) => (
                  <option key={s.id} value={s.id}>
                    #{s.id} — {s.name} ({formatMoney(s.rate_per_1000, 2)}/1k)
                  </option>
                ))}
              </select>
            </div>

            {selectedService?.package_type === 'subscriptions' ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Target Username</label>
                  <input
                    type="text"
                    required
                    value={subUsername}
                    onChange={(e) => setSubUsername(e.target.value)}
                    placeholder="@username"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">New Posts</label>
                    <input
                      type="number"
                      min={1}
                      value={subPosts}
                      onChange={(e) => setSubPosts(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Min Qty</label>
                    <input
                      type="number"
                      value={subMin}
                      onChange={(e) => setSubMin(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Max Qty</label>
                    <input
                      type="number"
                      value={subMax}
                      onChange={(e) => setSubMax(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-700 dark:text-slate-300 mb-1">Delay (min)</label>
                    <input
                      type="number"
                      min={0}
                      value={subDelay}
                      onChange={(e) => setSubDelay(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Link</label>
                  <input
                    type="text"
                    required
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                  />
                </div>

                {selectedService?.package_type === 'custom_comments' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Comments (1 per line)
                    </label>
                    <textarea
                      rows={5}
                      required
                      value={comments}
                      onChange={(e) => setComments(e.target.value)}
                      placeholder="Great post!&#10;Awesome content!"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                ) : selectedService?.package_type !== 'package' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Quantity ({selectedService?.min_qty.toLocaleString()} –{' '}
                      {selectedService?.max_qty.toLocaleString()})
                    </label>
                    <input
                      type="number"
                      required
                      min={selectedService?.min_qty || 1}
                      max={selectedService?.max_qty || 1000000}
                      value={quantity}
                      onChange={(e) => setQuantity(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                ) : null}

                {selectedService?.dripfeed_enabled === 1 && selectedService.package_type === 'default' && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3.5 space-y-3">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={isDripfeed}
                        onChange={(e) => setIsDripfeed(e.target.checked)}
                      />
                      <span>Enable Drip-feed Delivery</span>
                    </label>
                    {isDripfeed && (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Runs</label>
                          <input
                            type="number"
                            min={2}
                            value={runs}
                            onChange={(e) => setRuns(Number(e.target.value))}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                            Interval (minutes)
                          </label>
                          <input
                            type="number"
                            min={1}
                            value={interval}
                            onChange={(e) => setIntervalMin(Number(e.target.value))}
                            className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-3">
              <span className="text-xs text-slate-600 dark:text-slate-400">Estimated Charge</span>
              <span className="text-lg font-bold text-cyan-700 dark:text-cyan-300">
                {formatMoney(estimatedChargeUsd, 4)}
              </span>
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedService}
              className="w-full rounded-xl brand-btn py-3 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              {submitting ? 'Submitting Order...' : 'Submit Order'}
            </button>
          </form>
        </div>

        <div className="lg:col-span-5 space-y-4">
          {selectedService && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 shadow-sm dark:shadow-none">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-cyan-700 dark:text-cyan-400">Service #{selectedService.id}</span>
                <span className="rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 px-2 py-0.5 text-xs">
                  {selectedService.speed_badge}
                </span>
              </div>
              <h2 className="font-bold text-base text-slate-900 dark:text-white">{selectedService.name}</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 whitespace-pre-line">
                {selectedService.description || 'High-reliability automated delivery.'}
              </p>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                <div>
                  <div className="text-slate-500">Rate / 1K</div>
                  <div className="font-semibold text-slate-900 dark:text-white">{formatMoney(selectedService.rate_per_1000, 2)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Min</div>
                  <div className="font-semibold text-slate-900 dark:text-white">{selectedService.min_qty.toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-slate-500">Max</div>
                  <div className="font-semibold text-slate-900 dark:text-white">{selectedService.max_qty.toLocaleString()}</div>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 shadow-sm dark:shadow-none">
            <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
              <Bell className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <span>Announcements</span>
            </div>
            {news.map((n) => (
              <div key={n.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-cyan-700 dark:text-cyan-300">{n.title}</span>
                  <span className="rounded bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-700 dark:text-slate-300">
                    {n.badge}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">{n.content}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function MassOrderPage() {
  const { refreshAll, formatMoney } = useApp();
  const [lines, setLines] = useState('');
  const [results, setResults] = useState<
    Array<{ line: number; ok: boolean; orderId?: number; charge?: number; error?: string }>
  >([]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ results: typeof results }>('/api/panel/mass-order', {
        method: 'POST',
        body: JSON.stringify({ lines }),
      });
      setResults(res.results);
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process mass order.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Mass Order</h1>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Enter one order per line using format: <code className="bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded">service_id | link | quantity</code>
        </p>
      </div>
      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-4 shadow-sm dark:shadow-none"
      >
        <textarea
          rows={8}
          required
          value={lines}
          onChange={(e) => setLines(e.target.value)}
          placeholder={`1 | https://instagram.com/example1 | 500\n4 | https://youtube.com/watch?v=demo | 1000`}
          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 font-mono text-xs text-slate-900 dark:text-white"
        />
        <button
          type="submit"
          disabled={submitting}
          className="rounded-xl brand-btn px-5 py-2.5 text-sm font-semibold text-white"
        >
          {submitting ? 'Processing Batch...' : 'Place Mass Orders'}
        </button>
      </form>

      {results.length > 0 && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2 text-xs shadow-sm dark:shadow-none">
          {results.map((r) => (
            <div
              key={r.line}
              className={`rounded-lg px-3 py-2 ${
                r.ok ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              Line {r.line}:{' '}
              {r.ok
                ? `Order #${r.orderId} created (${formatMoney(r.charge || 0, 4)})`
                : r.error}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function OrdersListPage({ mode }: { mode: 'all' | 'dripfeed' | 'subscriptions' }) {
  const { formatMoney } = useApp();
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function loadOrders() {
    try {
      const res = await apiFetch<{ orders: Array<Record<string, unknown>> }>(
        `/api/panel/orders?mode=${mode}&status=${status}&q=${encodeURIComponent(q)}`
      );
      setOrders(res.orders);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to load orders.' });
    }
  }

  useEffect(() => {
    void loadOrders();
  }, [mode, status]);

  async function requestTask(orderId: number, taskType: 'refill' | 'cancel') {
    setMsg(null);
    try {
      await apiFetch(`/api/panel/orders/${orderId}/task`, {
        method: 'POST',
        body: JSON.stringify({ task_type: taskType }),
      });
      setMsg({ ok: true, text: `${taskType.toUpperCase()} request submitted for Order #${orderId}.` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Unable to submit task.' });
    }
  }

  const title =
    mode === 'dripfeed'
      ? 'Drip-feed Orders'
      : mode === 'subscriptions'
      ? 'Subscriptions'
      : 'Order History';

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{title}</h1>
        <div className="flex flex-wrap gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadOrders();
            }}
            className="flex gap-1.5"
          >
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Order ID or link..."
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <button type="submit" className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-transparent px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800">
              Search
            </button>
          </form>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white"
          >
            {['all', 'pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded'].map(
              (s) => (
                <option key={s} value={s}>
                  {s === 'all' ? 'All Statuses' : s}
                </option>
              )
            )}
          </select>
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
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
              <th className="p-3">Service</th>
              <th className="p-3">Link</th>
              <th className="p-3">Qty</th>
              <th className="p-3">Charge</th>
              <th className="p-3">Remains</th>
              <th className="p-3">Status</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {orders.map((o) => (
              <tr key={String(o.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                <td className="p-3 font-mono text-slate-700 dark:text-slate-300">#{String(o.id)}</td>
                <td className="p-3 max-w-[200px] truncate text-slate-900 dark:text-slate-100">{String(o.service_name)}</td>
                <td className="p-3 max-w-[180px] truncate text-cyan-700 dark:text-cyan-300">{String(o.link)}</td>
                <td className="p-3 text-slate-700 dark:text-slate-300">{Number(o.quantity).toLocaleString()}</td>
                <td className="p-3 font-semibold text-slate-900 dark:text-white">{formatMoney(Number(o.charge), 4)}</td>
                <td className="p-3 text-slate-700 dark:text-slate-300">{Number(o.remains).toLocaleString()}</td>
                <td className="p-3">
                  <StatusBadge status={String(o.status)} />
                </td>
                <td className="p-3">
                  <div className="flex gap-1.5">
                    {Boolean(o.refill_enabled) && o.status === 'completed' && (
                      <button
                        type="button"
                        onClick={() => requestTask(Number(o.id), 'refill')}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-700 dark:text-emerald-300"
                      >
                        <RefreshCw className="h-3 w-3" /> Refill
                      </button>
                    )}
                    {Boolean(o.cancel_enabled) &&
                      ['pending', 'processing', 'in_progress'].includes(String(o.status)) && (
                        <button
                          type="button"
                          onClick={() => requestTask(Number(o.id), 'cancel')}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-700 dark:text-rose-300"
                        >
                          <XCircle className="h-3 w-3" /> Cancel
                        </button>
                      )}
                  </div>
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr>
                <td colSpan={8} className="p-8 text-center text-slate-500 dark:text-slate-400">
                  No orders found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
