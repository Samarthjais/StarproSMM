import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { apiFetch, setCsrfToken } from '@/lib/api';
import type { SafeUser } from '@shared/types';

export interface SupabaseRuntimeOverride {
  url?: string;
  publishableKey?: string;
}

const envUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
const envProjectId = String(import.meta.env.VITE_SUPABASE_PROJECT_ID || '').trim();
const envPublishableKey = String(
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || ''
).trim();

let browserClient: SupabaseClient | null = null;
let cachedClientKey = '';

function resolveSupabaseCredentials(override?: SupabaseRuntimeOverride): {
  url: string;
  publishableKey: string;
} {
  const url = (
    override?.url ||
    envUrl ||
    (envProjectId ? `https://${envProjectId}.supabase.co` : '')
  )
    .trim()
    .replace(/\/+$/, '');
  const publishableKey = (override?.publishableKey || envPublishableKey).trim();
  return { url, publishableKey };
}

export function isSupabaseBrowserConfigured(override?: SupabaseRuntimeOverride): boolean {
  const { url, publishableKey } = resolveSupabaseCredentials(override);
  return Boolean(url && publishableKey);
}

export function getSupabaseBrowserUrl(override?: SupabaseRuntimeOverride): string {
  return resolveSupabaseCredentials(override).url;
}

export function getSupabaseBrowserClient(
  override?: SupabaseRuntimeOverride
): SupabaseClient | null {
  const { url, publishableKey } = resolveSupabaseCredentials(override);
  if (!url || !publishableKey) return null;

  const key = `${url}::${publishableKey}`;
  if (!browserClient || cachedClientKey !== key) {
    cachedClientKey = key;
    browserClient = createClient(url, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return browserClient;
}

export async function exchangeSupabaseSession(accessToken: string): Promise<SafeUser> {
  const res = await apiFetch<{ user: SafeUser; csrfToken: string }>('/api/auth/supabase-session', {
    method: 'POST',
    body: JSON.stringify({ access_token: accessToken }),
  });
  if (res.csrfToken) {
    setCsrfToken(res.csrfToken);
  }
  return res.user;
}
