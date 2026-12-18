import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { ADMIN_PERMISSIONS } from '../../shared/types.js';
import {
  getClientIp,
  requireAdmin,
  requirePermission,
} from '../middleware/auth.js';
import { imageUpload, verifyUploadedImageMagicBytes } from '../middleware/upload.js';
import {
  decryptSecret,
  encryptSecret,
  generateApiKey,
  generateReferralCode,
  hashPassword,
} from '../utils/crypto.js';
import {
  createSqliteBackup,
  getDbPersistenceStatus,
  getPostgresDiagnostics,
  getPostgresSecretsStatus,
  testPostgresConnection,
  verifyDatabaseSchema,
} from '../db/client.js';
import { nowSqlStr, offsetDaysSqlStr } from '../db/adapter.js';
import { logActivity, logGuard } from '../services/audit.js';
import { getSettingsMap, setSetting } from '../services/settings.js';
import {
  assertResolvedSafeProviderUrl,
  callSmmProvider,
  detectProviderAdapter,
  fetchProviderServices,
  normalizeProviderPackageType,
  type ProviderApiVersion,
} from '../services/providerClient.js';
import {
  dispatchOrderToProvider,
  refundOrderAtomically,
  syncProviderOrders,
} from '../services/orderService.js';
import { isCleanEmailAddress, sendMail } from '../services/mail.js';
import { config } from '../config.js';
import { toSafeUser, type DbUserRow } from '../services/userMapper.js';
import {
  getSupabaseStatus,
  syncPasswordToSupabase,
  syncSignupToSupabase,
  testSupabaseConnection,
} from '../services/supabaseClient.js';
import { parseNonNegativeInt, parsePositiveIntId } from '../utils/validation.js';
import {
  computeRetailRate,
  runDueProviderAutoSyncs,
  syncSingleProvider,
} from '../services/providerSyncService.js';
import {
  creditPendingPayment,
  mergeGatewayConfig,
  parseSupportedCurrencies,
  reverseCompletedPayment,
  sanitizeMethodForAdmin,
  type PaymentMethodRow,
} from '../services/paymentGatewayService.js';
import {
  CURRENCY_PRESETS,
  computeEffectiveRate,
  syncLiveExchangeRates,
  type DbCurrencyRow,
} from '../services/currencyService.js';
import { recordWalletTransaction } from '../services/walletLedger.js';

const ALLOWED_STAFF_PERMISSION_SET = new Set<string>(ADMIN_PERMISSIONS);

function sanitizeStaffPermissions(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (ALLOWED_STAFF_PERMISSION_SET.has(key) && val === true) {
      out[key] = true;
    }
  }
  return out;
}

function isSafeSettingUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const adminRouter = Router();

adminRouter.use(requireAdmin);

// 1. Overview & Reports
adminRouter.get('/reports', requirePermission('reports'), async (req, res) => {
  const usersRow = await req.db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM users');
  const orderSummary = await req.db.queryOne<Record<string, number | string>>(
    `SELECT
       COUNT(*) as total_orders,
       COALESCE(SUM(CASE
         WHEN status IN ('canceled', 'refunded') THEN 0
         WHEN charge > refunded_amount THEN charge - refunded_amount
         ELSE 0
       END), 0) as total_revenue,
       COALESCE(SUM(CASE
         WHEN status IN ('canceled', 'refunded') THEN 0
         WHEN status = 'partial' AND charge > 0 THEN profit * ((CASE WHEN charge > refunded_amount THEN charge - refunded_amount ELSE 0 END) / charge)
         ELSE profit
       END), 0) as total_profit,
       COALESCE(SUM(CASE WHEN status IN ('pending','processing','in_progress') THEN 1 ELSE 0 END), 0) as active_orders
     FROM orders`
  );

  const paymentSummary = await req.db.queryOne<Record<string, number | string>>(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0) as total_deposits,
       COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) as pending_deposits
     FROM payments`
  );

  const openTicketsRow = await req.db.queryOne<{ c: number | string }>(
    "SELECT COUNT(*) as c FROM tickets WHERE status != 'closed'"
  );
  const pendingTasksRow = await req.db.queryOne<{ c: number | string }>(
    "SELECT COUNT(*) as c FROM order_tasks WHERE status = 'pending'"
  );

  const since14 = offsetDaysSqlStr(-14);
  const dailySeries = await req.db.query<{ day: string; orders: number; revenue: number }>(
    `SELECT substr(created_at, 1, 10) as day,
            COUNT(*) as orders,
            COALESCE(SUM(CASE
              WHEN status IN ('canceled', 'refunded') THEN 0
              WHEN charge > refunded_amount THEN charge - refunded_amount
              ELSE 0
            END), 0) as revenue
     FROM orders
     WHERE created_at >= ?
     GROUP BY substr(created_at, 1, 10)
     ORDER BY day ASC`,
    [since14]
  );

  const linkedRow = await req.db.queryOne<{ c: number | string }>(
    'SELECT COUNT(*) as c FROM users WHERE supabase_uid IS NOT NULL'
  );
  const supabaseStatus = getSupabaseStatus();

  res.json({
    kpis: {
      users_count: Number(usersRow?.c || 0),
      total_orders: Number(orderSummary?.total_orders || 0),
      total_revenue: Number(orderSummary?.total_revenue || 0),
      total_profit: Number(orderSummary?.total_profit || 0),
      active_orders: Number(orderSummary?.active_orders || 0),
      total_deposits: Number(paymentSummary?.total_deposits || 0),
      pending_deposits: Number(paymentSummary?.pending_deposits || 0),
      open_tickets: Number(openTicketsRow?.c || 0),
      pending_tasks: Number(pendingTasksRow?.c || 0),
    },
    database: {
      dialect: req.db.dialect,
      supabase_configured: supabaseStatus.configured,
      supabase_auth_sync_enabled: supabaseStatus.auth_sync_enabled,
      supabase_project_id: supabaseStatus.project_id,
      supabase_host: supabaseStatus.project_host,
      supabase_has_publishable_key: supabaseStatus.has_publishable_key,
      supabase_has_service_role: supabaseStatus.has_service_role,
      supabase_jwks_configured: supabaseStatus.jwks_configured,
      supabase_linked_users: Number(linkedRow?.c || 0),
      secrets: getPostgresSecretsStatus(),
      pg: getPostgresDiagnostics(),
      persistence: getDbPersistenceStatus(req.db),
    },
    dailySeries: dailySeries.map((d) => ({
      day: d.day,
      orders: Number(d.orders),
      revenue: Number(Number(d.revenue).toFixed(2)),
    })),
  });
});

adminRouter.post('/database/test', requirePermission('reports'), async (_req, res) => {
  const result = await testPostgresConnection();
  res.json(result);
});

adminRouter.get('/database/verify', requirePermission('reports'), async (req, res) => {
  const result = await verifyDatabaseSchema(req.db);
  res.json(result);
});

adminRouter.post('/database/verify', requirePermission('reports'), async (req, res) => {
  const result = await verifyDatabaseSchema(req.db);
  res.json(result);
});

adminRouter.post('/supabase/test', requirePermission('reports'), async (_req, res) => {
  const result = await testSupabaseConnection();
  res.json(result);
});

// 2. Users Management
function escapeCsvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

adminRouter.get('/users', requirePermission('users'), async (req, res) => {
  const q = String(req.query.q || '').trim();
  const qLower = q.toLowerCase();
  const statusFilter = String(req.query.status || 'all').trim().toLowerCase();
  const roleFilter = String(req.query.role || 'all').trim().toLowerCase();
  const rawLimit = Number(req.query.limit || 200);
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 500) : 200;

  const whereParts: string[] = [];
  const params: Array<string | number> = [];

  if (q) {
    const idMatch = q.match(/^#?(\d+)$/);
    const like = `%${qLower}%`;
    if (idMatch) {
      const numericId = Number(idMatch[1]);
      whereParts.push(
        '(u.id = ? OR LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(u.phone) LIKE ? OR LOWER(u.first_name) LIKE ? OR LOWER(u.last_name) LIKE ? OR LOWER(u.referral_code) LIKE ?)'
      );
      params.push(numericId, like, like, like, like, like, like);
    } else {
      whereParts.push(
        '(LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(u.phone) LIKE ? OR LOWER(u.first_name) LIKE ? OR LOWER(u.last_name) LIKE ? OR LOWER(u.referral_code) LIKE ?)'
      );
      params.push(like, like, like, like, like, like);
    }
  }

  if (statusFilter === 'active' || statusFilter === 'suspended') {
    whereParts.push('u.status = ?');
    params.push(statusFilter);
  }

  if (roleFilter === 'user' || roleFilter === 'staff' || roleFilter === 'superadmin') {
    whereParts.push('u.role = ?');
    params.push(roleFilter);
  }

  const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const rows = await req.db.query<DbUserRow>(
    `SELECT u.*,
            COALESCE(p_agg.total_deposited, 0) AS total_deposited,
            COALESCE(o_agg.orders_count, 0) AS orders_count,
            COALESCE(w_agg.wallet_tx_count, 0) AS wallet_tx_count
     FROM users u
     LEFT JOIN (
       SELECT user_id, SUM(amount) AS total_deposited
       FROM payments
       WHERE status = 'completed'
       GROUP BY user_id
     ) p_agg ON p_agg.user_id = u.id
     LEFT JOIN (
       SELECT user_id, COUNT(*) AS orders_count
       FROM orders
       GROUP BY user_id
     ) o_agg ON o_agg.user_id = u.id
     LEFT JOIN (
       SELECT user_id, COUNT(*) AS wallet_tx_count
       FROM wallet_transactions
       GROUP BY user_id
     ) w_agg ON w_agg.user_id = u.id
     ${whereClause}
     ORDER BY u.id DESC
     LIMIT ?`,
    [...params, limit]
  );

  res.json({ users: rows.map((u) => toSafeUser(u)) });
});

adminRouter.get('/users/diagnostics', requirePermission('users'), async (req, res) => {
  const countsRow = await req.db.queryOne<{
    total_users: number | string;
    active_users: number | string;
    suspended_users: number | string;
  }>(
    `SELECT COUNT(*) AS total_users,
            COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_users,
            COALESCE(SUM(CASE WHEN status = 'suspended' THEN 1 ELSE 0 END), 0) AS suspended_users
     FROM users`
  );

  const duplicateEmails = await req.db.query<{ email: string; count: number | string }>(
    `SELECT LOWER(email) AS email, COUNT(*) AS count
     FROM users
     WHERE TRIM(COALESCE(email, '')) != ''
     GROUP BY LOWER(email)
     HAVING COUNT(*) > 1`
  );

  const duplicateUsernames = await req.db.query<{ username: string; count: number | string }>(
    `SELECT LOWER(username) AS username, COUNT(*) AS count
     FROM users
     WHERE TRIM(COALESCE(username, '')) != ''
     GROUP BY LOWER(username)
     HAVING COUNT(*) > 1`
  );

  const phoneRows = await req.db.query<{ id: number; username: string; phone: string }>(
    `SELECT id, username, phone FROM users WHERE TRIM(COALESCE(phone, '')) != ''`
  );
  const phoneGroups = new Map<string, Array<{ id: number; username: string; phone: string }>>();
  for (const row of phoneRows) {
    const normalized = String(row.phone || '').replace(/[^+\d]/g, '');
    if (normalized.length < 6) continue;
    const list = phoneGroups.get(normalized) || [];
    list.push(row);
    phoneGroups.set(normalized, list);
  }
  const duplicatePhones = Array.from(phoneGroups.entries())
    .filter(([, list]) => list.length > 1)
    .map(([normalized_phone, accounts]) => ({
      normalized_phone,
      count: accounts.length,
      accounts: accounts.map((a) => ({ id: Number(a.id), username: a.username })),
    }));

  const incompleteUsers = await req.db.query<{
    id: number;
    username: string;
    email: string;
    phone: string;
    status: string;
    created_at: string;
  }>(
    `SELECT id, username, email, phone, status, created_at
     FROM users
     WHERE TRIM(COALESCE(email, '')) = ''
        OR TRIM(COALESCE(password_hash, '')) = ''
        OR TRIM(COALESCE(referral_code, '')) = ''
     LIMIT 50`
  );

  const healthy =
    duplicateEmails.length === 0 &&
    duplicateUsernames.length === 0 &&
    duplicatePhones.length === 0 &&
    incompleteUsers.length === 0;

  res.json({
    summary: {
      total_users: Number(countsRow?.total_users || 0),
      active_users: Number(countsRow?.active_users || 0),
      suspended_users: Number(countsRow?.suspended_users || 0),
      duplicate_email_groups: duplicateEmails.length,
      duplicate_username_groups: duplicateUsernames.length,
      duplicate_phone_groups: duplicatePhones.length,
      incomplete_count: incompleteUsers.length,
      healthy,
    },
    duplicate_emails: duplicateEmails.map((d) => ({ email: d.email, count: Number(d.count) })),
    duplicate_usernames: duplicateUsernames.map((d) => ({
      username: d.username,
      count: Number(d.count),
    })),
    duplicate_phones: duplicatePhones,
    incomplete_users: incompleteUsers,
  });
});

adminRouter.get('/users/export', requirePermission('users'), async (req, res) => {
  const format = String(req.query.format || 'csv').trim().toLowerCase() === 'json' ? 'json' : 'csv';
  const rows = await req.db.query<{
    id: number;
    username: string;
    email: string;
    first_name: string;
    last_name: string;
    phone: string;
    role: string;
    status: string;
    balance: number;
    spent: number;
    currency_code: string;
    referral_code: string;
    email_verified: number;
    last_login_at: string | null;
    created_at: string;
    updated_at: string | null;
    total_deposited: number;
    orders_count: number;
  }>(
    `SELECT u.id, u.username, u.email, u.first_name, u.last_name, u.phone,
            u.role, u.status, u.balance, u.spent, u.currency_code, u.referral_code,
            u.email_verified, u.last_login_at, u.created_at, u.updated_at,
            COALESCE(p_agg.total_deposited, 0) AS total_deposited,
            COALESCE(o_agg.orders_count, 0) AS orders_count
     FROM users u
     LEFT JOIN (
       SELECT user_id, SUM(amount) AS total_deposited
       FROM payments
       WHERE status = 'completed'
       GROUP BY user_id
     ) p_agg ON p_agg.user_id = u.id
     LEFT JOIN (
       SELECT user_id, COUNT(*) AS orders_count
       FROM orders
       GROUP BY user_id
     ) o_agg ON o_agg.user_id = u.id
     ORDER BY u.id ASC`
  );

  await logActivity(
    req.db,
    req.user!.id,
    'admin_users_exported',
    `Exported ${rows.length} user records as ${format.toUpperCase()}`,
    getClientIp(req)
  );

  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="starprosmm-users-export.json"');
    res.send(JSON.stringify({ exported_at: new Date().toISOString(), count: rows.length, users: rows }, null, 2));
    return;
  }

  const headers = [
    'id',
    'username',
    'email',
    'first_name',
    'last_name',
    'phone',
    'role',
    'status',
    'balance',
    'total_deposited',
    'spent',
    'orders_count',
    'currency_code',
    'referral_code',
    'email_verified',
    'last_login_at',
    'created_at',
    'updated_at',
  ];
  const lines = [
    headers.join(','),
    ...rows.map((r) =>
      headers.map((key) => escapeCsvCell((r as Record<string, unknown>)[key])).join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="starprosmm-users-export.csv"');
  res.send(lines.join('\r\n'));
});

adminRouter.get('/users/:id/details', requirePermission('users'), async (req, res) => {
  const userId = parsePositiveIntId(req.params.id);
  if (!userId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }

  const row = await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [userId]);
  if (!row) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const paymentAgg = await req.db.queryOne<{
    total_deposited: number | string;
    pending_deposits: number | string;
  }>(
    `SELECT COALESCE(SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END), 0) AS total_deposited,
            COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_deposits
     FROM payments WHERE user_id = ?`,
    [userId]
  );

  const orderAgg = await req.db.queryOne<{ orders_count: number | string }>(
    'SELECT COUNT(*) AS orders_count FROM orders WHERE user_id = ?',
    [userId]
  );

  const walletAgg = await req.db.queryOne<{ wallet_tx_count: number | string }>(
    'SELECT COUNT(*) AS wallet_tx_count FROM wallet_transactions WHERE user_id = ?',
    [userId]
  );

  const walletTransactions = await req.db.query(
    `SELECT id, type, amount, balance_before, balance_after, reference_type, reference_id, note, created_at
     FROM wallet_transactions
     WHERE user_id = ?
     ORDER BY id DESC LIMIT 50`,
    [userId]
  );

  const orders = await req.db.query(
    `SELECT o.id, o.service_id, COALESCE(s.name, 'Service #' || o.service_id) AS service_name,
            o.link, o.quantity, o.charge, o.status, o.created_at
     FROM orders o
     LEFT JOIN services s ON s.id = o.service_id
     WHERE o.user_id = ?
     ORDER BY o.id DESC LIMIT 50`,
    [userId]
  );

  const payments = await req.db.query(
    `SELECT p.id, p.method_id, COALESCE(pm.name, 'Direct / Admin') AS method_name,
            p.amount, p.total_credited, COALESCE(p.original_currency, 'USD') AS currency_code, p.transaction_ref, p.status, p.proof_note, p.created_at
     FROM payments p
     LEFT JOIN payment_methods pm ON pm.id = p.method_id
     WHERE p.user_id = ?
     ORDER BY p.id DESC LIMIT 50`,
    [userId]
  );

  const apiKeys = await req.db.query<{
    id: number;
    label: string;
    key_prefix: string;
    status: string;
    last_used_at: string | null;
    created_at: string;
  }>(
    `SELECT id, label, key_prefix, status, last_used_at, created_at
     FROM api_keys
     WHERE user_id = ?
     ORDER BY id DESC LIMIT 20`,
    [userId]
  );

  const safe = toSafeUser(row, {
    prefix: apiKeys.find((k) => k.status === 'active')?.key_prefix,
    status: apiKeys.some((k) => k.status === 'active') ? 'active' : undefined,
  });

  res.json({
    user: safe,
    summary: {
      total_deposited: Number(paymentAgg?.total_deposited || 0),
      pending_deposits: Number(paymentAgg?.pending_deposits || 0),
      total_spent: Number(row.spent || 0),
      orders_count: Number(orderAgg?.orders_count || 0),
      wallet_tx_count: Number(walletAgg?.wallet_tx_count || 0),
    },
    walletTransactions,
    orders,
    payments,
    apiKeys,
  });
});

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(40),
  email: z.string().trim().email().max(180),
  password: z.string().min(8).max(128),
  first_name: z.string().trim().max(60).optional().default(''),
  last_name: z.string().trim().max(60).optional().default(''),
  phone: z.string().trim().max(30).optional().default(''),
  role: z.enum(['user', 'staff', 'superadmin']).default('user'),
  permissions: z.record(z.boolean()).optional().default({}),
  balance: z.coerce.number().min(0).default(0),
});

adminRouter.post('/users', requirePermission('users'), async (req, res) => {
  const actor = req.user!;
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user data.' });
    return;
  }
  const d = parsed.data;
  const normalizedEmail = d.email.trim().toLowerCase();
  if (d.role !== 'user' && actor.role !== 'superadmin') {
    await logGuard(
      req.db,
      actor.id,
      'privilege_escalation_blocked',
      'warning',
      `Non-superadmin "${actor.username}" attempted to create ${d.role} account "${d.username}"`,
      getClientIp(req)
    );
    res.status(403).json({
      error: 'Only an existing Super Admin can create Staff or Super Admin accounts.',
    });
    return;
  }

  if (d.role === 'superadmin') {
    const existingSuperRow = await req.db.queryOne<{ c: number | string }>(
      "SELECT COUNT(*) as c FROM users WHERE role = 'superadmin'"
    );
    if (Number(existingSuperRow?.c || 0) >= 1) {
      await logGuard(
        req.db,
        actor.id,
        'second_superadmin_blocked',
        'warning',
        `Blocked attempt by "${actor.username}" to create a second Super Admin "${d.username}"`,
        getClientIp(req)
      );
      res.status(403).json({
        error: 'Only one Super Admin account is allowed on this website. The admin slot is permanently locked.',
        locked: true,
      });
      return;
    }
  }

  const dup = await req.db.queryOne(
    'SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)',
    [d.username, normalizedEmail]
  );
  if (dup) {
    res.status(409).json({ error: 'Username or email already exists.' });
    return;
  }

  const referralCode = generateReferralCode(d.username);

  const normalizedPermissions =
    d.role === 'superadmin'
      ? { all: true }
      : d.role === 'staff'
        ? sanitizeStaffPermissions(d.permissions)
        : {};

  const siteSettings = await getSettingsMap(req.db);
  const defaultCur = (siteSettings.default_currency || 'INR').toUpperCase();
  const now = nowSqlStr();

  const ins = await req.db.execute(
    `INSERT INTO users (
      username, email, password_hash, first_name, last_name, phone, role, permissions_json,
      status, balance, api_key, currency_code, referral_code, email_verified, supabase_uid, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, 1, ?, ?)`,
    [
      d.username,
      normalizedEmail,
      hashPassword(d.password),
      d.first_name,
      d.last_name,
      d.phone,
      d.role,
      JSON.stringify(normalizedPermissions),
      d.balance,
      `hashed:${generateApiKey()}`,
      defaultCur,
      referralCode,
      null,
      now,
    ]
  );

  const supabaseSync = await syncSignupToSupabase(req.db, {
    email: normalizedEmail,
    password: d.password,
    username: d.username,
    first_name: d.first_name,
    last_name: d.last_name,
    phone: d.phone,
    referral_code: referralCode,
  });

  if (supabaseSync.supabaseUid) {
    await req.db.execute('UPDATE users SET supabase_uid = ? WHERE id = ?', [
      supabaseSync.supabaseUid,
      ins.lastInsertRowid,
    ]);
  }

  const created = (await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [
    ins.lastInsertRowid,
  ]))!;
  await logActivity(req.db, actor.id, 'admin_user_created', `Created ${d.username} (${d.role})`, getClientIp(req));
  res.status(201).json({ user: toSafeUser(created) });
});

const updateUserSchema = z.object({
  first_name: z.string().trim().max(60).optional(),
  last_name: z.string().trim().max(60).optional(),
  email: z.string().trim().email().max(180).optional(),
  phone: z.string().trim().max(30).optional(),
  currency_code: z.string().trim().min(3).max(6).optional(),
  status: z.enum(['active', 'suspended']).optional(),
  role: z.enum(['user', 'staff', 'superadmin']).optional(),
  permissions: z.record(z.boolean()).optional(),
  debit_limit: z.coerce.number().min(0).optional(),
  new_password: z.string().min(8).max(128).optional(),
});

adminRouter.put('/users/:id', requirePermission('users'), async (req, res) => {
  const actor = req.user!;
  const targetId = parsePositiveIntId(req.params.id);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const target = await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [targetId]);
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update data.' });
    return;
  }

  const d = parsed.data;
  const touchesAdminAccount = target.role === 'superadmin' || target.role === 'staff';
  const assignsAdminPrivileges =
    (d.role !== undefined && d.role !== 'user') || d.permissions !== undefined;

  if ((touchesAdminAccount || assignsAdminPrivileges) && actor.role !== 'superadmin') {
    await logGuard(
      req.db,
      actor.id,
      'privilege_escalation_blocked',
      'warning',
      `Non-superadmin "${actor.username}" attempted to modify admin role/permissions for user #${targetId}`,
      getClientIp(req)
    );
    res.status(403).json({
      error: 'Only an existing Super Admin can authorize or modify administrator accounts.',
    });
    return;
  }

  if (d.role === 'superadmin' && target.role !== 'superadmin') {
    const otherSuper = await req.db.queryOne<{ c: number | string }>(
      "SELECT COUNT(*) as c FROM users WHERE role = 'superadmin' AND id != ?",
      [targetId]
    );
    if (Number(otherSuper?.c || 0) >= 1) {
      await logGuard(
        req.db,
        actor.id,
        'second_superadmin_blocked',
        'warning',
        `Blocked attempt by "${actor.username}" to promote user #${targetId} to second Super Admin`,
        getClientIp(req)
      );
      res.status(403).json({
        error: 'Only one Super Admin account is allowed on this website. Cannot promote another user.',
        locked: true,
      });
      return;
    }
  }

  if (
    target.role === 'superadmin' &&
    ((d.role && d.role !== 'superadmin') || d.status === 'suspended')
  ) {
    const activeAdmins = await req.db.queryOne<{ c: number | string }>(
      "SELECT COUNT(*) as c FROM users WHERE role = 'superadmin' AND status = 'active'"
    );
    if (Number(activeAdmins?.c || 0) <= 1) {
      res.status(400).json({ error: 'Cannot demote or suspend the last active Super Admin.' });
      return;
    }
  }

  if (d.email && d.email.toLowerCase() !== target.email.toLowerCase()) {
    const emailDup = await req.db.queryOne(
      'SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?',
      [d.email, targetId]
    );
    if (emailDup) {
      res.status(409).json({ error: 'Email is already in use by another account.' });
      return;
    }
  }

  if (d.new_password) {
    await req.db.execute('UPDATE users SET password_hash = ? WHERE id = ?', [
      hashPassword(d.new_password),
      targetId,
    ]);
    await req.db.execute('DELETE FROM sessions WHERE user_id = ? AND id != ?', [
      targetId,
      req.sessionId || '',
    ]);
    await syncPasswordToSupabase(target.supabase_uid, d.new_password);
  }

  const effectiveRole = d.role ?? target.role;
  let nextPermissionsJson: string | null = null;
  if (d.permissions !== undefined || d.role !== undefined) {
    if (effectiveRole === 'superadmin') {
      nextPermissionsJson = JSON.stringify({ all: true });
    } else if (effectiveRole === 'staff') {
      if (d.permissions !== undefined) {
        nextPermissionsJson = JSON.stringify(sanitizeStaffPermissions(d.permissions));
      } else {
        try {
          const parsedExisting = JSON.parse(target.permissions_json || '{}');
          nextPermissionsJson = JSON.stringify(sanitizeStaffPermissions(parsedExisting));
        } catch {
          nextPermissionsJson = JSON.stringify({});
        }
      }
    } else {
      nextPermissionsJson = JSON.stringify({});
    }
  }

  const normalizedEmail = d.email !== undefined ? d.email.trim().toLowerCase() : null;
  const normalizedCurrency =
    d.currency_code !== undefined ? d.currency_code.trim().toUpperCase() : null;

  await req.db.execute(
    `UPDATE users SET
       first_name = COALESCE(?, first_name),
       last_name = COALESCE(?, last_name),
       email = COALESCE(?, email),
       phone = COALESCE(?, phone),
       currency_code = COALESCE(?, currency_code),
       status = COALESCE(?, status),
       role = COALESCE(?, role),
       permissions_json = COALESCE(?, permissions_json),
       debit_limit = COALESCE(?, debit_limit),
       updated_at = ?
     WHERE id = ?`,
    [
      d.first_name ?? null,
      d.last_name ?? null,
      normalizedEmail,
      d.phone ?? null,
      normalizedCurrency,
      d.status ?? null,
      d.role ?? null,
      nextPermissionsJson,
      d.debit_limit ?? null,
      nowSqlStr(),
      targetId,
    ]
  );

  if (d.status === 'suspended') {
    await req.db.execute('DELETE FROM sessions WHERE user_id = ?', [targetId]);
  }

  await logGuard(
    req.db,
    actor.id,
    'admin_user_updated',
    d.status === 'suspended' ? 'warning' : 'info',
    `Updated user #${targetId} (${target.username})${d.status === 'suspended' ? ' [suspended & sessions revoked]' : ''}`,
    getClientIp(req)
  );
  const updated = (await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [targetId]))!;
  res.json({ user: toSafeUser(updated) });
});

