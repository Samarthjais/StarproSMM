import { apiFetch } from '@/lib/api';

export interface CachedCategory {
  id: number;
  name: string;
}

export interface CachedService {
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
  is_available?: number;
}

export interface CachedCatalogDiagnostics {
  active_count: number;
  hidden_unavailable_count: number;
  disconnected_providers_count: number;
  errored_providers_count: number;
  provider_alerts: Array<{
    provider_name: string;
    status: string;
    message: string;
  }>;
}

export interface CatalogSnapshot {
  categories: CachedCategory[];
  services: CachedService[];
  diagnostics?: CachedCatalogDiagnostics | null;
  meta?: {
    query_ms?: number;
    total_active?: number;
  };
  updatedAt: number;
}

const STORAGE_PREFIX = 'starpro_catalog_cache_v1_';
const memoryCache = new Map<string, CatalogSnapshot>();
const inFlightRequests = new Map<string, Promise<CatalogSnapshot>>();

export function getCatalogCacheScope(userId?: number | null): string {
  return userId && userId > 0 ? `panel_${userId}` : 'public';
}

export function readCatalogCache(scope: string): CatalogSnapshot | null {
  const mem = memoryCache.get(scope);
  if (mem) return mem;
  try {
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${scope}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CatalogSnapshot;
    if (parsed && Array.isArray(parsed.services) && Array.isArray(parsed.categories)) {
      memoryCache.set(scope, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage read errors in restricted environments
  }
  return null;
}

export function writeCatalogCache(scope: string, snapshot: Omit<CatalogSnapshot, 'updatedAt'>): CatalogSnapshot {
  const full: CatalogSnapshot = {
    ...snapshot,
    updatedAt: Date.now(),
  };
  memoryCache.set(scope, full);
  try {
    sessionStorage.setItem(`${STORAGE_PREFIX}${scope}`, JSON.stringify(full));
  } catch {
    // Ignore sessionStorage quota limits; memoryCache remains warm
  }
  return full;
}

export function invalidateCatalogCache(): void {
  memoryCache.clear();
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(STORAGE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function fetchAndCacheCatalog(userId?: number | null): Promise<CatalogSnapshot> {
  const scope = getCatalogCacheScope(userId);
  const existingPromise = inFlightRequests.get(scope);
  if (existingPromise) return existingPromise;

  const endpoint = userId && userId > 0 ? '/api/panel/services' : '/api/public/services';
  const reqPromise = apiFetch<{
    categories: CachedCategory[];
    services: CachedService[];
    diagnostics?: CachedCatalogDiagnostics;
    meta?: { query_ms?: number; total_active?: number };
  }>(endpoint)
    .then((data) =>
      writeCatalogCache(scope, {
        categories: data.categories || [],
        services: data.services || [],
        diagnostics: data.diagnostics || null,
        meta: data.meta,
      })
    )
    .finally(() => {
      inFlightRequests.delete(scope);
    });

  inFlightRequests.set(scope, reqPromise);
  return reqPromise;
}

export function prefetchCatalog(userId?: number | null): void {
  void fetchAndCacheCatalog(userId).catch(() => {
    // Background pre-warm failure is silent; foreground component handles errors
  });
}
