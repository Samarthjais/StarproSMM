import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Clean outbound client for standard SMM Panel API v2 providers.
 */
export interface ProviderServiceRaw {
  service: string | number;
  name: string;
  type?: string;
  category?: string;
  rate: string | number;
  min: string | number;
  max: string | number;
  dripfeed?: boolean | number | string;
  refill?: boolean | number | string;
  cancel?: boolean | number | string;
  desc?: string;
  description?: string;
}

export interface NormalizedProviderService {
  service: string;
  name: string;
  type: 'default' | 'package' | 'custom_comments' | 'subscriptions';
  raw_type: string;
  category: string;
  rate: number;
  min: number;
  max: number;
  dripfeed: boolean;
  refill: boolean;
  cancel: boolean;
  description: string;
}

export interface ProviderOrderStatusResult {
  status?: string;
  start_count?: number;
  remains?: number;
  charge?: number;
  currency?: string;
  error?: string;
}

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !h ||
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.localhost')
  ) {
    return true;
  }

  if (isPrivateOrBlockedIpv4(h)) {
    return true;
  }

  // IPv6 loopback / unique local / link-local / IPv4-mapped
  if (h.startsWith('::ffff:')) {
    const mapped = h.slice(7);
    if (isPrivateOrBlockedIpv4(mapped)) return true;
    return true;
  }
  if (
    h.startsWith('fc') ||
    h.startsWith('fd') ||
    h.startsWith('fe80') ||
    h.startsWith('fe9') ||
    h.startsWith('fea') ||
    h.startsWith('feb') ||
    h.startsWith('ff')
  ) {
    return true;
  }

  return false;
}

export function assertSafeProviderUrl(apiUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(apiUrl.trim());
  } catch {
    throw new Error('Invalid provider API URL. Must be a valid https:// or http:// URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Provider API URL must start with https:// or http://');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Provider API URL must not embed credentials.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Provider API URL cannot target localhost or private network addresses.');
  }
  return parsed;
}

export async function assertResolvedSafeProviderUrl(apiUrl: string): Promise<URL> {
  const parsed = assertSafeProviderUrl(apiUrl);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrBlockedHost(hostname)) {
      throw new Error('Provider API URL cannot target localhost or private network addresses.');
    }
    return parsed;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!records || records.length === 0) {
    throw new Error('Provider API hostname could not be resolved.');
  }
  for (const rec of records) {
    if (isPrivateOrBlockedHost(rec.address)) {
      throw new Error('Provider API hostname resolved to a private or restricted IP address.');
    }
  }
  return parsed;
}

export function normalizeProviderPackageType(
  rawType?: string
): 'default' | 'package' | 'custom_comments' | 'subscriptions' {
  const t = String(rawType || '').trim().toLowerCase();
  if (t.includes('package')) return 'package';
  if (t.includes('comment')) return 'custom_comments';
  if (t.includes('subscription') || t.includes('auto')) return 'subscriptions';
  return 'default';
}

export function normalizeProviderStatus(
  remoteStatus?: string
): 'pending' | 'processing' | 'in_progress' | 'completed' | 'partial' | 'canceled' | 'refunded' | null {
  const s = String(remoteStatus || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'pending' || s === 'queued' || s === 'awaiting') return 'pending';
  if (s === 'processing') return 'processing';
  if (s === 'in progress' || s === 'in_progress' || s === 'inprogress' || s === 'active') {
    return 'in_progress';
  }
  if (s === 'completed' || s === 'complete' || s === 'finished') return 'completed';
  if (s === 'partial') return 'partial';
  if (s === 'canceled' || s === 'cancelled' || s === 'fail' || s === 'failed') return 'canceled';
  if (s === 'refunded') return 'refunded';
  return null;
}

