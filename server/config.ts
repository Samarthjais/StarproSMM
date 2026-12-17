import dotenv from 'dotenv';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const isTestRuntime =
  process.env.NODE_ENV === 'test' ||
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.some((arg) => arg === '--test' || arg.endsWith('.test.ts'));

if (!isTestRuntime) {
  dotenv.config();
}

const isProd = process.env.NODE_ENV === 'production';

function resolveSecret(envName: string, fallbackSeed: string): string {
  const val = process.env[envName]?.trim();
  if (val && val.length >= 32 && !val.startsWith('change-me')) {
    return val;
  }
  if (isProd) {
    console.warn(
      `[StarproSMM] ${envName} is not configured in production — using a temporary runtime secret. Set ${envName} (>= 32 chars) in Vercel Environment Variables for persistent sessions and encrypted keys.`
    );
    return crypto.randomBytes(32).toString('hex');
  }
  // Ephemeral deterministic-per-process secret in non-production if .env is not configured yet
  return crypto.createHash('sha256').update(`${fallbackSeed}:${process.cwd()}`).digest('hex');
}

const isVercel = Boolean(process.env.VERCEL);

const rawSupabaseUrl = (
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  ''
)
  .trim()
  .replace(/\/+$/, '');

const rawSupabaseProjectId = (
  process.env.SUPABASE_PROJECT_ID ||
  process.env.VITE_SUPABASE_PROJECT_ID ||
  ''
).trim();

const derivedSupabaseProjectId =
  rawSupabaseProjectId ||
  (() => {
    if (!rawSupabaseUrl) return '';
    try {
      const host = new URL(rawSupabaseUrl).hostname;
      return host.endsWith('.supabase.co') ? host.split('.')[0] : '';
    } catch {
      return '';
    }
  })();

const effectiveSupabaseUrl =
  rawSupabaseUrl || (derivedSupabaseProjectId ? `https://${derivedSupabaseProjectId}.supabase.co` : '');

export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd,
  isVercel,
  port: Number(process.env.PORT || 3000),
  appUrl: process.env.APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000'),
  corsOrigin: process.env.CORS_ORIGIN || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000'),
  dbPath: isVercel
    ? path.join(os.tmpdir(), 'starprosmm.db')
    : path.resolve(process.cwd(), process.env.DB_PATH || './data/starprosmm.db'),
  backupDir: isVercel
    ? path.join(os.tmpdir(), 'backups')
    : path.resolve(process.cwd(), process.env.BACKUP_DIR || './backups'),
  uploadDir: isVercel
    ? path.join(os.tmpdir(), 'uploads')
    : path.resolve(process.cwd(), './uploads'),
  sessionSecret: resolveSecret('SESSION_SECRET', 'starprosmm-dev-session-secret'),
  encryptionKey: resolveSecret('ENCRYPTION_KEY', 'starprosmm-dev-encryption-key'),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  sessionTtlHours: Math.max(1, Number(process.env.SESSION_TTL_HOURS || 168)),
  supabaseAuthSyncEnabled:
    !isTestRuntime && process.env.SUPABASE_AUTH_SYNC_ENABLED === 'true',
  supabaseProjectId: derivedSupabaseProjectId,
  supabaseUrl: effectiveSupabaseUrl,
  supabasePublishableKey: (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim(),
  supabaseSecretKey: (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim(),
  supabaseServiceRoleKey: (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim(),
  supabaseJwksUrl: (
    process.env.SUPABASE_JWKS_URL ||
    (effectiveSupabaseUrl ? `${effectiveSupabaseUrl}/auth/v1/.well-known/jwks.json` : '')
  ).trim(),
  cronSecret: (process.env.CRON_SECRET || '').trim(),
  providerSyncPollMs: Math.max(15_000, Number(process.env.PROVIDER_SYNC_POLL_MS || 60_000)),
};
