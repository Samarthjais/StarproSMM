import crypto from 'node:crypto';
import type { DbClient } from '../db/adapter.js';
import { nowSqlStr } from '../db/adapter.js';
import { generateApiKey, sha256 } from '../utils/crypto.js';

export function maskApiKey(rawKey: string): string {
  const s = rawKey.trim();
  if (s.length <= 10) return `${s.slice(0, 4)}••••`;
  return `${s.slice(0, 7)}••••${s.slice(-4)}`;
}

function constantTimeStrEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export async function issueUserApiKey(
  db: DbClient,
  userId: number,
  label = 'Primary API Key'
): Promise<{ id: number; apiKey: string; prefix: string }> {
  const rawKey = generateApiKey();
  const keyHash = sha256(rawKey);
  const keyPrefix = maskApiKey(rawKey);
  const now = nowSqlStr();

  await db.execute(
    "UPDATE api_keys SET status = 'revoked', revoked_at = ? WHERE user_id = ? AND status = 'active'",
    [now, userId]
  );

  const ins = await db.execute(
    `INSERT INTO api_keys (user_id, label, key_prefix, key_hash, status, created_at)
     VALUES (?, ?, ?, ?, 'active', ?)`,
    [userId, label.slice(0, 60), keyPrefix, keyHash, now]
  );

  await db.execute('UPDATE users SET api_key = ? WHERE id = ?', [`hashed:${keyHash}`, userId]);

  return {
    id: ins.lastInsertRowid,
    apiKey: rawKey,
    prefix: keyPrefix,
  };
}

export async function revokeUserApiKeys(db: DbClient, userId: number): Promise<void> {
  const now = nowSqlStr();
  await db.execute(
    "UPDATE api_keys SET status = 'revoked', revoked_at = ? WHERE user_id = ? AND status = 'active'",
    [now, userId]
  );
  const revokedMarker = `revoked:${sha256(`${userId}:${now}:${generateApiKey()}`)}`;
  await db.execute('UPDATE users SET api_key = ? WHERE id = ?', [revokedMarker, userId]);
}

export interface AuthenticatedApiUser {
  userId: number;
  apiKeyId: number | null;
  balance: number;
  currency_code: string;
  status: string;
}

export async function authenticateApiKey(
  db: DbClient,
  providedKey: string
): Promise<AuthenticatedApiUser | null> {
  const trimmed = providedKey.trim();
  if (!trimmed || trimmed.length < 12 || trimmed.length > 200) {
    return null;
  }

  const hash = sha256(trimmed);

  const row = await db.queryOne<{
    key_id: number;
    key_hash: string;
    key_status: string;
    user_id: number;
    balance: number;
    currency_code: string;
    user_status: string;
  }>(
    `SELECT ak.id as key_id, ak.key_hash, ak.status as key_status,
            u.id as user_id, u.balance, u.currency_code, u.status as user_status
     FROM api_keys ak
     JOIN users u ON u.id = ak.user_id
     WHERE ak.key_hash = ?`,
    [hash]
  );

  if (row) {
    if (row.key_status !== 'active' || !constantTimeStrEqual(row.key_hash, hash)) {
      return null;
    }
    await db.execute('UPDATE api_keys SET last_used_at = ? WHERE id = ?', [
      nowSqlStr(),
      row.key_id,
    ]);
    return {
      userId: Number(row.user_id),
      apiKeyId: Number(row.key_id),
      balance: Number(row.balance),
      currency_code: row.currency_code || 'USD',
      status: row.user_status,
    };
  }

  // Legacy transition check: if a pre-migration key wasn't hashed yet, verify & migrate on first use
  const legacyUser = await db.queryOne<{
    id: number;
    api_key: string;
    balance: number;
    currency_code: string;
    status: string;
  }>('SELECT id, api_key, balance, currency_code, status FROM users WHERE api_key = ?', [trimmed]);

  if (
    legacyUser &&
    !legacyUser.api_key.startsWith('hashed:') &&
    !legacyUser.api_key.startsWith('revoked:') &&
    constantTimeStrEqual(legacyUser.api_key, trimmed)
  ) {
    const now = nowSqlStr();
    const ins = await db.execute(
      `INSERT INTO api_keys (user_id, label, key_prefix, key_hash, status, last_used_at)
       VALUES (?, 'Migrated Key', ?, ?, 'active', ?)
       ON CONFLICT (key_hash) DO NOTHING`,
      [legacyUser.id, maskApiKey(trimmed), hash, now]
    );
    await db.execute('UPDATE users SET api_key = ? WHERE id = ?', [
      `hashed:${hash}`,
      legacyUser.id,
    ]);
    return {
      userId: Number(legacyUser.id),
      apiKeyId: ins.lastInsertRowid || null,
      balance: Number(legacyUser.balance),
      currency_code: legacyUser.currency_code || 'USD',
      status: legacyUser.status,
    };
  }

  return null;
}

