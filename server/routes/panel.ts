import { Router } from 'express';
import { z } from 'zod';
import { getClientIp, requireAuth } from '../middleware/auth.js';
import {
  checkOrderRefillStatus,
  OrderValidationError,
  placeOrder,
  submitOrderTaskRequest,
} from '../services/orderService.js';
import {
  getCustomerApiSummary,
  issueUserApiKey,
  revokeUserApiKeys,
} from '../services/apiKeyService.js';
import { recordWalletTransaction } from '../services/walletLedger.js';
import { getSettingsMap, isModuleEnabled } from '../services/settings.js';
import { hashPassword, verifyPassword } from '../utils/crypto.js';
import { logActivity, logGuard } from '../services/audit.js';
import { nowSqlStr, offsetDaysSqlStr } from '../db/adapter.js';
import {
  syncPasswordToSupabase,
  syncProfileUpdateToSupabase,
} from '../services/supabaseClient.js';
import { parsePositiveIntId } from '../utils/validation.js';
import { config } from '../config.js';
import {
  createGatewayCheckout,
  generatePaymentReference,
  isAutomatedGatewayType,
  markPaymentFailed,
  parseSupportedCurrencies,
  sanitizeMethodForCustomer,
  verifyGatewayReturn,
  type PaymentMethodRow,
} from '../services/paymentGatewayService.js';
import {
  convertToUsdSettlement,
  formatAmountWithCurrency,
  type DbCurrencyRow,
} from '../services/currencyService.js';

function resolveReturnBaseUrl(originHeader: string | undefined): string {
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      const host = parsed.hostname.toLowerCase();
      if (
        parsed.origin === config.appUrl ||
        ((host === 'starprosmm.live' || host === 'www.starprosmm.live') &&
          (parsed.protocol === 'https:' || !config.isProd)) ||
        ((host === 'localhost' || host === '127.0.0.1') && !config.isProd) ||
        (process.env.VERCEL_URL && parsed.origin === `https://${process.env.VERCEL_URL}`)
      ) {
        return parsed.origin;
      }
    } catch {
      // Fallback to config.appUrl
    }
  }
  return config.appUrl;
}

export const panelRouter = Router();

panelRouter.use(requireAuth);

panelRouter.get('/overview', async (req, res) => {
  const uid = req.user!.id;

  const stats = await req.db.queryOne<{
    total_orders: number | string;
    active_orders: number | string;
    completed_orders: number | string;
  }>(
    `SELECT
      COUNT(*) as total_orders,
      COALESCE(SUM(CASE WHEN status IN ('pending','processing','in_progress') THEN 1 ELSE 0 END), 0) as active_orders,
      COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) as completed_orders
     FROM orders WHERE user_id = ?`,
    [uid]
  );

  const ticketsRow = await req.db.queryOne<{ c: number | string }>(
    "SELECT COUNT(*) as c FROM tickets WHERE user_id = ? AND status != 'closed'",
    [uid]
  );

  const recentOrders = await req.db.query(
    `SELECT o.id, o.service_id, s.name as service_name, o.link, o.quantity, o.charge, o.status, o.created_at
     FROM orders o
     JOIN services s ON s.id = o.service_id
     WHERE o.user_id = ?
     ORDER BY o.id DESC LIMIT 6`,
    [uid]
  );

  const news = await req.db.query(
    'SELECT id, badge, title, content, created_at FROM news_updates ORDER BY id DESC LIMIT 5'
  );

  res.json({
    stats: {
      total_orders: Number(stats?.total_orders || 0),
      active_orders: Number(stats?.active_orders || 0),
      completed_orders: Number(stats?.completed_orders || 0),
      open_tickets: Number(ticketsRow?.c || 0),
    },
    recentOrders,
    news,
  });
});

