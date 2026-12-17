import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PoolConfig } from 'pg';
import { config } from '../config.js';
import {
  createPostgresAdapter,
  createSqliteAdapter,
  type DbClient,
} from './adapter.js';

export const DEFAULT_SUPABASE_POOLER = {
  host: 'aws-1-ap-south-1.pooler.supabase.com',
  port: 5432,
  database: 'postgres',
  user: 'postgres.rtozjlngticxogxaqfbe',
} as const;

export interface PostgresDiagnostics {
  configured: boolean;
  connected: boolean;
  source: 'database_url' | 'pg_params' | 'none';
  host: string | null;
  port: number | null;
  database: string | null;
  user: string | null;
  strictMode: boolean;
  lastError: string | null;
  lastCheckedAt: string | null;
  latencyMs: number | null;
}

export interface ResolvedPostgresConfig {
  source: 'database_url' | 'pg_params' | 'none';
  configured: boolean;
  host: string | null;
  port: number | null;
  database: string | null;
  user: string | null;
  strictMode: boolean;
  missingReason: string | null;
  poolConfig: PoolConfig | null;
  cacheKey: string | null;
}

let cachedClient: DbClient | null = null;
let cachedKey: string | null = null;
let pgDiagnostics: PostgresDiagnostics = {
  configured: false,
  connected: false,
  source: 'none',
  host: DEFAULT_SUPABASE_POOLER.host,
  port: DEFAULT_SUPABASE_POOLER.port,
  database: DEFAULT_SUPABASE_POOLER.database,
  user: DEFAULT_SUPABASE_POOLER.user,
  strictMode: false,
  lastError: null,
  lastCheckedAt: null,
  latencyMs: null,
};

export function sanitizePgError(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw || 'Unknown database error');
  return msg
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted-uri]')
    .replace(/(password\s*=\s*)([^\s'"]+)/gi, '$1[redacted]');
}

function parseKeyValueConnString(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const regex = /([a-zA-Z_]+)\s*=\s*(?:'([^']*)'|"([^"]*)"|([^\s]+))/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    out[key] = val;
  }
  return out;
}

function isLocalPgHost(host: string | null): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

export function resolvePostgresConfig(env: NodeJS.ProcessEnv = process.env): ResolvedPostgresConfig {
  const strictMode = env.DB_STRICT_POSTGRES === 'true';
  const sslDisabled = env.PGSSLMODE === 'disable';
  const databaseUrl = env.DATABASE_URL?.trim() || '';

  if (databaseUrl) {
    if (/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
      let host: string | null = null;
      let port = 5432;
      let database: string | null = null;
      let user: string | null = null;
      try {
        const parsed = new URL(databaseUrl);
        host = parsed.hostname || null;
        port = parsed.port ? Number(parsed.port) || 5432 : 5432;
        database = parsed.pathname.replace(/^\/+/, '') || null;
        user = parsed.username ? decodeURIComponent(parsed.username) : null;
      } catch {
        return {
          source: 'database_url',
          configured: false,
          host: null,
          port: null,
          database: null,
          user: null,
          strictMode,
          missingReason: 'DATABASE_URL format is invalid.',
          poolConfig: null,
          cacheKey: null,
        };
      }
      const isLocal = isLocalPgHost(host) || sslDisabled;
      return {
        source: 'database_url',
        configured: true,
        host,
        port,
        database,
        user,
        strictMode,
        missingReason: null,
        poolConfig: {
          connectionString: databaseUrl,
          ssl: isLocal ? false : { rejectUnauthorized: false },
          max: config.isVercel ? 3 : 5,
          idleTimeoutMillis: 20000,
          connectionTimeoutMillis: 10000,
        },
        cacheKey: `url:${databaseUrl}`,
      };
    }

    // Support libpq key=value parameter format pasted into DATABASE_URL
    const kv = parseKeyValueConnString(databaseUrl);
    if (kv.host || kv.user || kv.dbname || kv.database) {
      const host = kv.host || DEFAULT_SUPABASE_POOLER.host;
      const port = Number(kv.port || DEFAULT_SUPABASE_POOLER.port) || 5432;
      const database = kv.dbname || kv.database || DEFAULT_SUPABASE_POOLER.database;
      const user = kv.user || DEFAULT_SUPABASE_POOLER.user;
      const password = kv.password || (env.PGPASSWORD || env.DB_PASSWORD || '').trim();
      const isLocal = isLocalPgHost(host) || sslDisabled || kv.sslmode === 'disable';
      if (!password && !isLocal) {
        return {
          source: 'database_url',
          configured: false,
          host,
          port,
          database,
          user,
          strictMode,
          missingReason: 'Database password is missing from DATABASE_URL / PGPASSWORD.',
          poolConfig: null,
          cacheKey: null,
        };
      }
      return {
        source: 'database_url',
        configured: true,
        host,
        port,
        database,
        user,
        strictMode,
        missingReason: null,
        poolConfig: {
          host,
          port,
          database,
          user,
          password: password || undefined,
          ssl: isLocal ? false : { rejectUnauthorized: false },
          max: config.isVercel ? 3 : 5,
          idleTimeoutMillis: 20000,
          connectionTimeoutMillis: 10000,
        },
        cacheKey: `kv:${host}:${port}:${database}:${user}`,
      };
    }
  }

  const rawHost = (env.PGHOST || env.DB_HOST || '').trim();
  const rawPort = (env.PGPORT || env.DB_PORT || '').trim();
  const rawDatabase = (env.PGDATABASE || env.DB_NAME || '').trim();
  const rawUser = (env.PGUSER || env.DB_USER || '').trim();
  const rawPassword = (env.PGPASSWORD || env.DB_PASSWORD || '').trim();

  const anyParamProvided = Boolean(rawHost || rawPort || rawDatabase || rawUser || rawPassword);
  const host = rawHost || DEFAULT_SUPABASE_POOLER.host;
  const port = Number(rawPort || DEFAULT_SUPABASE_POOLER.port) || 5432;
  const database = rawDatabase || DEFAULT_SUPABASE_POOLER.database;
  const user = rawUser || DEFAULT_SUPABASE_POOLER.user;
  const isLocal = isLocalPgHost(host) || sslDisabled;

  if (!rawPassword && !(isLocal && anyParamProvided)) {
    return {
      source: anyParamProvided ? 'pg_params' : 'none',
      configured: false,
      host,
      port,
      database,
      user,
      strictMode,
      missingReason: 'PGPASSWORD (or DATABASE_URL with password) is not set in environment variables.',
      poolConfig: null,
      cacheKey: null,
    };
  }

  return {
    source: 'pg_params',
    configured: true,
    host,
    port,
    database,
    user,
    strictMode,
    missingReason: null,
    poolConfig: {
      host,
      port,
      database,
      user,
      password: rawPassword || undefined,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: config.isVercel ? 3 : 5,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 10000,
    },
    cacheKey: `params:${host}:${port}:${database}:${user}:${rawPassword ? 'pw' : 'nopw'}`,
  };
}