export async function checkDbRateLimit(
  db: DbClient,
  bucketKey: string,
  maxRequests = 120,
  windowSeconds = 60
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const windowBucket = Math.floor(nowSec / windowSeconds);
  const resetIn = windowSeconds - (nowSec % windowSeconds);

  const existing = await db.queryOne<{ window_start: number; request_count: number }>(
    'SELECT window_start, request_count FROM api_rate_limits WHERE bucket_key = ?',
    [bucketKey]
  );

  if (!existing || Number(existing.window_start) !== windowBucket) {
    await db.execute(
      `INSERT INTO api_rate_limits (bucket_key, window_start, request_count)
       VALUES (?, ?, 1)
       ON CONFLICT (bucket_key) DO UPDATE SET window_start = ?, request_count = 1`,
      [bucketKey, windowBucket, windowBucket]
    );
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - 1),
      retryAfterSeconds: resetIn,
    };
  }

  const nextCount = Number(existing.request_count) + 1;
  await db.execute(
    'UPDATE api_rate_limits SET request_count = ? WHERE bucket_key = ?',
    [nextCount, bucketKey]
  );

  if (nextCount > maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: resetIn,
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - nextCount),
    retryAfterSeconds: resetIn,
  };
}

export async function logApiRequest(
  db: DbClient,
  entry: {
    userId: number | null;
    apiKeyId: number | null;
    action: string;
    httpStatus: number;
    ipAddress: string;
    durationMs: number;
    outcome: 'ok' | 'error' | 'rate_limited' | 'replayed';
    errorMessage?: string;
  }
): Promise<void> {
  await db.execute(
    `INSERT INTO api_request_logs (
      user_id, api_key_id, action, http_status, ip_address, duration_ms, outcome, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.userId,
      entry.apiKeyId,
      entry.action.slice(0, 40) || 'unknown',
      entry.httpStatus,
      entry.ipAddress.slice(0, 64),
      Math.max(0, Math.round(entry.durationMs)),
      entry.outcome,
      (entry.errorMessage || '').slice(0, 300),
    ]
  );
}

export async function getCustomerApiSummary(db: DbClient, userId: number) {
  const activeKey = await db.queryOne<{
    id: number;
    label: string;
    key_prefix: string;
    status: string;
    last_used_at: string | null;
    created_at: string;
  }>(
    "SELECT id, label, key_prefix, status, last_used_at, created_at FROM api_keys WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1",
    [userId]
  );

  const latestKey =
    activeKey ||
    (await db.queryOne<{
      id: number;
      label: string;
      key_prefix: string;
      status: string;
      last_used_at: string | null;
      created_at: string;
      revoked_at: string | null;
    }>(
      'SELECT id, label, key_prefix, status, last_used_at, created_at, revoked_at FROM api_keys WHERE user_id = ? ORDER BY id DESC LIMIT 1',
      [userId]
    ));

  const counts = await db.queryOne<{
    total_calls: number | string;
    error_calls: number | string;
  }>(
    `SELECT COUNT(*) as total_calls,
            COALESCE(SUM(CASE WHEN http_status >= 400 THEN 1 ELSE 0 END), 0) as error_calls
     FROM api_request_logs
     WHERE user_id = ?`,
    [userId]
  );

  const logs = await db.query<{
    id: number;
    action: string;
    http_status: number;
    ip_address: string;
    duration_ms: number;
    outcome: string;
    error_message: string;
    created_at: string;
  }>(
    `SELECT id, action, http_status, ip_address, duration_ms, outcome, error_message, created_at
     FROM api_request_logs
     WHERE user_id = ?
     ORDER BY id DESC
     LIMIT 50`,
    [userId]
  );

  return {
    key: latestKey || null,
    stats: {
      total_calls: Number(counts?.total_calls || 0),
      error_calls: Number(counts?.error_calls || 0),
    },
    logs,
  };
}
