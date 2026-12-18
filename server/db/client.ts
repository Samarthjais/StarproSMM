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
  const projectId = (env.SUPABASE_PROJECT_ID || env.VITE_SUPABASE_PROJECT_ID || '').trim();
  const defaultPoolerUser = projectId ? `postgres.${projectId}` : DEFAULT_SUPABASE_POOLER.user;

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
      const user = kv.user || defaultPoolerUser;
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
  const user = rawUser || defaultPoolerUser;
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

export class DatabaseUnavailableError extends Error {
  status = 503;
  code = 'DB_UNAVAILABLE';
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

export function shouldRequirePersistentPostgres(env: NodeJS.ProcessEnv = process.env): boolean {
  const isTest =
    env.NODE_ENV === 'test' ||
    (env === process.env &&
      (Boolean(env.NODE_TEST_CONTEXT) ||
        process.argv.some((arg) => arg === '--test' || arg.endsWith('.test.ts'))));
  if (isTest) return false;
  if (env.DB_STRICT_POSTGRES === 'true') return true;
  if (Boolean(env.VERCEL)) return true;
  if (env.ALLOW_EPHEMERAL_SQLITE === 'true') return false;
  if (env.NODE_ENV === 'production') {
    const hasExplicitDiskDb = Boolean(env.DB_PATH?.trim()) && !config.isEphemeralSqlitePath;
    return !hasExplicitDiskDb;
  }
  return false;
}

export async function getDbClient(customSqlitePath?: string): Promise<DbClient> {
  if (!customSqlitePath) {
    const resolved = resolvePostgresConfig();
    const failClosed = shouldRequirePersistentPostgres();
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
          strictMode: resolved.strictMode || failClosed,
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
          strictMode: resolved.strictMode || failClosed,
          lastError: errMsg,
          lastCheckedAt: checkedAt,
          latencyMs: null,
        };
        if (resolved.strictMode || failClosed || config.isProd) {
          throw new DatabaseUnavailableError(
            `Production PostgreSQL (${resolved.host || 'configured host'}) connection failed: ${errMsg}. Refusing to fall back to temporary local storage.`
          );
        }
        console.warn(
          `[StarproSMM] PostgreSQL (${resolved.host || 'configured host'}) unavailable (${errMsg}), falling back to local SQLite (${config.dbPath}).`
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
        strictMode: resolved.strictMode || failClosed,
        lastError: resolved.missingReason,
        lastCheckedAt: new Date().toISOString(),
        latencyMs: null,
      };
      if (resolved.strictMode || failClosed) {
        throw new DatabaseUnavailableError(
          `Persistent PostgreSQL database is required in ${config.isVercel ? 'Vercel serverless' : 'production'} mode: ${resolved.missingReason || 'set DATABASE_URL or PGPASSWORD'}. Refusing to boot on ephemeral storage.`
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
    } catch (mkdirErr) {
      if (config.isProd || config.isVercel) {
        throw new DatabaseUnavailableError(
          `Persistent database directory is not writable (${mkdirErr instanceof Error ? mkdirErr.message : 'mkdir failed'}). Configure DATABASE_URL or PGPASSWORD.`
        );
      }
      targetPath = path.join(os.tmpdir(), 'starprosmm.db');
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    }
  }
  let DatabaseSyncCtor: typeof import('node:sqlite').DatabaseSync;
  try {
    ({ DatabaseSync: DatabaseSyncCtor } = await import('node:sqlite'));
  } catch {
    throw new DatabaseUnavailableError(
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

export const EXPECTED_SCHEMA_TABLES = [
  'schema_migrations',
  'settings',
  'currencies',
  'users',
  'sessions',
  'categories',
  'providers',
  'services',
  'orders',
  'order_tasks',
  'payment_methods',
  'payments',
  'api_keys',
  'api_request_logs',
  'api_rate_limits',
  'api_idempotency_keys',
  'provider_service_mappings',
  'wallet_transactions',
] as const;

export interface DatabaseSchemaVerification {
  ok: boolean;
  target: 'postgres' | 'sqlite';
  active_dialect: 'postgres' | 'sqlite';
  postgres_configured: boolean;
  postgres_reachable: boolean;
  applied_migrations: Array<{ version: number; name: string; applied_at: string }>;
  expected_migration_version: number;
  missing_tables: string[];
  present_tables: string[];
  profiles_table_ready: boolean;
  profiles_rls_enabled: boolean | null;
  supabase_linked_users: number;
  error: string | null;
}

export function getPostgresSecretsStatus(env: NodeJS.ProcessEnv = process.env) {
  return {
    has_database_url: Boolean(env.DATABASE_URL?.trim()),
    has_pg_password: Boolean((env.PGPASSWORD || env.DB_PASSWORD || '').trim()),
    has_supabase_project_id: Boolean(
      (env.SUPABASE_PROJECT_ID || env.VITE_SUPABASE_PROJECT_ID || config.supabaseProjectId || '').trim()
    ),
    has_publishable_key: Boolean(config.supabasePublishableKey),
    has_secret_key: Boolean(config.supabaseSecretKey || config.supabaseServiceRoleKey),
    strict_postgres: env.DB_STRICT_POSTGRES === 'true',
    has_session_secret: Boolean(env.SESSION_SECRET?.trim() && env.SESSION_SECRET.trim().length >= 32),
    has_encryption_key: Boolean(env.ENCRYPTION_KEY?.trim() && env.ENCRYPTION_KEY.trim().length >= 32),
  };
}

export function getDbPersistenceStatus(activeDb?: DbClient) {
  const dialect = activeDb?.dialect || (pgDiagnostics.connected ? 'postgres' : 'sqlite');
  const ephemeral = dialect === 'sqlite' && config.isEphemeralSqlitePath;
  const persistent = dialect === 'postgres' || !ephemeral;
  const warnings: string[] = [];

  if (ephemeral) {
    warnings.push(
      'Database is currently pointing to an ephemeral filesystem path. Configure DATABASE_URL or PGPASSWORD for permanent storage.'
    );
  }
  if (config.isProd && !config.sessionSecretConfigured) {
    warnings.push(
      'SESSION_SECRET is missing or shorter than 32 characters; user login sessions will not survive restarts across instances.'
    );
  }
  if (config.isProd && !config.encryptionKeyConfigured) {
    warnings.push(
      'ENCRYPTION_KEY is missing or shorter than 32 characters; encrypted provider/gateway secrets may fail to decrypt after restarts.'
    );
  }

  return {
    dialect,
    persistent,
    ephemeral,
    storage_location:
      dialect === 'postgres'
        ? `${pgDiagnostics.host || 'postgres'}/${pgDiagnostics.database || 'postgres'}`
        : config.dbPath,
    warnings,
  };
}

export async function verifyDatabaseSchema(activeDb: DbClient): Promise<DatabaseSchemaVerification> {
  const expectedMigrationVersion = 9;
  const resolved = resolvePostgresConfig();

  // If PostgreSQL is configured, always inspect PostgreSQL directly so admin can verify cloud schema
  if (resolved.configured && resolved.poolConfig) {
    let pool: import('pg').Pool | null = null;
    try {
      const { Pool } = await import('pg');
      dns.setDefaultResultOrder('ipv4first');
      pool = new Pool({
        ...resolved.poolConfig,
        max: 1,
        connectionTimeoutMillis: 6000,
      });

      const tableRes = await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
      );
      const tableSet = new Set(tableRes.rows.map((r) => String(r.table_name)));
      const presentTables = EXPECTED_SCHEMA_TABLES.filter((t) => tableSet.has(t));
      const missingTables = EXPECTED_SCHEMA_TABLES.filter((t) => !tableSet.has(t));

      let appliedMigrations: Array<{ version: number; name: string; applied_at: string }> = [];
      if (tableSet.has('schema_migrations')) {
        const migRes = await pool.query<{ version: number; name: string; applied_at: string }>(
          'SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC'
        );
        appliedMigrations = migRes.rows.map((r) => ({
          version: Number(r.version),
          name: String(r.name),
          applied_at: String(r.applied_at),
        }));
      }

      const profilesReady = tableSet.has('profiles');
      let profilesRlsEnabled: boolean | null = null;
      if (profilesReady) {
        const rlsRes = await pool.query<{ relrowsecurity: boolean }>(
          `SELECT c.relrowsecurity
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relname = 'profiles'`
        );
        if (rlsRes.rows[0]) {
          profilesRlsEnabled = Boolean(rlsRes.rows[0].relrowsecurity);
        }
      }

      let linkedUsers = 0;
      if (tableSet.has('users')) {
        const linkedRes = await pool.query<{ c: string | number }>(
          'SELECT COUNT(*) AS c FROM users WHERE supabase_uid IS NOT NULL'
        );
        linkedUsers = Number(linkedRes.rows[0]?.c || 0);
      }

      const latestVersion = appliedMigrations.reduce((max, m) => Math.max(max, m.version), 0);
      return {
        ok: missingTables.length === 0 && latestVersion >= expectedMigrationVersion,
        target: 'postgres',
        active_dialect: activeDb.dialect,
        postgres_configured: true,
        postgres_reachable: true,
        applied_migrations: appliedMigrations,
        expected_migration_version: expectedMigrationVersion,
        missing_tables: missingTables,
        present_tables: presentTables,
        profiles_table_ready: profilesReady,
        profiles_rls_enabled: profilesRlsEnabled,
        supabase_linked_users: linkedUsers,
        error:
          missingTables.length > 0
            ? `Missing tables in public schema: ${missingTables.join(', ')}`
            : null,
      };
    } catch (err) {
      return {
        ok: false,
        target: 'postgres',
        active_dialect: activeDb.dialect,
        postgres_configured: true,
        postgres_reachable: false,
        applied_migrations: [],
        expected_migration_version: expectedMigrationVersion,
        missing_tables: [...EXPECTED_SCHEMA_TABLES],
        present_tables: [],
        profiles_table_ready: false,
        profiles_rls_enabled: null,
        supabase_linked_users: 0,
        error: sanitizePgError(err),
      };
    } finally {
      if (pool) {
        await pool.end().catch(() => {});
      }
    }
  }

  // Fallback inspection on active SQLite database (with postgres_configured: false reported clearly)
  if (activeDb.dialect === 'sqlite') {
    const sqliteTables = await activeDb.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'"
    );
    const tableSet = new Set(sqliteTables.map((r) => String(r.name)));
    const presentTables = EXPECTED_SCHEMA_TABLES.filter((t) => tableSet.has(t));
    const missingTables = EXPECTED_SCHEMA_TABLES.filter((t) => !tableSet.has(t));

    let appliedMigrations: Array<{ version: number; name: string; applied_at: string }> = [];
    if (tableSet.has('schema_migrations')) {
      appliedMigrations = await activeDb.query<{ version: number; name: string; applied_at: string }>(
        'SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC'
      );
    }

    let linkedUsers = 0;
    if (tableSet.has('users')) {
      const row = await activeDb.queryOne<{ c: number | string }>(
        'SELECT COUNT(*) AS c FROM users WHERE supabase_uid IS NOT NULL'
      );
      linkedUsers = Number(row?.c || 0);
    }

    const latestVersion = appliedMigrations.reduce((max, m) => Math.max(max, m.version), 0);
    return {
      ok: missingTables.length === 0 && latestVersion >= expectedMigrationVersion,
      target: 'sqlite',
      active_dialect: activeDb.dialect,
      postgres_configured: false,
      postgres_reachable: false,
      applied_migrations: appliedMigrations.map((m) => ({
        version: Number(m.version),
        name: String(m.name),
        applied_at: String(m.applied_at),
      })),
      expected_migration_version: expectedMigrationVersion,
      missing_tables: missingTables,
      present_tables: presentTables,
      profiles_table_ready: false,
      profiles_rls_enabled: null,
      supabase_linked_users: linkedUsers,
      error: null,
    };
  }

  // Active postgres client without resolved env config (unlikely edge case)
  const migRows = await activeDb.query<{ version: number; name: string; applied_at: string }>(
    'SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC'
  );
  return {
    ok: migRows.some((m) => Number(m.version) >= expectedMigrationVersion),
    target: 'postgres',
    active_dialect: 'postgres',
    postgres_configured: true,
    postgres_reachable: true,
    applied_migrations: migRows,
    expected_migration_version: expectedMigrationVersion,
    missing_tables: [],
    present_tables: [...EXPECTED_SCHEMA_TABLES],
    profiles_table_ready: false,
    profiles_rls_enabled: null,
    supabase_linked_users: 0,
    error: null,
  };
}
