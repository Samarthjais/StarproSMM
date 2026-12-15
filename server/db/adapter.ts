import type { Pool, PoolClient } from 'pg';

export interface ExecuteResult {
  lastInsertRowid: number;
  changes: number;
}

export interface DbClient {
  dialect: 'sqlite' | 'postgres';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  execute(sql: string, params?: unknown[]): Promise<ExecuteResult>;
  execRaw(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function nowSqlStr(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

export function offsetHoursSqlStr(hours: number): string {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

export function offsetDaysSqlStr(days: number): string {
  return new Date(Date.now() + days * 86400 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * Convert SQLite `?` placeholders (outside single-quoted literals) to Postgres `$1, $2, ...`.
 */
export function toPgPlaceholders(sql: string): string {
  let idx = 0;
  let out = '';
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingle && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingle = !inSingle;
      out += ch;
    } else if (ch === '?' && !inSingle) {
      idx++;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

export function createSqliteAdapter(rawDb: import('node:sqlite').DatabaseSync): DbClient {
  const client: DbClient = {
    dialect: 'sqlite',
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      return rawDb.prepare(sql).all(...(params as never[])) as unknown as T[];
    },
    async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      return rawDb.prepare(sql).get(...(params as never[])) as unknown as T | undefined;
    },
    async execute(sql: string, params: unknown[] = []): Promise<ExecuteResult> {
      const res = rawDb.prepare(sql).run(...(params as never[]));
      return {
        lastInsertRowid: Number(res.lastInsertRowid || 0),
        changes: Number(res.changes || 0),
      };
    },
    async execRaw(sql: string): Promise<void> {
      rawDb.exec(sql);
    },
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      rawDb.exec('BEGIN IMMEDIATE;');
      try {
        const res = await fn(client);
        rawDb.exec('COMMIT;');
        return res;
      } catch (err) {
        rawDb.exec('ROLLBACK;');
        throw err;
      }
    },
    async close(): Promise<void> {
      rawDb.close();
    },
  };
  return client;
}

const NO_ID_TABLES = new Set(['settings', 'schema_migrations', 'profiles', 'sessions']);

function maybeAddReturningId(sql: string): string {
  const trimmed = sql.trim();
  const match = /^INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+(?:[a-zA-Z0-9_]+\.)?([a-zA-Z0-9_]+)/i.exec(trimmed);
  if (!match) return sql;
  const table = match[1].toLowerCase();
  if (NO_ID_TABLES.has(table) || /\bRETURNING\b/i.test(trimmed)) {
    return sql;
  }
  return `${trimmed.replace(/;$/, '')} RETURNING id`;
}

function makePgRunner(runner: Pool | PoolClient, pool: Pool): DbClient {
  return {
    dialect: 'postgres',
    async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await runner.query(toPgPlaceholders(sql), params);
      return res.rows as T[];
    },
    async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
      const res = await runner.query(toPgPlaceholders(sql), params);
      return res.rows[0] as T | undefined;
    },
    async execute(sql: string, params: unknown[] = []): Promise<ExecuteResult> {
      const pgSql = toPgPlaceholders(maybeAddReturningId(sql));
      const res = await runner.query(pgSql, params);
      const rawId = res.rows && res.rows[0] && 'id' in res.rows[0] ? Number(res.rows[0].id) : 0;
      const insertedId = Number.isFinite(rawId) ? rawId : 0;
      return {
        lastInsertRowid: insertedId,
        changes: Number(res.rowCount || 0),
      };
    },
    async execRaw(sql: string): Promise<void> {
      await runner.query(sql);
    },
    async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
      // Nested transaction call inside an already-checked-out PoolClient
      if (runner !== pool) {
        return fn(this);
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const tx = makePgRunner(client, pool);
        const res = await fn(tx);
        await client.query('COMMIT');
        return res;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

export function createPostgresAdapter(pool: Pool): DbClient {
  return makePgRunner(pool, pool);
}
