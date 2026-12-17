import { createAuthClient } from '@neon/auth';
import { BetterAuthReactAdapter } from '@neon/auth/react/adapters';

const envAuthUrl = import.meta.env.VITE_NEON_AUTH_URL as string | undefined;

export interface NeonBetterAuthClient {
  getSession: () => Promise<unknown>;
  signUp: {
    email: (params: { email: string; password: string; name: string }) => Promise<unknown>;
  };
  signIn: {
    email: (params: { email: string; password: string }) => Promise<unknown>;
  };
  signOut: () => Promise<unknown>;
}

let cachedUrl = '';
let cachedClient: NeonBetterAuthClient | null = null;

export function isValidNeonAuthUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getNeonAuthClient(fallbackUrl?: string): NeonBetterAuthClient | null {
  const url = (envAuthUrl || fallbackUrl || '').trim();
  if (!url || !isValidNeonAuthUrl(url)) return null;
  if (!cachedClient || cachedUrl !== url) {
    cachedUrl = url;
    cachedClient = createAuthClient(url, {
      adapter: BetterAuthReactAdapter(),
    }) as unknown as NeonBetterAuthClient;
  }
  return cachedClient;
}