const balanceAdjustmentSchema = z.object({
  amount: z.coerce.number().finite().positive().max(1_000_000),
  type: z.enum(['credit', 'debit']).default('credit'),
  note: z.string().trim().max(200).optional().default('Admin adjustment'),
});

adminRouter.post('/users/:id/balance', requirePermission('users'), async (req, res) => {
  const actor = req.user!;
  const targetId = parsePositiveIntId(req.params.id);
  if (!targetId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const parsed = balanceAdjustmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid balance adjustment data.' });
    return;
  }
  const { amount, type, note } = parsed.data;
  const normalizedNote = note || 'Admin adjustment';

  try {
    const newBalance = await req.db.transaction(async (tx) => {
      const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const target = await tx.queryOne<{ id: number; balance: number }>(
        `SELECT id, balance FROM users WHERE id = ?${lockSuffix}`,
        [targetId]
      );
      if (!target) throw new Error('User not found.');
      const beforeBal = Number(target.balance);
      const delta = type === 'debit' ? -amount : amount;
      const next = Number((beforeBal + delta).toFixed(4));
      if (next < 0) throw new Error('Resulting balance cannot be negative.');

      await tx.execute('UPDATE users SET balance = ? WHERE id = ?', [next, targetId]);
      let refPaymentId: number | null = null;
      if (type === 'credit') {
        const payIns = await tx.execute(
          `INSERT INTO payments (user_id, method_id, amount, bonus_amount, fee_amount, total_credited, transaction_ref, proof_note, status, ip_address)
           VALUES (?, NULL, ?, 0, 0, ?, ?, ?, 'completed', ?)`,
          [targetId, amount, amount, `ADMIN-${Date.now()}`, normalizedNote, getClientIp(req)]
        );
        refPaymentId = payIns.lastInsertRowid;
      }
      await recordWalletTransaction(tx, {
        userId: targetId,
        type: type === 'debit' ? 'admin_debit' : 'admin_credit',
        amount: delta,
        balanceBefore: beforeBal,
        balanceAfter: next,
        referenceType: refPaymentId ? 'payment' : 'admin',
        referenceId: refPaymentId ?? actor.id,
        note: normalizedNote,
      });
      await logActivity(
        tx,
        actor.id,
        'admin_balance_adjusted',
        `${type} $${amount} on user #${targetId}: ${normalizedNote}`,
        getClientIp(req)
      );
      return next;
    });
    res.json({ balance: newBalance });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Adjustment failed.' });
  }
});

adminRouter.get('/users/:id/custom-rates', requirePermission('users'), async (req, res) => {
  const userId = parsePositiveIntId(req.params.id);
  if (!userId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const rates = await req.db.query(
    `SELECT r.id, r.service_id, r.custom_rate, s.name as service_name, s.rate_per_1000
     FROM user_custom_rates r
     JOIN services s ON s.id = r.service_id
     WHERE r.user_id = ?`,
    [userId]
  );
  res.json({ rates });
});

adminRouter.put('/users/:id/custom-rates', requirePermission('users'), async (req, res) => {
  const userId = parsePositiveIntId(req.params.id);
  if (!userId) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const serviceId = parsePositiveIntId(req.body?.service_id);
  const customRate = Number(req.body?.custom_rate);
  if (!serviceId || !Number.isFinite(customRate) || customRate < 0) {
    res.status(400).json({ error: 'Valid service_id and custom_rate required.' });
    return;
  }
  await req.db.execute(
    `INSERT INTO user_custom_rates (user_id, service_id, custom_rate) VALUES (?, ?, ?)
     ON CONFLICT(user_id, service_id) DO UPDATE SET custom_rate = excluded.custom_rate`,
    [userId, serviceId, customRate]
  );
  res.json({ ok: true });
});

adminRouter.delete('/users/:id/custom-rates/:rateId', requirePermission('users'), async (req, res) => {
  const userId = parsePositiveIntId(req.params.id);
  const rateId = parsePositiveIntId(req.params.rateId);
  if (!userId || !rateId) {
    res.status(400).json({ error: 'Invalid ID parameter.' });
    return;
  }
  await req.db.execute('DELETE FROM user_custom_rates WHERE id = ? AND user_id = ?', [
    rateId,
    userId,
  ]);
  res.json({ ok: true });
});

// 3. Categories & Services
adminRouter.get('/categories', requirePermission('services'), async (req, res) => {
  const categories = await req.db.query('SELECT * FROM categories ORDER BY sort_order ASC, id ASC');
  res.json({ categories });
});

const categorySchema = z.object({
  name: z.string().trim().min(1).max(120),
  icon: z.string().trim().max(40).optional().default('sparkles'),
  sort_order: z.coerce.number().int().min(-10000).max(100000).optional().default(0),
  is_active: z.boolean().optional().default(true),
  is_secret: z.boolean().optional().default(false),
});

adminRouter.post('/categories', requirePermission('services'), async (req, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category data.' });
    return;
  }
  const d = parsed.data;
  const ins = await req.db.execute(
    'INSERT INTO categories (name, icon, sort_order, is_active, is_secret) VALUES (?, ?, ?, ?, ?)',
    [d.name, d.icon || 'sparkles', d.sort_order, d.is_active ? 1 : 0, d.is_secret ? 1 : 0]
  );
  res.status(201).json({ id: ins.lastInsertRowid });
});

adminRouter.put('/categories/:id', requirePermission('services'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid category ID.' });
    return;
  }
  const parsed = categorySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category update.' });
    return;
  }
  const d = parsed.data;
  await req.db.execute(
    `UPDATE categories SET
       name = COALESCE(?, name),
       icon = COALESCE(?, icon),
       sort_order = COALESCE(?, sort_order),
       is_active = COALESCE(?, is_active),
       is_secret = COALESCE(?, is_secret)
     WHERE id = ?`,
    [
      d.name ?? null,
      d.icon ?? null,
      d.sort_order ?? null,
      d.is_active !== undefined ? (d.is_active ? 1 : 0) : null,
      d.is_secret !== undefined ? (d.is_secret ? 1 : 0) : null,
      id,
    ]
  );
  res.json({ ok: true });
});

adminRouter.delete('/categories/:id', requirePermission('services'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid category ID.' });
    return;
  }
  await req.db.execute('DELETE FROM categories WHERE id = ?', [id]);
  res.json({ ok: true });
});

adminRouter.get('/services', requirePermission('services'), async (req, res) => {
  const services = await req.db.query(
    `SELECT s.*,
            COALESCE(NULLIF(s.original_service_name, ''), s.name) as original_service_name,
            COALESCE(s.custom_service_name, '') as custom_service_name,
            c.name as category_name,
            p.name as provider_name,
            p.status as provider_status,
            COALESCE(psm.is_available, 1) as is_available
     FROM services s
     JOIN categories c ON c.id = s.category_id
     LEFT JOIN providers p ON p.id = s.provider_id
     LEFT JOIN provider_service_mappings psm
       ON psm.provider_id = s.provider_id AND psm.provider_service_id = s.provider_service_id
     ORDER BY c.sort_order ASC, s.sort_order ASC, s.id ASC`
  );
  res.json({ services });
});

adminRouter.get('/services/same-name-groups', requirePermission('services'), async (req, res) => {
  const rows = await req.db.query<{
    id: number;
    category_id: number;
    provider_id: number | null;
    provider_service_id: string | null;
    name: string;
    original_service_name: string;
    custom_service_name: string;
    rate_per_1000: number;
    provider_rate: number;
    is_active: number;
    category_name: string;
    provider_name: string | null;
  }>(
    `SELECT s.id, s.category_id, s.provider_id, s.provider_service_id, s.name,
            COALESCE(NULLIF(s.original_service_name, ''), s.name) as original_service_name,
            COALESCE(s.custom_service_name, '') as custom_service_name,
            s.rate_per_1000, s.provider_rate, s.is_active,
            c.name as category_name, p.name as provider_name
     FROM services s
     JOIN categories c ON c.id = s.category_id
     LEFT JOIN providers p ON p.id = s.provider_id
     ORDER BY LOWER(TRIM(COALESCE(NULLIF(s.original_service_name, ''), s.name))) ASC, s.id ASC`
  );

  const grouped = new Map<
    string,
    {
      normalized_name: string;
      original_service_name: string;
      services: typeof rows;
    }
  >();

  for (const row of rows) {
    const orig = String(row.original_service_name || row.name || '').trim();
    const norm = orig.toLowerCase();
    if (!norm) continue;
    const bucket = grouped.get(norm);
    if (bucket) {
      bucket.services.push(row);
    } else {
      grouped.set(norm, {
        normalized_name: norm,
        original_service_name: orig,
        services: [row],
      });
    }
  }

  const groups = Array.from(grouped.values())
    .filter((g) => g.services.length > 1)
    .map((g) => ({
      normalized_name: g.normalized_name,
      original_service_name: g.original_service_name,
      count: g.services.length,
      services: g.services,
    }));

  res.json({ groups });
});

