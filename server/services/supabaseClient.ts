import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import type { DbClient } from '../db/adapter.js';

export interface SupabaseProfilePayload {
  email: string;
  username: string;
  first_name: string;
  last_name: string;
  phone: string;
  referral_code: string;
}

export interface SupabaseSignupPayload extends SupabaseProfilePayload {
  password: string;
}

export interface SupabaseSyncResult {
  supabaseUid: string | null;
  synced: boolean;
  warning?: string;
}

interface JwkKey extends crypto.JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

let cachedJwks: { url: string; keys: JwkKey[]; fetchedAt: number } | null = null;
const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;

function isValidSupabaseUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || (parsed.protocol === 'http:' && !config.isProd);
  } catch {
    return false;
  }
}

function getEffectiveSecretKey(): string {
  return config.supabaseSecretKey || config.supabaseServiceRoleKey;
}

function getEffectiveJwksUrl(): string {
  const candidate =
    config.supabaseJwksUrl ||
    (isValidSupabaseUrl(config.supabaseUrl)
      ? `${config.supabaseUrl}/auth/v1/.well-known/jwks.json`
      : '');
  if (!candidate || !isValidSupabaseUrl(candidate)) return '';
  try {
    const jwksParsed = new URL(candidate);
    if (isValidSupabaseUrl(config.supabaseUrl)) {
      const baseParsed = new URL(config.supabaseUrl);
      if (jwksParsed.host !== baseParsed.host) {
        return '';
      }
    } else if (!jwksParsed.hostname.endsWith('.supabase.co')) {
      return '';
    }
    return jwksParsed.toString();
  } catch {
    return '';
  }
}

export function isSupabaseConfigured(): boolean {
  if (process.env.NODE_ENV === 'test' || !config.supabaseAuthSyncEnabled) return false;
  return (
    isValidSupabaseUrl(config.supabaseUrl) &&
    Boolean(config.supabasePublishableKey || getEffectiveSecretKey())
  );
}

export interface SupabaseStatusSummary {
  configured: boolean;
  auth_sync_enabled: boolean;
  project_id: string | null;
  project_host: string | null;
  has_publishable_key: boolean;
  has_service_role: boolean;
  jwks_configured: boolean;
}

export interface SupabaseTestResult {
  ok: boolean;
  configured: boolean;
  auth_sync_enabled: boolean;
  project_id: string | null;
  project_host: string | null;
  auth_reachable: boolean;
  jwks_reachable: boolean;
  email_auth_enabled: boolean | null;
  signup_enabled: boolean | null;
  has_publishable_key: boolean;
  has_service_role: boolean;
  latency_ms: number | null;
  error: string | null;
}

export function getSupabaseStatus(): SupabaseStatusSummary {
  let host: string | null = null;
  if (isValidSupabaseUrl(config.supabaseUrl)) {
    try {
      host = new URL(config.supabaseUrl).hostname;
    } catch {
      host = null;
    }
  }
  const projectId =
    config.supabaseProjectId ||
    (host && host.endsWith('.supabase.co') ? host.split('.')[0] : null);

  return {
    configured: isSupabaseConfigured(),
    auth_sync_enabled: config.supabaseAuthSyncEnabled,
    project_id: projectId || null,
    project_host: host,
    has_publishable_key: Boolean(config.supabasePublishableKey),
    has_service_role: Boolean(getEffectiveSecretKey()),
    jwks_configured: Boolean(getEffectiveJwksUrl()),
  };
}