panelRouter.get('/services', async (req, res) => {
  const startedAt = Date.now();
  const search = String(req.query.q || '').trim().toLowerCase();
  const categoryId = Number(req.query.category_id || 0);

  let sql = `
    SELECT s.id, s.category_id, s.name, s.description, s.package_type, s.rate_per_1000,
           COALESCE(ucr.custom_rate, s.rate_per_1000) as effective_rate_per_1000,
           s.min_qty, s.max_qty, s.dripfeed_enabled, s.refill_enabled, s.cancel_enabled,
           s.speed_badge, s.is_featured, s.sort_order, c.name as category_name,
           1 as is_available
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
  `;
  const params: (string | number)[] = [req.user!.id];
  if (categoryId > 0) {
    sql += ' AND s.category_id = ?';
    params.push(categoryId);
  }
  if (search) {
    const numId = Number(search);
    if (Number.isInteger(numId) && numId > 0) {
      sql += ' AND (LOWER(s.name) LIKE ? OR LOWER(s.description) LIKE ? OR s.id = ?)';
      params.push(`%${search}%`, `%${search}%`, numId);
    } else {
      sql += ' AND (LOWER(s.name) LIKE ? OR LOWER(s.description) LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }
  }
  sql += ' ORDER BY c.sort_order ASC, s.sort_order ASC, s.id ASC';

  const [categories, rawServices, hiddenRow, provRows] = await Promise.all([
    req.db.query(
      'SELECT id, name, icon, sort_order FROM categories WHERE is_active = 1 AND is_secret = 0 ORDER BY sort_order ASC, id ASC'
    ),
    req.db.query<Record<string, unknown>>(sql, params),
    req.db.queryOne<{ c: number | string }>(
      `SELECT COUNT(*) as c
       FROM services s
       JOIN categories c ON c.id = s.category_id
       LEFT JOIN providers p ON p.id = s.provider_id
       LEFT JOIN provider_service_mappings psm
         ON psm.provider_id = s.provider_id AND psm.provider_service_id = s.provider_service_id
       WHERE s.is_active = 1
         AND c.is_active = 1
         AND c.is_secret = 0
         AND s.provider_id IS NOT NULL
         AND (p.id IS NULL OR p.status != 'active' OR COALESCE(psm.is_available, 1) = 0)`
    ),
    req.db.query<{ name: string; status: string; last_sync_error: string }>(
      'SELECT name, status, last_sync_error FROM providers ORDER BY id ASC'
    ),
  ]);

  const services = rawServices.map((s) => {
    const effectiveRate = Number(s.effective_rate_per_1000 ?? s.rate_per_1000);
    const { effective_rate_per_1000: _discard, ...rest } = s;
    return {
      ...rest,
      rate_per_1000: effectiveRate,
    };
  });

  const disconnectedProviders = provRows.filter((p) => p.status !== 'active');
  const erroredProviders = provRows.filter((p) => p.status === 'active' && Boolean(p.last_sync_error));
  const queryMs = Date.now() - startedAt;

  res.json({
    categories,
    services,
    meta: {
      query_ms: queryMs,
      total_active: services.length,
    },
    diagnostics: {
      active_count: services.length,
      hidden_unavailable_count: Number(hiddenRow?.c || 0),
      disconnected_providers_count: disconnectedProviders.length,
      errored_providers_count: erroredProviders.length,
      provider_alerts: [
        ...disconnectedProviders.map((p) => ({
          provider_name: p.name,
          status: 'disconnected',
          message: `${p.name} is currently inactive/disconnected.`,
        })),
        ...erroredProviders.map((p) => ({
          provider_name: p.name,
          status: 'error',
          message: p.last_sync_error,
        })),
      ],
    },
  });
});

const createOrderSchema = z.object({
  service_id: z.coerce.number().int().positive(),
  link: z.string().trim().min(1).max(500),
  quantity: z.coerce.number().int().optional(),
  comments: z.string().max(10000).optional(),
  is_dripfeed: z.boolean().optional(),
  runs: z.coerce.number().int().optional(),
  interval: z.coerce.number().int().optional(),
  sub_username: z.string().trim().max(150).optional(),
  sub_posts: z.coerce.number().int().optional(),
  sub_min: z.coerce.number().int().optional(),
  sub_max: z.coerce.number().int().optional(),
  sub_delay: z.coerce.number().int().optional(),
  sub_expiry: z.string().trim().max(40).optional(),
});

panelRouter.post('/orders', async (req, res) => {
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid order data.' });
    return;
  }

  try {
    const d = parsed.data;
    const result = await placeOrder(req.db, {
      userId: req.user!.id,
      serviceId: d.service_id,
      link: d.link,
      quantity: d.quantity,
      comments: d.comments,
      isDripfeed: d.is_dripfeed,
      runs: d.runs,
      interval: d.interval,
      subUsername: d.sub_username,
      subPosts: d.sub_posts,
      subMin: d.sub_min,
      subMax: d.sub_max,
      subDelay: d.sub_delay,
      subExpiry: d.sub_expiry,
      ipAddress: getClientIp(req),
    });
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof OrderValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Unable to place order.' });
  }
});

const massOrderSchema = z.object({
  lines: z.string().trim().min(1).max(30000),
});

panelRouter.post('/mass-order', async (req, res) => {
  if (!(await isModuleEnabled(req.db, 'mass_order'))) {
    res.status(403).json({ error: 'Mass Order module is currently disabled.' });
    return;
  }

  const parsed = massOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide at least one mass order line.' });
    return;
  }

  const rawLines = parsed.data.lines
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 100);

  const results: Array<{ line: number; ok: boolean; orderId?: number; charge?: number; error?: string }> = [];
  const ip = getClientIp(req);

  for (let i = 0; i < rawLines.length; i++) {
    const parts = rawLines[i].split('|').map((p) => p.trim());
    if (parts.length < 3) {
      results.push({ line: i + 1, ok: false, error: 'Format must be: service_id | link | quantity' });
      continue;
    }
    const serviceId = Number(parts[0]);
    const link = parts[1];
    const quantity = Number(parts[2]);
    if (!Number.isInteger(serviceId) || serviceId <= 0) {
      results.push({ line: i + 1, ok: false, error: 'Invalid service ID.' });
      continue;
    }
    try {
      const placed = await placeOrder(req.db, {
        userId: req.user!.id,
        serviceId,
        link,
        quantity,
        ipAddress: ip,
      });
      results.push({ line: i + 1, ok: true, orderId: placed.orderId, charge: placed.charge });
    } catch (err) {
      results.push({
        line: i + 1,
        ok: false,
        error: err instanceof Error ? err.message : 'Failed',
      });
    }
  }

  res.json({ results });
});