const serviceSchema = z.object({
  category_id: z.coerce.number().int().positive(),
  provider_id: z.coerce.number().int().positive().nullable().optional(),
  provider_service_id: z.string().trim().max(60).nullable().optional(),
  name: z.string().trim().min(2).max(200),
  description: z.string().max(2000).optional().default(''),
  package_type: z.enum(['default', 'package', 'custom_comments', 'subscriptions']).default('default'),
  rate_per_1000: z.coerce.number().min(0),
  provider_rate: z.coerce.number().min(0).optional().default(0),
  margin_type: z.enum(['percentage', 'fixed']).optional().default('percentage'),
  markup_pct: z.coerce.number().min(0).max(5000).optional().default(0),
  fixed_margin: z.coerce.number().min(0).max(100000).optional().default(0),
  custom_price_locked: z.boolean().optional().default(false),
  sync_price: z.boolean().optional().default(true),
  min_qty: z.coerce.number().int().min(1),
  max_qty: z.coerce.number().int().min(1),
  dripfeed_enabled: z.boolean().optional().default(false),
  refill_enabled: z.boolean().optional().default(false),
  cancel_enabled: z.boolean().optional().default(false),
  speed_badge: z.string().trim().max(40).optional().default('Fast'),
  is_featured: z.boolean().optional().default(false),
  sort_order: z.coerce.number().int().optional().default(0),
  is_active: z.boolean().optional().default(true),
});

adminRouter.post('/services', requirePermission('services'), async (req, res) => {
  const parsed = serviceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid service data.' });
    return;
  }
  const d = parsed.data;
  if (d.max_qty < d.min_qty) {
    res.status(400).json({ error: 'max_qty must be >= min_qty.' });
    return;
  }
  const catExists = await req.db.queryOne('SELECT id FROM categories WHERE id = ?', [d.category_id]);
  if (!catExists) {
    res.status(400).json({ error: 'Selected category does not exist.' });
    return;
  }
  if (d.provider_id) {
    const provExists = await req.db.queryOne('SELECT id FROM providers WHERE id = ?', [d.provider_id]);
    if (!provExists) {
      res.status(400).json({ error: 'Selected provider does not exist.' });
      return;
    }
  }
  const ins = await req.db.execute(
    `INSERT INTO services (
      category_id, provider_id, provider_service_id, name, original_service_name, custom_service_name,
      description, package_type, rate_per_1000, provider_rate, min_qty, max_qty,
      dripfeed_enabled, refill_enabled, cancel_enabled, speed_badge, is_featured,
      sort_order, is_active, sync_price, markup_pct, margin_type, fixed_margin, custom_price_locked
    ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.category_id,
      d.provider_id ?? null,
      d.provider_service_id ?? null,
      d.name,
      d.name,
      d.description,
      d.package_type,
      d.rate_per_1000,
      d.provider_rate,
      d.min_qty,
      d.max_qty,
      d.dripfeed_enabled ? 1 : 0,
      d.refill_enabled ? 1 : 0,
      d.cancel_enabled ? 1 : 0,
      d.speed_badge,
      d.is_featured ? 1 : 0,
      d.sort_order,
      d.is_active ? 1 : 0,
      d.sync_price ? 1 : 0,
      d.markup_pct,
      d.margin_type,
      d.fixed_margin,
      d.custom_price_locked ? 1 : 0,
    ]
  );

  if (d.provider_id && d.provider_service_id) {
    const now = nowSqlStr();
    await req.db.execute(
      `INSERT INTO provider_service_mappings (
         provider_id, provider_service_id, service_id, last_remote_rate, is_available, last_seen_at, updated_at
       ) VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (provider_id, provider_service_id) DO NOTHING`,
      [d.provider_id, d.provider_service_id, ins.lastInsertRowid, d.provider_rate, now, now]
    );
  }

  await logActivity(req.db, req.user!.id, 'service_created', `Service #${ins.lastInsertRowid}: ${d.name}`, getClientIp(req));
  res.status(201).json({ id: ins.lastInsertRowid });
});

adminRouter.put('/services/:id', requirePermission('services'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid service ID.' });
    return;
  }
  const existing = await req.db.queryOne<{
    min_qty: number;
    max_qty: number;
    provider_id: number | null;
    provider_service_id: string | null;
    provider_rate: number;
  }>('SELECT min_qty, max_qty, provider_id, provider_service_id, provider_rate FROM services WHERE id = ?', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }
  const parsed = serviceSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid service update.' });
    return;
  }
  const d = parsed.data;
  const nextMin = d.min_qty ?? Number(existing.min_qty);
  const nextMax = d.max_qty ?? Number(existing.max_qty);
  if (nextMax < nextMin) {
    res.status(400).json({ error: 'max_qty must be >= min_qty.' });
    return;
  }
  if (d.category_id !== undefined) {
    const catExists = await req.db.queryOne('SELECT id FROM categories WHERE id = ?', [d.category_id]);
    if (!catExists) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }
  }
  if (d.provider_id) {
    const provExists = await req.db.queryOne('SELECT id FROM providers WHERE id = ?', [d.provider_id]);
    if (!provExists) {
      res.status(400).json({ error: 'Selected provider does not exist.' });
      return;
    }
  }
  await req.db.execute(
    `UPDATE services SET
       category_id = COALESCE(?, category_id),
       provider_id = COALESCE(?, provider_id),
       provider_service_id = COALESCE(?, provider_service_id),
       name = COALESCE(?, name),
       description = COALESCE(?, description),
       package_type = COALESCE(?, package_type),
       rate_per_1000 = COALESCE(?, rate_per_1000),
       provider_rate = COALESCE(?, provider_rate),
       min_qty = COALESCE(?, min_qty),
       max_qty = COALESCE(?, max_qty),
       dripfeed_enabled = COALESCE(?, dripfeed_enabled),
       refill_enabled = COALESCE(?, refill_enabled),
       cancel_enabled = COALESCE(?, cancel_enabled),
       speed_badge = COALESCE(?, speed_badge),
       is_featured = COALESCE(?, is_featured),
       sort_order = COALESCE(?, sort_order),
       is_active = COALESCE(?, is_active),
       sync_price = COALESCE(?, sync_price),
       markup_pct = COALESCE(?, markup_pct),
       margin_type = COALESCE(?, margin_type),
       fixed_margin = COALESCE(?, fixed_margin),
       custom_price_locked = COALESCE(?, custom_price_locked)
     WHERE id = ?`,
    [
      d.category_id ?? null,
      d.provider_id === undefined ? null : d.provider_id,
      d.provider_service_id === undefined ? null : d.provider_service_id,
      d.name ?? null,
      d.description ?? null,
      d.package_type ?? null,
      d.rate_per_1000 ?? null,
      d.provider_rate ?? null,
      d.min_qty ?? null,
      d.max_qty ?? null,
      d.dripfeed_enabled !== undefined ? (d.dripfeed_enabled ? 1 : 0) : null,
      d.refill_enabled !== undefined ? (d.refill_enabled ? 1 : 0) : null,
      d.cancel_enabled !== undefined ? (d.cancel_enabled ? 1 : 0) : null,
      d.speed_badge ?? null,
      d.is_featured !== undefined ? (d.is_featured ? 1 : 0) : null,
      d.sort_order ?? null,
      d.is_active !== undefined ? (d.is_active ? 1 : 0) : null,
      d.sync_price !== undefined ? (d.sync_price ? 1 : 0) : null,
      d.markup_pct ?? null,
      d.margin_type ?? null,
      d.fixed_margin ?? null,
      d.custom_price_locked !== undefined ? (d.custom_price_locked ? 1 : 0) : null,
      id,
    ]
  );

  const nextProviderId = d.provider_id !== undefined ? d.provider_id : existing.provider_id;
  const nextProviderSvcId =
    d.provider_service_id !== undefined ? d.provider_service_id : existing.provider_service_id;
  if (nextProviderId && nextProviderSvcId) {
    const now = nowSqlStr();
    await req.db.execute(
      `INSERT INTO provider_service_mappings (
         provider_id, provider_service_id, service_id, last_remote_rate, is_available, last_seen_at, updated_at
       ) VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (provider_id, provider_service_id) DO NOTHING`,
      [nextProviderId, nextProviderSvcId, id, d.provider_rate ?? existing.provider_rate ?? 0, now, now]
    );
    await req.db.execute(
      'UPDATE provider_service_mappings SET service_id = ?, updated_at = ? WHERE provider_id = ? AND provider_service_id = ?',
      [id, now, nextProviderId, nextProviderSvcId]
    );
  }

  res.json({ ok: true });
});

const singleRenameSchema = z.object({
  custom_service_name: z.string().trim().max(200).optional().default(''),
  restore_original: z.boolean().optional().default(false),
});

adminRouter.put('/services/:id/name', requirePermission('services'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid service ID.' });
    return;
  }
  const parsed = singleRenameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid service name payload.' });
    return;
  }
  const svc = await req.db.queryOne<{
    id: number;
    name: string;
    original_service_name: string;
    custom_service_name: string;
  }>('SELECT id, name, original_service_name, custom_service_name FROM services WHERE id = ?', [id]);
  if (!svc) {
    res.status(404).json({ error: 'Service not found.' });
    return;
  }

  const baseOriginal = (svc.original_service_name || svc.name).trim();
  const restore = parsed.data.restore_original;
  const trimmedCustom = parsed.data.custom_service_name.trim();

  if (!restore && trimmedCustom.length < 2) {
    res.status(400).json({ error: 'Custom service name must be at least 2 characters (or select Restore Original).' });
    return;
  }

  const nextCustom = restore || trimmedCustom === baseOriginal ? '' : trimmedCustom;
  const nextDisplay = nextCustom || baseOriginal;

  await req.db.transaction(async (tx) => {
    await tx.execute(
      `UPDATE services
       SET name = ?,
           original_service_name = ?,
           custom_service_name = ?
       WHERE id = ?`,
      [nextDisplay, baseOriginal, nextCustom, id]
    );
    await logActivity(
      tx,
      req.user!.id,
      'service_name_updated',
      restore
        ? `Restored service #${id} display name to "${baseOriginal}"`
        : `Renamed service #${id} from "${svc.name}" to "${nextDisplay}" (original: "${baseOriginal}")`,
      getClientIp(req)
    );
  });

  res.json({
    ok: true,
    id,
    name: nextDisplay,
    original_service_name: baseOriginal,
    custom_service_name: nextCustom,
  });
});

const bulkRenameSchema = z.object({
  service_ids: z.array(z.coerce.number().int().positive()).min(1).max(2000),
  mode: z.enum(['set_common', 'find_replace', 'prefix_suffix', 'restore_original']),
  common_name: z.string().max(200).optional().default(''),
  find_text: z.string().max(200).optional().default(''),
  replace_text: z.string().max(200).optional().default(''),
  case_sensitive: z.boolean().optional().default(false),
  prefix: z.string().max(100).optional().default(''),
  suffix: z.string().max(100).optional().default(''),
});

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

adminRouter.post('/services/bulk-rename', requirePermission('services'), async (req, res) => {
  const parsed = bulkRenameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk rename request.' });
    return;
  }

  const d = parsed.data;
  const uniqueIds = Array.from(new Set(d.service_ids));
  if (d.mode === 'set_common' && d.common_name.trim().length < 2) {
    res.status(400).json({ error: 'Common service name must be at least 2 characters.' });
    return;
  }
  if (d.mode === 'find_replace' && !d.find_text) {
    res.status(400).json({ error: 'Find text is required for find-and-replace.' });
    return;
  }
  if (d.mode === 'prefix_suffix' && !d.prefix && !d.suffix) {
    res.status(400).json({ error: 'Provide a prefix or suffix to add.' });
    return;
  }

  try {
    const result = await req.db.transaction(async (tx) => {
      const placeholders = uniqueIds.map(() => '?').join(', ');
      const rows = await tx.query<{
        id: number;
        name: string;
        original_service_name: string;
        custom_service_name: string;
      }>(
        `SELECT id, name, original_service_name, custom_service_name
         FROM services
         WHERE id IN (${placeholders})
         ORDER BY id ASC`,
        uniqueIds
      );

      if (rows.length === 0) {
        throw new Error('No matching services found for bulk rename.');
      }

      const changes: Array<{
        id: number;
        original_service_name: string;
        old_name: string;
        new_name: string;
      }> = [];

      const findRegex =
        d.mode === 'find_replace'
          ? new RegExp(escapeRegExp(d.find_text), d.case_sensitive ? 'g' : 'gi')
          : null;

      for (const row of rows) {
        const baseOriginal = (row.original_service_name || row.name).trim();
        let nextDisplay = row.name;

        if (d.mode === 'set_common') {
          nextDisplay = d.common_name.trim();
        } else if (d.mode === 'find_replace' && findRegex) {
          nextDisplay = row.name.replace(findRegex, d.replace_text).replace(/\s+/g, ' ').trim();
        } else if (d.mode === 'prefix_suffix') {
          nextDisplay = `${d.prefix}${row.name}${d.suffix}`.trim();
        } else if (d.mode === 'restore_original') {
          nextDisplay = baseOriginal;
        }

        if (nextDisplay.length < 2 || nextDisplay.length > 200) {
          throw new Error(
            `Resulting name for service #${row.id} ("${nextDisplay}") must be between 2 and 200 characters.`
          );
        }

        const nextCustom =
          d.mode === 'restore_original' || nextDisplay === baseOriginal ? '' : nextDisplay;

        await tx.execute(
          `UPDATE services
           SET name = ?,
               original_service_name = ?,
               custom_service_name = ?
           WHERE id = ?`,
          [nextDisplay, baseOriginal, nextCustom, row.id]
        );

        changes.push({
          id: Number(row.id),
          original_service_name: baseOriginal,
          old_name: row.name,
          new_name: nextDisplay,
        });
      }

      await logActivity(
        tx,
        req.user!.id,
        'services_bulk_renamed',
        `Bulk renamed ${changes.length} services (mode: ${d.mode})`,
        getClientIp(req)
      );

      return { updated_count: changes.length, changes };
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk rename failed.' });
  }
});

adminRouter.delete('/services/:id', requirePermission('services'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid service ID.' });
    return;
  }
  const used = await req.db.queryOne('SELECT id FROM orders WHERE service_id = ? LIMIT 1', [id]);
  if (used) {
    await req.db.execute('UPDATE services SET is_active = 0 WHERE id = ?', [id]);
    res.json({ ok: true, archived: true });
    return;
  }
  await req.db.execute('DELETE FROM services WHERE id = ?', [id]);
  res.json({ ok: true, archived: false });
});

// 4. External Providers
const ALLOWED_API_VERSIONS = new Set<ProviderApiVersion>(['auto', 'v2_form', 'v2_json', 'v1_legacy']);

function parseApiVersion(raw: unknown, fallback: ProviderApiVersion = 'auto'): ProviderApiVersion {
  const s = String(raw || '').trim() as ProviderApiVersion;
  return ALLOWED_API_VERSIONS.has(s) ? s : fallback;
}

adminRouter.get('/providers', requirePermission('providers'), async (req, res) => {
  const rows = await req.db.query<{
    id: number;
    name: string;
    api_url: string;
    api_version: string;
    detected_format: string;
    balance: number;
    currency: string;
    status: string;
    last_sync_at: string | null;
    created_at: string;
    auto_sync_enabled: number;
    sync_interval_minutes: number;
    auto_disable_missing: number;
    auto_import_new: number;
    default_markup_pct: number;
    last_service_sync_at: string | null;
    last_order_sync_at: string | null;
    last_sync_error: string;
    last_sync_error_at: string | null;
    last_fetched_count: number;
    unavailable_service_count: number;
    service_count: number | string;
    active_service_count: number | string;
    unavailable_mapped_count: number | string;
  }>(
    `SELECT p.id, p.name, p.api_url, p.api_version, p.detected_format, p.balance, p.currency, p.status,
            p.last_sync_at, p.created_at, p.auto_sync_enabled, p.sync_interval_minutes,
            p.auto_disable_missing, p.auto_import_new, p.default_markup_pct,
            p.last_service_sync_at, p.last_order_sync_at, p.last_sync_error, p.last_sync_error_at,
            p.last_fetched_count, p.unavailable_service_count,
            (SELECT COUNT(*) FROM services s WHERE s.provider_id = p.id) as service_count,
            (SELECT COUNT(*) FROM services s WHERE s.provider_id = p.id AND s.is_active = 1) as active_service_count,
            (SELECT COUNT(*) FROM provider_service_mappings m WHERE m.provider_id = p.id AND m.is_available = 0) as unavailable_mapped_count
     FROM providers p
     ORDER BY p.id DESC`
  );
  const providers = rows.map((p) => {
    const importedCount = Number(p.service_count || 0);
    const unavailableCount = Math.max(
      Number(p.unavailable_service_count || 0),
      Number(p.unavailable_mapped_count || 0)
    );
    const fetchedCount = Number(p.last_fetched_count || importedCount || 0);
    const hasError = Boolean(p.last_sync_error && p.last_sync_error.trim());
    const connectionStatus =
      p.status !== 'active'
        ? 'inactive'
        : hasError
          ? 'error'
          : p.last_service_sync_at || p.last_sync_at
            ? 'connected'
            : 'untested';
    return {
      ...p,
      fetched_count: fetchedCount,
      imported_count: importedCount,
      unavailable_count: unavailableCount,
      connection_status: connectionStatus,
    };
  });
  res.json({ providers });
});

adminRouter.post('/providers/sync-all', requirePermission('providers'), async (req, res) => {
  const summary = await runDueProviderAutoSyncs(req.db, { forceAll: true });
  await logActivity(
    req.db,
    req.user!.id,
    'providers_sync_all',
    `Synced ${summary.synced_providers}/${summary.checked_providers} providers (updated ${summary.services_updated}, imported ${summary.services_imported}, disabled ${summary.services_disabled})`,
    getClientIp(req)
  );
  res.json(summary);
});