export async function testSupabaseConnection(): Promise<SupabaseTestResult> {
  const status = getSupabaseStatus();
  const apiKey = config.supabasePublishableKey || getEffectiveSecretKey();
  const hasCredentials = isValidSupabaseUrl(config.supabaseUrl) && Boolean(apiKey);

  if (!hasCredentials) {
    return {
      ok: false,
      configured: false,
      auth_sync_enabled: status.auth_sync_enabled,
      project_id: status.project_id,
      project_host: status.project_host,
      auth_reachable: false,
      jwks_reachable: false,
      email_auth_enabled: null,
      signup_enabled: null,
      has_publishable_key: status.has_publishable_key,
      has_service_role: status.has_service_role,
      latency_ms: null,
      error: 'SUPABASE_PROJECT_ID / SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not configured.',
    };
  }

  const started = Date.now();
  try {
    const authRes = await fetchWithTimeout(`${config.supabaseUrl}/auth/v1/settings`, {
      headers: {
        apikey: apiKey,
        Accept: 'application/json',
      },
    });
    const latencyMs = Date.now() - started;

    if (!authRes.ok) {
      return {
        ok: false,
        configured: status.configured,
        auth_sync_enabled: status.auth_sync_enabled,
        project_id: status.project_id,
        project_host: status.project_host,
        auth_reachable: false,
        jwks_reachable: false,
        email_auth_enabled: null,
        signup_enabled: null,
        has_publishable_key: status.has_publishable_key,
        has_service_role: status.has_service_role,
        latency_ms: latencyMs,
        error: `Supabase Auth returned HTTP ${authRes.status}. Verify your Project ID and Publishable API Key.`,
      };
    }

    const authSettings = (await authRes.json().catch(() => ({}))) as {
      external?: { email?: boolean };
      disable_signup?: boolean;
    };

    let jwksReachable = false;
    const jwksUrl = getEffectiveJwksUrl();
    if (jwksUrl) {
      try {
        const jwksRes = await fetchWithTimeout(jwksUrl, {
          headers: { Accept: 'application/json' },
        });
        jwksReachable = jwksRes.ok;
      } catch {
        jwksReachable = false;
      }
    }

    return {
      ok: true,
      configured: status.configured,
      auth_sync_enabled: status.auth_sync_enabled,
      project_id: status.project_id,
      project_host: status.project_host,
      auth_reachable: true,
      jwks_reachable: jwksReachable,
      email_auth_enabled:
        typeof authSettings.external?.email === 'boolean' ? authSettings.external.email : null,
      signup_enabled:
        typeof authSettings.disable_signup === 'boolean' ? !authSettings.disable_signup : null,
      has_publishable_key: status.has_publishable_key,
      has_service_role: status.has_service_role,
      latency_ms: latencyMs,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      configured: status.configured,
      auth_sync_enabled: status.auth_sync_enabled,
      project_id: status.project_id,
      project_host: status.project_host,
      auth_reachable: false,
      jwks_reachable: false,
      email_auth_enabled: null,
      signup_enabled: null,
      has_publishable_key: status.has_publishable_key,
      has_service_role: status.has_service_role,
      latency_ms: null,
      error: err instanceof Error ? err.message : 'Unable to reach Supabase project API.',
    };
  }
}

function base64UrlDecode(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

async function fetchSupabaseJwks(forceRefresh = false): Promise<JwkKey[]> {
  const jwksUrl = getEffectiveJwksUrl();
  if (!jwksUrl) return [];

  if (
    !forceRefresh &&
    cachedJwks &&
    cachedJwks.url === jwksUrl &&
    Date.now() - cachedJwks.fetchedAt < JWKS_CACHE_TTL_MS
  ) {
    return cachedJwks.keys;
  }

  const res = await fetchWithTimeout(jwksUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return [];

  const body = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedJwks = { url: jwksUrl, keys, fetchedAt: Date.now() };
  return keys;
}

export async function verifySupabaseJwt(
  token: string
): Promise<{ sub: string; email?: string; role?: string } | null> {
  if (!token || !getEffectiveJwksUrl()) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8')) as {
      sub?: string;
      email?: string;
      role?: string;
      exp?: number;
      iss?: string;
    };

    if (!payload.sub || (payload.exp && Date.now() >= payload.exp * 1000)) {
      return null;
    }
    if (config.supabaseUrl && payload.iss && !payload.iss.startsWith(config.supabaseUrl)) {
      return null;
    }

    const algMap: Record<string, { hash: string; dsaEncoding?: 'ieee-p1363' }> = {
      RS256: { hash: 'RSA-SHA256' },
      ES256: { hash: 'SHA256', dsaEncoding: 'ieee-p1363' },
      ES384: { hash: 'SHA384', dsaEncoding: 'ieee-p1363' },
    };
    const algInfo = header.alg ? algMap[header.alg] : undefined;
    if (!algInfo) return null;

    let keys = await fetchSupabaseJwks(false);
    let jwk = keys.find((k) => (!header.kid || k.kid === header.kid));
    if (!jwk) {
      keys = await fetchSupabaseJwks(true);
      jwk = keys.find((k) => (!header.kid || k.kid === header.kid));
    }
    if (!jwk) return null;

    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signature = base64UrlDecode(parts[2]);

    const verified = crypto.verify(
      algInfo.hash,
      signingInput,
      algInfo.dsaEncoding ? { key: publicKey, dsaEncoding: algInfo.dsaEncoding } : publicKey,
      signature
    );
    if (!verified) return null;

    return {
      sub: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      role: typeof payload.role === 'string' ? payload.role : undefined,
    };
  } catch {
    return null;
  }
}

function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const signal = init?.signal
    ? AbortSignal.any([init.signal, AbortSignal.timeout(8000)])
    : AbortSignal.timeout(8000);
  return fetch(input, { ...init, signal });
}

function createStatelessClient(apiKey: string): SupabaseClient {
  return createClient(config.supabaseUrl, apiKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: fetchWithTimeout,
    },
  });
}

async function upsertProfileTableViaPostgres(
  db: DbClient,
  supabaseUid: string,
  payload: SupabaseProfilePayload
): Promise<void> {
  if (db.dialect !== 'postgres') return;
  try {
    await db.execute(
      `INSERT INTO public.profiles (id, username, email, first_name, last_name, phone, referral_code, updated_at)
       VALUES (?::uuid, ?, ?, ?, ?, ?, ?, NOW())
       ON CONFLICT (id) DO UPDATE SET
         username = EXCLUDED.username,
         email = EXCLUDED.email,
         first_name = EXCLUDED.first_name,
         last_name = EXCLUDED.last_name,
         phone = EXCLUDED.phone,
         referral_code = EXCLUDED.referral_code,
         updated_at = NOW()`,
      [
        supabaseUid,
        payload.username,
        payload.email,
        payload.first_name,
        payload.last_name,
        payload.phone,
        payload.referral_code,
      ]
    );
  } catch {
    // public.profiles table may not exist if schema.sql hasn't been executed on Supabase yet
  }
}

