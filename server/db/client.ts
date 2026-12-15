import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';
import {
  createPostgresAdapter,
  createSqliteAdapter,
  type DbClient,
} from './adapter.js';

let cachedClient: DbClient | null = null;
let cachedKey: string | null = null;

export async function getDbClient(customSqlitePath?: string): Promise<DbClient> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl && !customSqlitePath) {
    if (cachedClient && cachedKey === databaseUrl) {
      return cachedClient;
    }
    let pool: import('pg').Pool | null = null;
    try {
      const { Pool } = await import('pg');
      dns.setDefaultResultOrder('ipv4first');
      const isLocal =
        databaseUrl.includes('localhost') ||
        databaseUrl.includes('127.0.0.1') ||
        process.env.PGSSLMODE === 'disable';

      pool = new Pool({
        connectionString: databaseUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
        max: config.isVercel ? 3 : 5,
        idleTimeoutMillis: 20000,
        connectionTimeoutMillis: 10000,
      });
      await pool.query('SELECT 1');
      cachedClient = createPostgresAdapter(pool);
      cachedKey = databaseUrl;
      return cachedClient;
    } catch (err) {
      if (pool) {
        await pool.end().catch(() => {});
      }
      let safeHost = 'configured host';
      try {
        safeHost = new URL(databaseUrl).hostname;
      } catch {
        safeHost = 'invalid DATABASE_URL format';
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn(
        `[StarproSMM] PostgreSQL (${safeHost}) unavailable (${errMsg.replace(/postgresql:\/\/[^\s]+/gi, '[redacted]')}), falling back to local SQLite.`
      );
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
      'Unable to connect to PostgreSQL (DATABASE_URL) and built-in node:sqlite requires Node.js 22+. Set a valid DATABASE_URL or upgrade Node to v22+.'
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