adminRouter.post('/providers', requirePermission('providers'), async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 120);
  const apiUrl = String(req.body?.api_url || '').trim().slice(0, 500);
  const apiKey = String(req.body?.api_key || '').trim().slice(0, 500);
  const apiVersion = parseApiVersion(req.body?.api_version, 'auto');
  const autoSyncEnabled = req.body?.auto_sync_enabled !== undefined ? Boolean(req.body.auto_sync_enabled) : true;
  const syncIntervalMinutes = Math.min(1440, Math.max(1, Math.floor(Number(req.body?.sync_interval_minutes || 15))));
  const autoDisableMissing = req.body?.auto_disable_missing !== undefined ? Boolean(req.body.auto_disable_missing) : true;
  const autoImportNew = req.body?.auto_import_new !== undefined ? Boolean(req.body.auto_import_new) : false;
  const defaultMarkupPct = Math.min(5000, Math.max(0, Number(req.body?.default_markup_pct ?? 25)));

  if (!name || !apiUrl || !apiKey) {
    res.status(400).json({ error: 'Provider name, API URL, and API key are required.' });
    return;
  }
  try {
    await assertResolvedSafeProviderUrl(apiUrl);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid provider URL.' });
    return;
  }

  let balance = 0;
  let currency = 'USD';
  let detectedFormat = apiVersion === 'auto' ? '' : apiVersion;
  let lastSyncAt: string | null = null;
  let connectionNote = '';
  try {
    const detected = await detectProviderAdapter(apiUrl, apiKey, apiVersion);
    detectedFormat = detected.adapter;
    if (detected.balanceData.balance !== undefined && Number.isFinite(Number(detected.balanceData.balance))) {
      balance = Number(detected.balanceData.balance);
      currency = String(detected.balanceData.currency || 'USD').slice(0, 12);
      lastSyncAt = nowSqlStr();
    } else if (detected.balanceData.error) {
      connectionNote = String(detected.balanceData.error);
    }
  } catch (err) {
    connectionNote = err instanceof Error ? err.message : 'Initial balance check failed.';
  }

  const ins = await req.db.execute(
    `INSERT INTO providers (
      name, api_url, api_key_enc, api_version, detected_format, balance, currency, status, last_sync_at,
      auto_sync_enabled, sync_interval_minutes, auto_disable_missing, auto_import_new, default_markup_pct
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
    [
      name,
      apiUrl,
      encryptSecret(apiKey),
      apiVersion,
      detectedFormat,
      balance,
      currency,
      lastSyncAt,
      autoSyncEnabled ? 1 : 0,
      syncIntervalMinutes,
      autoDisableMissing ? 1 : 0,
      autoImportNew ? 1 : 0,
      defaultMarkupPct,
    ]
  );
  const providerId = ins.lastInsertRowid;

  let importedInitial = 0;
  if (autoImportNew) {
    try {
      const syncRes = await syncSingleProvider(req.db, providerId, { importNew: true, syncOrders: false });
      importedInitial = syncRes.imported;
    } catch (err) {
      if (!connectionNote) {
        connectionNote = err instanceof Error ? err.message : 'Initial service import failed.';
      }
    }
  }

  await logActivity(req.db, req.user!.id, 'provider_created', `Provider #${providerId}: ${name}`, getClientIp(req));
  res.status(201).json({
    id: providerId,
    balance,
    currency,
    api_version: apiVersion,
    detected_format: detectedFormat,
    imported_services: importedInitial,
    warning: connectionNote || undefined,
  });
});

adminRouter.put('/providers/:id', requirePermission('providers'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const existing = await req.db.queryOne<{
    id: number;
    name: string;
    api_url: string;
    api_version: ProviderApiVersion;
    detected_format: string;
    status: string;
    auto_sync_enabled: number;
    sync_interval_minutes: number;
    auto_disable_missing: number;
    auto_import_new: number;
    default_markup_pct: number;
  }>(
    'SELECT id, name, api_url, api_version, detected_format, status, auto_sync_enabled, sync_interval_minutes, auto_disable_missing, auto_import_new, default_markup_pct FROM providers WHERE id = ?',
    [id]
  );
  if (!existing) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }

  const name = (req.body?.name !== undefined ? String(req.body.name).trim() : existing.name).slice(0, 120);
  const apiUrl = (req.body?.api_url !== undefined ? String(req.body.api_url).trim() : existing.api_url).slice(0, 500);
  const apiKey = req.body?.api_key !== undefined ? String(req.body.api_key).trim().slice(0, 500) : '';
  const apiVersion =
    req.body?.api_version !== undefined
      ? parseApiVersion(req.body.api_version, existing.api_version || 'auto')
      : existing.api_version || 'auto';
  const nextDetectedFormat =
    apiVersion !== existing.api_version || apiUrl !== existing.api_url || Boolean(apiKey)
      ? apiVersion === 'auto'
        ? ''
        : apiVersion
      : existing.detected_format || '';

  const status =
    req.body?.status === 'active' || req.body?.status === 'inactive'
      ? req.body.status
      : existing.status;

  const autoSyncEnabled =
    req.body?.auto_sync_enabled !== undefined
      ? Boolean(req.body.auto_sync_enabled)
      : Boolean(existing.auto_sync_enabled);
  const syncIntervalMinutes =
    req.body?.sync_interval_minutes !== undefined
      ? Math.min(1440, Math.max(1, Math.floor(Number(req.body.sync_interval_minutes))))
      : Number(existing.sync_interval_minutes || 15);
  const autoDisableMissing =
    req.body?.auto_disable_missing !== undefined
      ? Boolean(req.body.auto_disable_missing)
      : Boolean(existing.auto_disable_missing);
  const autoImportNew =
    req.body?.auto_import_new !== undefined
      ? Boolean(req.body.auto_import_new)
      : Boolean(existing.auto_import_new);
  const defaultMarkupPct =
    req.body?.default_markup_pct !== undefined
      ? Math.min(5000, Math.max(0, Number(req.body.default_markup_pct)))
      : Number(existing.default_markup_pct ?? 25);

  if (!name || !apiUrl) {
    res.status(400).json({ error: 'Provider name and API URL are required.' });
    return;
  }
  try {
    await assertResolvedSafeProviderUrl(apiUrl);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid provider URL.' });
    return;
  }

  if (apiKey) {
    await req.db.execute(
      `UPDATE providers SET
         name = ?, api_url = ?, api_key_enc = ?, api_version = ?, detected_format = ?, status = ?,
         auto_sync_enabled = ?, sync_interval_minutes = ?, auto_disable_missing = ?,
         auto_import_new = ?, default_markup_pct = ?, last_sync_error = ''
       WHERE id = ?`,
      [
        name,
        apiUrl,
        encryptSecret(apiKey),
        apiVersion,
        nextDetectedFormat,
        status,
        autoSyncEnabled ? 1 : 0,
        syncIntervalMinutes,
        autoDisableMissing ? 1 : 0,
        autoImportNew ? 1 : 0,
        defaultMarkupPct,
        id,
      ]
    );
  } else {
    await req.db.execute(
      `UPDATE providers SET
         name = ?, api_url = ?, api_version = ?, detected_format = ?, status = ?,
         auto_sync_enabled = ?, sync_interval_minutes = ?, auto_disable_missing = ?,
         auto_import_new = ?, default_markup_pct = ?
       WHERE id = ?`,
      [
        name,
        apiUrl,
        apiVersion,
        nextDetectedFormat,
        status,
        autoSyncEnabled ? 1 : 0,
        syncIntervalMinutes,
        autoDisableMissing ? 1 : 0,
        autoImportNew ? 1 : 0,
        defaultMarkupPct,
        id,
      ]
    );
  }
  await logActivity(req.db, req.user!.id, 'provider_updated', `Updated provider #${id} (${name})`, getClientIp(req));
  res.json({ ok: true });
});

adminRouter.delete('/providers/:id', requirePermission('providers'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  await req.db.execute('DELETE FROM providers WHERE id = ?', [id]);
  res.json({ ok: true });
});

adminRouter.post('/providers/:id/test', requirePermission('providers'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const p = await req.db.queryOne<{
    id: number;
    api_url: string;
    api_key_enc: string;
    api_version: ProviderApiVersion;
  }>('SELECT id, api_url, api_key_enc, api_version FROM providers WHERE id = ?', [id]);
  if (!p) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }
  const apiKey = decryptSecret(p.api_key_enc);
  if (!apiKey) {
    res.status(400).json({ error: 'Provider API key could not be decrypted. Edit this provider and re-enter the API key.' });
    return;
  }
  try {
    const detected = await detectProviderAdapter(p.api_url, apiKey, p.api_version || 'auto');
    const data = detected.balanceData;
    if (data.error) {
      const errStr = String(data.error);
      await req.db.execute(
        'UPDATE providers SET last_sync_error = ?, last_sync_error_at = ? WHERE id = ?',
        [errStr.slice(0, 400), nowSqlStr(), p.id]
      );
      res.status(502).json({ error: errStr });
      return;
    }
    const nextBalance =
      data.balance !== undefined && Number.isFinite(Number(data.balance))
        ? Number(data.balance)
        : undefined;
    const nextCurrency = String(data.currency || 'USD').slice(0, 12);
    const now = nowSqlStr();
    if (nextBalance !== undefined) {
      await req.db.execute(
        "UPDATE providers SET balance = ?, currency = ?, detected_format = ?, last_sync_at = ?, last_sync_error = '', last_sync_error_at = NULL WHERE id = ?",
        [nextBalance, nextCurrency, detected.adapter, now, p.id]
      );
    } else {
      await req.db.execute(
        "UPDATE providers SET detected_format = ?, last_sync_at = ?, last_sync_error = '', last_sync_error_at = NULL WHERE id = ?",
        [detected.adapter, now, p.id]
      );
    }
    res.json({
      ok: true,
      ...data,
      detected_format: detected.adapter,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Provider connection failed.';
    await req.db.execute('UPDATE providers SET last_sync_error = ?, last_sync_error_at = ? WHERE id = ?', [
      msg.slice(0, 400),
      nowSqlStr(),
      p.id,
    ]);
    res.status(502).json({ error: msg });
  }
});

adminRouter.get('/providers/:id/mappings', requirePermission('providers'), async (req, res) => {
  const providerId = parsePositiveIntId(req.params.id);
  if (!providerId) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const mappings = await req.db.query(
    `SELECT m.*, s.name as service_name, s.rate_per_1000, s.provider_rate, s.margin_type,
            s.markup_pct, s.fixed_margin, s.custom_price_locked, s.sync_price, s.is_active
     FROM provider_service_mappings m
     JOIN services s ON s.id = m.service_id
     WHERE m.provider_id = ?
     ORDER BY m.id DESC`,
    [providerId]
  );
  res.json({ mappings });
});

adminRouter.get('/providers/:id/remote-services', requirePermission('providers'), async (req, res) => {
  const providerId = parsePositiveIntId(req.params.id);
  if (!providerId) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const p = await req.db.queryOne<{
    id: number;
    api_url: string;
    api_key_enc: string;
    api_version: ProviderApiVersion;
    detected_format: string;
  }>('SELECT id, api_url, api_key_enc, api_version, detected_format FROM providers WHERE id = ?', [providerId]);
  if (!p) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }
  const apiKey = decryptSecret(p.api_key_enc);
  if (!apiKey) {
    res.status(400).json({ error: 'Provider API key could not be decrypted. Edit this provider and re-enter the API key.' });
    return;
  }
  try {
    const effectiveVersion = (p.detected_format || p.api_version || 'auto') as ProviderApiVersion;
    const services = await fetchProviderServices(p.api_url, apiKey, effectiveVersion);
    const existingRows = await req.db.query<{ provider_service_id: string }>(
      'SELECT provider_service_id FROM services WHERE provider_id = ? AND provider_service_id IS NOT NULL',
      [providerId]
    );
    const importedIds = existingRows.map((r) => String(r.provider_service_id));
    res.json({ services, imported_ids: importedIds });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch remote services.' });
  }
});

const importServicesSchema = z.object({
  margin_type: z.enum(['percentage', 'fixed']).optional().default('percentage'),
  markup_pct: z.coerce.number().min(0).max(5000).optional().default(25),
  fixed_margin: z.coerce.number().min(0).max(100000).optional().default(0),
  custom_price_locked: z.boolean().optional().default(false),
  target_category_id: z.union([z.literal('auto'), z.coerce.number().int().positive()]).optional().default('auto'),
  sync_price: z.boolean().optional().default(true),
  update_existing: z.boolean().optional().default(false),
  import_all: z.boolean().optional().default(false),
  services: z
    .array(
      z.object({
        service: z.union([z.string(), z.number()]),
        name: z.string().min(1).max(200),
        category: z.string().max(120).optional().default('Uncategorized'),
        type: z.string().optional().default('default'),
        rate: z.coerce.number().min(0),
        min: z.coerce.number().int().min(1).default(10),
        max: z.coerce.number().int().min(1).default(10000),
        dripfeed: z.boolean().optional().default(false),
        refill: z.boolean().optional().default(false),
        cancel: z.boolean().optional().default(false),
        description: z.string().max(2000).optional().default(''),
      })
    )
    .max(5000)
    .optional()
    .default([]),
});

adminRouter.post('/providers/:id/import-services', requirePermission('providers'), async (req, res) => {
  const providerId = parsePositiveIntId(req.params.id);
  if (!providerId) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const p = await req.db.queryOne<{
    id: number;
    name: string;
    api_url: string;
    api_key_enc: string;
    api_version: ProviderApiVersion;
    detected_format: string;
  }>('SELECT id, name, api_url, api_key_enc, api_version, detected_format FROM providers WHERE id = ?', [providerId]);
  if (!p) {
    res.status(404).json({ error: 'Provider not found.' });
    return;
  }

  const parsed = importServicesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid import payload.' });
    return;
  }

  const {
    margin_type,
    markup_pct,
    fixed_margin,
    custom_price_locked,
    target_category_id,
    sync_price,
    update_existing,
    import_all,
  } = parsed.data;

  let servicesToImport = parsed.data.services;
  if (import_all && servicesToImport.length === 0) {
    const apiKey = decryptSecret(p.api_key_enc);
    if (!apiKey) {
      res.status(400).json({ error: 'Provider API key could not be decrypted.' });
      return;
    }
    try {
      const effectiveVersion = (p.detected_format || p.api_version || 'auto') as ProviderApiVersion;
      servicesToImport = await fetchProviderServices(p.api_url, apiKey, effectiveVersion);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to fetch remote services.' });
      return;
    }
  }

  if (servicesToImport.length === 0) {
    res.status(400).json({ error: 'Select at least one service to import.' });
    return;
  }

  const now = nowSqlStr();
  const result = await req.db.transaction(async (tx) => {
    const existingCats = await tx.query<{ id: number; name: string }>('SELECT id, name FROM categories');
    const catByLowerName = new Map<string, number>();
    for (const c of existingCats) {
      catByLowerName.set(c.name.trim().toLowerCase(), Number(c.id));
    }

    const existingSvcs = await tx.query<{
      id: number;
      provider_service_id: string;
      custom_service_name: string;
      custom_price_locked: number;
      rate_per_1000: number;
    }>(
      'SELECT id, provider_service_id, custom_service_name, custom_price_locked, rate_per_1000 FROM services WHERE provider_id = ? AND provider_service_id IS NOT NULL',
      [providerId]
    );
    const svcByRemoteId = new Map<
      string,
      { id: number; custom_service_name: string; custom_price_locked: boolean; rate_per_1000: number }
    >();
    for (const s of existingSvcs) {
      svcByRemoteId.set(String(s.provider_service_id), {
        id: Number(s.id),
        custom_service_name: String(s.custom_service_name || ''),
        custom_price_locked: Number(s.custom_price_locked) === 1,
        rate_per_1000: Number(s.rate_per_1000),
      });
    }

    let imported = 0;
    let updated = 0;
    let skipped = 0;
    let categoriesCreated = 0;

    for (const item of servicesToImport) {
      const remoteId = String(item.service).trim();
      if (!remoteId) continue;

      let categoryId: number;
      if (target_category_id === 'auto') {
        const catName = (item.category || 'Uncategorized').trim().slice(0, 120) || 'Uncategorized';
        const key = catName.toLowerCase();
        const foundId = catByLowerName.get(key);
        if (foundId) {
          categoryId = foundId;
        } else {
          const insCat = await tx.execute(
            'INSERT INTO categories (name, icon, sort_order, is_active, is_secret) VALUES (?, ?, ?, 1, 0)',
            [catName, 'sparkles', catByLowerName.size + 1]
          );
          categoryId = insCat.lastInsertRowid;
          catByLowerName.set(key, categoryId);
          categoriesCreated++;
        }
      } else {
        categoryId = target_category_id;
      }

      const providerRate = Number(Number(item.rate).toFixed(4));
      const retailRate = computeRetailRate({
        providerRate,
        marginType: margin_type,
        markupPct: markup_pct,
        fixedMargin: fixed_margin,
      });
      const minQty = Math.max(1, Math.floor(item.min));
      const maxQty = Math.max(minQty, Math.floor(item.max));
      const pkgType = normalizeProviderPackageType(item.type);
      const originalName = item.name.trim();

      const existingSvc = svcByRemoteId.get(remoteId);
      if (existingSvc) {
        if (!update_existing) {
          skipped++;
          continue;
        }
        const effectiveRate = existingSvc.custom_price_locked
          ? existingSvc.rate_per_1000
          : retailRate;
        const displayName = existingSvc.custom_service_name.trim()
          ? existingSvc.custom_service_name.trim()
          : originalName;
        await tx.execute(
          `UPDATE services SET
             category_id = ?, name = ?, original_service_name = ?, description = ?, package_type = ?,
             rate_per_1000 = ?, provider_rate = ?, min_qty = ?, max_qty = ?,
             dripfeed_enabled = ?, refill_enabled = ?, cancel_enabled = ?,
             sync_price = ?, markup_pct = ?, margin_type = ?, fixed_margin = ?, is_active = 1
           WHERE id = ?`,
          [
            categoryId,
            displayName,
            originalName,
            item.description || '',
            pkgType,
            effectiveRate,
            providerRate,
            minQty,
            maxQty,
            item.dripfeed ? 1 : 0,
            item.refill ? 1 : 0,
            item.cancel ? 1 : 0,
            sync_price ? 1 : 0,
            markup_pct,
            margin_type,
            fixed_margin,
            existingSvc.id,
          ]
        );
        await tx.execute(
          `INSERT INTO provider_service_mappings (
             provider_id, provider_service_id, service_id, last_remote_rate, is_available, last_seen_at, updated_at
           ) VALUES (?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT (provider_id, provider_service_id) DO NOTHING`,
          [providerId, remoteId, existingSvc.id, providerRate, now, now]
        );
        await tx.execute(
          `UPDATE provider_service_mappings
           SET service_id = ?, last_remote_rate = ?, is_available = 1, last_seen_at = ?, updated_at = ?
           WHERE provider_id = ? AND provider_service_id = ?`,
          [existingSvc.id, providerRate, now, now, providerId, remoteId]
        );
        updated++;
      } else {
        const insSvc = await tx.execute(
          `INSERT INTO services (
            category_id, provider_id, provider_service_id, name, original_service_name, custom_service_name,
            description, package_type, rate_per_1000, provider_rate, min_qty, max_qty,
            dripfeed_enabled, refill_enabled, cancel_enabled, speed_badge, is_featured,
            sort_order, is_active, sync_price, markup_pct, margin_type, fixed_margin, custom_price_locked
          ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Fast', 0, 0, 1, ?, ?, ?, ?, ?)`,
          [
            categoryId,
            providerId,
            remoteId,
            originalName,
            originalName,
            item.description || '',
            pkgType,
            retailRate,
            providerRate,
            minQty,
            maxQty,
            item.dripfeed ? 1 : 0,
            item.refill ? 1 : 0,
            item.cancel ? 1 : 0,
            sync_price ? 1 : 0,
            markup_pct,
            margin_type,
            fixed_margin,
            custom_price_locked ? 1 : 0,
          ]
        );
        const newId = insSvc.lastInsertRowid;
        await tx.execute(
          `INSERT INTO provider_service_mappings (
             provider_id, provider_service_id, service_id, last_remote_rate, is_available, last_seen_at, updated_at
           ) VALUES (?, ?, ?, ?, 1, ?, ?)
           ON CONFLICT (provider_id, provider_service_id) DO NOTHING`,
          [providerId, remoteId, newId, providerRate, now, now]
        );
        svcByRemoteId.set(remoteId, {
          id: newId,
          custom_service_name: '',
          custom_price_locked,
          rate_per_1000: retailRate,
        });
        imported++;
      }
    }

    await tx.execute(
      `UPDATE providers
       SET last_sync_at = ?,
           last_service_sync_at = ?,
           last_fetched_count = ?,
           last_sync_error = '',
           last_sync_error_at = NULL
       WHERE id = ?`,
      [now, now, servicesToImport.length, providerId]
    );
    await logActivity(
      tx,
      req.user!.id,
      'provider_services_imported',
      `Provider #${providerId} (${p.name}): imported ${imported}, updated ${updated}, skipped ${skipped}`,
      getClientIp(req)
    );

    return { imported, updated, skipped, categories_created: categoriesCreated };
  });

  res.status(201).json(result);
});