panelRouter.get('/orders', async (req, res) => {
  const status = String(req.query.status || 'all').trim();
  const mode = String(req.query.mode || 'all').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  let sql = `
    SELECT o.*, s.name as service_name, s.refill_enabled, s.cancel_enabled
    FROM orders o
    JOIN services s ON s.id = o.service_id
    WHERE o.user_id = ?
  `;
  const params: (string | number)[] = [req.user!.id];

  if (mode === 'dripfeed') {
    sql += ' AND o.is_dripfeed = 1';
  } else if (mode === 'subscriptions') {
    sql += ' AND o.is_subscription = 1';
  }

  if (status !== 'all') {
    sql += ' AND o.status = ?';
    params.push(status);
  }
  if (q) {
    const numId = Number(q);
    if (Number.isInteger(numId) && numId > 0) {
      sql += ' AND (o.id = ? OR LOWER(o.link) LIKE ? OR LOWER(s.name) LIKE ?)';
      params.push(numId, `%${q}%`, `%${q}%`);
    } else {
      sql += ' AND (LOWER(o.link) LIKE ? OR LOWER(s.name) LIKE ?)';
      params.push(`%${q}%`, `%${q}%`);
    }
  }
  sql += ' ORDER BY o.id DESC LIMIT 200';

  const orders = await req.db.query(sql, params);
  res.json({ orders });
});

panelRouter.post('/orders/:id/task', async (req, res) => {
  const orderId = parsePositiveIntId(req.params.id);
  if (!orderId) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }
  const taskType = String(req.body?.task_type || '').trim();
  if (taskType !== 'refill' && taskType !== 'cancel') {
    res.status(400).json({ error: 'Task type must be refill or cancel.' });
    return;
  }

  try {
    const task = await submitOrderTaskRequest(req.db, {
      userId: req.user!.id,
      orderId,
      taskType,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ ok: true, taskId: task.taskId, status: task.status, message: task.message });
  } catch (err) {
    if (err instanceof OrderValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Unable to submit order request.' });
  }
});

