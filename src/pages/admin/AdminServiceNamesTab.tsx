import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Edit3,
  Layers,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Tag,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { invalidateCatalogCache } from '@/lib/catalogCache';

interface AdminServiceNameRow {
  id: number;
  category_id: number;
  provider_id: number | null;
  provider_service_id: string | null;
  name: string;
  original_service_name: string;
  custom_service_name: string;
  rate_per_1000: number;
  is_active: number;
  category_name: string;
  provider_name: string | null;
}

interface SameNameGroup {
  normalized_name: string;
  original_service_name: string;
  count: number;
  services: AdminServiceNameRow[];
}

function escapeRegExpClient(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function AdminServiceNamesTab() {
  const [subTab, setSubTab] = useState<'individual' | 'bulk' | 'same_name'>('individual');
  const [services, setServices] = useState<AdminServiceNameRow[]>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [providers, setProviders] = useState<Array<{ id: number; name: string }>>([]);
  const [sameNameGroups, setSameNameGroups] = useState<SameNameGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Shared search & filter state
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState<string>('all');
  const [filterProvider, setFilterProvider] = useState<string>('all');
  const [onlyCustomized, setOnlyCustomized] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Individual editor state
  const [editing, setEditing] = useState<{
    id: number;
    currentName: string;
    originalName: string;
    customName: string;
    providerName: string;
    providerServiceId: string;
    ratePer1000: number;
  } | null>(null);
  const [savingIndividual, setSavingIndividual] = useState(false);

  // Bulk editor state
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkCatPick, setBulkCatPick] = useState<string>('');
  const [bulkProviderPick, setBulkProviderPick] = useState<string>('');
  const [bulkMode, setBulkMode] = useState<'set_common' | 'find_replace' | 'prefix_suffix' | 'restore_original'>('find_replace');
  const [bulkCommonName, setBulkCommonName] = useState('');
  const [bulkFind, setBulkFind] = useState('');
  const [bulkReplace, setBulkReplace] = useState('');
  const [bulkCaseSensitive, setBulkCaseSensitive] = useState(false);
  const [bulkPrefix, setBulkPrefix] = useState('');
  const [bulkSuffix, setBulkSuffix] = useState('');
  const [showBulkPreview, setShowBulkPreview] = useState(false);
  const [savingBulk, setSavingBulk] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [sRes, cRes, pRes, gRes] = await Promise.all([
        apiFetch<{ services: AdminServiceNameRow[] }>('/api/admin/services'),
        apiFetch<{ categories: Array<{ id: number; name: string }> }>('/api/admin/categories'),
        apiFetch<{ providers: Array<{ id: number; name: string }> }>('/api/admin/providers').catch(() => ({
          providers: [],
        })),
        apiFetch<{ groups: SameNameGroup[] }>('/api/admin/services/same-name-groups').catch(() => ({
          groups: [],
        })),
      ]);
      setServices(sRes.services);
      setCategories(cRes.categories);
      setProviders(pRes.providers);
      setSameNameGroups(gRes.groups);
      if (!bulkCatPick && cRes.categories[0]) {
        setBulkCatPick(String(cRes.categories[0].id));
      }
      if (!bulkProviderPick && pRes.providers[0]) {
        setBulkProviderPick(String(pRes.providers[0].id));
      }
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to load services.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter((s) => {
      if (filterCat !== 'all' && String(s.category_id) !== filterCat) return false;
      if (filterProvider === 'manual' && s.provider_id) return false;
      if (filterProvider !== 'all' && filterProvider !== 'manual' && String(s.provider_id || '') !== filterProvider) {
        return false;
      }
      const orig = String(s.original_service_name || s.name);
      const custom = String(s.custom_service_name || '');
      const isCustom = Boolean(custom && custom !== orig);
      if (onlyCustomized && !isCustom) return false;
      if (!q) return true;
      return (
        String(s.id) === q ||
        String(s.name).toLowerCase().includes(q) ||
        orig.toLowerCase().includes(q) ||
        custom.toLowerCase().includes(q) ||
        String(s.category_name || '').toLowerCase().includes(q) ||
        String(s.provider_name || '').toLowerCase().includes(q) ||
        String(s.provider_service_id || '').toLowerCase().includes(q)
      );
    });
  }, [services, search, filterCat, filterProvider, onlyCustomized]);

  useEffect(() => {
    setPage(1);
  }, [search, filterCat, filterProvider, onlyCustomized, pageSize, subTab]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page, pageSize]
  );

  const customizedCount = useMemo(
    () =>
      services.filter(
        (s) => s.custom_service_name && s.custom_service_name !== (s.original_service_name || s.name)
      ).length,
    [services]
  );

  function toggleId(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectVisible() {
    const visible = paged.map((s) => Number(s.id));
    const allSel = visible.length > 0 && visible.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSel) {
        for (const id of visible) next.delete(id);
      } else {
        for (const id of visible) next.add(id);
      }
      return next;
    });
  }

  function selectAllFiltered() {
    setSelectedIds(new Set(filtered.slice(0, 2000).map((s) => Number(s.id))));
  }

  function selectEntireCatalog() {
    setSelectedIds(new Set(services.slice(0, 2000).map((s) => Number(s.id))));
  }

  function selectByCategory(catId: string) {
    if (!catId) return;
    const ids = services.filter((s) => String(s.category_id) === catId).slice(0, 2000).map((s) => Number(s.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }

  function selectByProvider(provId: string) {
    if (!provId) return;
    const ids = services
      .filter((s) => (provId === 'manual' ? !s.provider_id : String(s.provider_id || '') === provId))
      .slice(0, 2000)
      .map((s) => Number(s.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }

  async function saveIndividual(id: number, customName: string, restoreOriginal: boolean) {
    setSavingIndividual(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ name: string; original_service_name: string }>(
        `/api/admin/services/${id}/name`,
        {
          method: 'PUT',
          body: JSON.stringify({
            custom_service_name: restoreOriginal ? '' : customName,
            restore_original: restoreOriginal,
          }),
        }
      );
      invalidateCatalogCache();
      setFeedback({
        ok: true,
        text: restoreOriginal
          ? `Service #${id} restored to original provider name "${res.original_service_name}".`
          : `Service #${id} display name saved as "${res.name}" — now live in New Order.`,
      });
      setEditing(null);
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to save service name.' });
    } finally {
      setSavingIndividual(false);
    }
  }

  const bulkPreviewRows = useMemo(() => {
    const selected = services.filter((s) => selectedIds.has(Number(s.id)));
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
        changed: next !== current,
        valid: next.length >= 2 && next.length <= 200,
      };
    });
  }, [services, selectedIds, bulkMode, bulkCommonName, bulkFind, bulkReplace, bulkCaseSensitive, bulkPrefix, bulkSuffix]);

  const canBuildPreview =
    selectedIds.size > 0 &&
    (bulkMode === 'restore_original' ||
      (bulkMode === 'set_common' && bulkCommonName.trim().length >= 2) ||
      (bulkMode === 'find_replace' && bulkFind.length > 0) ||
      (bulkMode === 'prefix_suffix' && (bulkPrefix.length > 0 || bulkSuffix.length > 0)));

  async function confirmBulkSave() {
    if (selectedIds.size === 0 || bulkPreviewRows.some((r) => !r.valid)) return;
    setSavingBulk(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ updated_count: number }>('/api/admin/services/bulk-rename', {
        method: 'POST',
        body: JSON.stringify({
          service_ids: Array.from(selectedIds),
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
        text: `Bulk rename saved across ${res.updated_count} service(s). Service IDs, provider mappings, prices, and order routing were preserved.`,
      });
      setShowBulkPreview(false);
      setSelectedIds(new Set());
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Unable to apply bulk rename.' });
    } finally {
      setSavingBulk(false);
    }
  }

  const allVisibleSelected = paged.length > 0 && paged.every((s) => selectedIds.has(Number(s.id)));

  return (
    <div className="space-y-5">
      {/* Header & Sub-Navigation */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-4 text-xs shadow-sm dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-bold text-base text-slate-900 dark:text-white">
              Service Name Management
            </h2>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Customize customer-facing display names without modifying service IDs, provider service IDs, API mappings, prices, or order routing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] tabular-nums">
            <span className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-slate-700 dark:text-slate-300">
              Total Services: <strong className="text-slate-900 dark:text-white">{services.length}</strong>
            </span>
            <span className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 text-cyan-700 dark:text-cyan-300">
              Customized: <strong>{customizedCount}</strong>
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={() => void load()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('individual')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
              subTab === 'individual'
                ? 'brand-btn text-white'
                : 'border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Tag className="h-3.5 w-3.5" /> Individual Service Names
          </button>
          <button
            type="button"
            onClick={() => setSubTab('bulk')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
              subTab === 'bulk'
                ? 'brand-btn text-white'
                : 'border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Edit3 className="h-3.5 w-3.5" /> Bulk Edit Service Names
            {selectedIds.size > 0 && (
              <span className="rounded-md bg-white/20 px-1.5 py-0.5 text-[10px] font-mono">
                {selectedIds.size}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('same_name')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold transition ${
              subTab === 'same_name'
                ? 'brand-btn text-white'
                : 'border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Layers className="h-3.5 w-3.5" /> Same-Name Groups ({sameNameGroups.length})
          </button>
        </div>

        {subTab !== 'same_name' && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, original or custom name, remote ID..."
                className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-8 pr-3 py-2 w-72 text-slate-900 dark:text-white"
              />
            </div>
            <select
              value={filterCat}
              onChange={(e) => setFilterCat(e.target.value)}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="all">All Categories ({categories.length})</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={filterProvider}
              onChange={(e) => setFilterProvider(e.target.value)}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
            >
              <option value="all">All Providers ({providers.length})</option>
              <option value="manual">Manual / No Provider</option>
              {providers.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 px-2 text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={onlyCustomized}
                onChange={(e) => setOnlyCustomized(e.target.checked)}
              />
              Renamed only
            </label>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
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

      {/* Bulk Edit Workbench */}
      {subTab === 'bulk' && (
        <div className="rounded-2xl border border-indigo-500/30 bg-white dark:bg-slate-900/70 p-4 space-y-4 text-xs shadow-sm dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                Bulk Service Name Editor ({selectedIds.size} Selected)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Select services individually below or use quick selection rules by category, provider, or filtered matches.
              </p>
            </div>
            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedIds(new Set());
                  setShowBulkPreview(false);
                }}
                className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Clear All ({selectedIds.size})
              </button>
            )}
          </div>

          {/* Quick Selection Helpers */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3">
            <button
              type="button"
              onClick={selectEntireCatalog}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 text-left"
            >
              Select All Services ({Math.min(services.length, 2000)})
            </button>
            <button
              type="button"
              onClick={selectAllFiltered}
              className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 text-left"
            >
              Select Filtered ({Math.min(filtered.length, 2000)})
            </button>
            <div className="flex gap-1">
              <select
                value={bulkCatPick}
                onChange={(e) => setBulkCatPick(e.target.value)}
                className="flex-1 min-w-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-slate-900 dark:text-white"
              >
                {categories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => selectByCategory(bulkCatPick)}
                className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-2 font-medium text-cyan-700 dark:text-cyan-300 whitespace-nowrap"
              >
                + Cat
              </button>
            </div>
            <div className="flex gap-1">
              <select
                value={bulkProviderPick}
                onChange={(e) => setBulkProviderPick(e.target.value)}
                className="flex-1 min-w-0 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-slate-900 dark:text-white"
              >
                <option value="manual">Manual / No Provider</option>
                {providers.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => selectByProvider(bulkProviderPick)}
                className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-2 font-medium text-cyan-700 dark:text-cyan-300 whitespace-nowrap"
              >
                + Provider
              </button>
            </div>
          </div>

          {/* Operation Modes */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'find_replace', label: 'Find & Replace Words' },
                { id: 'prefix_suffix', label: 'Add Prefix / Suffix' },
                { id: 'set_common', label: 'Apply One Common Name' },
                { id: 'restore_original', label: 'Restore Original Names' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setBulkMode(m.id);
                  setShowBulkPreview(false);
                }}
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
                  placeholder="Replacement text (or leave empty)"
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
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Prefix</label>
                <input
                  value={bulkPrefix}
                  onChange={(e) => setBulkPrefix(e.target.value)}
                  placeholder="e.g. [Fast] "
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">Suffix</label>
                <input
                  value={bulkSuffix}
                  onChange={(e) => setBulkSuffix(e.target.value)}
                  placeholder="e.g.  [Refill]"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
            </div>
          )}

          {bulkMode === 'set_common' && (
            <div>
              <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                Common Customer-Facing Name (for all {selectedIds.size} selected services)
              </label>
              <input
                value={bulkCommonName}
                onChange={(e) => setBulkCommonName(e.target.value)}
                placeholder="Enter common customer-facing display name..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>
          )}

          {bulkMode === 'restore_original' && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-300">
              All selected services will revert their customer-facing display names to their stored original provider names.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canBuildPreview}
              onClick={() => setShowBulkPreview(true)}
              className="rounded-xl brand-btn px-4 py-2 font-semibold text-white disabled:opacity-50"
            >
              Preview Changes ({selectedIds.size})
            </button>
            {showBulkPreview && (
              <>
                <button
                  type="button"
                  disabled={savingBulk || bulkPreviewRows.some((r) => !r.valid)}
                  onClick={() => void confirmBulkSave()}
                  className="rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {savingBulk ? 'Saving...' : `Confirm & Apply (${bulkPreviewRows.length})`}
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulkPreview(false)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-slate-700 dark:text-slate-300"
                >
                  Cancel Preview
                </button>
              </>
            )}
          </div>

          {showBulkPreview && bulkPreviewRows.length > 0 && (
            <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="p-2.5">Service ID</th>
                    <th className="p-2.5">Provider / Remote</th>
                    <th className="p-2.5">Original Provider Name</th>
                    <th className="p-2.5">Current Customer Name</th>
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
                      <td className="p-2.5 text-slate-500 max-w-[180px] truncate" title={row.original}>
                        {row.original}
                      </td>
                      <td className="p-2.5 text-slate-700 dark:text-slate-300 max-w-[180px] truncate" title={row.current}>
                        {row.current}
                      </td>
                      <td
                        className={`p-2.5 font-semibold max-w-[220px] truncate ${
                          !row.valid
                            ? 'text-rose-600 dark:text-rose-400'
                            : row.changed
                              ? 'text-cyan-700 dark:text-cyan-300'
                              : 'text-slate-500'
                        }`}
                        title={row.next}
                      >
                        {row.next || '(invalid: min 2 chars)'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Individual Service Name Editor Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5 space-y-4 text-xs shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  Edit Customer-Facing Name (#{editing.id})
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {editing.providerName} • Remote #{editing.providerServiceId} • ${editing.ratePer1000.toFixed(4)} / 1K (preserved)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Original Provider Service Name (Read-only)
              </div>
              <div className="font-mono text-slate-900 dark:text-slate-100">{editing.originalName}</div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Customer-Facing Service Name
              </label>
              <input
                value={editing.customName}
                onChange={(e) => setEditing({ ...editing, customName: e.target.value })}
                placeholder="Enter customer-facing display name..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-slate-900 dark:text-white"
              />
            </div>

            <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 space-y-1">
              <div className="text-[11px] font-medium text-cyan-700 dark:text-cyan-300">
                New Order Live Preview
              </div>
              <div className="font-semibold text-slate-900 dark:text-white">
                #{editing.id} — {editing.customName.trim() || editing.originalName}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={savingIndividual}
                onClick={() => void saveIndividual(editing.id, '', true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Restore Original Name
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingIndividual || editing.customName.trim().length < 2}
                  onClick={() => void saveIndividual(editing.id, editing.customName, false)}
                  className="rounded-xl brand-btn px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {savingIndividual ? 'Saving...' : 'Save Name'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Same-Name Services View */}
      {subTab === 'same_name' ? (
        <div className="space-y-4">
          {sameNameGroups.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No duplicate original provider service names currently exist across your catalog.
            </div>
          ) : (
            sameNameGroups.map((group) => {
              const allGroupSel = group.services.every((s) => selectedIds.has(s.id));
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
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (allGroupSel) {
                              for (const s of group.services) next.delete(s.id);
                            } else {
                              for (const s of group.services) next.add(s.id);
                            }
                            return next;
                          });
                        }}
                        className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {allGroupSel ? 'Deselect Group' : 'Select Group'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedIds(new Set(group.services.map((s) => s.id)));
                          setBulkMode('set_common');
                          setBulkCommonName(group.original_service_name);
                          setShowBulkPreview(true);
                          setSubTab('bulk');
                        }}
                        className="rounded-xl brand-btn px-3 py-1.5 font-semibold text-white"
                      >
                        Bulk Edit Group
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                        <tr>
                          <th className="p-2.5">Internal ID</th>
                          <th className="p-2.5">Provider Service ID</th>
                          <th className="p-2.5">Category</th>
                          <th className="p-2.5 text-right">Rate / 1K</th>
                          <th className="p-2.5">Customer-Facing Name</th>
                          <th className="p-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                        {group.services.map((s) => (
                          <tr key={s.id}>
                            <td className="p-2.5 font-mono text-slate-600 dark:text-slate-300">#{s.id}</td>
                            <td className="p-2.5">
                              <span className="font-medium text-cyan-700 dark:text-cyan-300">{s.provider_name || 'Manual'}</span>
                              <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                                #{s.provider_service_id || '-'}
                              </span>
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
                                  setEditing({
                                    id: s.id,
                                    currentName: s.name,
                                    originalName: s.original_service_name || s.name,
                                    customName: s.custom_service_name || s.name,
                                    providerName: s.provider_name || 'Manual',
                                    providerServiceId: s.provider_service_id || '-',
                                    ratePer1000: Number(s.rate_per_1000),
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="h-3 w-3 text-cyan-600 dark:text-cyan-400" /> Edit Name
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        /* Individual & Bulk Selection Service Names Table */
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto shadow-sm dark:shadow-none">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
              <tr>
                {subTab === 'bulk' && (
                  <th className="p-3 w-8">
                    <button
                      type="button"
                      onClick={selectVisible}
                      title={allVisibleSelected ? 'Deselect page' : 'Select page'}
                      className="text-cyan-600 dark:text-cyan-400"
                    >
                      {allVisibleSelected ? (
                        <CheckSquare className="h-4 w-4" />
                      ) : (
                        <Square className="h-4 w-4 text-slate-400" />
                      )}
                    </button>
                  </th>
                )}
                <th className="p-3">Service ID</th>
                <th className="p-3">Provider Service ID</th>
                <th className="p-3">Original Provider Name</th>
                <th className="p-3">Customer-Facing Name</th>
                <th className="p-3">Category</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
              {paged.map((s) => {
                const sid = Number(s.id);
                const checked = selectedIds.has(sid);
                const origName = String(s.original_service_name || s.name);
                const customName = String(s.custom_service_name || '');
                const isCustomized = Boolean(customName && customName !== origName);
                return (
                  <tr
                    key={sid}
                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/30 ${
                      subTab === 'bulk' && checked ? 'bg-indigo-500/10' : ''
                    }`}
                  >
                    {subTab === 'bulk' && (
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => toggleId(sid)}
                          className="text-cyan-600 dark:text-cyan-400"
                        >
                          {checked ? (
                            <CheckSquare className="h-4 w-4" />
                          ) : (
                            <Square className="h-4 w-4 text-slate-400" />
                          )}
                        </button>
                      </td>
                    )}
                    <td className="p-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">#{sid}</td>
                    <td className="p-3">
                      <div className="font-medium text-cyan-700 dark:text-cyan-300">
                        {s.provider_name || 'Manual'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        Remote #{s.provider_service_id || '-'}
                      </div>
                    </td>
                    <td className="p-3 text-slate-600 dark:text-slate-400 max-w-[260px]">
                      <div className="font-mono truncate" title={origName}>
                        {origName}
                      </div>
                    </td>
                    <td className="p-3 max-w-[280px]">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate" title={s.name}>
                        {s.name}
                      </div>
                      {isCustomized && (
                        <span className="inline-block mt-0.5 rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-700 dark:text-cyan-300">
                          Customized
                        </span>
                      )}
                    </td>
                    <td className="p-3 text-slate-600 dark:text-slate-400">{s.category_name}</td>
                    <td className="p-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              id: sid,
                              currentName: String(s.name),
                              originalName: origName,
                              customName: customName || String(s.name),
                              providerName: String(s.provider_name || 'Manual'),
                              providerServiceId: String(s.provider_service_id || '-'),
                              ratePer1000: Number(s.rate_per_1000 || 0),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Edit3 className="h-3 w-3 text-cyan-600 dark:text-cyan-400" /> Edit Name
                        </button>
                        {isCustomized && (
                          <button
                            type="button"
                            disabled={savingIndividual}
                            onClick={() => void saveIndividual(sid, '', true)}
                            title="Restore Original Provider Name"
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 whitespace-nowrap"
                          >
                            <RotateCcw className="h-3 w-3" /> Restore
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={subTab === 'bulk' ? 7 : 6} className="p-6 text-center text-slate-500 dark:text-slate-400">
                    No services match the current search or filter criteria.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
              <span className="tabular-nums">
                Showing {((page - 1) * pageSize + 1).toLocaleString()}–{Math.min(page * pageSize, filtered.length).toLocaleString()} of {filtered.length.toLocaleString()} services
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="font-mono tabular-nums">Page {page} / {totalPages}</span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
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