export function getPostgresDiagnostics(): PostgresDiagnostics {
  return { ...pgDiagnostics };
}

export async function testPostgresConnection(): Promise<{
  ok: boolean;
  version: string | null;
  diagnostics: PostgresDiagnostics;
  restartRequired: boolean;
}> {
  const resolved = resolvePostgresConfig();
  const checkedAt = new Date().toISOString();

  if (!resolved.configured || !resolved.poolConfig) {
    pgDiagnostics = {
      configured: false,
      connected: false,
      source: resolved.source,
      host: resolved.host,
      port: resolved.port,
      database: resolved.database,
      user: resolved.user,
      strictMode: resolved.strictMode,
      lastError: resolved.missingReason || 'PostgreSQL connection parameters are not configured.',
      lastCheckedAt: checkedAt,
      latencyMs: null,
    };
    return {
      ok: false,
      version: null,
      diagnostics: getPostgresDiagnostics(),
      restartRequired: false,
    };
  }

  let pool: import('pg').Pool | null = null;
  const started = Date.now();
  try {
    const { Pool } = await import('pg');
    dns.setDefaultResultOrder('ipv4first');
    pool = new Pool({
      ...resolved.poolConfig,
      max: 1,
      connectionTimeoutMillis: 6000,
    });
    const result = await pool.query<{ version: string }>('SELECT version() AS version');
    const latencyMs = Date.now() - started;
    const version = result.rows[0]?.version ? String(result.rows[0].version).split(',')[0] : null;
    const activePostgres = cachedClient?.dialect === 'postgres';
    pgDiagnostics = {
      configured: true,
      connected: true,
      source: resolved.source,
      host: resolved.host,
      port: resolved.port,
      database: resolved.database,
      user: resolved.user,
      strictMode: resolved.strictMode,
      lastError: null,
      lastCheckedAt: checkedAt,
      latencyMs,
    };
    return {
      ok: true,
      version,
      diagnostics: getPostgresDiagnostics(),
      restartRequired: !activePostgres,
    };
  } catch (err) {
    const sanitized = sanitizePgError(err);
    pgDiagnostics = {
      configured: true,
      connected: false,
      source: resolved.source,
      host: resolved.host,
      port: resolved.port,
      database: resolved.database,
      user: resolved.user,
      strictMode: resolved.strictMode,
      lastError: sanitized,
      lastCheckedAt: checkedAt,
      latencyMs: null,
    };
    return {
      ok: false,
      version: null,
      diagnostics: getPostgresDiagnostics(),
      restartRequired: false,
    };
  } finally {
    if (pool) {
      await pool.end().catch(() => {});
    }
  }
}

