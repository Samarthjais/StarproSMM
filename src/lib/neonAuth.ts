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

export function getNeonAuthClient(fallbackUrl?: string): NeonBetterAuthClient | null {
  const url = (envAuthUrl || fallbackUrl || '').trim();
  if (!url) return null;
  if (!cachedClient || cachedUrl !== url) {
    cachedUrl = url;
    cachedClient = createAuthClient(url, {
      adapter: BetterAuthReactAdapter(),
    }) as unknown as NeonBetterAuthClient;
  }
  return cachedClient;
}