adminRouter.post('/providers/:id/sync-services', requirePermission('providers'), async (req, res) => {
  const providerId = parsePositiveIntId(req.params.id);
  if (!providerId) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const overrideMarkup =
    req.body?.markup_pct !== undefined && req.body?.markup_pct !== ''
      ? Math.max(0, Number(req.body.markup_pct))
      : null;
  const importNew =
    req.body?.import_new !== undefined ? Boolean(req.body.import_new) : undefined;

  try {
    const result = await syncSingleProvider(req.db, providerId, {
      overrideMarkup,
      importNew,
      syncOrders: true,
    });
    await logActivity(
      req.db,
      req.user!.id,
      'provider_services_synced',
      `Synced provider #${providerId} (${result.providerName}): updated ${result.updated}, imported ${result.imported}, disabled ${result.disabled}`,
      getClientIp(req)
    );
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Service sync failed.';
    res.status(msg === 'Provider not found.' ? 404 : 502).json({ error: msg });
  }
});

adminRouter.post('/providers/:id/sync-orders', requirePermission('providers'), async (req, res) => {
  const providerId = parsePositiveIntId(req.params.id);
  if (!providerId) {
    res.status(400).json({ error: 'Invalid provider ID.' });
    return;
  }
  const summary = await syncProviderOrders(req.db, { providerId });
  await req.db.execute('UPDATE providers SET last_sync_at = ? WHERE id = ?', [nowSqlStr(), providerId]);
  res.json(summary);
});

