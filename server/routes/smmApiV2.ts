import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { getClientIp } from '../middleware/auth.js';
import {
  getEffectiveServiceRate,
  OrderValidationError,
  placeOrder,
} from '../services/orderService.js';
import { isModuleEnabled } from '../services/settings.js';
import { logActivity, logGuard } from '../services/audit.js';
import { parsePositiveIntId } from '../utils/validation.js';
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

  const user = await req.db.queryOne<{
    id: number;
    balance: number;
    currency_code: string;
    status: string;
  }>('SELECT id, balance, currency_code, status FROM users WHERE api_key = ?', [key]);

  if (!user) {
    await logGuard(
      req.db,
      null,
      'api_v2_invalid_key',
      'warning',
      `Invalid API v2 key attempted action "${action.slice(0, 32)}"`,
      getClientIp(req)
    );
    res.status(401).json({ error: 'Invalid API key' });
    return;
  }
  if (user.status !== 'active') {
    res.status(403).json({ error: 'Account suspended' });
    return;
  }

  if (action === 'balance') {
    res.json({ balance: Number(user.balance).toFixed(4), currency: user.currency_code || 'USD' });
    return;
  }

  if (action === 'services') {
    const rows = await req.db.query<Record<string, unknown>>(
      `SELECT s.id, s.name, s.package_type, s.rate_per_1000, s.min_qty, s.max_qty,
              s.dripfeed_enabled, s.refill_enabled, s.cancel_enabled, c.name as category_name
       FROM services s
       JOIN categories c ON c.id = s.category_id
       WHERE s.is_active = 1 AND c.is_active = 1 AND c.is_secret = 0
       ORDER BY c.sort_order ASC, s.sort_order ASC, s.id ASC`
    );

    const payload = await Promise.all(
      rows.map(async (s) => ({
        service: Number(s.id),
        name: String(s.name),
        type: formatPackageType(String(s.package_type)),
        category: String(s.category_name),
        rate: (
          await getEffectiveServiceRate(req.db, user.id, Number(s.id), Number(s.rate_per_1000))
        ).toFixed(4),
        min: String(s.min_qty),
        max: String(s.max_qty),
        dripfeed: Boolean(s.dripfeed_enabled),
        refill: Boolean(s.refill_enabled),
        cancel: Boolean(s.cancel_enabled),
      }))
    );
    res.json(payload);
    return;
  }

  if (action === 'add') {
    try {
      const result = await placeOrder(req.db, {
        userId: user.id,
        serviceId: Number(input.service),
        link: String(input.link || ''),
        quantity: input.quantity ? Number(input.quantity) : undefined,
        comments: input.comments ? String(input.comments) : undefined,
        isDripfeed: Boolean(input.runs && input.interval),
        runs: input.runs ? Number(input.runs) : undefined,
        interval: input.interval ? Number(input.interval) : undefined,
        subUsername: input.username ? String(input.username) : undefined,
        subPosts: input.posts ? Number(input.posts) : undefined,
        subMin: input.min ? Number(input.min) : undefined,
        subMax: input.max ? Number(input.max) : undefined,
        subDelay: input.delay ? Number(input.delay) : undefined,
        subExpiry: input.expiry ? String(input.expiry) : undefined,
        ipAddress: getClientIp(req),
      });
      res.json({ order: result.orderId });
    } catch (err) {
      if (err instanceof OrderValidationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Unable to create order.' });
    }
    return;
  }

  if (action === 'status') {
    if (input.orders) {
      const ids = String(input.orders)
        .split(',')
        .map((id) => Number(id.trim()))
        .filter((n) => Number.isInteger(n) && n > 0)
        .slice(0, 100);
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
          user.id,
        ]);
        out[String(id)] = row
          ? {
              charge: Number(row.charge).toFixed(4),
              start_count: String(row.start_count),
              status: row.status,
              remains: String(row.remains),
              currency: user.currency_code || 'USD',
            }
          : { error: 'Incorrect order ID' };
      }
      res.json(out);
      return;
    }

    const orderId = parsePositiveIntId(input.order);
    if (!orderId) {
      res.status(400).json({ error: 'Incorrect order ID' });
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
      user.id,
    ]);

    if (!row) {
      res.status(404).json({ error: 'Incorrect order ID' });
      return;
    }
    res.json({
      charge: Number(row.charge).toFixed(4),
      start_count: String(row.start_count),
      status: row.status,
      remains: String(row.remains),
      currency: user.currency_code || 'USD',
    });
    return;
  }

  if (action === 'refill' || action === 'cancel') {
    const orderId = parsePositiveIntId(input.order);
    if (!orderId) {
      res.status(400).json({ error: 'Incorrect order ID' });
      return;
    }
    const order = await req.db.queryOne<{
      id: number;
      status: string;
      refill_enabled: number;
      cancel_enabled: number;
    }>(
      `SELECT o.id, o.status, s.refill_enabled, s.cancel_enabled
       FROM orders o
       JOIN services s ON s.id = o.service_id
       WHERE o.id = ? AND o.user_id = ?`,
      [orderId, user.id]
    );
    if (!order) {
      res.status(404).json({ error: 'Incorrect order ID' });
      return;
    }
    if (action === 'refill' && (!order.refill_enabled || order.status !== 'completed')) {
      res.status(400).json({ error: 'Refill is only available on completed refill-enabled orders.' });
      return;
    }
    if (
      action === 'cancel' &&
      (!order.cancel_enabled || !['pending', 'processing', 'in_progress'].includes(order.status))
    ) {
      res.status(400).json({ error: 'Cancel request is not available for this order.' });
      return;
    }
    const existing = await req.db.queryOne(
      "SELECT id FROM order_tasks WHERE order_id = ? AND task_type = ? AND status = 'pending'",
      [orderId, action]
    );
    if (existing) {
      res.status(409).json({ error: `A ${action} request is already pending for this order.` });
      return;
    }
    const ins = await req.db.execute(
      'INSERT INTO order_tasks (order_id, user_id, task_type, status) VALUES (?, ?, ?, ?)',
      [orderId, user.id, action, 'pending']
    );
    await logActivity(req.db, user.id, `api_${action}_requested`, `Order #${orderId}`, getClientIp(req));
    res.json({ [action]: ins.lastInsertRowid });
    return;
  }

  res.status(400).json({ error: 'Unsupported API action.' });
}

smmApiV2Router.get('/', (_req, res) => {
  res.status(405).json({ error: 'GET method is not allowed for API v2. Use POST with JSON or form-urlencoded body.' });
});
smmApiV2Router.post('/', apiV2Limiter, handleApiV2);