panelRouter.get('/orders/tasks/:taskId/status', async (req, res) => {
  const taskId = parsePositiveIntId(req.params.taskId);
  if (!taskId) {
    res.status(400).json({ error: 'Invalid task ID.' });
    return;
  }
  try {
    const result = await checkOrderRefillStatus(req.db, req.user!.id, taskId);
    res.json(result);
  } catch (err) {
    if (err instanceof OrderValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Unable to check refill status.' });
  }
});

panelRouter.get('/funds/methods', async (req, res) => {
  const rows = await req.db.query<PaymentMethodRow>(
    'SELECT * FROM payment_methods WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'
  );
  const methods = rows.map(sanitizeMethodForCustomer);
  const banks = await req.db.query(
    'SELECT id, bank_name, branch, account_number, iban, account_holder FROM bank_accounts WHERE is_active = 1'
  );
  const currencies = await req.db.query<DbCurrencyRow>(
    `SELECT id, code, name, symbol, decimal_places, symbol_position, rate_to_usd,
            rate_mode, auto_rate, manual_rate, margin_pct, min_deposit, max_deposit,
            deposit_enabled, is_default, is_active, rate_updated_at
     FROM currencies
     WHERE is_active = 1 AND deposit_enabled = 1
     ORDER BY is_default DESC, id ASC`
  );
  res.json({ methods, banks, currencies });
});

async function resolveDepositQuote(
  db: import('../db/adapter.js').DbClient,
  method: PaymentMethodRow,
  rawAmount: number,
  requestedCurrency?: string
): Promise<
  | {
      ok: true;
      originalAmount: number;
      originalCurrency: string;
      exchangeRate: number;
      convertedAmountUsd: number;
      settlementCurrency: 'USD';
    }
  | { ok: false; status: number; error: string }
> {
  const explicitCurrency = requestedCurrency ? requestedCurrency.trim().toUpperCase() : '';

  if (!explicitCurrency) {
    if (rawAmount < Number(method.min_amount) || rawAmount > Number(method.max_amount)) {
      return {
        ok: false,
        status: 400,
        error: `Amount must be between $${method.min_amount} and $${method.max_amount}.`,
      };
    }
    const supported = parseSupportedCurrencies(method.supported_currencies);
    if (supported.length > 0 && !supported.includes('USD')) {
      return {
        ok: false,
        status: 400,
        error: `${method.name} does not support USD deposits.`,
      };
    }
    const cleanUsd = Number(rawAmount.toFixed(2));
    return {
      ok: true,
      originalAmount: cleanUsd,
      originalCurrency: 'USD',
      exchangeRate: 1,
      convertedAmountUsd: cleanUsd,
      settlementCurrency: 'USD',
    };
  }

  const cur = await db.queryOne<DbCurrencyRow>(
    `SELECT id, code, name, symbol, decimal_places, symbol_position, rate_to_usd,
            rate_mode, auto_rate, manual_rate, margin_pct, min_deposit, max_deposit,
            deposit_enabled, is_default, is_active, rate_updated_at
     FROM currencies
     WHERE UPPER(code) = ? AND is_active = 1`,
    [explicitCurrency]
  );

  if (!cur || Number(cur.deposit_enabled ?? 1) !== 1) {
    return {
      ok: false,
      status: 400,
      error: `${explicitCurrency} is currently disabled for customer deposits.`,
    };
  }

  const supported = parseSupportedCurrencies(method.supported_currencies);
  if (supported.length > 0 && !supported.includes(cur.code.toUpperCase())) {
    return {
      ok: false,
      status: 400,
      error: `${method.name} is not enabled for ${cur.code} deposits.`,
    };
  }

  const curMin = Number(cur.min_deposit ?? 0);
  const curMax = Number(cur.max_deposit ?? 1_000_000);
  if (rawAmount < curMin || rawAmount > curMax) {
    return {
      ok: false,
      status: 400,
      error: `Deposit amount for ${cur.code} must be between ${formatAmountWithCurrency(curMin, cur)} and ${formatAmountWithCurrency(curMax, cur)}.`,
    };
  }

  const settlement = convertToUsdSettlement(rawAmount, cur);
  const methodMinUsd = Number(method.min_amount || 0);
  const methodMaxUsd = Number(method.max_amount || 1_000_000);
  if (
    settlement.convertedAmountUsd < methodMinUsd - 0.01 ||
    settlement.convertedAmountUsd > methodMaxUsd + 0.01
  ) {
    return {
      ok: false,
      status: 400,
      error: `${method.name} accepts deposits equivalent to $${methodMinUsd}–$${methodMaxUsd} USD (your amount converts to $${settlement.convertedAmountUsd.toFixed(2)} USD).`,
    };
  }

  return {
    ok: true,
    ...settlement,
  };
}

const ALLOWED_PROOF_DATA_URI_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

const depositSchema = z.object({
  method_id: z.coerce.number().int().positive(),
  amount: z.coerce.number().positive().max(500_000_000),
  currency: z.string().trim().min(2).max(8).optional(),
  transaction_ref: z.string().trim().min(2).max(160),
  proof_note: z.string().trim().max(500).optional().default(''),
  proof_image_data: z.string().trim().max(2_100_000).optional().default(''),
});

panelRouter.post('/funds/deposit', async (req, res) => {
  const parsed = depositSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid deposit details.' });
    return;
  }

  const proofImageData = parsed.data.proof_image_data || '';
  if (proofImageData && !ALLOWED_PROOF_DATA_URI_RE.test(proofImageData)) {
    res.status(400).json({
      error: 'Payment receipt must be a valid PNG, JPEG, or WebP image under 1.5 MB.',
    });
    return;
  }

  const method = await req.db.queryOne<PaymentMethodRow>(
    'SELECT * FROM payment_methods WHERE id = ? AND is_active = 1',
    [parsed.data.method_id]
  );

  if (!method) {
    res.status(404).json({ error: 'Selected payment method is not available.' });
    return;
  }
  if (isAutomatedGatewayType(method.type)) {
    res.status(400).json({
      error: `${method.name} uses instant online checkout. Click Pay Now instead of manual reference submission.`,
    });
    return;
  }

  const quote = await resolveDepositQuote(req.db, method, parsed.data.amount, parsed.data.currency);
  if (!quote.ok) {
    res.status(quote.status).json({ error: quote.error });
    return;
  }

  const normalizedRef = parsed.data.transaction_ref.trim();
  const duplicateRef = await req.db.queryOne<{ id: number; status: string }>(
    "SELECT id, status FROM payments WHERE LOWER(TRIM(transaction_ref)) = LOWER(?) AND status IN ('pending', 'completed') LIMIT 1",
    [normalizedRef]
  );
  if (duplicateRef) {
    res.status(409).json({
      error: `Transaction reference "${normalizedRef}" has already been submitted (${duplicateRef.status}).`,
    });
    return;
  }

  const amountUsd = Number(quote.convertedAmountUsd.toFixed(2));
  const fee = Number(((amountUsd * Number(method.fee_pct)) / 100).toFixed(2));
  const bonus = Number(((amountUsd * Number(method.bonus_pct)) / 100).toFixed(2));
  const totalCredited = Number(Math.max(0, amountUsd + bonus - fee).toFixed(2));
  const paymentReference = generatePaymentReference();

  const ins = await req.db.execute(
    `INSERT INTO payments (
      user_id, method_id, amount, bonus_amount, fee_amount, total_credited,
      original_amount, original_currency, exchange_rate, converted_amount, settlement_currency,
      transaction_ref, proof_note, payment_reference, proof_image_data, status, ip_address, gateway_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, 'pending', ?, ?)`,
    [
      req.user!.id,
      method.id,
      amountUsd,
      bonus,
      fee,
      totalCredited,
      quote.originalAmount,
      quote.originalCurrency,
      quote.exchangeRate,
      amountUsd,
      normalizedRef,
      parsed.data.proof_note,
      paymentReference,
      proofImageData,
      getClientIp(req),
      method.type,
    ]
  );

  await logActivity(
    req.db,
    req.user!.id,
    'deposit_submitted',
    `Submitted ${quote.originalAmount} ${quote.originalCurrency} (@ ${quote.exchangeRate} = $${amountUsd} USD) via ${method.name} (${paymentReference}, ref: ${normalizedRef})`,
    getClientIp(req)
  );
  res.status(201).json({
    paymentId: ins.lastInsertRowid,
    paymentReference,
    status: 'pending',
    totalCredited,
    originalAmount: quote.originalAmount,
    originalCurrency: quote.originalCurrency,
    exchangeRate: quote.exchangeRate,
    convertedAmountUsd: amountUsd,
    settlementCurrency: 'USD',
  });
});