adminRouter.get('/diagnostics/catalog', requirePermission('providers'), async (req, res) => {
  const runLiveProbe = req.query.live !== '0';
  const runDeepRemoteCount = req.query.deep === '1';

  const catalogStarted = Date.now();
  const [catStats, svcStats, visibleRow, hiddenRow, defaultCurrencyRow, missingMappingsRow, providerRows] =
    await Promise.all([
      req.db.queryOne<{
        total_categories: number | string;
        active_categories: number | string;
        secret_categories: number | string;
      }>(
        `SELECT
           COUNT(*) as total_categories,
           COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) as active_categories,
           COALESCE(SUM(CASE WHEN is_secret = 1 THEN 1 ELSE 0 END), 0) as secret_categories
         FROM categories`
      ),
      req.db.queryOne<{
        total_services: number | string;
        active_services: number | string;
        inactive_services: number | string;
        custom_named_services: number | string;
      }>(
        `SELECT
           COUNT(*) as total_services,
           COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) as active_services,
           COALESCE(SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END), 0) as inactive_services,
           COALESCE(SUM(CASE WHEN COALESCE(custom_service_name, '') != '' THEN 1 ELSE 0 END), 0) as custom_named_services
         FROM services`
      ),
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
           AND (s.provider_id IS NULL OR (p.id IS NOT NULL AND p.status = 'active' AND COALESCE(psm.is_available, 1) = 1))`
      ),
      req.db.queryOne<{
        hidden_total: number | string;
        service_inactive: number | string;
        category_inactive: number | string;
        category_secret: number | string;
        provider_missing: number | string;
        provider_inactive: number | string;
        mapping_unavailable: number | string;
      }>(
        `SELECT
           COUNT(*) as hidden_total,
           COALESCE(SUM(CASE WHEN s.is_active = 0 THEN 1 ELSE 0 END), 0) as service_inactive,
           COALESCE(SUM(CASE WHEN c.is_active = 0 THEN 1 ELSE 0 END), 0) as category_inactive,
           COALESCE(SUM(CASE WHEN c.is_secret = 1 THEN 1 ELSE 0 END), 0) as category_secret,
           COALESCE(SUM(CASE WHEN s.provider_id IS NOT NULL AND p.id IS NULL THEN 1 ELSE 0 END), 0) as provider_missing,
           COALESCE(SUM(CASE WHEN p.status IS NOT NULL AND p.status != 'active' THEN 1 ELSE 0 END), 0) as provider_inactive,
           COALESCE(SUM(CASE WHEN COALESCE(psm.is_available, 1) = 0 THEN 1 ELSE 0 END), 0) as mapping_unavailable
         FROM services s
         JOIN categories c ON c.id = s.category_id
         LEFT JOIN providers p ON p.id = s.provider_id
         LEFT JOIN provider_service_mappings psm
           ON psm.provider_id = s.provider_id AND psm.provider_service_id = s.provider_service_id
         WHERE NOT (
           s.is_active = 1
           AND c.is_active = 1
           AND c.is_secret = 0
           AND (s.provider_id IS NULL OR (p.id IS NOT NULL AND p.status = 'active' AND COALESCE(psm.is_available, 1) = 1))
         )`
      ),
      req.db.queryOne<{ code: string }>(
        'SELECT code FROM currencies WHERE is_default = 1 AND is_active = 1 LIMIT 1'
      ),
      req.db.queryOne<{ c: number | string }>(
        `SELECT COUNT(*) as c
         FROM services s
         LEFT JOIN provider_service_mappings psm
           ON psm.provider_id = s.provider_id AND psm.provider_service_id = s.provider_service_id
         WHERE s.provider_id IS NOT NULL
           AND COALESCE(s.provider_service_id, '') != ''
           AND psm.id IS NULL`
      ),
      req.db.query<{
        id: number;
        name: string;
        api_url: string;
        api_key_enc: string;
        api_version: ProviderApiVersion;
        detected_format: string;
        balance: number;
        currency: string;
        status: string;
        auto_sync_enabled: number;
        sync_interval_minutes: number;
        last_service_sync_at: string | null;
        last_sync_at: string | null;
        last_fetched_count: number;
        unavailable_service_count: number;
        last_sync_error: string;
        last_sync_error_at: string | null;
        imported_count: number | string;
        active_imported_count: number | string;
        missing_mappings_count: number | string;
      }>(
        `SELECT p.id, p.name, p.api_url, p.api_key_enc, p.api_version, p.detected_format,
                p.balance, p.currency, p.status, p.auto_sync_enabled, p.sync_interval_minutes,
                p.last_service_sync_at, p.last_sync_at, p.last_fetched_count,
                p.unavailable_service_count, p.last_sync_error, p.last_sync_error_at,
                (SELECT COUNT(*) FROM services s WHERE s.provider_id = p.id) as imported_count,
                (SELECT COUNT(*) FROM services s WHERE s.provider_id = p.id AND s.is_active = 1) as active_imported_count,
                (SELECT COUNT(*) FROM services s
                 LEFT JOIN provider_service_mappings psm
                   ON psm.provider_id = s.provider_id AND psm.provider_service_id = s.provider_service_id
                 WHERE s.provider_id = p.id AND COALESCE(s.provider_service_id, '') != '' AND psm.id IS NULL) as missing_mappings_count
         FROM providers p
         ORDER BY p.id ASC`
      ),
    ]);

  const catalogQueryMs = Date.now() - catalogStarted;
  const panelCurrency = String(defaultCurrencyRow?.code || 'USD').toUpperCase();

  const providerDiagnostics = await Promise.all(
    providerRows.map(async (p) => {
      const providerCurrency = String(p.currency || 'USD').toUpperCase();
      const currencyMismatch = Boolean(providerCurrency && providerCurrency !== panelCurrency);
      const baseDiag = {
        id: Number(p.id),
        name: p.name,
        api_url: p.api_url,
        status: p.status,
        api_version: p.api_version || 'auto',
        detected_format: p.detected_format || '',
        balance: Number(p.balance || 0),
        currency: providerCurrency,
        panel_currency: panelCurrency,
        currency_mismatch: currencyMismatch,
        auto_sync_enabled: Number(p.auto_sync_enabled) === 1,
        sync_interval_minutes: Number(p.sync_interval_minutes || 15),
        last_service_sync_at: p.last_service_sync_at || p.last_sync_at || null,
        last_fetched_count: Number(p.last_fetched_count || 0),
        imported_count: Number(p.imported_count || 0),
        active_imported_count: Number(p.active_imported_count || 0),
        unavailable_count: Number(p.unavailable_service_count || 0),
        missing_mappings_count: Number(p.missing_mappings_count || 0),
        last_sync_error: p.last_sync_error || '',
        last_sync_error_at: p.last_sync_error_at || null,
        live_probe: null as null | {
          checked: boolean;
          reachable: boolean;
          latency_ms: number;
          adapter: string;
          balance: number | null;
          currency: string | null;
          remote_services_count: number | null;
          unimported_count: number | null;
          error: string;
        },
      };

      if (!runLiveProbe) {
        return baseDiag;
      }

      if (p.status !== 'active') {
        baseDiag.live_probe = {
          checked: false,
          reachable: false,
          latency_ms: 0,
          adapter: p.detected_format || p.api_version || 'auto',
          balance: null,
          currency: null,
          remote_services_count: null,
          unimported_count: null,
          error: 'Provider is currently set to inactive.',
        };
        return baseDiag;
      }

      const apiKey = decryptSecret(p.api_key_enc);
      if (!apiKey) {
        baseDiag.live_probe = {
          checked: true,
          reachable: false,
          latency_ms: 0,
          adapter: p.detected_format || p.api_version || 'auto',
          balance: null,
          currency: null,
          remote_services_count: null,
          unimported_count: null,
          error: 'API key could not be decrypted. Edit provider and re-save API key.',
        };
        return baseDiag;
      }

      const probeStart = Date.now();
      try {
        const detected = await detectProviderAdapter(p.api_url, apiKey, p.api_version || 'auto');
        let remoteServicesCount: number | null = null;
        let unimportedCount: number | null = null;

        if (runDeepRemoteCount) {
          try {
            const remoteList = await fetchProviderServices(p.api_url, apiKey, detected.adapter);
            remoteServicesCount = remoteList.length;
            const localRemoteIds = await req.db.query<{ provider_service_id: string }>(
              'SELECT provider_service_id FROM services WHERE provider_id = ? AND provider_service_id IS NOT NULL',
              [p.id]
            );
            const localSet = new Set(localRemoteIds.map((r) => String(r.provider_service_id)));
            unimportedCount = remoteList.filter((r) => !localSet.has(r.service)).length;
          } catch {
            // Keep balance handshake success even if deep services list probe fails
          }
        }

        const balVal =
          detected.balanceData.balance !== undefined && Number.isFinite(Number(detected.balanceData.balance))
            ? Number(detected.balanceData.balance)
            : null;
        const balCur = detected.balanceData.currency ? String(detected.balanceData.currency).toUpperCase() : providerCurrency;

        baseDiag.live_probe = {
          checked: true,
          reachable: !detected.balanceData.error,
          latency_ms: Date.now() - probeStart,
          adapter: detected.adapter,
          balance: balVal,
          currency: balCur,
          remote_services_count: remoteServicesCount,
          unimported_count: unimportedCount,
          error: detected.balanceData.error ? String(detected.balanceData.error) : '',
        };
      } catch (err) {
        baseDiag.live_probe = {
          checked: true,
          reachable: false,
          latency_ms: Date.now() - probeStart,
          adapter: p.detected_format || p.api_version || 'auto',
          balance: null,
          currency: null,
          remote_services_count: null,
          unimported_count: null,
          error: err instanceof Error ? err.message : 'Live API probe failed.',
        };
      }
      return baseDiag;
    })
  );

  const undetectedFormatCount = providerDiagnostics.filter(
    (p) => p.status === 'active' && p.api_version === 'auto' && !p.detected_format
  ).length;
  const currencyMismatchCount = providerDiagnostics.filter((p) => p.currency_mismatch).length;

  res.json({
    checked_at: nowSqlStr(),
    db_dialect: req.db.dialect,
    catalog_query_ms: catalogQueryMs,
    panel_currency: panelCurrency,
    summary: {
      total_categories: Number(catStats?.total_categories || 0),
      active_categories: Number(catStats?.active_categories || 0),
      secret_categories: Number(catStats?.secret_categories || 0),
      total_services: Number(svcStats?.total_services || 0),
      active_services: Number(svcStats?.active_services || 0),
      inactive_services: Number(svcStats?.inactive_services || 0),
      custom_named_services: Number(svcStats?.custom_named_services || 0),
      visible_in_new_order: Number(visibleRow?.c || 0),
      hidden_total: Number(hiddenRow?.hidden_total || 0),
      hidden_breakdown: {
        service_inactive: Number(hiddenRow?.service_inactive || 0),
        category_inactive: Number(hiddenRow?.category_inactive || 0),
        category_secret: Number(hiddenRow?.category_secret || 0),
        provider_missing: Number(hiddenRow?.provider_missing || 0),
        provider_inactive: Number(hiddenRow?.provider_inactive || 0),
        mapping_unavailable: Number(hiddenRow?.mapping_unavailable || 0),
      },
      repairable: {
        missing_mappings_count: Number(missingMappingsRow?.c || 0),
        undetected_format_count: undetectedFormatCount,
        currency_mismatch_count: currencyMismatchCount,
      },
    },
    providers: providerDiagnostics,
  });
});

adminRouter.post('/diagnostics/auto-fix', requirePermission('providers'), async (req, res) => {
  const fixMappings = req.body?.fix_mappings !== false;
  const detectAdapters = req.body?.detect_adapters !== false;
  const syncStale = req.body?.sync_stale !== false;
  const forceSync = Boolean(req.body?.force_sync);

  let fixedAdapters = 0;
  let createdMappings = 0;
  let syncedProviders = 0;
  let servicesUpdated = 0;
  let servicesImported = 0;
  const errors: string[] = [];

  if (fixMappings) {
    const missingRows = await req.db.query<{
      id: number;
      provider_id: number;
      provider_service_id: string;
      provider_rate: number;
    }>(
      `SELECT s.id, s.provider_id, s.provider_service_id, s.provider_rate
       FROM services s
       LEFT JOIN provider_service_mappings psm
         ON psm.provider_id = s.provider_id AND psm.provider_service_id = s.provider_service_id
       WHERE s.provider_id IS NOT NULL
         AND COALESCE(s.provider_service_id, '') != ''
         AND psm.id IS NULL`
    );

    if (missingRows.length > 0) {
      const now = nowSqlStr();
      await req.db.transaction(async (tx) => {
        for (const row of missingRows) {
          const ins = await tx.execute(
            `INSERT INTO provider_service_mappings (
               provider_id, provider_service_id, service_id, last_remote_rate, is_available, last_seen_at, updated_at
             ) VALUES (?, ?, ?, ?, 1, ?, ?)
             ON CONFLICT (provider_id, provider_service_id) DO NOTHING`,
            [row.provider_id, row.provider_service_id, row.id, Number(row.provider_rate || 0), now, now]
          );
          if (ins.changes > 0) createdMappings++;
        }
      });
    }
  }

  if (detectAdapters) {
    const activeProviders = await req.db.query<{
      id: number;
      name: string;
      api_url: string;
      api_key_enc: string;
      api_version: ProviderApiVersion;
      detected_format: string;
      last_sync_error: string;
    }>(
      "SELECT id, name, api_url, api_key_enc, api_version, detected_format, last_sync_error FROM providers WHERE status = 'active' ORDER BY id ASC"
    );

    for (const p of activeProviders) {
      if (p.detected_format && !p.last_sync_error) continue;
      const apiKey = decryptSecret(p.api_key_enc);
      if (!apiKey) {
        errors.push(`${p.name}: API key could not be decrypted.`);
        continue;
      }
      try {
        const detected = await detectProviderAdapter(p.api_url, apiKey, p.api_version || 'auto');
        const nextBalance =
          detected.balanceData.balance !== undefined && Number.isFinite(Number(detected.balanceData.balance))
            ? Number(detected.balanceData.balance)
            : null;
        const nextCurrency = detected.balanceData.currency
          ? String(detected.balanceData.currency).slice(0, 12)
          : null;
        const now = nowSqlStr();
        if (nextBalance !== null) {
          await req.db.execute(
            "UPDATE providers SET balance = ?, currency = COALESCE(?, currency), detected_format = ?, last_sync_at = ?, last_sync_error = '', last_sync_error_at = NULL WHERE id = ?",
            [nextBalance, nextCurrency, detected.adapter, now, p.id]
          );
        } else {
          await req.db.execute(
            "UPDATE providers SET detected_format = ?, last_sync_at = ?, last_sync_error = '', last_sync_error_at = NULL WHERE id = ?",
            [detected.adapter, now, p.id]
          );
        }
        fixedAdapters++;
      } catch (err) {
        errors.push(`${p.name}: ${err instanceof Error ? err.message : 'Adapter detection failed'}`);
      }
    }
  }

  if (syncStale || forceSync) {
    const batchRes = await runDueProviderAutoSyncs(req.db, { forceAll: forceSync });
    syncedProviders = batchRes.synced_providers;
    servicesUpdated = batchRes.services_updated;
    servicesImported = batchRes.services_imported;
    errors.push(...batchRes.errors);
  }

  await logActivity(
    req.db,
    req.user!.id,
    'diagnostics_auto_fix',
    `Auto-fix: adapters=${fixedAdapters}, mappings=${createdMappings}, synced=${syncedProviders}, updated=${servicesUpdated}, imported=${servicesImported}`,
    getClientIp(req)
  );

  res.json({
    ok: errors.length === 0,
    fixed_adapters: fixedAdapters,
    created_mappings: createdMappings,
    synced_providers: syncedProviders,
    services_updated: servicesUpdated,
    services_imported: servicesImported,
    errors,
  });
});

// 5. Orders & Tasks
adminRouter.post('/orders/sync-all', requirePermission('orders'), async (req, res) => {
  const summary = await syncProviderOrders(req.db);
  res.json(summary);
});

adminRouter.post('/orders/:id/sync', requirePermission('orders'), async (req, res) => {
  const orderId = parsePositiveIntId(req.params.id);
  if (!orderId) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }
  const summary = await syncProviderOrders(req.db, { orderId });
  res.json(summary);
});

adminRouter.post('/orders/:id/resend', requirePermission('orders'), async (req, res) => {
  const orderId = parsePositiveIntId(req.params.id);
  if (!orderId) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }
  const result = await dispatchOrderToProvider(req.db, orderId);
  if (!result.ok) {
    res.status(502).json({ error: result.error || 'Failed to send order to provider.' });
    return;
  }
  await logActivity(
    req.db,
    req.user!.id,
    'admin_order_resent',
    `Resent order #${req.params.id} to provider (remote #${result.providerOrderId})`,
    getClientIp(req)
  );
  res.json(result);
});

adminRouter.post('/orders/:id/reconcile', requirePermission('orders'), async (req, res) => {
  const orderId = parsePositiveIntId(req.params.id);
  if (!orderId) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }
  const order = await req.db.queryOne<{
    id: number;
    user_id: number;
    status: string;
    dispatch_state: string;
    provider_id: number | null;
    provider_order_id: string | null;
  }>('SELECT id, user_id, status, dispatch_state, provider_id, provider_order_id FROM orders WHERE id = ?', [orderId]);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  const resolution = String(req.body?.resolution || 'retry').trim();
  if (resolution === 'refund') {
    const refunded = await refundOrderAtomically(
      req.db,
      orderId,
      String(req.body?.note || 'Admin reconciled failed provider dispatch'),
      req.user!.id,
      getClientIp(req)
    );
    res.json({ ok: true, resolution: 'refund', refunded_amount: refunded.refunded });
    return;
  }

  if (resolution === 'link_provider') {
    const remoteOrderId = String(req.body?.provider_order_id || '').trim().slice(0, 80);
    if (!remoteOrderId) {
      res.status(400).json({ error: 'provider_order_id is required to link an external order.' });
      return;
    }
    await req.db.execute(
      "UPDATE orders SET provider_order_id = ?, status = 'processing', dispatch_state = 'submitted', error_message = '', updated_at = ? WHERE id = ?",
      [remoteOrderId, nowSqlStr(), orderId]
    );
    const syncRes = await syncProviderOrders(req.db, { orderId });
    await logActivity(
      req.db,
      req.user!.id,
      'admin_order_reconciled',
      `Linked order #${orderId} -> provider order #${remoteOrderId}`,
      getClientIp(req)
    );
    res.json({ ok: true, resolution: 'link_provider', sync: syncRes });
    return;
  }

  if (order.provider_order_id) {
    const syncRes = await syncProviderOrders(req.db, { orderId });
    res.json({ ok: true, resolution: 'sync', sync: syncRes });
    return;
  }

  const dispatch = await dispatchOrderToProvider(req.db, orderId, {
    allowAutoRefundOnExplicitError: Boolean(req.body?.auto_refund_on_error),
    ipAddress: getClientIp(req),
  });
  res.status(dispatch.ok ? 200 : 502).json(dispatch);
});
adminRouter.get('/orders', requirePermission('orders'), async (req, res) => {
  const status = String(req.query.status || 'all');
  const q = String(req.query.q || '').trim().toLowerCase();
  let sql = `
    SELECT o.*, u.username, u.email as user_email, u.first_name as user_first_name,
           u.last_name as user_last_name, u.phone as user_phone, u.balance as user_balance,
           u.status as user_status, s.name as service_name, c.name as category_name
    FROM orders o
    JOIN users u ON u.id = o.user_id
    JOIN services s ON s.id = o.service_id
    LEFT JOIN categories c ON c.id = s.category_id
    WHERE 1=1
  `;
  const params: (string | number)[] = [];
  if (status !== 'all') {
    sql += ' AND o.status = ?';
    params.push(status);
  }
  if (q) {
    const numId = Number(q);
    if (Number.isInteger(numId) && numId > 0) {
      sql +=
        ' AND (o.id = ? OR LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(s.name) LIKE ? OR LOWER(o.link) LIKE ?)';
      params.push(numId, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    } else {
      sql +=
        ' AND (LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(s.name) LIKE ? OR LOWER(o.link) LIKE ?)';
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
  }
  sql += ' ORDER BY o.id DESC LIMIT 250';
  res.json({ orders: await req.db.query(sql, params) });
});

adminRouter.put('/orders/:id', requirePermission('orders'), async (req, res) => {
  const orderId = parsePositiveIntId(req.params.id);
  if (!orderId) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }
  const nextStatus = String(req.body?.status || '').trim();
  const startCount =
    req.body?.start_count !== undefined ? parseNonNegativeInt(req.body.start_count) : undefined;
  const remains =
    req.body?.remains !== undefined ? parseNonNegativeInt(req.body.remains) : undefined;

  if (req.body?.start_count !== undefined && startCount === null) {
    res.status(400).json({ error: 'start_count must be a non-negative integer.' });
    return;
  }
  if (req.body?.remains !== undefined && remains === null) {
    res.status(400).json({ error: 'remains must be a non-negative integer.' });
    return;
  }

  const allowed = ['pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded'];
  if (!allowed.includes(nextStatus)) {
    res.status(400).json({ error: 'Invalid order status.' });
    return;
  }

  try {
    await req.db.transaction(async (tx) => {
      const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
      const order = await tx.queryOne<{
        id: number;
        user_id: number;
        status: string;
        charge: number;
        quantity: number;
        remains: number;
        refunded_amount: number;
      }>(
        `SELECT id, user_id, status, charge, quantity, remains, refunded_amount FROM orders WHERE id = ?${lockSuffix}`,
        [orderId]
      );
      if (!order) throw new Error('Order not found.');
      if (remains !== undefined && remains !== null && remains > order.quantity) {
        throw new Error('Remains cannot exceed order quantity.');
      }

      const chargeTotal = Number(order.charge);
      const alreadyRefunded = Number(order.refunded_amount || 0);
      const isTerminalRefund = nextStatus === 'canceled' || nextStatus === 'refunded';
      let deltaRefund = 0;
      let nextRefundedAmount = alreadyRefunded;

      if (isTerminalRefund) {
        deltaRefund = Math.max(0, Number((chargeTotal - alreadyRefunded).toFixed(4)));
        nextRefundedAmount = chargeTotal;
      } else if (nextStatus === 'partial') {
        const effectiveRemains =
          remains !== undefined && remains !== null ? remains : Number(order.remains || 0);
        if (effectiveRemains > 0 && effectiveRemains < order.quantity) {
          const targetRefund = Math.min(
            chargeTotal,
            Number(((effectiveRemains / order.quantity) * chargeTotal).toFixed(4))
          );
          deltaRefund = Math.max(0, Number((targetRefund - alreadyRefunded).toFixed(4)));
          nextRefundedAmount = Number((alreadyRefunded + deltaRefund).toFixed(4));
        }
      }

      if (deltaRefund > 0) {
        const u = await tx.queryOne<{ balance: number; spent: number }>(
          `SELECT balance, spent FROM users WHERE id = ?${lockSuffix}`,
          [order.user_id]
        );
        if (u) {
          const beforeBal = Number(u.balance);
          const afterBal = Number((beforeBal + deltaRefund).toFixed(4));
          await tx.execute('UPDATE users SET balance = ?, spent = ? WHERE id = ?', [
            afterBal,
            Math.max(0, Number((Number(u.spent) - deltaRefund).toFixed(4))),
            order.user_id,
          ]);
          await recordWalletTransaction(tx, {
            userId: order.user_id,
            type: 'order_refund',
            amount: deltaRefund,
            balanceBefore: beforeBal,
            balanceAfter: afterBal,
            referenceType: 'order',
            referenceId: orderId,
            note: `Order #${orderId} updated to ${nextStatus}`,
          });
        }
      }

      await tx.execute(
        `UPDATE orders SET
           status = ?,
           start_count = COALESCE(?, start_count),
           remains = COALESCE(?, remains),
           refunded_amount = ?,
           updated_at = ?
         WHERE id = ?`,
        [
          nextStatus,
          startCount ?? null,
          remains ?? (nextStatus === 'completed' ? 0 : null),
          nextRefundedAmount,
          nowSqlStr(),
          orderId,
        ]
      );

      await logActivity(tx, req.user!.id, 'admin_order_updated', `Order #${orderId} -> ${nextStatus}`, getClientIp(req));
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update order.' });
  }
});

adminRouter.get('/tasks', requirePermission('orders'), async (req, res) => {
  const tasks = await req.db.query(
    `SELECT t.*, u.username, o.link, s.name as service_name
     FROM order_tasks t
     JOIN users u ON u.id = t.user_id
     JOIN orders o ON o.id = t.order_id
     JOIN services s ON s.id = o.service_id
     ORDER BY t.id DESC LIMIT 200`
  );
  res.json({ tasks });
});

adminRouter.put('/tasks/:id', requirePermission('orders'), async (req, res) => {
  const taskId = parsePositiveIntId(req.params.id);
  if (!taskId) {
    res.status(400).json({ error: 'Invalid task ID.' });
    return;
  }
  const status = String(req.body?.status || '');
  if (!['pending', 'approved', 'rejected', 'completed'].includes(status)) {
    res.status(400).json({ error: 'Invalid task status.' });
    return;
  }

  let note: string | null = req.body?.note ?? null;
  let providerTaskId: string | null = null;
  let providerStatus: string | null = null;
  if (status === 'approved' || status === 'completed') {
    const task = await req.db.queryOne<{
      id: number;
      order_id: number;
      task_type: 'refill' | 'cancel';
      provider_id: number | null;
      provider_order_id: string | null;
    }>(
      `SELECT t.id, t.order_id, t.task_type, o.provider_id, o.provider_order_id
       FROM order_tasks t
       JOIN orders o ON o.id = t.order_id
       WHERE t.id = ?`,
      [taskId]
    );
    if (task?.provider_id && task.provider_order_id) {
      const provider = await req.db.queryOne<{
        api_url: string;
        api_key_enc: string;
        api_version: ProviderApiVersion;
        detected_format: string;
        status: string;
      }>(
        "SELECT api_url, api_key_enc, api_version, detected_format, status FROM providers WHERE id = ? AND status = 'active'",
        [task.provider_id]
      );
      const apiKey = provider ? decryptSecret(provider.api_key_enc) : '';
      if (provider && apiKey) {
        try {
          const effectiveVersion = (provider.detected_format || provider.api_version || 'auto') as ProviderApiVersion;
          const resp = await callSmmProvider(
            provider.api_url,
            apiKey,
            { action: task.task_type, order: task.provider_order_id },
            effectiveVersion
          );
          const remoteId = resp[task.task_type] ?? resp.id;
          if (remoteId !== undefined && remoteId !== null) {
            providerTaskId = String(remoteId).slice(0, 100);
          }
          if (typeof resp.status === 'string') {
            providerStatus = resp.status.slice(0, 60);
          }
          note = note || `Provider ${task.task_type}: ${JSON.stringify(resp)}`;
        } catch (err) {
          note = note || `Provider ${task.task_type} error: ${err instanceof Error ? err.message : 'Failed'}`;
        }
      }
    }
  }

  await req.db.execute(
    `UPDATE order_tasks
     SET status = ?,
         note = COALESCE(?, note),
         provider_task_id = COALESCE(?, provider_task_id),
         provider_status = COALESCE(?, provider_status),
         updated_at = ?
     WHERE id = ?`,
    [status, note, providerTaskId, providerStatus, nowSqlStr(), taskId]
  );
  res.json({ ok: true, note });
});

// 6. Payments, Methods & Bank Accounts
adminRouter.get('/payments', requirePermission('payments'), async (req, res) => {
  const status = String(req.query.status || 'all').trim().toLowerCase();
  const q = String(req.query.q || '').trim().toLowerCase();
  let sql = `
    SELECT p.*, u.username, u.email as user_email, u.first_name as user_first_name,
           u.last_name as user_last_name, COALESCE(pm.name, 'Admin Adjustment') as method_name
    FROM payments p
    JOIN users u ON u.id = p.user_id
    LEFT JOIN payment_methods pm ON pm.id = p.method_id
    WHERE 1=1
  `;
  const params: (string | number)[] = [];
  if (status && status !== 'all') {
    sql += ' AND p.status = ?';
    params.push(status);
  }
  if (q) {
    const numId = Number(q);
    if (Number.isInteger(numId) && numId > 0) {
      sql +=
        ' AND (p.id = ? OR LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(p.transaction_ref) LIKE ? OR LOWER(p.payment_reference) LIKE ?)';
      params.push(numId, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    } else {
      sql +=
        ' AND (LOWER(u.username) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(p.transaction_ref) LIKE ? OR LOWER(p.payment_reference) LIKE ?)';
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
  }
  sql += ' ORDER BY p.id DESC LIMIT 250';
  const payments = await req.db.query(sql, params);
  res.json({ payments });
});

adminRouter.post('/payments/:id/approve', requirePermission('payments'), async (req, res) => {
  const paymentId = parsePositiveIntId(req.params.id);
  if (!paymentId) {
    res.status(400).json({ error: 'Invalid payment ID.' });
    return;
  }

  try {
    const result = await creditPendingPayment(req.db, paymentId, {
      actorUserId: req.user!.id,
      ipAddress: getClientIp(req),
      actionName: 'payment_approved',
    });
    if (result.alreadyCompleted) {
      res.status(400).json({ error: 'Only pending payments can be approved.' });
      return;
    }
    res.json({ ok: true, credited: result.credited, paymentReference: result.paymentReference });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed.' });
  }
});

adminRouter.post('/payments/:id/reject', requirePermission('payments'), async (req, res) => {
  const paymentId = parsePositiveIntId(req.params.id);
  if (!paymentId) {
    res.status(400).json({ error: 'Invalid payment ID.' });
    return;
  }
  const reason = String(req.body?.reason || '').trim().slice(0, 400);
  const p = await req.db.queryOne<{ id: number; user_id: number; status: string; payment_reference: string }>(
    'SELECT id, user_id, status, payment_reference FROM payments WHERE id = ?',
    [paymentId]
  );
  if (!p || p.status !== 'pending') {
    res.status(400).json({ error: 'Only pending payments can be rejected.' });
    return;
  }
  const upd = await req.db.execute(
    `UPDATE payments
     SET status = 'rejected',
         failure_reason = ?,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
    [reason || 'Rejected by administrator', nowSqlStr(), paymentId]
  );
  if (upd.changes === 0) {
    res.status(400).json({ error: 'Only pending payments can be rejected.' });
    return;
  }
  await logActivity(
    req.db,
    req.user!.id,
    'payment_rejected',
    `Rejected payment #${paymentId} (${p.payment_reference || `PAY-${paymentId}`}, user #${p.user_id})${reason ? `: ${reason}` : ''}`,
    getClientIp(req)
  );
  res.json({ ok: true });
});

adminRouter.post('/payments/:id/refund', requirePermission('payments'), async (req, res) => {
  const paymentId = parsePositiveIntId(req.params.id);
  if (!paymentId) {
    res.status(400).json({ error: 'Invalid payment ID.' });
    return;
  }
  const reason = String(req.body?.reason || '').trim().slice(0, 380);
  try {
    const result = await reverseCompletedPayment(req.db, paymentId, {
      actorUserId: req.user!.id,
      ipAddress: getClientIp(req),
      reason,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to reverse payment.' });
  }
});

adminRouter.get('/payment-methods', requirePermission('payments'), async (req, res) => {
  const rows = await req.db.query<PaymentMethodRow>(
    'SELECT * FROM payment_methods ORDER BY sort_order ASC, id ASC'
  );
  res.json({ methods: rows.map(sanitizeMethodForAdmin) });
});

const gatewayConfigSchema = z
  .object({
    mode: z.enum(['live', 'sandbox']).optional(),
    currency: z.enum(['USD', 'INR']).optional(),
    publishable_key: z.string().trim().max(400).optional(),
    secret_key: z.string().trim().max(400).optional(),
    webhook_secret: z.string().trim().max(400).optional(),
    key_id: z.string().trim().max(400).optional(),
    key_secret: z.string().trim().max(400).optional(),
    client_id: z.string().trim().max(400).optional(),
    client_secret: z.string().trim().max(400).optional(),
    api_key: z.string().trim().max(400).optional(),
    upi_id: z.string().trim().max(200).optional(),
    upi_name: z.string().trim().max(200).optional(),
    wallet_address: z.string().trim().max(300).optional(),
    wallet_network: z.string().trim().max(100).optional(),
  })
  .optional();

const supportedCurrenciesInputSchema = z
  .union([z.array(z.string().trim().min(2).max(8)), z.string().max(400)])
  .optional();

function normalizeSupportedCurrenciesInput(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (Array.isArray(raw)) {
    return parseSupportedCurrencies(raw.join(',')).join(',');
  }
  return parseSupportedCurrencies(String(raw)).join(',');
}

const paymentMethodCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(1).max(80).optional(),
  type: z.enum(['manual_bank', 'stripe', 'coinbase', 'paypal', 'payeer', 'razorpay', 'custom']),
  min_amount: z.coerce.number().finite().min(0).max(1_000_000).default(1),
  max_amount: z.coerce.number().finite().min(0).max(1_000_000).default(10000),
  fee_pct: z.coerce.number().finite().min(0).max(100).default(0),
  bonus_pct: z.coerce.number().finite().min(0).max(500).default(0),
  instructions: z.string().max(2000).default(''),
  supported_currencies: supportedCurrenciesInputSchema,
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number().int().min(0).max(1000).default(10),
  config: gatewayConfigSchema,
});

adminRouter.post('/payment-methods', requirePermission('payments'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can configure payment methods and deposit limits.' });
    return;
  }
  const parsed = paymentMethodCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment method data.' });
    return;
  }
  const d = parsed.data;
  if (d.max_amount < d.min_amount) {
    res.status(400).json({ error: 'max_amount must be >= min_amount.' });
    return;
  }

  const baseSlug = (d.slug || `${d.type}-${d.name}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || d.type;

  let slug = baseSlug;
  const existingSlug = await req.db.queryOne<{ id: number }>(
    'SELECT id FROM payment_methods WHERE slug = ?',
    [slug]
  );
  if (existingSlug) {
    slug = `${baseSlug}-${Date.now().toString(36).slice(-4)}`;
  }

  const supportedCurrencies = normalizeSupportedCurrenciesInput(d.supported_currencies) ?? '';
  const configEnc = mergeGatewayConfig('', d.config);
  const ins = await req.db.execute(
    `INSERT INTO payment_methods (
      name, slug, type, min_amount, max_amount, fee_pct, bonus_pct,
      instructions, supported_currencies, config_enc, is_active, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      d.name,
      slug,
      d.type,
      d.min_amount,
      d.max_amount,
      d.fee_pct,
      d.bonus_pct,
      d.instructions,
      supportedCurrencies,
      configEnc,
      d.is_active ? 1 : 0,
      d.sort_order,
    ]
  );
  await logActivity(req.db, req.user!.id, 'payment_method_created', `Created ${d.name} (${d.type})`, getClientIp(req));
  res.status(201).json({ id: ins.lastInsertRowid, slug });
});

const paymentMethodUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  type: z.enum(['manual_bank', 'stripe', 'coinbase', 'paypal', 'payeer', 'razorpay', 'custom']).optional(),
  min_amount: z.coerce.number().finite().min(0).max(1_000_000).optional(),
  max_amount: z.coerce.number().finite().min(0).max(1_000_000).optional(),
  fee_pct: z.coerce.number().finite().min(0).max(100).optional(),
  bonus_pct: z.coerce.number().finite().min(0).max(500).optional(),
  instructions: z.string().max(2000).optional(),
  supported_currencies: supportedCurrenciesInputSchema,
  is_active: z.boolean().optional(),
  sort_order: z.coerce.number().int().min(0).max(1000).optional(),
  config: gatewayConfigSchema,
  clear_secrets: z.array(z.string()).optional(),
});

adminRouter.put('/payment-methods/:id', requirePermission('payments'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can update payment methods and deposit limits.' });
    return;
  }
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid payment method ID.' });
    return;
  }
  const existing = await req.db.queryOne<PaymentMethodRow>('SELECT * FROM payment_methods WHERE id = ?', [
    id,
  ]);
  if (!existing) {
    res.status(404).json({ error: 'Payment method not found.' });
    return;
  }
  const parsed = paymentMethodUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid payment method data.' });
    return;
  }
  const d = parsed.data;
  const nextMin = d.min_amount ?? Number(existing.min_amount);
  const nextMax = d.max_amount ?? Number(existing.max_amount);
  if (nextMax < nextMin) {
    res.status(400).json({ error: 'max_amount must be >= min_amount.' });
    return;
  }

  const nextConfigEnc =
    d.config !== undefined || (d.clear_secrets && d.clear_secrets.length > 0)
      ? mergeGatewayConfig(existing.config_enc, d.config, d.clear_secrets || [])
      : existing.config_enc;
  const nextSupportedCurrencies = normalizeSupportedCurrenciesInput(d.supported_currencies);

  await req.db.execute(
    `UPDATE payment_methods SET
       name = COALESCE(?, name),
       type = COALESCE(?, type),
       min_amount = COALESCE(?, min_amount),
       max_amount = COALESCE(?, max_amount),
       fee_pct = COALESCE(?, fee_pct),
       bonus_pct = COALESCE(?, bonus_pct),
       instructions = COALESCE(?, instructions),
       supported_currencies = COALESCE(?, supported_currencies),
       config_enc = ?,
       is_active = COALESCE(?, is_active),
       sort_order = COALESCE(?, sort_order)
     WHERE id = ?`,
    [
      d.name ?? null,
      d.type ?? null,
      d.min_amount ?? null,
      d.max_amount ?? null,
      d.fee_pct ?? null,
      d.bonus_pct ?? null,
      d.instructions ?? null,
      nextSupportedCurrencies ?? null,
      nextConfigEnc,
      d.is_active !== undefined ? (d.is_active ? 1 : 0) : null,
      d.sort_order ?? null,
      id,
    ]
  );
  await logActivity(req.db, req.user!.id, 'payment_method_updated', `Updated gateway #${id}`, getClientIp(req));
  res.json({ ok: true });
});

