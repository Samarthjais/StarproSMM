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

function isValidSupabaseUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSupabaseConfigured(): boolean {
  if (config.nodeEnv === 'test') return false;
  return (
    isValidSupabaseUrl(config.supabaseUrl) &&
    Boolean(config.supabasePublishableKey || config.supabaseServiceRoleKey)
  );
}

export function getSupabaseStatus(): {
  configured: boolean;
  project_host: string | null;
  has_service_role: boolean;
} {
  let host: string | null = null;
  if (isValidSupabaseUrl(config.supabaseUrl)) {
    try {
      host = new URL(config.supabaseUrl).hostname;
    } catch {
      host = null;
    }
  }
  return {
    configured: isSupabaseConfigured(),
    project_host: host,
    has_service_role: Boolean(config.supabaseServiceRoleKey),
  };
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
    if (config.supabaseServiceRoleKey) {
      const admin = createStatelessClient(config.supabaseServiceRoleKey);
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

  if (!isSupabaseConfigured() || !config.supabaseServiceRoleKey) {
    return db.dialect === 'postgres';
  }

  try {
    const admin = createStatelessClient(config.supabaseServiceRoleKey);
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
