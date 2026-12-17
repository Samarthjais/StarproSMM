import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { getClientIp } from '../middleware/auth.js';
import {
  checkOrderRefillStatus,
  OrderValidationError,
  placeOrder,
  submitOrderTaskRequest,
} from '../services/orderService.js';
import {
  authenticateApiKey,
  checkDbRateLimit,
  logApiRequest,
} from '../services/apiKeyService.js';
import { isModuleEnabled } from '../services/settings.js';
import { logGuard } from '../services/audit.js';
import { parsePositiveIntId } from '../utils/validation.js';
import { sha256 } from '../utils/crypto.js';
import { nowSqlStr, offsetDaysSqlStr } from '../db/adapter.js';
import { config } from '../config.js';

export const smmApiV2Router = Router();

const apiV2Limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test' || config.nodeEnv === 'test',
  message: { error: 'Too many API v2 requests. Please slow down.' },
});

function formatPackageType(pkg: string): string {
  switch (pkg) {
    case 'package':
      return 'Package';
    case 'custom_comments':
      return 'Custom Comments';
    case 'subscriptions':
      return 'Subscriptions';
    default:
      return 'Default';
  }
}

async function handleApiV2(req: Request, res: Response): Promise<void> {
  const startedAt = Date.now();
  const ip = getClientIp(req);

  if (!(await isModuleEnabled(req.db, 'api_v2'))) {
    res.status(403).json({ error: 'API v2 is disabled.' });
    return;
  }

  const input =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
  const key = String(input.key || '').trim();
  const action = String(input.action || '').trim().toLowerCase();

  if (!key || !action) {
    res.status(400).json({ error: 'Incorrect request: key and action are required in POST body.' });
    return;
  }

  const auth = await authenticateApiKey(req.db, key);
  if (!auth) {
    await logGuard(
      req.db,
      null,
      'api_v2_invalid_key',
      'warning',
      `Invalid API v2 key attempted action "${action.slice(0, 32)}"`,
      ip
    );
    await logApiRequest(req.db, {
      userId: null,
      apiKeyId: null,
      action,
      httpStatus: 401,
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
      outcome: 'error',
      errorMessage: 'Invalid API key',
    });
    res.status(401).json({ error: 'Invalid API key' });
    return;
  }

  if (auth.status !== 'active') {
    await logApiRequest(req.db, {
      userId: auth.userId,
      apiKeyId: auth.apiKeyId,
      action,
      httpStatus: 403,
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
      outcome: 'error',
      errorMessage: 'Account suspended',
    });
    res.status(403).json({ error: 'Account suspended' });
    return;
  }

  const maxPerMin =
    req.headers['x-test-rate-limit'] && (process.env.NODE_ENV === 'test' || config.nodeEnv === 'test')
      ? Math.max(1, Math.min(20, Number(req.headers['x-test-rate-limit']) || 5))
      : 120;
  const bucketKey = `apikey:${auth.apiKeyId ?? auth.userId}`;
  const rate = await checkDbRateLimit(req.db, bucketKey, maxPerMin, 60);
  res.setHeader('X-RateLimit-Limit', String(maxPerMin));
  res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSeconds));
    await logApiRequest(req.db, {
      userId: auth.userId,
      apiKeyId: auth.apiKeyId,
      action,
      httpStatus: 429,
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
      outcome: 'rate_limited',
      errorMessage: 'Rate limit exceeded',
    });
    res.status(429).json({ error: 'Rate limit exceeded. Please retry later.' });
    return;
  }

  const sendJson = async (
    statusCode: number,
    payload: unknown,
    outcome: 'ok' | 'error' | 'replayed' = statusCode >= 400 ? 'error' : 'ok',
    errorMessage = ''
  ) => {
    await logApiRequest(req.db, {
      userId: auth.userId,
      apiKeyId: auth.apiKeyId,
      action,
      httpStatus: statusCode,
      ipAddress: ip,
      durationMs: Date.now() - startedAt,
      outcome,
      errorMessage:
        errorMessage ||
        (typeof payload === 'object' && payload !== null && 'error' in payload
          ? String((payload as { error: unknown }).error)
          : ''),
    });
    res.status(statusCode).json(payload);
  };

  if (action === 'balance') {
    await sendJson(200, {
      balance: Number(auth.balance).toFixed(4),
      currency: auth.currency_code || 'USD',
    });
    return;
  }

  if (action === 'services') {
    const rows = await req.db.query<Record<string, unknown>>(
      `SELECT s.id, s.name, s.description, s.package_type, s.rate_per_1000,
              COALESCE(ucr.custom_rate, s.rate_per_1000) as effective_rate_per_1000,
              s.min_qty, s.max_qty, s.dripfeed_enabled, s.refill_enabled, s.cancel_enabled,
              c.name as category_name
       FROM services s
       JOIN categories c ON c.id = s.category_id
       LEFT JOIN providers p ON p.id = s.provider_id
       LEFT JOIN provider_service_mappings psm
         ON psm.provider_id = s.provider_id AND psm.provider_service_id = s.provider_service_id
       LEFT JOIN user_custom_rates ucr
         ON ucr.service_id = s.id AND ucr.user_id = ?
       WHERE s.is_active = 1
         AND c.is_active = 1
         AND c.is_secret = 0
         AND (s.provider_id IS NULL OR (p.id IS NOT NULL AND p.status = 'active' AND COALESCE(psm.is_available, 1) = 1))
       ORDER BY c.sort_order ASC, s.sort_order ASC, s.id ASC`,
      [auth.userId]
    );

    const payload = rows.map((s) => ({
      service: Number(s.id),
      name: String(s.name),
      type: formatPackageType(String(s.package_type)),
      category: String(s.category_name),
      rate: Number(s.effective_rate_per_1000 ?? s.rate_per_1000).toFixed(4),
      min: String(s.min_qty),
      max: String(s.max_qty),
      description: String(s.description || ''),
      dripfeed: Boolean(s.dripfeed_enabled),
      refill: Boolean(s.refill_enabled),
      cancel: Boolean(s.cancel_enabled),
    }));
    await sendJson(200, payload);
    return;
  }

  if (action === 'add') {
    const headerIdem = req.headers['idempotency-key'];
    const rawIdem =
      typeof headerIdem === 'string'
        ? headerIdem
        : Array.isArray(headerIdem)
          ? headerIdem[0] || ''
          : String(input.idempotency_key || '');
    const idempotencyKey = rawIdem.trim().slice(0, 120);

    const canonicalPayload = {
      service: input.service ?? null,
      link: String(input.link || ''),
      quantity: input.quantity ?? null,
      comments: input.comments ?? null,
      runs: input.runs ?? null,
      interval: input.interval ?? null,
      username: input.username ?? null,
      posts: input.posts ?? null,
      min: input.min ?? null,
      max: input.max ?? null,
      delay: input.delay ?? null,
      expiry: input.expiry ?? null,
    };
    const requestHash = sha256(JSON.stringify(canonicalPayload));

    if (idempotencyKey) {
      const existingIdem = await req.db.queryOne<{
        id: number;
        request_hash: string;
        status_code: number;
        response_json: string;
        expires_at: string;
      }>(
        'SELECT id, request_hash, status_code, response_json, expires_at FROM api_idempotency_keys WHERE user_id = ? AND idempotency_key = ?',
        [auth.userId, idempotencyKey]
      );
      if (existingIdem) {
        if (existingIdem.expires_at > nowSqlStr()) {
          if (existingIdem.request_hash !== requestHash) {
            await sendJson(409, {
              error: 'Idempotency key reuse with different order parameters.',
            });
            return;
          }
          let cachedPayload: unknown = {};
          try {
            cachedPayload = JSON.parse(existingIdem.response_json);
          } catch {
            cachedPayload = { error: 'Cached response unavailable' };
          }
          await sendJson(existingIdem.status_code, cachedPayload, 'replayed');
          return;
        }
        await req.db.execute('DELETE FROM api_idempotency_keys WHERE id = ?', [existingIdem.id]);
      }
    }

    try {
      const result = await placeOrder(req.db, {
        userId: auth.userId,
        serviceId: Number(input.service),
        link: String(input.link || ''),
        quantity: input.quantity !== undefined ? Number(input.quantity) : undefined,
        comments: input.comments !== undefined ? String(input.comments) : undefined,
        isDripfeed: Boolean(input.runs && input.interval),
        runs: input.runs !== undefined ? Number(input.runs) : undefined,
        interval: input.interval !== undefined ? Number(input.interval) : undefined,
        subUsername: input.username !== undefined ? String(input.username) : undefined,
        subPosts: input.posts !== undefined ? Number(input.posts) : undefined,
        subMin: input.min !== undefined ? Number(input.min) : undefined,
        subMax: input.max !== undefined ? Number(input.max) : undefined,
        subDelay: input.delay !== undefined ? Number(input.delay) : undefined,
        subExpiry: input.expiry !== undefined ? String(input.expiry) : undefined,
        ipAddress: ip,
      });

      const statusCode = result.dispatchState === 'failed_refunded' ? 400 : 200;
      const bodyPayload =
        result.dispatchState === 'failed_refunded'
          ? {
              error: 'Provider rejected the order; wallet balance has been refunded.',
              order: result.orderId,
            }
          : { order: result.orderId };

      if (idempotencyKey) {
        await req.db.execute(
          `INSERT INTO api_idempotency_keys (
            user_id, idempotency_key, request_hash, order_id, status_code, response_json, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (user_id, idempotency_key) DO NOTHING`,
          [
            auth.userId,
            idempotencyKey,
            requestHash,
            result.orderId,
            statusCode,
            JSON.stringify(bodyPayload),
            offsetDaysSqlStr(1),
          ]
        );
      }

      await sendJson(statusCode, bodyPayload);
    } catch (err) {
      if (err instanceof OrderValidationError) {
        await sendJson(err.statusCode, { error: err.message });
        return;
      }
      await sendJson(500, { error: 'Unable to create order.' });
    }
    return;
  }

  if (action === 'status') {
    if (input.orders !== undefined && input.orders !== null && String(input.orders).trim() !== '') {
      const ids = String(input.orders)
        .split(',')
        .map((id) => Number(id.trim()))
        .filter((n) => Number.isInteger(n) && n > 0)
        .slice(0, 100);
      if (ids.length === 0) {
        await sendJson(400, { error: 'Incorrect order ID' });
        return;
      }
      const out: Record<string, unknown> = {};
      for (const id of ids) {
        const row = await req.db.queryOne<{
          id: number;
          charge: number;
          start_count: number;
          status: string;
          remains: number;
        }>('SELECT id, charge, start_count, status, remains FROM orders WHERE id = ? AND user_id = ?', [
          id,
          auth.userId,
        ]);
        out[String(id)] = row
          ? {
              charge: Number(row.charge).toFixed(4),
              start_count: String(row.start_count),
              status: row.status,
              remains: String(row.remains),
              currency: auth.currency_code || 'USD',
            }
          : { error: 'Incorrect order ID' };
      }
      await sendJson(200, out);
      return;
    }

    const orderId = parsePositiveIntId(input.order);
    if (!orderId) {
      await sendJson(400, { error: 'Incorrect order ID' });
      return;
    }
    const row = await req.db.queryOne<{
      id: number;
      charge: number;
      start_count: number;
      status: string;
      remains: number;
    }>('SELECT id, charge, start_count, status, remains FROM orders WHERE id = ? AND user_id = ?', [
      orderId,
      auth.userId,
    ]);

    if (!row) {
      await sendJson(404, { error: 'Incorrect order ID' });
      return;
    }
    await sendJson(200, {
      charge: Number(row.charge).toFixed(4),
      start_count: String(row.start_count),
      status: row.status,
      remains: String(row.remains),
      currency: auth.currency_code || 'USD',
    });
    return;
  }

  if (action === 'refill_status') {
    if (input.refills !== undefined && input.refills !== null && String(input.refills).trim() !== '') {
      const ids = String(input.refills)
        .split(',')
        .map((id) => Number(id.trim()))
        .filter((n) => Number.isInteger(n) && n > 0)
        .slice(0, 100);
      if (ids.length === 0) {
        await sendJson(400, { error: 'Incorrect refill ID' });
        return;
      }
      const results: Array<{ refill: number; status?: string; error?: string }> = [];
      for (const id of ids) {
        try {
          const st = await checkOrderRefillStatus(req.db, auth.userId, id);
          results.push({ refill: id, status: st.status });
        } catch (err) {
          results.push({
            refill: id,
            error: err instanceof Error ? err.message : 'Incorrect refill ID',
          });
        }
      }
      await sendJson(200, results);
      return;
    }

    const refillId = parsePositiveIntId(input.refill);
    if (!refillId) {
      await sendJson(400, { error: 'Incorrect refill ID' });
      return;
    }
    try {
      const st = await checkOrderRefillStatus(req.db, auth.userId, refillId);
      await sendJson(200, { status: st.status });
    } catch (err) {
      if (err instanceof OrderValidationError) {
        await sendJson(err.statusCode, { error: err.message });
        return;
      }
      await sendJson(500, { error: 'Unable to check refill status.' });
    }
    return;
  }

  if (action === 'refill' || action === 'cancel') {
    const orderId = parsePositiveIntId(input.order);
    if (!orderId) {
      await sendJson(400, { error: 'Incorrect order ID' });
      return;
    }
    try {
      const task = await submitOrderTaskRequest(req.db, {
        userId: auth.userId,
        orderId,
        taskType: action,
        ipAddress: ip,
      });
      await sendJson(200, { [action]: task.taskId });
    } catch (err) {
      if (err instanceof OrderValidationError) {
        await sendJson(err.statusCode, { error: err.message });
        return;
      }
      await sendJson(500, { error: `Unable to submit ${action} request.` });
    }
    return;
  }

  await sendJson(400, { error: 'Unsupported API action.' });
}

smmApiV2Router.get('/', (_req, res) => {
  res
    .status(405)
    .json({ error: 'GET method is not allowed for API v2. Use POST with JSON or form-urlencoded body.' });
});
smmApiV2Router.post('/', apiV2Limiter, handleApiV2);