export async function getDbClient(customSqlitePath?: string): Promise<DbClient> {
  if (!customSqlitePath) {
    const resolved = resolvePostgresConfig();
    if (resolved.configured && resolved.poolConfig && resolved.cacheKey) {
      if (cachedClient && cachedKey === resolved.cacheKey) {
        return cachedClient;
      }
      let pool: import('pg').Pool | null = null;
      const started = Date.now();
      const checkedAt = new Date().toISOString();
      try {
        const { Pool } = await import('pg');
        dns.setDefaultResultOrder('ipv4first');
        pool = new Pool(resolved.poolConfig);
        await pool.query('SELECT 1');
        cachedClient = createPostgresAdapter(pool);
        cachedKey = resolved.cacheKey;
        pgDiagnostics = {
          configured: true,
          connected: true,
          source: resolved.source,
          host: resolved.host,
          port: resolved.port,
          database: resolved.database,
          user: resolved.user,
          strictMode: resolved.strictMode,
          lastError: null,
          lastCheckedAt: checkedAt,
          latencyMs: Date.now() - started,
        };
        return cachedClient;
      } catch (err) {
        if (pool) {
          await pool.end().catch(() => {});
        }
        const errMsg = sanitizePgError(err);
        pgDiagnostics = {
          configured: true,
          connected: false,
          source: resolved.source,
          host: resolved.host,
          port: resolved.port,
          database: resolved.database,
          user: resolved.user,
          strictMode: resolved.strictMode,
          lastError: errMsg,
          lastCheckedAt: checkedAt,
          latencyMs: null,
        };
        if (resolved.strictMode) {
          throw new Error(
            `PostgreSQL (${resolved.host || 'configured host'}) connection failed in DB_STRICT_POSTGRES mode: ${errMsg}`
          );
        }
        console.warn(
          `[StarproSMM] PostgreSQL (${resolved.host || 'configured host'}) unavailable (${errMsg}), falling back to local SQLite.`
        );
      }
    } else {
      pgDiagnostics = {
        configured: false,
        connected: false,
        source: resolved.source,
        host: resolved.host,
        port: resolved.port,
        database: resolved.database,
        user: resolved.user,
        strictMode: resolved.strictMode,
        lastError: resolved.missingReason,
        lastCheckedAt: new Date().toISOString(),
        latencyMs: null,
      };
      if (resolved.strictMode) {
        throw new Error(
          `DB_STRICT_POSTGRES=true requires PostgreSQL credentials: ${resolved.missingReason || 'set PGPASSWORD or DATABASE_URL'}`
        );
      }
    }
  }

  let targetPath = customSqlitePath || config.dbPath;
  if (cachedClient && cachedKey === targetPath) {
    return cachedClient;
  }
  if (targetPath !== ':memory:') {
    try {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    } catch {
      targetPath = path.join(os.tmpdir(), 'starprosmm.db');
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    }
  }
  let DatabaseSyncCtor: typeof import('node:sqlite').DatabaseSync;
  try {
    ({ DatabaseSync: DatabaseSyncCtor } = await import('node:sqlite'));
  } catch {
    throw new Error(
      'Unable to connect to PostgreSQL and built-in node:sqlite requires Node.js 22+. Set PGPASSWORD / DATABASE_URL or upgrade Node to v22+.'
    );
  }
  const rawDb = new DatabaseSyncCtor(targetPath);
  rawDb.exec('PRAGMA journal_mode = WAL;');
  rawDb.exec('PRAGMA foreign_keys = ON;');
  rawDb.exec('PRAGMA busy_timeout = 5000;');
  cachedClient = createSqliteAdapter(rawDb);
  cachedKey = targetPath;
  return cachedClient;
}

export async function closeDbClient(): Promise<void> {
  if (cachedClient) {
    await cachedClient.close();
    cachedClient = null;
    cachedKey = null;
  }
}

export async function createSqliteBackup(db: DbClient, destFile: string): Promise<string> {
  if (db.dialect !== 'sqlite') {
    throw new Error('SQLite file snapshots are only supported in SQLite mode. Use pg_dump or Neon/Supabase snapshots for PostgreSQL.');
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  const escaped = destFile.replace(/'/g, "''");
  await db.execRaw(`VACUUM INTO '${escaped}';`);
  return destFile;
}