const checkoutSchema = z.object({
  method_id: z.coerce.number().int().positive(),
  amount: z.coerce.number().positive().max(500_000_000),
  currency: z.string().trim().min(2).max(8).optional(),
});

panelRouter.post('/funds/checkout', async (req, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid checkout amount.' });
    return;
  }

  const method = await req.db.queryOne<PaymentMethodRow>(
    'SELECT * FROM payment_methods WHERE id = ? AND is_active = 1',
    [parsed.data.method_id]
  );
  if (!method) {
    res.status(404).json({ error: 'Selected payment method is not available.' });
    return;
  }
  if (!isAutomatedGatewayType(method.type)) {
    res.status(400).json({ error: 'This payment method uses manual deposit verification.' });
    return;
  }

  const quote = await resolveDepositQuote(req.db, method, parsed.data.amount, parsed.data.currency);
  if (!quote.ok) {
    res.status(quote.status).json({ error: quote.error });
    return;
  }

  try {
    const result = await createGatewayCheckout(req.db, {
      userId: req.user!.id,
      userEmail: req.user!.email,
      method,
      amountUsd: quote.convertedAmountUsd,
      originalAmount: quote.originalAmount,
      originalCurrency: quote.originalCurrency,
      exchangeRate: quote.exchangeRate,
      returnBaseUrl: resolveReturnBaseUrl(req.headers.origin),
      ipAddress: getClientIp(req),
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to start payment checkout.',
    });
  }
});

const verifySchema = z.object({
  payment_id: z.coerce.number().int().positive(),
  session_id: z.string().trim().max(300).optional(),
  paypal_order_id: z.string().trim().max(300).optional(),
  razorpay_order_id: z.string().trim().max(300).optional(),
  razorpay_payment_id: z.string().trim().max(300).optional(),
  razorpay_signature: z.string().trim().max(300).optional(),
  mark_failed: z.boolean().optional(),
  failure_reason: z.string().trim().max(400).optional(),
});

panelRouter.post('/funds/verify', async (req, res) => {
  const parsed = verifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification payload.' });
    return;
  }

  if (parsed.data.mark_failed) {
    const owned = await req.db.queryOne<{ id: number }>(
      'SELECT id FROM payments WHERE id = ? AND user_id = ?',
      [parsed.data.payment_id, req.user!.id]
    );
    if (!owned) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    await markPaymentFailed(
      req.db,
      parsed.data.payment_id,
      parsed.data.failure_reason || 'Checkout cancelled or gateway declined payment.'
    );
    res.json({ status: 'failed', credited: 0, alreadyCompleted: false, message: 'Payment marked as failed.' });
    return;
  }

  try {
    const result = await verifyGatewayReturn(req.db, {
      userId: req.user!.id,
      paymentId: parsed.data.payment_id,
      ipAddress: getClientIp(req),
      sessionId: parsed.data.session_id,
      paypalOrderId: parsed.data.paypal_order_id,
      razorpayOrderId: parsed.data.razorpay_order_id,
      razorpayPaymentId: parsed.data.razorpay_payment_id,
      razorpaySignature: parsed.data.razorpay_signature,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Payment verification failed.',
    });
  }
});

panelRouter.get('/funds/transactions', async (req, res) => {
  const payments = await req.db.query(
    `SELECT p.*, COALESCE(pm.name, 'Admin Adjustment') as method_name
     FROM payments p
     LEFT JOIN payment_methods pm ON pm.id = p.method_id
     WHERE p.user_id = ?
     ORDER BY p.id DESC LIMIT 100`,
    [req.user!.id]
  );

  const transfers = await req.db.query(
    `SELECT ft.*, s.username as sender_username, r.username as receiver_username
     FROM fund_transfers ft
     JOIN users s ON s.id = ft.sender_id
     JOIN users r ON r.id = ft.receiver_id
     WHERE ft.sender_id = ? OR ft.receiver_id = ?
     ORDER BY ft.id DESC LIMIT 100`,
    [req.user!.id, req.user!.id]
  );

  const walletTransactions = await req.db.query(
    `SELECT id, type, amount, balance_before, balance_after, reference_type, reference_id, note,
            original_amount, original_currency, exchange_rate, settlement_currency, created_at
     FROM wallet_transactions
     WHERE user_id = ?
     ORDER BY id DESC LIMIT 150`,
    [req.user!.id]
  );

  res.json({ payments, transfers, walletTransactions });
});

const transferSchema = z.object({
  recipient: z.string().trim().min(2).max(180),
  amount: z.coerce.number().positive().min(1).max(50000),
  note: z.string().trim().max(200).optional().default(''),
});