adminRouter.delete('/payment-methods/:id', requirePermission('payments'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can delete payment methods.' });
    return;
  }
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid payment method ID.' });
    return;
  }
  await req.db.execute('DELETE FROM payment_methods WHERE id = ?', [id]);
  res.json({ ok: true });
});

adminRouter.get('/bank-accounts', requirePermission('payments'), async (req, res) => {
  res.json({ banks: await req.db.query('SELECT * FROM bank_accounts ORDER BY id DESC') });
});

const bankAccountSchema = z.object({
  bank_name: z.string().trim().min(1).max(120),
  branch: z.string().trim().max(120).optional().default(''),
  account_number: z.string().trim().min(1).max(80),
  iban: z.string().trim().max(80).optional().default(''),
  account_holder: z.string().trim().min(1).max(120),
});

adminRouter.post('/bank-accounts', requirePermission('payments'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can configure bank accounts.' });
    return;
  }
  const parsed = bankAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bank account details.' });
    return;
  }
  const d = parsed.data;
  const ins = await req.db.execute(
    'INSERT INTO bank_accounts (bank_name, branch, account_number, iban, account_holder, is_active) VALUES (?, ?, ?, ?, ?, 1)',
    [d.bank_name, d.branch, d.account_number, d.iban, d.account_holder]
  );
  res.status(201).json({ id: ins.lastInsertRowid });
});

adminRouter.delete('/bank-accounts/:id', requirePermission('payments'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can delete bank accounts.' });
    return;
  }
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid bank account ID.' });
    return;
  }
  await req.db.execute('DELETE FROM bank_accounts WHERE id = ?', [id]);
  res.json({ ok: true });
});

// 7. Tickets
adminRouter.get('/tickets', requirePermission('tickets'), async (req, res) => {
  const tickets = await req.db.query(
    `SELECT t.*, u.username, u.email
     FROM tickets t JOIN users u ON u.id = t.user_id
     ORDER BY t.updated_at DESC, t.id DESC LIMIT 200`
  );
  res.json({ tickets });
});

adminRouter.get('/tickets/:id', requirePermission('tickets'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }
  const ticket = await req.db.queryOne(
    'SELECT t.*, u.username, u.email FROM tickets t JOIN users u ON u.id = t.user_id WHERE t.id = ?',
    [id]
  );
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  await req.db.execute('UPDATE tickets SET unread_by_admin = 0 WHERE id = ?', [id]);
  const messages = await req.db.query('SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY id ASC', [id]);
  res.json({ ticket, messages });
});

adminRouter.post('/tickets/:id/reply', requirePermission('tickets'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }
  const message = String(req.body?.message || '').trim();
  if (!message || message.length > 5000) {
    res.status(400).json({ error: 'Reply message is required.' });
    return;
  }
  const ticket = await req.db.queryOne<{ id: number }>('SELECT id FROM tickets WHERE id = ?', [id]);
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  await req.db.transaction(async (tx) => {
    await tx.execute(
      'INSERT INTO ticket_messages (ticket_id, user_id, is_staff, staff_name, message) VALUES (?, ?, 1, ?, ?)',
      [id, req.user!.id, req.user!.username, message]
    );
    await tx.execute(
      "UPDATE tickets SET status = 'answered', unread_by_user = 1, unread_by_admin = 0, updated_at = ? WHERE id = ?",
      [nowSqlStr(), id]
    );
  });
  res.status(201).json({ ok: true });
});

adminRouter.put('/tickets/:id/status', requirePermission('tickets'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid ticket ID.' });
    return;
  }
  const status = String(req.body?.status || '');
  if (!['pending', 'answered', 'closed'].includes(status)) {
    res.status(400).json({ error: 'Invalid ticket status.' });
    return;
  }
  await req.db.execute('UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?', [
    status,
    nowSqlStr(),
    id,
  ]);
  res.json({ ok: true });
});

// 8. Child Panels
adminRouter.get('/child-panels', requirePermission('child_panels'), async (req, res) => {
  const panels = await req.db.query(
    'SELECT cp.*, u.username FROM child_panels cp JOIN users u ON u.id = cp.user_id ORDER BY cp.id DESC'
  );
  res.json({ panels });
});

adminRouter.put('/child-panels/:id', requirePermission('child_panels'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid child panel ID.' });
    return;
  }
  const status = String(req.body?.status || '');
  if (!['pending', 'active', 'suspended', 'canceled'].includes(status)) {
    res.status(400).json({ error: 'Invalid child panel status.' });
    return;
  }
  await req.db.execute('UPDATE child_panels SET status = ? WHERE id = ?', [
    status,
    id,
  ]);
  res.json({ ok: true });
});

// 9. CMS Pages, Blog & News
adminRouter.get('/cms', requirePermission('appearance'), async (req, res) => {
  const pages = await req.db.query('SELECT * FROM cms_pages ORDER BY id ASC');
  const posts = await req.db.query('SELECT * FROM blog_posts ORDER BY id DESC');
  const news = await req.db.query('SELECT * FROM news_updates ORDER BY id DESC');
  res.json({ pages, posts, news });
});

adminRouter.put('/pages/:slug', requirePermission('appearance'), async (req, res) => {
  const slug = String(req.params.slug || '').trim().toLowerCase();
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) {
    res.status(400).json({ error: 'Invalid page slug.' });
    return;
  }
  const title = String(req.body?.title || slug).trim().slice(0, 200);
  const content = String(req.body?.content || '').slice(0, 100000);
  if (!title) {
    res.status(400).json({ error: 'Page title is required.' });
    return;
  }
  await req.db.execute(
    `INSERT INTO cms_pages (slug, title, content, is_published, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET
       title = excluded.title,
       content = excluded.content,
       is_published = excluded.is_published,
       updated_at = excluded.updated_at`,
    [
      slug,
      title,
      content,
      req.body?.is_published === false ? 0 : 1,
      nowSqlStr(),
    ]
  );
  res.json({ ok: true });
});

adminRouter.post('/blog', requirePermission('appearance'), async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 200);
  const slug = String(req.body?.slug || title.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  if (!title || !slug || !/^[a-z0-9-]+$/.test(slug)) {
    res.status(400).json({ error: 'Valid title and slug are required.' });
    return;
  }
  const ins = await req.db.execute(
    'INSERT INTO blog_posts (slug, title, excerpt, content, is_published) VALUES (?, ?, ?, ?, ?)',
    [
      slug,
      title,
      String(req.body?.excerpt || '').slice(0, 500),
      String(req.body?.content || '').slice(0, 100000),
      req.body?.is_published === false ? 0 : 1,
    ]
  );
  res.status(201).json({ id: ins.lastInsertRowid });
});

adminRouter.delete('/blog/:id', requirePermission('appearance'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid blog post ID.' });
    return;
  }
  await req.db.execute('DELETE FROM blog_posts WHERE id = ?', [id]);
  res.json({ ok: true });
});

adminRouter.post('/news', requirePermission('appearance'), async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 200);
  const content = String(req.body?.content || '').trim().slice(0, 5000);
  const badge = String(req.body?.badge || 'Update').trim().slice(0, 40) || 'Update';
  if (!title || !content) {
    res.status(400).json({ error: 'Title and content are required.' });
    return;
  }
  const ins = await req.db.execute(
    'INSERT INTO news_updates (badge, title, content) VALUES (?, ?, ?)',
    [badge, title, content]
  );
  res.status(201).json({ id: ins.lastInsertRowid });
});

adminRouter.delete('/news/:id', requirePermission('appearance'), async (req, res) => {
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid announcement ID.' });
    return;
  }
  await req.db.execute('DELETE FROM news_updates WHERE id = ?', [id]);
  res.json({ ok: true });
});

// 10. Settings, Branding Uploads, Modules & Currencies
adminRouter.get('/settings', requirePermission('settings'), async (req, res) => {
  const map = await getSettingsMap(req.db);
  const safeSettings = { ...map };
  safeSettings.smtp_pass_configured = map.smtp_pass_enc ? '1' : '0';
  safeSettings.recaptcha_secret_configured = map.recaptcha_secret_key_enc ? '1' : '0';
  delete safeSettings.smtp_pass_enc;
  delete safeSettings.recaptcha_secret_key_enc;

  const modules = await req.db.query('SELECT * FROM modules ORDER BY id ASC');
  const currencies = await req.db.query('SELECT * FROM currencies ORDER BY is_default DESC, id ASC');
  res.json({ settings: safeSettings, modules, currencies });
});

const ALLOWED_SETTING_KEYS = new Set([
  'site_name',
  'site_title',
  'site_description',
  'site_keywords',
  'tagline',
  'logo_url',
  'favicon_url',
  'primary_color',
  'accent_color',
  'theme_mode',
  'default_currency',
  'contact_email',
  'support_phone',
  'whatsapp_url',
  'telegram_url',
  'instagram_url',
  'footer_text',
  'maintenance_mode',
  'registration_enabled',
  'ticket_system_enabled',
  'email_verification_required',
  'referral_enabled',
  'referral_commission_pct',
  'child_panel_enabled',
  'child_panel_price',
  'transfer_funds_enabled',
  'recaptcha_enabled',
  'recaptcha_site_key',
  'smtp_host',
  'smtp_port',
  'smtp_user',
  'smtp_from',
]);

const URL_SETTING_KEYS = new Set([
  'logo_url',
  'favicon_url',
  'whatsapp_url',
  'telegram_url',
  'instagram_url',
]);

adminRouter.put('/settings', requirePermission('settings'), async (req, res) => {
  const body = (req.body || {}) as Record<string, unknown>;

  if (
    (body.default_currency !== undefined ||
      body.exchange_rate_provider !== undefined ||
      body.exchangerate_api_key !== undefined) &&
    req.user!.role !== 'superadmin'
  ) {
    res.status(403).json({ error: 'Only the Super Admin can modify currency and exchange-rate settings.' });
    return;
  }

  for (const [k, v] of Object.entries(body)) {
    if (!ALLOWED_SETTING_KEYS.has(k) || v === undefined || v === null) continue;
    const strVal = String(v).trim();
    if (URL_SETTING_KEYS.has(k) && !isSafeSettingUrl(strVal)) {
      res.status(400).json({ error: `Invalid URL scheme for ${k}. Use https://, http://, or a relative /path.` });
      return;
    }
    if ((k === 'primary_color' || k === 'accent_color') && strVal && !/^#[0-9a-fA-F]{6}$/.test(strVal)) {
      res.status(400).json({ error: `Invalid hex color for ${k}.` });
      return;
    }
    if (k === 'theme_mode' && strVal && strVal !== 'dark' && strVal !== 'light') {
      res.status(400).json({ error: 'theme_mode must be dark or light.' });
      return;
    }
    if (k === 'smtp_port' && strVal) {
      const port = Number(strVal);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        res.status(400).json({ error: 'smtp_port must be an integer between 1 and 65535.' });
        return;
      }
    }
    if ((k === 'contact_email' || k === 'smtp_from') && strVal && !isCleanEmailAddress(strVal)) {
      res.status(400).json({ error: `Invalid email address for ${k}.` });
      return;
    }
    if (k === 'referral_commission_pct' && strVal) {
      const pct = Number(strVal);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        res.status(400).json({ error: 'referral_commission_pct must be between 0 and 100.' });
        return;
      }
    }
    if (k === 'child_panel_price' && strVal) {
      const price = Number(strVal);
      if (!Number.isFinite(price) || price < 1 || price > 10000) {
        res.status(400).json({ error: 'child_panel_price must be between 1 and 10000.' });
        return;
      }
    }
  }

  let normalizedDefaultCurrency: string | null = null;
  if (body.default_currency !== undefined && body.default_currency !== null) {
    const code = String(body.default_currency).trim().toUpperCase();
    const curRow = await req.db.queryOne<{ id: number; code: string }>(
      'SELECT id, code FROM currencies WHERE UPPER(code) = ?',
      [code]
    );
    if (!curRow) {
      res.status(400).json({ error: `Currency "${code}" does not exist. Add it in Currency Settings first.` });
      return;
    }
    normalizedDefaultCurrency = curRow.code.toUpperCase();
  }

  await req.db.transaction(async (tx) => {
    for (const [k, v] of Object.entries(body)) {
      if (ALLOWED_SETTING_KEYS.has(k) && v !== undefined && v !== null) {
        if (k === 'default_currency' && normalizedDefaultCurrency) {
          await setSetting(tx, k, normalizedDefaultCurrency);
        } else {
          await setSetting(tx, k, String(v));
        }
      }
    }
    if (normalizedDefaultCurrency) {
      await tx.execute('UPDATE currencies SET is_default = 0');
      await tx.execute(
        'UPDATE currencies SET is_default = 1, is_active = 1, deposit_enabled = 1 WHERE UPPER(code) = ?',
        [normalizedDefaultCurrency]
      );
    }
    if (typeof body.smtp_pass === 'string' && body.smtp_pass.trim()) {
      await setSetting(tx, 'smtp_pass_enc', encryptSecret(body.smtp_pass.trim()));
    }
    if (typeof body.recaptcha_secret_key === 'string' && body.recaptcha_secret_key.trim()) {
      await setSetting(tx, 'recaptcha_secret_key_enc', encryptSecret(body.recaptcha_secret_key.trim()));
    }
    await logActivity(tx, req.user!.id, 'settings_updated', 'Updated site & system settings', getClientIp(req));
  });
  res.json({ ok: true });
});