export async function syncSignupToSupabase(
  db: DbClient,
  payload: SupabaseSignupPayload
): Promise<SupabaseSyncResult> {
  if (!isSupabaseConfigured()) {
    return { supabaseUid: null, synced: false };
  }

  const metadata = {
    username: payload.username,
    first_name: payload.first_name,
    last_name: payload.last_name,
    phone: payload.phone,
    referral_code: payload.referral_code,
  };

  try {
    const secretKey = getEffectiveSecretKey();
    if (secretKey) {
      const admin = createStatelessClient(secretKey);
      const { data, error } = await admin.auth.admin.createUser({
        email: payload.email,
        password: payload.password,
        email_confirm: true,
        user_metadata: metadata,
      });

      if (error) {
        return { supabaseUid: null, synced: false, warning: error.message };
      }

      const uid = data.user?.id || null;
      if (uid) {
        await admin
          .from('profiles')
          .upsert(
            {
              id: uid,
              username: payload.username,
              email: payload.email,
              first_name: payload.first_name,
              last_name: payload.last_name,
              phone: payload.phone,
              referral_code: payload.referral_code,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'id' }
          )
          .then(() => undefined, () => undefined);
        await upsertProfileTableViaPostgres(db, uid, payload);
      }
      return { supabaseUid: uid, synced: Boolean(uid) };
    }

    const client = createStatelessClient(config.supabasePublishableKey);
    const { data, error } = await client.auth.signUp({
      email: payload.email,
      password: payload.password,
      options: { data: metadata },
    });

    if (error) {
      return { supabaseUid: null, synced: false, warning: error.message };
    }

    const uid = data.user?.id || null;
    if (uid) {
      // If Supabase returned an authenticated session on signup (confirm email off), upsert profile with user JWT
      if (data.session?.access_token) {
        const authed = createClient(config.supabaseUrl, config.supabasePublishableKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: {
            fetch: fetchWithTimeout,
            headers: { Authorization: `Bearer ${data.session.access_token}` },
          },
        });
        await authed
          .from('profiles')
          .upsert(
            {
              id: uid,
              username: payload.username,
              email: payload.email,
              first_name: payload.first_name,
              last_name: payload.last_name,
              phone: payload.phone,
              referral_code: payload.referral_code,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'id' }
          )
          .then(() => undefined, () => undefined);
      }
      await upsertProfileTableViaPostgres(db, uid, payload);
    }

    return { supabaseUid: uid, synced: Boolean(uid) };
  } catch (err) {
    return {
      supabaseUid: null,
      synced: false,
      warning: err instanceof Error ? err.message : 'Supabase sync failed',
    };
  }
}

export async function linkSupabaseOnLogin(
  email: string,
  password: string
): Promise<string | null> {
  if (!isSupabaseConfigured() || !config.supabasePublishableKey) {
    return null;
  }
  try {
    const client = createStatelessClient(config.supabasePublishableKey);
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.user?.id) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

export async function syncProfileUpdateToSupabase(
  db: DbClient,
  supabaseUid: string | null | undefined,
  payload: SupabaseProfilePayload
): Promise<boolean> {
  if (!supabaseUid) return false;

  await upsertProfileTableViaPostgres(db, supabaseUid, payload);

  const secretKey = getEffectiveSecretKey();
  if (!isSupabaseConfigured() || !secretKey) {
    return db.dialect === 'postgres';
  }

  try {
    const admin = createStatelessClient(secretKey);
    await admin.auth.admin.updateUserById(supabaseUid, {
      user_metadata: {
        username: payload.username,
        first_name: payload.first_name,
        last_name: payload.last_name,
        phone: payload.phone,
        referral_code: payload.referral_code,
      },
    });
    await admin.from('profiles').upsert(
      {
        id: supabaseUid,
        username: payload.username,
        email: payload.email,
        first_name: payload.first_name,
        last_name: payload.last_name,
        phone: payload.phone,
        referral_code: payload.referral_code,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );
    return true;
  } catch {
    return false;
  }
}

export async function syncPasswordToSupabase(
  supabaseUid: string | null | undefined,
  newPassword: string
): Promise<boolean> {
  const secretKey = getEffectiveSecretKey();
  if (!supabaseUid || !isSupabaseConfigured() || !secretKey) {
    return false;
  }
  try {
    const admin = createStatelessClient(secretKey);
    const { error } = await admin.auth.admin.updateUserById(supabaseUid, {
      password: newPassword,
    });
    return !error;
  } catch {
    return false;
  }
}