panelRouter.post('/transfer-funds', async (req, res) => {
  const settings = await getSettingsMap(req.db);
  if (settings.transfer_funds_enabled === '0' || !(await isModuleEnabled(req.db, 'transfer_funds'))) {
    res.status(403).json({ error: 'Fund transfers are disabled.' });
    return;
  }

  const parsed = transferSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid transfer data.' });
    return;
  }

  const amount = Number(parsed.data.amount.toFixed(2));
  const ip = getClientIp(req);

  try {
    const transferId = await req.db.transaction(async (tx) => {
      const receiverLookup = await tx.queryOne<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)',
        [parsed.data.recipient, parsed.data.recipient]
      );
      if (!receiverLookup) {
        throw new Error('Recipient user not found.');
      }
      if (receiverLookup.id === req.user!.id) {
        throw new Error('Cannot transfer funds to your own account.');
      }

      const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const orderedIds = [req.user!.id, receiverLookup.id].sort((a, b) => a - b);
      const lockedRows = await tx.query<{
        id: number;
        username: string;
        balance: number;
        status: string;
      }>(
        `SELECT id, username, balance, status FROM users WHERE id IN (?, ?) ORDER BY id ASC${lockSuffix}`,
        orderedIds
      );
      const sender = lockedRows.find((r) => Number(r.id) === req.user!.id);
      const receiver = lockedRows.find((r) => Number(r.id) === receiverLookup.id);

      if (!sender || sender.status !== 'active') {
        throw new Error('Sender account is not active.');
      }
      if (!receiver) {
        throw new Error('Recipient user not found.');
      }
      if (receiver.status !== 'active') {
        throw new Error('Recipient account is not active.');
      }
      if (Number(sender.balance) < amount) {
        throw new Error('Insufficient balance for transfer.');
      }

      const senderBefore = Number(sender.balance);
      const senderAfter = Number((senderBefore - amount).toFixed(4));
      const debitRes = await tx.execute(
        "UPDATE users SET balance = ? WHERE id = ? AND status = 'active' AND balance >= ?",
        [senderAfter, sender.id, amount]
      );
      if (debitRes.changes !== 1) {
        throw new Error('Insufficient balance for transfer.');
      }
      const receiverBefore = Number(receiver.balance);
      const receiverAfter = Number((receiverBefore + amount).toFixed(4));
      await tx.execute('UPDATE users SET balance = ? WHERE id = ?', [
        receiverAfter,
        receiver.id,
      ]);

      const ins = await tx.execute(
        'INSERT INTO fund_transfers (sender_id, receiver_id, amount, fee, note) VALUES (?, ?, ?, 0, ?)',
        [sender.id, receiver.id, amount, parsed.data.note]
      );

      await recordWalletTransaction(tx, {
        userId: sender.id,
        type: 'transfer_out',
        amount: -amount,
        balanceBefore: senderBefore,
        balanceAfter: senderAfter,
        referenceType: 'transfer',
        referenceId: ins.lastInsertRowid,
        note: `Transfer to ${receiver.username}`,
      });
      await recordWalletTransaction(tx, {
        userId: receiver.id,
        type: 'transfer_in',
        amount,
        balanceBefore: receiverBefore,
        balanceAfter: receiverAfter,
        referenceType: 'transfer',
        referenceId: ins.lastInsertRowid,
        note: `Transfer from ${sender.username}`,
      });

      await logActivity(
        tx,
        sender.id,
        'funds_transferred',
        `Transferred $${amount} to ${receiver.username}`,
        ip
      );
      return ins.lastInsertRowid;
    });
    res.status(201).json({ ok: true, transferId });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Transfer failed.' });
  }
});

// Support Tickets
panelRouter.get('/tickets', async (req, res) => {
  const tickets = await req.db.query(
    'SELECT * FROM tickets WHERE user_id = ? ORDER BY updated_at DESC, id DESC',
    [req.user!.id]
  );
  const subjects = await req.db.query('SELECT id, subject FROM ticket_subjects ORDER BY id ASC');
  res.json({ tickets, subjects });
});

const createTicketSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  message: z.string().trim().min(3).max(5000),
});

panelRouter.post('/tickets', async (req, res) => {
  if (!(await isModuleEnabled(req.db, 'tickets'))) {
    res.status(403).json({ error: 'Support ticket system is disabled.' });
    return;
  }
  const parsed = createTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ticket details.' });
    return;
  }

  const ticketId = await req.db.transaction(async (tx) => {
    const ins = await tx.execute(
      'INSERT INTO tickets (user_id, subject, status, unread_by_user, unread_by_admin) VALUES (?, ?, ?, 0, 1)',
      [req.user!.id, parsed.data.subject, 'pending']
    );
    const id = ins.lastInsertRowid;

    await tx.execute(
      'INSERT INTO ticket_messages (ticket_id, user_id, is_staff, staff_name, message) VALUES (?, ?, 0, ?, ?)',
      [id, req.user!.id, '', parsed.data.message]
    );

    const preset = await tx.queryOne<{ auto_reply: string; auto_reply_enabled: number }>(
      'SELECT auto_reply, auto_reply_enabled FROM ticket_subjects WHERE subject = ?',
      [parsed.data.subject]
    );

    if (preset && preset.auto_reply_enabled && preset.auto_reply) {
      await tx.execute(
        'INSERT INTO ticket_messages (ticket_id, user_id, is_staff, staff_name, message) VALUES (?, NULL, 1, ?, ?)',
        [id, 'StarproSMM Support Bot', preset.auto_reply]
      );
    }

    return id;
  });

  res.status(201).json({ ticketId });
});

panelRouter.get('/tickets/:id', async (req, res) => {
  const ticketId = parsePositiveIntId(req.params.id);
  if (!ticketId) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }
  const ticket = await req.db.queryOne(
    'SELECT * FROM tickets WHERE id = ? AND user_id = ?',
    [ticketId, req.user!.id]
  );
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  await req.db.execute('UPDATE tickets SET unread_by_user = 0 WHERE id = ?', [ticketId]);
  const messages = await req.db.query(
    'SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY id ASC',
    [ticketId]
  );
  res.json({ ticket, messages });
});