adminRouter.post(
  '/settings/upload',
  requirePermission('settings'),
  imageUpload.single('file') as unknown as RequestHandler,
  async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'No valid image uploaded.' });
      return;
    }
    if (!verifyUploadedImageMagicBytes(req.file.path, req.file.mimetype)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {
        // ignore cleanup error
      }
      await logGuard(
        req.db,
        req.user!.id,
        'invalid_upload_signature',
        'warning',
        `Rejected uploaded file with mismatched magic bytes (${req.file.mimetype})`,
        getClientIp(req)
      );
      res.status(400).json({ error: 'Uploaded file does not match a valid PNG, JPEG, WEBP, or ICO image signature.' });
      return;
    }
    const target = String(req.body?.target || 'logo_url');
    const urlPath = `/uploads/${req.file.filename}`;
    if (target === 'logo_url' || target === 'favicon_url') {
      await setSetting(req.db, target, urlPath);
    }
    await logActivity(req.db, req.user!.id, 'asset_uploaded', `${target} -> ${urlPath}`, getClientIp(req));
    res.json({ url: urlPath });
  }
);

adminRouter.post('/settings/test-smtp', requirePermission('settings'), async (req, res) => {
  const to = String(req.body?.to || req.user!.email).trim();
  if (!isCleanEmailAddress(to)) {
    res.status(400).json({ error: 'Enter a valid recipient email address.' });
    return;
  }
  try {
    const result = await sendMail(req.db, {
      to,
      subject: 'StarproSMM SMTP Test',
      html: '<p>Your StarproSMM SMTP configuration is working properly.</p>',
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'SMTP test failed.' });
  }
});

adminRouter.put('/modules/:key', requirePermission('settings'), async (req, res) => {
  const key = String(req.params.key || '').trim();
  if (!/^[a-z0-9_]{1,60}$/.test(key)) {
    res.status(400).json({ error: 'Invalid module key.' });
    return;
  }
  const existing = await req.db.queryOne('SELECT key FROM modules WHERE key = ?', [key]);
  if (!existing) {
    res.status(404).json({ error: 'Module not found.' });
    return;
  }
  await req.db.execute('UPDATE modules SET enabled = ? WHERE key = ?', [
    req.body?.enabled ? 1 : 0,
    key,
  ]);
  res.json({ ok: true });
});

adminRouter.get('/currencies', requirePermission('settings'), async (req, res) => {
  const [currencies, settings] = await Promise.all([
    req.db.query<DbCurrencyRow>('SELECT * FROM currencies ORDER BY is_default DESC, id ASC'),
    getSettingsMap(req.db),
  ]);
  res.json({
    currencies,
    presets: CURRENCY_PRESETS,
    fx: {
      provider: settings.exchange_rate_provider || 'open_er_api',
      last_synced_at: settings.fx_last_synced_at || null,
      last_sync_error: settings.fx_last_sync_error || '',
      api_key_configured: Boolean(
        settings.exchangerate_api_key_enc || (process.env.EXCHANGERATE_API_KEY || '').trim()
      ),
    },
  });
});

const fxSettingsSchema = z.object({
  exchange_rate_provider: z.enum(['open_er_api', 'exchangerate_api_pro', 'manual']),
  api_key: z.string().trim().max(300).optional(),
  clear_api_key: z.boolean().optional(),
});

adminRouter.put('/currencies/fx-settings', requirePermission('settings'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can configure exchange-rate provider settings.' });
    return;
  }
  const parsed = fxSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid exchange-rate settings.' });
    return;
  }
  const d = parsed.data;
  await req.db.transaction(async (tx) => {
    await setSetting(tx, 'exchange_rate_provider', d.exchange_rate_provider);
    if (d.clear_api_key) {
      await setSetting(tx, 'exchangerate_api_key_enc', '');
    } else if (d.api_key) {
      await setSetting(tx, 'exchangerate_api_key_enc', encryptSecret(d.api_key));
    }
    await logActivity(
      tx,
      req.user!.id,
      'currency_fx_settings_updated',
      `Set FX provider to ${d.exchange_rate_provider}`,
      getClientIp(req)
    );
  });
  res.json({ ok: true });
});

adminRouter.post('/currencies/sync-rates', requirePermission('settings'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can sync live exchange rates.' });
    return;
  }
  try {
    const result = await syncLiveExchangeRates(req.db, { forceAutoOnProvider: true });
    await logActivity(
      req.db,
      req.user!.id,
      'currency_rates_synced',
      `Synced ${result.updated_count} currency rates via ${result.provider}`,
      getClientIp(req)
    );
    res.json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to sync live exchange rates.',
    });
  }
});

const currencyCreateSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z]{2,8}$/, 'Currency code must be 2–8 letters (ISO 4217).'),
  name: z.string().trim().min(1).max(80).optional(),
  symbol: z.string().trim().min(1).max(8),
  decimal_places: z.coerce.number().int().min(0).max(4).default(2),
  symbol_position: z.enum(['prefix', 'suffix']).default('prefix'),
  rate_mode: z.enum(['auto', 'manual']).default('auto'),
  rate_to_usd: z.coerce.number().finite().positive().max(1_000_000).optional(),
  manual_rate: z.coerce.number().finite().positive().max(1_000_000).optional(),
  margin_pct: z.coerce.number().finite().min(-50).max(200).default(0),
  min_deposit: z.coerce.number().finite().min(0).max(100_000_000).default(5),
  max_deposit: z.coerce.number().finite().min(0).max(500_000_000).default(10000),
  deposit_enabled: z.boolean().default(true),
  is_active: z.boolean().default(true),
  is_default: z.boolean().default(false),
});

adminRouter.post('/currencies', requirePermission('settings'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can add or configure currencies.' });
    return;
  }
  const parsed = currencyCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid currency data.' });
    return;
  }
  const d = parsed.data;
  if (d.max_deposit < d.min_deposit) {
    res.status(400).json({ error: 'max_deposit must be >= min_deposit.' });
    return;
  }

  const dup = await req.db.queryOne<{ id: number }>(
    'SELECT id FROM currencies WHERE UPPER(code) = ?',
    [d.code]
  );
  if (dup) {
    res.status(409).json({ error: `Currency ${d.code} already exists.` });
    return;
  }

  const preset = CURRENCY_PRESETS.find((p) => p.code === d.code);
  const baseRate = d.code === 'USD' ? 1 : Number(d.manual_rate ?? d.rate_to_usd ?? preset?.initial_rate_to_usd ?? 1);
  const effectiveRate = computeEffectiveRate(baseRate, d.margin_pct, d.code);
  const name = d.name || preset?.name || d.code;
  const now = nowSqlStr();

  const createdId = await req.db.transaction(async (tx) => {
    if (d.is_default) {
      await tx.execute('UPDATE currencies SET is_default = 0');
      await setSetting(tx, 'default_currency', d.code);
    }
    const ins = await tx.execute(
      `INSERT INTO currencies (
        code, name, symbol, decimal_places, symbol_position, rate_to_usd, rate_mode,
        auto_rate, manual_rate, margin_pct, min_deposit, max_deposit, deposit_enabled,
        is_default, is_active, rate_updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        d.code,
        name,
        d.symbol,
        d.decimal_places,
        d.symbol_position,
        effectiveRate,
        d.rate_mode,
        baseRate,
        baseRate,
        d.margin_pct,
        d.min_deposit,
        d.max_deposit,
        d.is_default || d.deposit_enabled ? 1 : 0,
        d.is_default ? 1 : 0,
        d.is_default || d.is_active ? 1 : 0,
        now,
      ]
    );
    await logActivity(
      tx,
      req.user!.id,
      'currency_created',
      `Added currency ${d.code} (${d.symbol}, rate=${effectiveRate}, min=${d.min_deposit}, max=${d.max_deposit})`,
      getClientIp(req)
    );
    return ins.lastInsertRowid;
  });

  res.status(201).json({ ok: true, id: createdId });
});

const currencyUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  symbol: z.string().trim().min(1).max(8).optional(),
  decimal_places: z.coerce.number().int().min(0).max(4).optional(),
  symbol_position: z.enum(['prefix', 'suffix']).optional(),
  rate_mode: z.enum(['auto', 'manual']).optional(),
  rate_to_usd: z.coerce.number().finite().positive().max(1_000_000).optional(),
  manual_rate: z.coerce.number().finite().positive().max(1_000_000).optional(),
  margin_pct: z.coerce.number().finite().min(-50).max(200).optional(),
  min_deposit: z.coerce.number().finite().min(0).max(100_000_000).optional(),
  max_deposit: z.coerce.number().finite().min(0).max(500_000_000).optional(),
  deposit_enabled: z.boolean().optional(),
  is_active: z.boolean().optional(),
  is_default: z.boolean().optional(),
});

adminRouter.put('/currencies/:id', requirePermission('settings'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can update currency settings and exchange rates.' });
    return;
  }
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid currency ID.' });
    return;
  }
  const existing = await req.db.queryOne<DbCurrencyRow>('SELECT * FROM currencies WHERE id = ?', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Currency not found.' });
    return;
  }

  const parsed = currencyUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid currency update.' });
    return;
  }
  const d = parsed.data;
  const nextMin = d.min_deposit ?? Number(existing.min_deposit);
  const nextMax = d.max_deposit ?? Number(existing.max_deposit);
  if (nextMax < nextMin) {
    res.status(400).json({ error: 'max_deposit must be >= min_deposit.' });
    return;
  }

  const code = String(existing.code).toUpperCase();
  if (Number(existing.is_default) === 1 && (d.is_active === false || d.deposit_enabled === false) && !d.is_default) {
    res.status(400).json({ error: `Cannot disable the active default currency (${code}). Switch default currency first.` });
    return;
  }

  const nextRateMode = d.rate_mode ?? (existing.rate_mode || 'auto');
  const nextMargin = d.margin_pct ?? Number(existing.margin_pct ?? 0);
  const nextManualRate =
    code === 'USD'
      ? 1
      : d.manual_rate ?? d.rate_to_usd ?? Number(existing.manual_rate || existing.rate_to_usd || 1);
  const baseAutoRate = code === 'USD' ? 1 : Number(existing.auto_rate || existing.rate_to_usd || 1);

  let nextEffectiveRate = Number(existing.rate_to_usd);
  if (code === 'USD') {
    nextEffectiveRate = 1;
  } else if (d.rate_to_usd !== undefined && d.manual_rate === undefined && d.rate_mode === undefined && d.margin_pct === undefined) {
    nextEffectiveRate = Number(d.rate_to_usd);
  } else if (nextRateMode === 'auto') {
    nextEffectiveRate = computeEffectiveRate(baseAutoRate, nextMargin, code);
  } else {
    nextEffectiveRate = computeEffectiveRate(nextManualRate, nextMargin, code);
  }

  const now = nowSqlStr();

  await req.db.transaction(async (tx) => {
    if (d.is_default === true) {
      await tx.execute('UPDATE currencies SET is_default = 0');
      await setSetting(tx, 'default_currency', code);
    }

    await tx.execute(
      `UPDATE currencies SET
         name = COALESCE(?, name),
         symbol = COALESCE(?, symbol),
         decimal_places = COALESCE(?, decimal_places),
         symbol_position = COALESCE(?, symbol_position),
         rate_mode = ?,
         manual_rate = ?,
         margin_pct = ?,
         rate_to_usd = ?,
         min_deposit = ?,
         max_deposit = ?,
         deposit_enabled = ?,
         is_active = ?,
         is_default = ?,
         rate_updated_at = ?
       WHERE id = ?`,
      [
        d.name ?? null,
        d.symbol ?? null,
        d.decimal_places ?? null,
        d.symbol_position ?? null,
        nextRateMode,
        nextManualRate,
        nextMargin,
        nextEffectiveRate,
        nextMin,
        nextMax,
        d.is_default ? 1 : d.deposit_enabled !== undefined ? (d.deposit_enabled ? 1 : 0) : Number(existing.deposit_enabled ?? 1),
        d.is_default ? 1 : d.is_active !== undefined ? (d.is_active ? 1 : 0) : Number(existing.is_active),
        d.is_default ? 1 : Number(existing.is_default),
        now,
        id,
      ]
    );

    await logActivity(
      tx,
      req.user!.id,
      d.is_default ? 'default_currency_changed' : 'currency_updated',
      d.is_default
        ? `Set default currency to ${code}`
        : `Updated currency ${code} (rate=${nextEffectiveRate}, mode=${nextRateMode}, margin=${nextMargin}%)`,
      getClientIp(req)
    );
  });

  res.json({ ok: true, rate_to_usd: nextEffectiveRate });
});

adminRouter.delete('/currencies/:id', requirePermission('settings'), async (req, res) => {
  if (req.user!.role !== 'superadmin') {
    res.status(403).json({ error: 'Only the Super Admin can delete currencies.' });
    return;
  }
  const id = parsePositiveIntId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid currency ID.' });
    return;
  }
  const existing = await req.db.queryOne<DbCurrencyRow>('SELECT * FROM currencies WHERE id = ?', [id]);
  if (!existing) {
    res.status(404).json({ error: 'Currency not found.' });
    return;
  }
  if (existing.code.toUpperCase() === 'USD' || Number(existing.is_default) === 1) {
    res.status(400).json({ error: 'Cannot delete the base USD settlement currency or the active default currency.' });
    return;
  }
  await req.db.execute('DELETE FROM currencies WHERE id = ?', [id]);
  await logActivity(req.db, req.user!.id, 'currency_deleted', `Deleted currency ${existing.code}`, getClientIp(req));
  res.json({ ok: true });
});

// 11. System Logs & Backups
adminRouter.get('/logs', requirePermission('logs'), async (req, res) => {
  const activity = await req.db.query(
    'SELECT l.*, u.username FROM activity_logs l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT 150'
  );
  const guard = await req.db.query(
    'SELECT g.*, u.username FROM guard_logs g LEFT JOIN users u ON u.id = g.user_id ORDER BY g.id DESC LIMIT 150'
  );
  res.json({ activity, guard });
});

adminRouter.get('/backups', requirePermission('logs'), (req, res) => {
  fs.mkdirSync(config.backupDir, { recursive: true });
  const files = fs
    .readdirSync(config.backupDir)
    .filter((f) => f.endsWith('.db') || f.endsWith('.json'))
    .map((f) => {
      const st = fs.statSync(path.join(config.backupDir, f));
      return { filename: f, size: st.size, created_at: st.mtime.toISOString() };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.json({ backups: files, dialect: req.db.dialect });
});

adminRouter.post('/backups', requirePermission('logs'), async (req, res) => {
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (req.db.dialect === 'sqlite') {
      const filename = `starprosmm-backup-${stamp}.db`;
      const dest = path.join(config.backupDir, filename);
      await createSqliteBackup(req.db, dest);
      await logActivity(req.db, req.user!.id, 'database_backup_created', filename, getClientIp(req));
      res.status(201).json({ filename });
      return;
    }

    fs.mkdirSync(config.backupDir, { recursive: true });
    const filename = `starprosmm-snapshot-${stamp}.json`;
    const dest = path.join(config.backupDir, filename);
    const exportTables = [
      'currencies',
      'categories',
      'services',
      'orders',
      'order_tasks',
      'bank_accounts',
      'payments',
      'fund_transfers',
      'ticket_subjects',
      'tickets',
      'ticket_messages',
      'child_panels',
      'cms_pages',
      'blog_posts',
      'news_updates',
      'modules',
    ];
    const snapshot: Record<string, unknown> = {
      exported_at: new Date().toISOString(),
      dialect: req.db.dialect,
      tables: {},
    };
    const tablesObj = snapshot.tables as Record<string, unknown[]>;
    for (const table of exportTables) {
      tablesObj[table] = await req.db.query(`SELECT * FROM ${table}`);
    }
    tablesObj.payment_methods = await req.db.query(
      'SELECT id, name, slug, type, min_amount, max_amount, fee_pct, bonus_pct, instructions, is_active, sort_order FROM payment_methods'
    );
    tablesObj.users = await req.db.query(
      'SELECT id, username, email, first_name, last_name, role, status, balance, spent, debit_limit, currency_code, referral_code, referred_by, email_verified, supabase_uid, created_at FROM users'
    );
    fs.writeFileSync(dest, JSON.stringify(snapshot, null, 2), 'utf8');
    await logActivity(req.db, req.user!.id, 'database_backup_created', filename, getClientIp(req));
    res.status(201).json({ filename });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Backup failed.' });
  }
});

adminRouter.get('/backups/:filename', requirePermission('logs'), (req, res) => {
  const safeName = path.basename(req.params.filename);
  if (!safeName.endsWith('.db') && !safeName.endsWith('.json')) {
    res.status(400).json({ error: 'Invalid backup filename.' });
    return;
  }
  const baseDir = path.resolve(config.backupDir);
  const fullPath = path.resolve(baseDir, safeName);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    res.status(400).json({ error: 'Invalid backup path.' });
    return;
  }
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Backup file not found.' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.download(fullPath, safeName);
});
