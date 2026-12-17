import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, Bell, Check, ChevronDown, Loader2, RefreshCw, Search, X, XCircle } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import {
  fetchAndCacheCatalog,
  getCatalogCacheScope,
  readCatalogCache,
  type CachedCatalogDiagnostics,
  type CachedCategory,
  type CachedService,
} from '@/lib/catalogCache';
import { StatusBadge } from '@/components/StatusBadge';

type Category = CachedCategory;
type Service = CachedService;
type CatalogDiagnostics = CachedCatalogDiagnostics;

export function NewOrderPage() {
  const { user, formatMoney, news, refreshAll } = useApp();
  const [params] = useSearchParams();
  const preselectId = Number(params.get('service') || 0);
  const cacheScope = getCatalogCacheScope(user?.id);
  const initialSnap = useMemo(() => readCatalogCache(cacheScope), [cacheScope]);

  const [categories, setCategories] = useState<Category[]>(() => initialSnap?.categories || []);
  const [services, setServices] = useState<Service[]>(() => initialSnap?.services || []);
  const [diagnostics, setDiagnostics] = useState<CatalogDiagnostics | null>(() => initialSnap?.diagnostics || null);
  const [loadingCatalog, setLoadingCatalog] = useState(() => !initialSnap);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [stats, setStats] = useState({ total_orders: 0, active_orders: 0, completed_orders: 0, open_tickets: 0 });
  const [catId, setCatId] = useState<number>(() => {
    if (preselectId && initialSnap?.services) {
      const pre = initialSnap.services.find((s) => s.id === preselectId);
      if (pre) return pre.category_id;
    }
    return 0;
  });
  const [svcSearch, setSvcSearch] = useState('');
  const [serviceId, setServiceId] = useState<number>(() => {
    if (preselectId && initialSnap?.services.some((s) => s.id === preselectId)) return preselectId;
    return initialSnap?.services[0]?.id || 0;
  });

  // Searchable service picker popover state
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerLimit, setPickerLimit] = useState(80);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const pickerContainerRef = useRef<HTMLDivElement | null>(null);
  const pickerSearchRef = useRef<HTMLInputElement | null>(null);

  const [link, setLink] = useState('');
  const [quantity, setQuantity] = useState<number>(() => {
    const initial =
      (preselectId && initialSnap?.services.find((s) => s.id === preselectId)) ||
      initialSnap?.services[0];
    return initial ? initial.min_qty : 100;
  });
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

  const applySnapshot = useCallback(
    (svcList: Service[], catList: Category[], diag: CatalogDiagnostics | null) => {
      setCategories(catList);
      setServices(svcList);
      setDiagnostics(diag);
      const initialSvc = svcList.find((s) => s.id === preselectId) || svcList[0];
      if (initialSvc) {
        setCatId((prev) => (preselectId ? initialSvc.category_id : prev));
        setServiceId((prev) => {
          const nextId = preselectId
            ? initialSvc.id
            : svcList.some((s) => s.id === prev)
              ? prev
              : initialSvc.id;
          const activeSvc = svcList.find((s) => s.id === nextId) || initialSvc;
          if (!prev || prev !== nextId) {
            setQuantity(activeSvc.min_qty);
            setSubMin(activeSvc.min_qty);
            setSubMax(Math.min(activeSvc.max_qty, activeSvc.min_qty * 2));
          }
          return nextId;
        });
      } else {
        setServiceId(0);
      }
    },
    [preselectId]
  );

  const loadCatalog = useCallback(
    async (background = false) => {
      setCatalogError('');
      if (!background) {
        setLoadingCatalog((prev) => (services.length === 0 ? true : prev));
      }
      setRefreshingCatalog(true);
      try {
        const snap = await fetchAndCacheCatalog(user?.id);
        applySnapshot(snap.services, snap.categories, snap.diagnostics || null);
      } catch (err) {
        if (services.length === 0) {
          setCatalogError(err instanceof Error ? err.message : 'Unable to fetch active services.');
        }
      } finally {
        setLoadingCatalog(false);
        setRefreshingCatalog(false);
      }
    },
    [user?.id, services.length, applySnapshot]
  );

  useEffect(() => {
    const snap = readCatalogCache(cacheScope);
    if (snap && snap.services.length > 0) {
      applySnapshot(snap.services, snap.categories, snap.diagnostics || null);
      setLoadingCatalog(false);
      void loadCatalog(true);
    } else {
      void loadCatalog(false);
    }
    void apiFetch<{ stats: typeof stats }>('/api/panel/overview')
      .then((ov) => setStats(ov.stats))
      .catch(() => {
        // Overview stats failure does not block ordering
      });
  }, [cacheScope]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (pickerContainerRef.current && !pickerContainerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    }
    if (pickerOpen) {
      document.addEventListener('mousedown', handleOutside);
      setTimeout(() => pickerSearchRef.current?.focus(), 0);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [pickerOpen]);

  const catServices = useMemo(() => {
    const q = svcSearch.trim().toLowerCase();
    return services.filter((s) => {
      if (catId > 0 && s.category_id !== catId) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.category_name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        String(s.id) === q
      );
    });
  }, [services, catId, svcSearch]);

  const pickerMatches = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return catServices;
    return catServices.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.category_name.toLowerCase().includes(q) ||
        String(s.id) === q
    );
  }, [catServices, pickerQuery]);

  const visiblePickerMatches = useMemo(
    () => pickerMatches.slice(0, pickerLimit),
    [pickerMatches, pickerLimit]
  );

  const selectedService = useMemo(
    () => catServices.find((s) => s.id === serviceId) || catServices[0] || null,
    [catServices, serviceId]
  );

  useEffect(() => {
    if (catServices.length > 0 && !catServices.some((s) => s.id === serviceId)) {
      const first = catServices[0];
      setServiceId(first.id);
      setQuantity(first.min_qty);
      setSubMin(first.min_qty);
      setSubMax(Math.min(first.max_qty, first.min_qty * 2));
      setIsDripfeed(false);
    } else if (catServices.length === 0) {
      setServiceId(0);
    }
  }, [catServices, serviceId]);

  const chooseService = useCallback((next: Service) => {
    setServiceId(next.id);
    setQuantity(next.min_qty);
    setSubMin(next.min_qty);
    setSubMax(Math.min(next.max_qty, next.min_qty * 2));
    setIsDripfeed(false);
    setFeedback(null);
    setPickerOpen(false);
    setPickerQuery('');
  }, []);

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
          <div className="text-xl font-bold text-emerald-700 dark:text-emerald-300 mt-1 tabular-nums">
            {formatMoney(user?.balance || 0)}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Total Spent</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{formatMoney(user?.spent || 0)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Active Orders</div>
          <div className="text-xl font-bold text-cyan-700 dark:text-cyan-300 mt-1 tabular-nums">{stats.active_orders}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 shadow-sm dark:shadow-none">
          <div className="text-xs text-slate-600 dark:text-slate-400">Total Orders</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">{stats.total_orders}</div>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 sm:p-6 space-y-4 shadow-sm dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">New Order</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {loadingCatalog
                  ? 'Fetching live service catalog...'
                  : `${catServices.length.toLocaleString()} of ${services.length.toLocaleString()} active services available`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadCatalog(false)}
              disabled={refreshingCatalog}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingCatalog ? 'animate-spin' : ''}`} /> Refresh Catalog
            </button>
          </div>

          {catalogError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{catalogError}</span>
              <button
                type="button"
                onClick={() => void loadCatalog(false)}
                className="rounded-lg border border-rose-500/40 px-2.5 py-1 font-semibold hover:bg-rose-500/10 shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {!loadingCatalog && !catalogError && diagnostics && (diagnostics.provider_alerts.length > 0 || diagnostics.hidden_unavailable_count > 0) && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>Provider Catalog Notice</span>
              </div>
              {diagnostics.hidden_unavailable_count > 0 && (
                <div>
                  {diagnostics.hidden_unavailable_count} service(s) are temporarily hidden because their upstream provider is disconnected or unavailable.
                </div>
              )}
              {diagnostics.provider_alerts.slice(0, 2).map((alert, i) => (
                <div key={i} className="text-[11px] opacity-90">
                  {alert.provider_name}: {alert.message}
                </div>
              ))}
            </div>
          )}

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

          {loadingCatalog ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-cyan-600 dark:text-cyan-400" /> Loading active services...
            </div>
          ) : (
            <form onSubmit={handleOrderSubmit} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Category</label>
                  <select
                    value={catId}
                    onChange={(e) => {
                      setCatId(Number(e.target.value));
                      setPickerLimit(80);
                    }}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                  >
                    <option value={0}>All Categories ({categories.length})</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Search Service</label>
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={svcSearch}
                      onChange={(e) => {
                        setSvcSearch(e.target.value);
                        setPickerLimit(80);
                      }}
                      placeholder="Name, keyword, or #ID..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-8 py-2.5 text-sm text-slate-900 dark:text-white"
                    />
                    {svcSearch && (
                      <button
                        type="button"
                        onClick={() => setSvcSearch('')}
                        aria-label="Clear search"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div ref={pickerContainerRef} className="relative">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">Service</label>
                {catServices.length === 0 ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-xs text-slate-600 dark:text-slate-400 space-y-2">
                    <div>
                      {services.length === 0
                        ? 'No active services are currently synced or enabled in the catalog.'
                        : 'No active services match your selected category or search query.'}
                    </div>
                    {(catId !== 0 || svcSearch) && services.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setCatId(0);
                          setSvcSearch('');
                        }}
                        className="text-cyan-700 dark:text-cyan-300 underline font-medium"
                      >
                        Show all {services.length.toLocaleString()} services
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-expanded={pickerOpen}
                      aria-haspopup="listbox"
                      onClick={() => {
                        setPickerOpen((o) => !o);
                        setHighlightedIdx(0);
                        setPickerLimit(80);
                      }}
                      className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-left text-sm text-slate-900 dark:text-white hover:border-cyan-500/60 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                    >
                      <span className="truncate font-medium">
                        {selectedService
                          ? `#${selectedService.id} — ${selectedService.name}`
                          : 'Select a service...'}
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        {selectedService && (
                          <span className="font-mono tabular-nums text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                            {formatMoney(selectedService.rate_per_1000, 2)}/1k
                          </span>
                        )}
                        <ChevronDown className={`h-4 w-4 text-slate-500 transition-transform ${pickerOpen ? 'rotate-180' : ''}`} />
                      </span>
                    </button>

                    {pickerOpen && (
                      <div className="absolute left-0 right-0 z-30 mt-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 shadow-xl overflow-hidden">
                        <div className="p-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                          <Search className="h-3.5 w-3.5 text-slate-400 shrink-0 ml-1" />
                          <input
                            ref={pickerSearchRef}
                            type="text"
                            value={pickerQuery}
                            onChange={(e) => {
                              setPickerQuery(e.target.value);
                              setHighlightedIdx(0);
                              setPickerLimit(80);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                setHighlightedIdx((i) => Math.min(visiblePickerMatches.length - 1, i + 1));
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                setHighlightedIdx((i) => Math.max(0, i - 1));
                              } else if (e.key === 'Enter') {
                                e.preventDefault();
                                const pick = visiblePickerMatches[highlightedIdx];
                                if (pick) chooseService(pick);
                              } else if (e.key === 'Escape') {
                                setPickerOpen(false);
                              }
                            }}
                            placeholder={`Filter ${catServices.length.toLocaleString()} services by name or #ID...`}
                            className="w-full bg-transparent py-1 text-xs text-slate-900 dark:text-white focus:outline-none"
                          />
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0 pr-1">
                            {pickerMatches.length.toLocaleString()}
                          </span>
                        </div>

                        <div role="listbox" className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                          {visiblePickerMatches.length === 0 ? (
                            <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                              No services match "{pickerQuery}".
                            </div>
                          ) : (
                            visiblePickerMatches.map((s, idx) => {
                              const isSelected = selectedService?.id === s.id;
                              const isHighlighted = idx === highlightedIdx;
                              return (
                                <button
                                  key={s.id}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  onClick={() => chooseService(s)}
                                  className={`w-full px-3.5 py-2.5 text-left transition-colors flex items-center justify-between gap-3 ${
                                    isSelected
                                      ? 'bg-cyan-500/10 text-slate-900 dark:text-white'
                                      : isHighlighted
                                        ? 'bg-slate-100 dark:bg-slate-800/70 text-slate-900 dark:text-white'
                                        : 'hover:bg-slate-50 dark:hover:bg-slate-900 text-slate-800 dark:text-slate-200'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 text-xs font-semibold truncate">
                                      <span className="font-mono tabular-nums text-cyan-700 dark:text-cyan-400 shrink-0">#{s.id}</span>
                                      <span className="truncate">{s.name}</span>
                                      {isSelected && <Check className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                                      {s.category_name} · Min {s.min_qty.toLocaleString()}–{s.max_qty.toLocaleString()}
                                      {s.refill_enabled === 1 ? ' · Refill' : ''}
                                    </div>
                                  </div>
                                  <div className="font-mono tabular-nums text-xs font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                                    {formatMoney(s.rate_per_1000, 2)}/1k
                                  </div>
                                </button>
                              );
                            })
                          )}
                          {pickerMatches.length > pickerLimit && (
                            <button
                              type="button"
                              onClick={() => setPickerLimit((l) => l + 100)}
                              className="w-full py-2.5 text-center text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-slate-50 dark:hover:bg-slate-900"
                            >
                              Show 100 more ({(pickerMatches.length - pickerLimit).toLocaleString()} remaining)
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )}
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
                        Quantity ({selectedService ? `${selectedService.min_qty.toLocaleString()} – ${selectedService.max_qty.toLocaleString()}` : 'Select a service'})
                      </label>
                      <input
                        type="number"
                        required
                        min={selectedService?.min_qty || 1}
                        max={selectedService?.max_qty || 1000000}
                        value={quantity}
                        onChange={(e) => setQuantity(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm tabular-nums text-slate-900 dark:text-white"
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
                <span className="text-lg font-bold tabular-nums text-cyan-700 dark:text-cyan-300">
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
          )}
        </div>

        <div className="lg:col-span-5 space-y-4">
          {selectedService && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 shadow-sm dark:shadow-none">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-cyan-700 dark:text-cyan-400">
                  Service #{selectedService.id} • {selectedService.category_name}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 text-[11px] font-medium">
                    Available
                  </span>
                  <span className="rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 px-2 py-0.5 text-[11px] font-medium">
                    {selectedService.speed_badge}
                  </span>
                </div>
              </div>
              <h2 className="font-bold text-base text-slate-900 dark:text-white">{selectedService.name}</h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 whitespace-pre-line">
                {selectedService.description || 'High-reliability automated delivery.'}
              </p>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs">
                <div>
                  <div className="text-slate-500">Rate / 1K</div>
                  <div className="font-semibold tabular-nums text-slate-900 dark:text-white">{formatMoney(selectedService.rate_per_1000, 2)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Min</div>
                  <div className="font-semibold tabular-nums text-slate-900 dark:text-white">{selectedService.min_qty.toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-slate-500">Max</div>
                  <div className="font-semibold tabular-nums text-slate-900 dark:text-white">{selectedService.max_qty.toLocaleString()}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                <span>Type: {selectedService.package_type.replace(/_/g, ' ')}</span>
                <span>• Refill: {selectedService.refill_enabled ? 'Supported' : 'No'}</span>
                <span>• Cancel: {selectedService.cancel_enabled ? 'Supported' : 'No'}</span>
                <span>• Drip-feed: {selectedService.dripfeed_enabled ? 'Supported' : 'No'}</span>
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