panelRouter.post('/tickets/:id/reply', async (req, res) => {
  const ticketId = parsePositiveIntId(req.params.id);
  if (!ticketId) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }
  const message = String(req.body?.message || '').trim();
  if (!message || message.length > 5000) {
    res.status(400).json({ error: 'Reply message is required.' });
    return;
  }

  const ticket = await req.db.queryOne<{ id: number; status: string }>(
    'SELECT id, status FROM tickets WHERE id = ? AND user_id = ?',
    [ticketId, req.user!.id]
  );
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  if (ticket.status === 'closed') {
    res.status(400).json({ error: 'This ticket is closed.' });
    return;
  }

  await req.db.transaction(async (tx) => {
    await tx.execute(
      'INSERT INTO ticket_messages (ticket_id, user_id, is_staff, staff_name, message) VALUES (?, ?, 0, ?, ?)',
      [ticketId, req.user!.id, '', message]
    );
    await tx.execute(
      "UPDATE tickets SET status = 'pending', unread_by_admin = 1, updated_at = ? WHERE id = ?",
      [nowSqlStr(), ticketId]
    );
  });

  res.status(201).json({ ok: true });
});

// Affiliates
panelRouter.get('/affiliates', async (req, res) => {
  const settings = await getSettingsMap(req.db);
  const clicksRow = await req.db.queryOne<{ c: number | string }>(
    'SELECT COUNT(*) as c FROM referral_clicks WHERE referrer_id = ?',
    [req.user!.id]
  );
  const signupsRow = await req.db.queryOne<{ c: number | string }>(
    'SELECT COUNT(*) as c FROM users WHERE referred_by = ?',
    [req.user!.id]
  );
  const earnedRow = await req.db.queryOne<{ s: number | string }>(
    "SELECT COALESCE(SUM(amount), 0) as s FROM referral_commissions WHERE referrer_id = ? AND status = 'credited'",
    [req.user!.id]
  );

  const commissions = await req.db.query(
    `SELECT rc.id, rc.amount, rc.status, rc.created_at, u.username as referred_username
     FROM referral_commissions rc
     JOIN users u ON u.id = rc.referred_user_id
     WHERE rc.referrer_id = ?
     ORDER BY rc.id DESC LIMIT 50`,
    [req.user!.id]
  );

  res.json({
    referral_code: req.user!.referral_code,
    commission_pct: Number(settings.referral_commission_pct || 5),
    clicks: Number(clicksRow?.c || 0),
    signups: Number(signupsRow?.c || 0),
    total_earned: Number(earnedRow?.s || 0),
    commissions,
  });
});

// Child Panels
panelRouter.get('/child-panels', async (req, res) => {
  const settings = await getSettingsMap(req.db);
  const panels = await req.db.query(
    'SELECT * FROM child_panels WHERE user_id = ? ORDER BY id DESC',
    [req.user!.id]
  );
  res.json({
    panels,
    monthly_price: Number(settings.child_panel_price || 25),
  });
});

const childPanelSchema = z.object({
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .min(4)
    .max(120)
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Enter a valid domain such as panel.yourdomain.com'),
  currency_code: z.string().trim().min(3).max(6).default('USD'),
  admin_username: z.string().trim().min(3).max(40),
});