function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 1;
  const s = String(v || '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

export async function callSmmProviderRaw(
  apiUrl: string,
  apiKey: string,
  params: Record<string, string | number | undefined>,
  timeoutMs = 20000
): Promise<unknown> {
  const url = await assertResolvedSafeProviderUrl(apiUrl);

  const body = new URLSearchParams();
  body.set('key', apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      body.set(k, String(v));
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url.toString(), {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json, text/plain, */*',
        'User-Agent': 'StarproSMM/1.0 (+https://starprosmm.live)',
      },
      body: body.toString(),
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`Provider API URL attempted an HTTP redirect (HTTP ${res.status}), which is blocked for security.`);
    }
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      const preview = text.replace(/\s+/g, ' ').trim().slice(0, 140);
      throw new Error(
        `Provider returned non-JSON response (HTTP ${res.status})${preview ? `: ${preview}` : ''}`
      );
    }
    if (!res.ok) {
      const errMsg =
        typeof parsed === 'object' && parsed !== null && 'error' in parsed
          ? String((parsed as { error: unknown }).error)
          : `Provider returned HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    return parsed;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Provider API request timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export async function callSmmProvider(
  apiUrl: string,
  apiKey: string,
  params: Record<string, string | number | undefined>
): Promise<Record<string, unknown>> {
  const raw = await callSmmProviderRaw(apiUrl, apiKey, params);
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return { data: raw };
}

export async function fetchProviderServices(
  apiUrl: string,
  apiKey: string
): Promise<NormalizedProviderService[]> {
  const raw = await callSmmProviderRaw(apiUrl, apiKey, { action: 'services' }, 30000);
  if (!Array.isArray(raw)) {
    if (typeof raw === 'object' && raw !== null && 'error' in raw) {
      throw new Error(String((raw as { error: unknown }).error));
    }
    throw new Error('Provider did not return a valid services array.');
  }

  const out: NormalizedProviderService[] = [];
  for (const item of raw as ProviderServiceRaw[]) {
    if (!item || item.service === undefined || !item.name) continue;
    const rate = Number(item.rate);
    const min = Math.max(1, Math.floor(Number(item.min) || 10));
    const max = Math.max(min, Math.floor(Number(item.max) || min));
    out.push({
      service: String(item.service).trim(),
      name: String(item.name).trim().slice(0, 200),
      type: normalizeProviderPackageType(item.type),
      raw_type: String(item.type || 'Default').trim(),
      category: String(item.category || 'Uncategorized').trim().slice(0, 120),
      rate: Number.isFinite(rate) && rate >= 0 ? rate : 0,
      min,
      max,
      dripfeed: toBool(item.dripfeed),
      refill: toBool(item.refill),
      cancel: toBool(item.cancel),
      description: String(item.description || item.desc || '').trim().slice(0, 2000),
    });
  }
  return out;
}

export async function fetchProviderOrderStatuses(
  apiUrl: string,
  apiKey: string,
  providerOrderIds: string[]
): Promise<Record<string, ProviderOrderStatusResult>> {
  const uniqueIds = Array.from(new Set(providerOrderIds.map((s) => s.trim()).filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  const parseOne = (obj: unknown): ProviderOrderStatusResult => {
    if (!obj || typeof obj !== 'object') return { error: 'Invalid status payload' };
    const rec = obj as Record<string, unknown>;
    if (rec.error) return { error: String(rec.error) };
    return {
      status: rec.status !== undefined ? String(rec.status) : undefined,
      start_count: rec.start_count !== undefined && rec.start_count !== '' ? Number(rec.start_count) : undefined,
      remains: rec.remains !== undefined && rec.remains !== '' ? Number(rec.remains) : undefined,
      charge: rec.charge !== undefined && rec.charge !== '' ? Number(rec.charge) : undefined,
      currency: rec.currency !== undefined ? String(rec.currency) : undefined,
    };
  };

  if (uniqueIds.length === 1) {
    const raw = await callSmmProvider(apiUrl, apiKey, {
      action: 'status',
      order: uniqueIds[0],
    });
    return { [uniqueIds[0]]: parseOne(raw) };
  }

  const results: Record<string, ProviderOrderStatusResult> = {};
  for (let i = 0; i < uniqueIds.length; i += 100) {
    const chunk = uniqueIds.slice(i, i + 100);
    try {
      const raw = await callSmmProvider(apiUrl, apiKey, {
        action: 'status',
        orders: chunk.join(','),
      });
      if (raw.error && Object.keys(raw).length === 1) {
        throw new Error(String(raw.error));
      }
      for (const id of chunk) {
        if (raw[id] !== undefined) {
          results[id] = parseOne(raw[id]);
        }
      }
    } catch {
      // Fallback to individual status calls for providers that don't support multi-order status
      for (const id of chunk) {
        try {
          const single = await callSmmProvider(apiUrl, apiKey, {
            action: 'status',
            order: id,
          });
          results[id] = parseOne(single);
        } catch (err) {
          results[id] = {
            error: err instanceof Error ? err.message : 'Status check failed',
          };
        }
      }
    }
  }
  return results;
}