panelRouter.post('/child-panels', async (req, res) => {
  const settings = await getSettingsMap(req.db);
  if (settings.child_panel_enabled === '0' || !(await isModuleEnabled(req.db, 'child_panels'))) {
    res.status(403).json({ error: 'Child Panels module is disabled.' });
    return;
  }

  const parsed = childPanelSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid child panel details.' });
    return;
  }

  const price = Number(settings.child_panel_price || 25);
  try {
    const id = await req.db.transaction(async (tx) => {
      const existing = await tx.queryOne('SELECT id FROM child_panels WHERE domain = ?', [
        parsed.data.domain,
      ]);
      if (existing) {
        throw new Error('That domain is already registered.');
      }
      const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const u = (await tx.queryOne<{ balance: number; spent: number; status: string }>(
        `SELECT balance, spent, status FROM users WHERE id = ?${lockSuffix}`,
        [req.user!.id]
      ))!;
      if (u.status !== 'active') {
        throw new Error('User account is not active.');
      }
      if (Number(u.balance) < price) {
        throw new Error(`Insufficient balance. Child panel costs $${price}/month.`);
      }
      const beforeBal = Number(u.balance);
      const afterBal = Number((beforeBal - price).toFixed(4));
      const debitRes = await tx.execute(
        "UPDATE users SET balance = ?, spent = ? WHERE id = ? AND status = 'active' AND balance >= ?",
        [
          afterBal,
          Number((Number(u.spent) + price).toFixed(4)),
          req.user!.id,
          price,
        ]
      );
      if (debitRes.changes !== 1) {
        throw new Error(`Insufficient balance. Child panel costs $${price}/month.`);
      }
      const ins = await tx.execute(
        `INSERT INTO child_panels (user_id, domain, currency_code, admin_username, monthly_price, status, expires_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
        [
          req.user!.id,
          parsed.data.domain,
          parsed.data.currency_code.toUpperCase(),
          parsed.data.admin_username,
          price,
          offsetDaysSqlStr(30),
        ]
      );
      await recordWalletTransaction(tx, {
        userId: req.user!.id,
        type: 'child_panel',
        amount: -price,
        balanceBefore: beforeBal,
        balanceAfter: afterBal,
        referenceType: 'child_panel',
        referenceId: ins.lastInsertRowid,
        note: `Child panel order (${parsed.data.domain})`,
      });
      await logActivity(tx, req.user!.id, 'child_panel_ordered', parsed.data.domain, getClientIp(req));
      return ins.lastInsertRowid;
    });
    res.status(201).json({ id, status: 'pending' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to order child panel.' });
  }
});

// Account Profile & API Key
const updateAccountSchema = z.object({
  first_name: z.string().trim().max(60).optional(),
  last_name: z.string().trim().max(60).optional(),
  phone: z.string().trim().max(30).optional(),
  currency_code: z.string().trim().min(3).max(6).optional(),
  current_password: z.string().optional(),
  new_password: z.string().min(8).max(128).optional(),
});

panelRouter.put('/account', async (req, res) => {
  const parsed = updateAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid account data.' });
    return;
  }

  const d = parsed.data;
  if (d.new_password) {
    const row = (await req.db.queryOne<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = ?',
      [req.user!.id]
    ))!;
    if (!d.current_password || !verifyPassword(d.current_password, row.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    await req.db.transaction(async (tx) => {
      await tx.execute('UPDATE users SET password_hash = ? WHERE id = ?', [
        hashPassword(d.new_password!),
        req.user!.id,
      ]);
      await tx.execute('DELETE FROM sessions WHERE user_id = ? AND id != ?', [
        req.user!.id,
        req.sessionId || '',
      ]);
      await logGuard(
        tx,
        req.user!.id,
        'password_changed',
        'info',
        'Password updated and other active sessions revoked',
        getClientIp(req)
      );
    });
  }

  await req.db.execute(
    `UPDATE users
     SET first_name = COALESCE(?, first_name),
         last_name = COALESCE(?, last_name),
         phone = COALESCE(?, phone),
         currency_code = COALESCE(?, currency_code),
         updated_at = ?
     WHERE id = ?`,
    [
      d.first_name ?? null,
      d.last_name ?? null,
      d.phone ?? null,
      d.currency_code ? d.currency_code.toUpperCase() : null,
      nowSqlStr(),
      req.user!.id,
    ]
  );

  const updated = await req.db.queryOne<{
    supabase_uid: string | null;
    username: string;
    email: string;
    first_name: string;
    last_name: string;
    phone: string;
    referral_code: string;
  }>(
    'SELECT supabase_uid, username, email, first_name, last_name, phone, referral_code FROM users WHERE id = ?',
    [req.user!.id]
  );

  if (updated?.supabase_uid) {
    if (d.new_password) {
      await syncPasswordToSupabase(updated.supabase_uid, d.new_password);
    }
    await syncProfileUpdateToSupabase(req.db, updated.supabase_uid, {
      username: updated.username,
      email: updated.email,
      first_name: updated.first_name,
      last_name: updated.last_name,
      phone: updated.phone,
      referral_code: updated.referral_code,
    });
  }

  res.json({ ok: true });
});

panelRouter.put('/account/preferences', async (req, res) => {
  const code = String(req.body?.currency_code || '').trim().toUpperCase();
  if (!code || code.length < 3 || code.length > 6) {
    res.status(400).json({ error: 'Invalid currency code.' });
    return;
  }
  const activeCurrency = await req.db.queryOne<{ code: string }>(
    'SELECT code FROM currencies WHERE code = ? AND is_active = 1',
    [code]
  );
  if (!activeCurrency) {
    res.status(400).json({ error: 'Selected currency is not active.' });
    return;
  }
  await req.db.execute('UPDATE users SET currency_code = ?, updated_at = ? WHERE id = ?', [
    activeCurrency.code,
    nowSqlStr(),
    req.user!.id,
  ]);
  res.json({ ok: true, currency_code: activeCurrency.code });
});

panelRouter.get('/api-keys', async (req, res) => {
  const summary = await getCustomerApiSummary(req.db, req.user!.id);
  res.json(summary);
});

panelRouter.post('/api-keys/generate', async (req, res) => {
  const label = String(req.body?.label || 'Primary API Key').trim().slice(0, 60) || 'Primary API Key';
  const issued = await issueUserApiKey(req.db, req.user!.id, label);
  await logActivity(req.db, req.user!.id, 'api_key_generated', `Generated API v2 key (${issued.prefix})`, getClientIp(req));
  res.status(201).json({
    id: issued.id,
    api_key: issued.apiKey,
    prefix: issued.prefix,
  });
});

panelRouter.post('/api-keys/revoke', async (req, res) => {
  await revokeUserApiKeys(req.db, req.user!.id);
  await logActivity(req.db, req.user!.id, 'api_key_revoked', 'User revoked active API v2 key', getClientIp(req));
  res.json({ ok: true });
});

panelRouter.post('/account/rotate-key', async (req, res) => {
  const issued = await issueUserApiKey(req.db, req.user!.id, 'Primary API Key');
  await logActivity(req.db, req.user!.id, 'api_key_rotated', `User rotated API v2 key (${issued.prefix})`, getClientIp(req));
  res.json({ api_key: issued.apiKey, prefix: issued.prefix });
});
