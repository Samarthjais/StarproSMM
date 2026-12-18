import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { createSqliteAdapter, offsetHoursSqlStr, type DbClient } from '../db/adapter.js';

process.env.NODE_ENV = 'test';

import { runMigrations } from '../db/migrations.js';
import { seedDatabase } from '../db/seed.js';
import { createApp, isAllowedOrigin } from '../app.js';
import { config } from '../config.js';
import { sha256, verifyPassword } from '../utils/crypto.js';
import {
  DEFAULT_SUPABASE_POOLER,
  resolvePostgresConfig,
  sanitizePgError,
  shouldRequirePersistentPostgres,
} from '../db/client.js';
import {
  assertResolvedSafeProviderUrl,
  assertSafeProviderUrl,
  isPrivateOrBlockedHost,
} from '../services/providerClient.js';
import crypto from 'node:crypto';
import { isCleanEmailAddress, sanitizeHeaderText } from '../services/mail.js';
import { isSupabaseConfigured } from '../services/supabaseClient.js';
import { computeRazorpaySignature } from '../services/paymentGatewayService.js';
import { runDueProviderAutoSyncs, syncSingleProvider } from '../services/providerSyncService.js';

class CookieJar {
  cookies = new Map<string, string>();

  absorb(setCookieHeader: string[] | string | undefined) {
    if (!setCookieHeader) return;
    const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
    for (const raw of list) {
      const [pair] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const k = pair.slice(0, eq).trim();
        const v = pair.slice(eq + 1).trim();
        if (v) this.cookies.set(k, v);
        else this.cookies.delete(k);
      }
    }
  }

  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  jar: CookieJar | null,
  method: string,
  urlPath: string,
  body?: unknown,
  includeCsrf = true,
  extraHeaders?: Record<string, string>
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (jar && jar.header()) {
    headers['Cookie'] = jar.header();
    const csrf = jar.get('starpro_csrf');
    if (includeCsrf && csrf && method !== 'GET') {
      headers['X-CSRF-Token'] = csrf;
    }
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (extraHeaders) {
    Object.assign(headers, extraHeaders);
  }

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (jar) {
    const rawSetCookies =
      typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    jar.absorb(rawSetCookies);
  }

  const text = await res.text();
  const data = text ? (JSON.parse(text) as T) : ({} as T);
  return { status: res.status, data };
}

describe('StarproSMM Full Integration Suite', () => {
  let db: DbClient;
  let server: http.Server;
  let baseUrl: string;
  let tempDir: string;

  const adminJar = new CookieJar();
  const userJar = new CookieJar();
  const secondUserJar = new CookieJar();

  let userApiKey = '';
  let userRefCode = '';

  let prevInstallToken: string | undefined;

  before(async () => {
    prevInstallToken = process.env.ADMIN_SETUP_TOKEN;
    delete process.env.ADMIN_SETUP_TOKEN;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'starprosmm-test-'));
    const rawDb = new DatabaseSync(':memory:');
    rawDb.exec('PRAGMA foreign_keys = ON;');
    db = createSqliteAdapter(rawDb);
    await runMigrations(db);
    await seedDatabase(db);
    const app = createApp(db);
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (prevInstallToken === undefined) delete process.env.ADMIN_SETUP_TOKEN;
    else process.env.ADMIN_SETUP_TOKEN = prevInstallToken;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('bootstraps public config with StarproSMM branding and single-slot admin status', async () => {
    const res = await reqJson<{
      site: Record<string, unknown>;
      currencies: unknown[];
      admin_install: { locked: boolean; single_slot_remaining: number; requires_token: boolean };
    }>(baseUrl, null, 'GET', '/api/public/bootstrap');
    assert.equal(res.status, 200);
    assert.equal(res.data.site.site_name, 'StarproSMM');
    assert.equal('needs_admin_setup' in res.data.site, false);
    assert.equal(res.data.admin_install.locked, false);
    assert.equal(res.data.admin_install.single_slot_remaining, 1);
    assert.ok(res.data.currencies.length >= 4);
  });

  it('enforces single-slot Super Admin creation, never promotes first registrant, and permanently locks after creation', async () => {
    // 1. First user registering before any Super Admin exists must stay a regular user (even with role injection)
    const firstVisitorJar = new CookieJar();
    const firstSignup = await reqJson<{ user: { id: number; role: string } }>(
      baseUrl,
      firstVisitorJar,
      'POST',
      '/api/auth/signup',
      {
        username: 'firstvisitor',
        email: 'firstvisitor@example.com',
        password: 'VisitorPass!123',
        role: 'superadmin',
      }
    );
    assert.equal(firstSignup.status, 201);
    assert.equal(firstSignup.data.user.role, 'user');

    const visitorAdminCheck = await reqJson(baseUrl, firstVisitorJar, 'GET', '/api/admin/reports');
    assert.equal(visitorAdminCheck.status, 403);

    // 2. Legacy public /api/auth/setup-admin endpoint must be retired (404)
    const legacySetup = await reqJson(baseUrl, new CookieJar(), 'POST', '/api/auth/setup-admin', {
      username: 'legacyattacker',
      email: 'legacy@example.com',
      password: 'Password!1234',
    });
    assert.equal(legacySetup.status, 404);

    // 3. When ADMIN_SETUP_TOKEN is not configured, single open slot is available via /status and /verify
    const statusBefore = await reqJson<{
      locked: boolean;
      single_slot_remaining: number;
      requires_token: boolean;
    }>(baseUrl, null, 'GET', '/api/admin-install/status');
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.locked, false);
    assert.equal(statusBefore.data.single_slot_remaining, 1);
    assert.equal(statusBefore.data.requires_token, false);

    const openVerify = await reqJson<{ verified: boolean; requires_token: boolean }>(
      baseUrl,
      null,
      'POST',
      '/api/admin-install/verify',
      {}
    );
    assert.equal(openVerify.status, 200);
    assert.equal(openVerify.data.verified, true);
    assert.equal(openVerify.data.requires_token, false);

    // Configure owner-only installation token on server -> token becomes required
    const validInstallToken = 'owner-install-secret-token-9f8e7d6c5b4a';
    process.env.ADMIN_SETUP_TOKEN = validInstallToken;

    // 4. Signed-in regular customers must be rejected even if they submit the valid token
    const customerVerifyAttempt = await reqJson(
      baseUrl,
      firstVisitorJar,
      'POST',
      '/api/admin-install/verify',
      { install_token: validInstallToken }
    );
    assert.equal(customerVerifyAttempt.status, 403);

    const customerCompleteAttempt = await reqJson(
      baseUrl,
      firstVisitorJar,
      'POST',
      '/api/admin-install/complete',
      {
        install_token: validInstallToken,
        username: 'hijacker',
        email: 'hijack@example.com',
        password: 'StrongPassword!123',
      }
    );
    assert.equal(customerCompleteAttempt.status, 403);

    // 5. Wrong token must be rejected
    const badTokenVerify = await reqJson(baseUrl, null, 'POST', '/api/admin-install/verify', {
      install_token: 'wrong-token-value-0000000000',
    });
    assert.equal(badTokenVerify.status, 403);

    const badTokenComplete = await reqJson(
      baseUrl,
      new CookieJar(),
      'POST',
      '/api/admin-install/complete',
      {
        install_token: 'wrong-token-value-0000000000',
        username: 'badadmin',
        email: 'bad@example.com',
        password: 'StrongPassword!123',
      }
    );
    assert.equal(badTokenComplete.status, 403);

    // 6. Valid token verifies cleanly
    const goodVerify = await reqJson<{ verified: boolean }>(
      baseUrl,
      null,
      'POST',
      '/api/admin-install/verify',
      { install_token: validInstallToken }
    );
    assert.equal(goodVerify.status, 200);
    assert.equal(goodVerify.data.verified, true);

    // 7. Complete initial Super Admin creation
    const installed = await reqJson<{ user: { id: number; role: string } }>(
      baseUrl,
      adminJar,
      'POST',
      '/api/admin-install/complete',
      {
        install_token: validInstallToken,
        username: 'staradmin',
        email: 'admin@starprosmm.test',
        password: 'StrongPassword!123',
      }
    );
    assert.equal(installed.status, 201);
    assert.equal(installed.data.user.role, 'superadmin');

    const lockSetting = await db.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'superadmin_setup_locked'"
    );
    assert.equal(lockSetting?.value, '1');

    // 8. Setup must now be permanently locked even with the exact same valid token
    const lockedVerify = await reqJson<{ locked?: boolean }>(
      baseUrl,
      null,
      'POST',
      '/api/admin-install/verify',
      { install_token: validInstallToken }
    );
    assert.equal(lockedVerify.status, 403);
    assert.equal(lockedVerify.data.locked, true);

    const lockedComplete = await reqJson<{ locked?: boolean }>(
      baseUrl,
      new CookieJar(),
      'POST',
      '/api/admin-install/complete',
      {
        install_token: validInstallToken,
        username: 'secondadmin',
        email: 'second@example.com',
        password: 'StrongPassword!123',
      }
    );
    assert.equal(lockedComplete.status, 403);
    assert.equal(lockedComplete.data.locked, true);

    // 9. Only existing Super Admin can create/authorize additional administrators
    const staffCreate = await reqJson<{ id: number }>(baseUrl, adminJar, 'POST', '/api/admin/users', {
      username: 'staffop',
      email: 'staffop@starprosmm.test',
      password: 'StaffPassword!123',
      role: 'staff',
      permissions: { users: true },
    });
    assert.equal(staffCreate.status, 201);

    const staffJar = new CookieJar();
    const staffLogin = await reqJson<{ user: { role: string } }>(
      baseUrl,
      staffJar,
      'POST',
      '/api/auth/login',
      {
        identifier: 'staffop',
        password: 'StaffPassword!123',
      }
    );
    assert.equal(staffLogin.status, 200);
    assert.equal(staffLogin.data.user.role, 'staff');

    // Staff cannot create another staff or superadmin
    const staffEscalationCreate = await reqJson(baseUrl, staffJar, 'POST', '/api/admin/users', {
      username: 'rogueadmin',
      email: 'rogue@example.com',
      password: 'RoguePassword!123',
      role: 'superadmin',
    });
    assert.equal(staffEscalationCreate.status, 403);

    const staffCreateStaff = await reqJson(baseUrl, staffJar, 'POST', '/api/admin/users', {
      username: 'roguestaff',
      email: 'roguestaff@example.com',
      password: 'RoguePassword!123',
      role: 'staff',
    });
    assert.equal(staffCreateStaff.status, 403);

    // Staff cannot promote an existing user to staff/superadmin or modify the superadmin
    const staffPromoteUser = await reqJson(
      baseUrl,
      staffJar,
      'PUT',
      `/api/admin/users/${firstSignup.data.user.id}`,
      { role: 'superadmin' }
    );
    assert.equal(staffPromoteUser.status, 403);

    const staffEditSuperadmin = await reqJson(
      baseUrl,
      staffJar,
      'PUT',
      `/api/admin/users/${installed.data.user.id}`,
      { status: 'suspended' }
    );
    assert.equal(staffEditSuperadmin.status, 403);

    // Last active Super Admin cannot be demoted
    const demoteLastSuperadmin = await reqJson(
      baseUrl,
      adminJar,
      'PUT',
      `/api/admin/users/${installed.data.user.id}`,
      { role: 'staff' }
    );
    assert.equal(demoteLastSuperadmin.status, 400);

    // Even existing Super Admin cannot create or promote a 2nd Super Admin (single-slot rule)
    const secondSuperCreate = await reqJson<{ locked?: boolean }>(
      baseUrl,
      adminJar,
      'POST',
      '/api/admin/users',
      {
        username: 'secondsuper',
        email: 'secondsuper@starprosmm.test',
        password: 'SecondPassword!123',
        role: 'superadmin',
      }
    );
    assert.equal(secondSuperCreate.status, 403);
    assert.equal(secondSuperCreate.data.locked, true);

    const promoteSecondSuper = await reqJson<{ locked?: boolean }>(
      baseUrl,
      adminJar,
      'PUT',
      `/api/admin/users/${firstSignup.data.user.id}`,
      { role: 'superadmin' }
    );
    assert.equal(promoteSecondSuper.status, 403);
    assert.equal(promoteSecondSuper.data.locked, true);
  });

  it('registers users with referral tracking, enforces CSRF and RBAC', async () => {
    const u1 = await reqJson<{ user: { api_key: string; referral_code: string } }>(
      baseUrl,
      userJar,
      'POST',
      '/api/auth/signup',
      {
        username: 'creator1',
        email: 'creator1@example.com',
        password: 'UserPass!123',
      }
    );
    assert.equal(u1.status, 201);
    userApiKey = u1.data.user.api_key;
    userRefCode = u1.data.user.referral_code;

    const u2 = await reqJson(baseUrl, secondUserJar, 'POST', '/api/auth/signup', {
      username: 'creator2',
      email: 'creator2@example.com',
      password: 'UserPass!123',
      referral_code: userRefCode,
    });
    assert.equal(u2.status, 201);

    // CSRF missing should return 403
    const noCsrf = await reqJson(
      baseUrl,
      userJar,
      'POST',
      '/api/panel/tickets',
      { subject: 'Test', message: 'Should fail CSRF' },
      false
    );
    assert.equal(noCsrf.status, 403);

    // Non-admin calling admin endpoint should return 403
    const adminAttempt = await reqJson(baseUrl, userJar, 'GET', '/api/admin/reports');
    assert.equal(adminAttempt.status, 403);
  });

  it('processes deposit approval with bonus and referral commission atomically', async () => {
    const methodsRes = await reqJson<{ methods: Array<{ id: number }> }>(
      baseUrl,
      secondUserJar,
      'GET',
      '/api/panel/funds/methods'
    );
    const methodId = methodsRes.data.methods[0].id;

    const dep = await reqJson<{ paymentId: number; totalCredited: number }>(
      baseUrl,
      secondUserJar,
      'POST',
      '/api/panel/funds/deposit',
      {
        method_id: methodId,
        amount: 100,
        transaction_ref: 'BANK-REF-9001',
      }
    );
    assert.equal(dep.status, 201);
    assert.equal(dep.data.totalCredited, 105); // 5% method bonus

    const approve = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/admin/payments/${dep.data.paymentId}/approve`
    );
    assert.equal(approve.status, 200);

    // creator2 should have $105; creator1 (referrer) should have 5% of $100 = $5
    const u2Me = await reqJson<{ user: { balance: number } }>(baseUrl, secondUserJar, 'GET', '/api/auth/me');
    assert.equal(u2Me.data.user.balance, 105);

    const u1Me = await reqJson<{ user: { balance: number } }>(baseUrl, userJar, 'GET', '/api/auth/me');
    assert.equal(u1Me.data.user.balance, 5);
  });

  it('places single, mass, and API v2 orders, and handles admin cancellation refund', async () => {
    // Single order by creator2
    const ord = await reqJson<{ orderId: number; charge: number }>(
      baseUrl,
      secondUserJar,
      'POST',
      '/api/panel/orders',
      {
        service_id: 1,
        link: 'https://instagram.com/starpro_test',
        quantity: 1000,
      }
    );
    assert.equal(ord.status, 201);
    assert.equal(ord.data.charge, 1.85);

    // Admin cancels order -> refunds $1.85
    const cancel = await reqJson(baseUrl, adminJar, 'PUT', `/api/admin/orders/${ord.data.orderId}`, {
      status: 'canceled',
    });
    assert.equal(cancel.status, 200);

    const u2AfterRefund = await reqJson<{ user: { balance: number } }>(
      baseUrl,
      secondUserJar,
      'GET',
      '/api/auth/me'
    );
    assert.equal(u2AfterRefund.data.user.balance, 105);

    // Mass order
    const mass = await reqJson<{ results: Array<{ ok: boolean; orderId?: number }> }>(
      baseUrl,
      secondUserJar,
      'POST',
      '/api/panel/mass-order',
      { lines: '1 | https://instagram.com/a | 500\n4 | https://youtube.com/watch?v=1 | 1000' }
    );
    assert.equal(mass.status, 200);
    assert.equal(mass.data.results.filter((r) => r.ok).length, 2);

    // API v2 balance, services, add, status
    const v2Bal = await reqJson<{ balance: string }>(
      baseUrl,
      null,
      'POST',
      '/api/v2',
      { key: userApiKey, action: 'balance' }
    );
    assert.equal(v2Bal.status, 200);
    assert.equal(Number(v2Bal.data.balance), 5);

    const v2Add = await reqJson<{ order: number }>(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'add',
      service: 1,
      link: 'https://instagram.com/api_v2_test',
      quantity: 500,
    });
    assert.equal(v2Add.status, 200);
    assert.ok(v2Add.data.order > 0);

    const v2Status = await reqJson<{ status: string }>(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'status',
      order: v2Add.data.order,
    });
    assert.equal(v2Status.status, 200);
    assert.equal(v2Status.data.status, 'pending');
  });

  it('supports P2P fund transfers, tickets, child panels, and password reset', async () => {
    const tr = await reqJson(baseUrl, secondUserJar, 'POST', '/api/panel/transfer-funds', {
      recipient: 'creator1',
      amount: 10,
      note: 'Team budget',
    });
    assert.equal(tr.status, 201);

    const cp = await reqJson(baseUrl, secondUserJar, 'POST', '/api/panel/child-panels', {
      domain: 'panel.starpro-reseller.example',
      currency_code: 'USD',
      admin_username: 'reseller',
    });
    assert.equal(cp.status, 201);

    const tk = await reqJson<{ ticketId: number }>(baseUrl, userJar, 'POST', '/api/panel/tickets', {
      subject: 'Order Refill / Speed Inquiry',
      message: 'Please check order #1.',
    });
    assert.equal(tk.status, 201);

    const reply = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      `/api/admin/tickets/${tk.data.ticketId}/reply`,
      { message: 'Checked and running smoothly.' }
    );
    assert.equal(reply.status, 201);

    // Password reset confirm
    const rawToken = 'a'.repeat(64);
    await db.execute(
      "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ((SELECT id FROM users WHERE username = 'creator1'), ?, ?)",
      [sha256(rawToken), offsetHoursSqlStr(1)]
    );

    const resetConfirm = await reqJson(baseUrl, null, 'POST', '/api/auth/reset-password/confirm', {
      token: rawToken,
      password: 'NewSecurePass!999',
    });
    assert.equal(resetConfirm.status, 200);

    const oldSessionCheck = await reqJson<{ user: unknown }>(baseUrl, userJar, 'GET', '/api/auth/me');
    assert.equal(oldSessionCheck.data.user, null);

    const relogin = await reqJson(baseUrl, new CookieJar(), 'POST', '/api/auth/login', {
      identifier: 'creator1',
      password: 'NewSecurePass!999',
    });
    assert.equal(relogin.status, 200);
  });

  it('rejects invalid numeric IDs with 400 across panel, admin, and API v2 routes', async () => {
    const badPanelTicket = await reqJson(baseUrl, secondUserJar, 'GET', '/api/panel/tickets/notanumber');
    assert.equal(badPanelTicket.status, 400);

    const badPanelTask = await reqJson(baseUrl, secondUserJar, 'POST', '/api/panel/orders/abc/task', {
      task_type: 'cancel',
    });
    assert.equal(badPanelTask.status, 400);

    const badAdminOrder = await reqJson(baseUrl, adminJar, 'PUT', '/api/admin/orders/abc', {
      status: 'completed',
    });
    assert.equal(badAdminOrder.status, 400);

    const overflowAdminUser = await reqJson(
      baseUrl,
      adminJar,
      'POST',
      '/api/admin/users/999999999999/balance',
      { amount: 5, type: 'credit' }
    );
    assert.equal(overflowAdminUser.status, 400);

    const badV2Status = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'status',
      order: 'abc',
    });
    assert.equal(badV2Status.status, 400);
  });

  it('caps cumulative refunds on partial -> canceled transitions and reports net revenue accurately', async () => {
    // Capture creator2 current balance before placing a fresh $1.85 order
    const beforeMe = await reqJson<{ user: { balance: number } }>(
      baseUrl,
      secondUserJar,
      'GET',
      '/api/auth/me'
    );
    const startBal = beforeMe.data.user.balance;

    const placed = await reqJson<{ orderId: number; charge: number }>(
      baseUrl,
      secondUserJar,
      'POST',
      '/api/panel/orders',
      {
        service_id: 1,
        link: 'https://instagram.com/partial_cancel_cap_test',
        quantity: 1000,
      }
    );
    assert.equal(placed.status, 201);
    assert.equal(placed.data.charge, 1.85);

    // 1. Admin marks order partial with 400 remains -> refunds 40% ($0.74)
    const partialRes = await reqJson(
      baseUrl,
      adminJar,
      'PUT',
      `/api/admin/orders/${placed.data.orderId}`,
      { status: 'partial', remains: 400 }
    );
    assert.equal(partialRes.status, 200);

    const midMe = await reqJson<{ user: { balance: number } }>(
      baseUrl,
      secondUserJar,
      'GET',
      '/api/auth/me'
    );
    assert.equal(Number((midMe.data.user.balance - (startBal - 1.85)).toFixed(4)), 0.74);

    // 2. Admin then cancels the same order -> should only refund the remaining $1.11, returning balance to startBal
    const cancelRes = await reqJson(
      baseUrl,
      adminJar,
      'PUT',
      `/api/admin/orders/${placed.data.orderId}`,
      { status: 'canceled' }
    );
    assert.equal(cancelRes.status, 200);

    const endMe = await reqJson<{ user: { balance: number } }>(
      baseUrl,
      secondUserJar,
      'GET',
      '/api/auth/me'
    );
    assert.equal(Number(endMe.data.user.balance.toFixed(4)), Number(startBal.toFixed(4)));

    // 3. Re-canceling or switching to refunded must refund $0
    const repeatRes = await reqJson(
      baseUrl,
      adminJar,
      'PUT',
      `/api/admin/orders/${placed.data.orderId}`,
      { status: 'refunded' }
    );
    assert.equal(repeatRes.status, 200);
    const afterRepeatMe = await reqJson<{ user: { balance: number } }>(
      baseUrl,
      secondUserJar,
      'GET',
      '/api/auth/me'
    );
    assert.equal(Number(afterRepeatMe.data.user.balance.toFixed(4)), Number(startBal.toFixed(4)));

    // 4. Reports net revenue matches SUM(charge - refunded_amount) for non-canceled/non-refunded orders
    const reports = await reqJson<{ kpis: { total_revenue: number } }>(
      baseUrl,
      adminJar,
      'GET',
      '/api/admin/reports'
    );
    assert.equal(reports.status, 200);
    const expectedRow = await db.queryOne<{ rev: number }>(
      `SELECT COALESCE(SUM(CASE WHEN (charge - COALESCE(refunded_amount, 0)) > 0 THEN (charge - COALESCE(refunded_amount, 0)) ELSE 0 END), 0) AS rev
       FROM orders WHERE status NOT IN ('canceled', 'refunded')`
    );
    assert.equal(
      Number(reports.data.kpis.total_revenue.toFixed(4)),
      Number(Number(expectedRow?.rev || 0).toFixed(4))
    );
  });

  it('enforces API v2 refill/cancel status, eligibility, and duplicate task guards', async () => {
    const v2Order = await reqJson<{ order: number }>(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'add',
      service: 1,
      link: 'https://instagram.com/v2_task_guard',
      quantity: 100,
    });
    assert.equal(v2Order.status, 200);

    // Pending order cannot be refilled
    const refillPending = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'refill',
      order: v2Order.data.order,
    });
    assert.equal(refillPending.status, 400);

    // Cancel succeeds once, duplicate cancel is rejected with 409
    const cancelFirst = await reqJson<{ cancel: number }>(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'cancel',
      order: v2Order.data.order,
    });
    assert.equal(cancelFirst.status, 200);
    assert.ok(cancelFirst.data.cancel > 0);

    const cancelDup = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'cancel',
      order: v2Order.data.order,
    });
    assert.equal(cancelDup.status, 409);

    // Completed order on service 1 (refill_enabled=1) allows refill once, then rejects duplicate with 409
    await reqJson(baseUrl, adminJar, 'PUT', `/api/admin/orders/${v2Order.data.order}`, {
      status: 'completed',
    });
    const refillCompleted = await reqJson<{ refill: number }>(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'refill',
      order: v2Order.data.order,
    });
    assert.equal(refillCompleted.status, 200);

    const refillDup = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'refill',
      order: v2Order.data.order,
    });
    assert.equal(refillDup.status, 409);
  });

  it('revokes other active sessions when updating password via account settings', async () => {
    const primaryJar = new CookieJar();
    const otherJar = new CookieJar();

    const login1 = await reqJson(baseUrl, primaryJar, 'POST', '/api/auth/login', {
      identifier: 'creator1',
      password: 'NewSecurePass!999',
    });
    assert.equal(login1.status, 200);

    const login2 = await reqJson(baseUrl, otherJar, 'POST', '/api/auth/login', {
      identifier: 'creator1',
      password: 'NewSecurePass!999',
    });
    assert.equal(login2.status, 200);

    const updatePass = await reqJson(baseUrl, primaryJar, 'PUT', '/api/panel/account', {
      current_password: 'NewSecurePass!999',
      new_password: 'UpdatedPass!2026',
    });
    assert.equal(updatePass.status, 200);

    // Primary acting session stays signed in
    const primaryMe = await reqJson<{ user: { username: string } | null }>(
      baseUrl,
      primaryJar,
      'GET',
      '/api/auth/me'
    );
    assert.equal(primaryMe.data.user?.username, 'creator1');

    // Other active session has been revoked
    const otherMe = await reqJson<{ user: { username: string } | null }>(
      baseUrl,
      otherJar,
      'GET',
      '/api/auth/me'
    );
    assert.equal(otherMe.data.user, null);
  });

  it('resolves Supabase pooler parameters, libpq strings, and sanitizes database errors', () => {
    // 1. PGPASSWORD alone uses Supabase pooler defaults
    const defaultResolved = resolvePostgresConfig({
      PGPASSWORD: 'p@ss#word?with/specials',
    } as NodeJS.ProcessEnv);
    assert.equal(defaultResolved.configured, true);
    assert.equal(defaultResolved.source, 'pg_params');
    assert.equal(defaultResolved.host, DEFAULT_SUPABASE_POOLER.host);
    assert.equal(defaultResolved.port, 5432);
    assert.equal(defaultResolved.database, 'postgres');
    assert.equal(defaultResolved.user, 'postgres.rtozjlngticxogxaqfbe');
    assert.equal(defaultResolved.poolConfig?.password, 'p@ss#word?with/specials');

    // 2. Explicit discrete PG* overrides
    const customResolved = resolvePostgresConfig({
      PGHOST: 'custom-pooler.supabase.com',
      PGPORT: '6543',
      PGDATABASE: 'appdb',
      PGUSER: 'postgres.custom',
      PGPASSWORD: 'secret@value!',
      DB_STRICT_POSTGRES: 'true',
    } as NodeJS.ProcessEnv);
    assert.equal(customResolved.configured, true);
    assert.equal(customResolved.strictMode, true);
    assert.equal(customResolved.host, 'custom-pooler.supabase.com');
    assert.equal(customResolved.port, 6543);
    assert.equal(customResolved.database, 'appdb');
    assert.equal(customResolved.user, 'postgres.custom');
    assert.equal(customResolved.poolConfig?.password, 'secret@value!');

    // 3. libpq key=value connection parameter string in DATABASE_URL
    const kvResolved = resolvePostgresConfig({
      DATABASE_URL:
        'host=aws-1-ap-south-1.pooler.supabase.com port=5432 dbname=postgres user=postgres.rtozjlngticxogxaqfbe password=kv_secret',
    } as NodeJS.ProcessEnv);
    assert.equal(kvResolved.configured, true);
    assert.equal(kvResolved.source, 'database_url');
    assert.equal(kvResolved.host, 'aws-1-ap-south-1.pooler.supabase.com');
    assert.equal(kvResolved.user, 'postgres.rtozjlngticxogxaqfbe');
    assert.equal(kvResolved.poolConfig?.password, 'kv_secret');

    // 4. Remote host without password stays unconfigured with clear reason
    const missingPw = resolvePostgresConfig({
      PGHOST: 'aws-1-ap-south-1.pooler.supabase.com',
      PGUSER: 'postgres.rtozjlngticxogxaqfbe',
    } as NodeJS.ProcessEnv);
    assert.equal(missingPw.configured, false);
    assert.ok(missingPw.missingReason && missingPw.missingReason.includes('PGPASSWORD'));

    // 5. sanitizePgError removes credentials from URIs and key=value strings
    const scrubbed = sanitizePgError(
      new Error(
        'connect failed for postgresql://postgres.abc:SuperSecretPass@aws-1-ap-south-1.pooler.supabase.com:5432/postgres and password=OtherSecret!'
      )
    );
    assert.equal(scrubbed.includes('SuperSecretPass'), false);
    assert.equal(scrubbed.includes('OtherSecret!'), false);
    assert.ok(scrubbed.includes('[redacted-uri]'));
    assert.ok(scrubbed.includes('password=[redacted]'));
  });

  it('exposes sanitized pg diagnostics in admin reports and restricts pooler test endpoint to authorized admins', async () => {
    // Non-admin user is rejected
    const forbiddenTest = await reqJson(baseUrl, secondUserJar, 'POST', '/api/admin/database/test');
    assert.equal(forbiddenTest.status, 403);

    // Admin reports includes pg diagnostics without sensitive fields
    const reports = await reqJson<{
      database: {
        dialect: string;
        pg: {
          configured: boolean;
          connected: boolean;
          host: string | null;
          port: number | null;
          database: string | null;
          user: string | null;
          password?: string;
        };
      };
    }>(baseUrl, adminJar, 'GET', '/api/admin/reports');
    assert.equal(reports.status, 200);
    assert.equal(reports.data.database.dialect, 'sqlite');
    assert.ok(reports.data.database.pg);
    assert.equal(reports.data.database.pg.password, undefined);

    // Admin pooler test returns clean diagnostics result when PGPASSWORD is absent in test env
    const prevPw = process.env.PGPASSWORD;
    const prevUrl = process.env.DATABASE_URL;
    delete process.env.PGPASSWORD;
    delete process.env.DATABASE_URL;
    try {
      const probe = await reqJson<{
        ok: boolean;
        version: string | null;
        diagnostics: { configured: boolean; connected: boolean; lastError: string | null };
        restartRequired: boolean;
      }>(baseUrl, adminJar, 'POST', '/api/admin/database/test');
      assert.equal(probe.status, 200);
      assert.equal(probe.data.ok, false);
      assert.equal(probe.data.diagnostics.configured, false);
      assert.ok(probe.data.diagnostics.lastError);
    } finally {
      if (prevPw !== undefined) process.env.PGPASSWORD = prevPw;
      if (prevUrl !== undefined) process.env.DATABASE_URL = prevUrl;
    }
  });

  it('enforces strict CORS origins, CSP, no-store on sensitive endpoints, and /uploads sandbox headers', async () => {
    assert.equal(isAllowedOrigin('https://evil-clone.vercel.app'), false);
    assert.equal(isAllowedOrigin('https://evil-clone.onrender.com'), false);
    assert.equal(isAllowedOrigin('https://evil-clone.run.app'), false);
    assert.equal(isAllowedOrigin('https://starprosmm.live'), true);
    assert.equal(isAllowedOrigin('https://www.starprosmm.live'), true);

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Origin: 'https://starprosmm.live' },
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.headers.get('access-control-allow-origin'), 'https://starprosmm.live');
    assert.ok(meRes.headers.get('content-security-policy')?.includes("object-src 'none'"));
    assert.equal(meRes.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(meRes.headers.get('cache-control')?.includes('no-store'));
    assert.equal(meRes.headers.get('referrer-policy'), 'no-referrer');

    const badCors = await fetch(`${baseUrl}/api/public/bootstrap`, {
      headers: { Origin: 'https://attacker.vercel.app' },
    });
    assert.equal(badCors.headers.get('access-control-allow-origin'), null);
  });

  it('blocks GET on /api/v2, logs invalid API keys, and prevents staff wildcard permission escalation', async () => {
    const getV2 = await reqJson(
      baseUrl,
      null,
      'GET',
      `/api/v2?key=${encodeURIComponent(userApiKey)}&action=balance`
    );
    assert.equal(getV2.status, 405);

    const badKey = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: 'invalid-key-probe-123',
      action: 'balance',
    });
    assert.equal(badKey.status, 401);
    const guardRow = await db.queryOne<{ event_type: string }>(
      "SELECT event_type FROM guard_logs WHERE event_type = 'api_v2_invalid_key' ORDER BY id DESC LIMIT 1"
    );
    assert.equal(guardRow?.event_type, 'api_v2_invalid_key');

    // Attempt to create a staff user with wildcard { all: true } and unknown keys
    const wildcardStaff = await reqJson<{ user: { permissions: Record<string, boolean> } }>(
      baseUrl,
      adminJar,
      'POST',
      '/api/admin/users',
      {
        username: 'limitedstaff',
        email: 'limitedstaff@starprosmm.test',
        password: 'StaffPassword!123',
        role: 'staff',
        permissions: { all: true, orders: true, rogue_flag: true },
      }
    );
    assert.equal(wildcardStaff.status, 201);
    assert.equal(wildcardStaff.data.user.permissions.all, undefined);
    assert.equal(wildcardStaff.data.user.permissions.rogue_flag, undefined);
    assert.equal(wildcardStaff.data.user.permissions.orders, true);

    const limitedJar = new CookieJar();
    const loginRes = await reqJson(baseUrl, limitedJar, 'POST', '/api/auth/login', {
      identifier: 'limitedstaff',
      password: 'StaffPassword!123',
    });
    assert.equal(loginRes.status, 200);

    // Allowed route works, unpermitted routes stay blocked
    const ordersOk = await reqJson(baseUrl, limitedJar, 'GET', '/api/admin/orders');
    assert.equal(ordersOk.status, 200);
    const settingsBlocked = await reqJson(baseUrl, limitedJar, 'GET', '/api/admin/settings');
    assert.equal(settingsBlocked.status, 403);
    const usersBlocked = await reqJson(baseUrl, limitedJar, 'GET', '/api/admin/users');
    assert.equal(usersBlocked.status, 403);
  });

  it('blocks SSRF targets, verifies image upload magic bytes, prevents mail header injection, and enforces customer isolation', async () => {
    // 1. SSRF URL & private host checks
    assert.equal(isPrivateOrBlockedHost('127.0.0.1'), true);
    assert.equal(isPrivateOrBlockedHost('169.254.169.254'), true);
    assert.equal(isPrivateOrBlockedHost('::ffff:127.0.0.1'), true);
    assert.throws(() => assertSafeProviderUrl('https://user:pass@example.com/api'));
    await assert.rejects(() => assertResolvedSafeProviderUrl('http://169.254.169.254/latest/meta-data/'));
    await assert.rejects(() => assertResolvedSafeProviderUrl('http://127.0.0.1:3000/api/health'));

    const ssrfProvider = await reqJson(baseUrl, adminJar, 'POST', '/api/admin/providers', {
      name: 'MetadataProbe',
      api_url: 'http://169.254.169.254/latest/meta-data/',
      api_key: 'test-key',
    });
    assert.equal(ssrfProvider.status, 400);

    // 2. Upload magic-byte verification and /uploads sandbox headers
    const csrfToken = adminJar.get('starpro_csrf') || '';
    const fakeForm = new FormData();
    fakeForm.append('target', 'logo_url');
    fakeForm.append('file', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'evil.png');
    const badUpload = await fetch(`${baseUrl}/api/admin/settings/upload`, {
      method: 'POST',
      headers: {
        Cookie: adminJar.header(),
        'X-CSRF-Token': csrfToken,
      },
      body: fakeForm,
    });
    assert.equal(badUpload.status, 400);

    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const validForm = new FormData();
    validForm.append('target', 'logo_url');
    validForm.append('file', new Blob([pngHeader], { type: 'image/png' }), 'logo.png');
    const goodUpload = await fetch(`${baseUrl}/api/admin/settings/upload`, {
      method: 'POST',
      headers: {
        Cookie: adminJar.header(),
        'X-CSRF-Token': csrfToken,
      },
      body: validForm,
    });
    assert.equal(goodUpload.status, 200);
    const uploadedData = (await goodUpload.json()) as { url: string };
    assert.ok(uploadedData.url.startsWith('/uploads/'));

    const assetRes = await fetch(`${baseUrl}${uploadedData.url}`);
    assert.equal(assetRes.status, 200);
    assert.equal(assetRes.headers.get('content-security-policy'), "sandbox; default-src 'none'; img-src 'self'");
    assert.equal(assetRes.headers.get('cross-origin-resource-policy'), 'same-site');
    assert.equal(assetRes.headers.get('x-content-type-options'), 'nosniff');

    // Clean up uploaded test file
    const uploadedFile = path.join(config.uploadDir, path.basename(uploadedData.url));
    if (fs.existsSync(uploadedFile)) fs.unlinkSync(uploadedFile);

    // 3. Mail header injection & URL scheme validation & Supabase sync gate
    assert.equal(sanitizeHeaderText('Hello\r\nBcc: evil@attacker.test').includes('\n'), false);
    assert.equal(isCleanEmailAddress('victim@example.com\r\nBcc: evil@attacker.test'), false);
    assert.equal(config.supabaseAuthSyncEnabled, false);
    assert.equal(isSupabaseConfigured(), false);

    const badSmtp = await reqJson(baseUrl, adminJar, 'POST', '/api/admin/settings/test-smtp', {
      to: 'victim@example.com\r\nBcc: evil@attacker.test',
    });
    assert.equal(badSmtp.status, 400);

    const badUrlSetting = await reqJson(baseUrl, adminJar, 'PUT', '/api/admin/settings', {
      whatsapp_url: 'javascript:alert(1)',
    });
    assert.equal(badUrlSetting.status, 400);

    // 4. Customer isolation & overdraft rejection (userJar session was rotated in earlier password test)
    const freshUser1Jar = new CookieJar();
    const u1Relogin = await reqJson(baseUrl, freshUser1Jar, 'POST', '/api/auth/login', {
      identifier: 'creator1',
      password: 'UpdatedPass!2026',
    });
    assert.equal(u1Relogin.status, 200);

    const u1Tickets = await reqJson<{ tickets: Array<{ id: number }> }>(
      baseUrl,
      freshUser1Jar,
      'GET',
      '/api/panel/tickets'
    );
    assert.equal(u1Tickets.status, 200);
    const u1TicketId = u1Tickets.data.tickets[0]?.id;
    assert.ok(u1TicketId);
    const crossTicketRead = await reqJson(
      baseUrl,
      secondUserJar,
      'GET',
      `/api/panel/tickets/${u1TicketId}`
    );
    assert.equal(crossTicketRead.status, 404);

    const overdraft = await reqJson(baseUrl, secondUserJar, 'POST', '/api/panel/transfer-funds', {
      recipient: 'creator1',
      amount: 999999,
    });
    assert.equal(overdraft.status, 400);
  });

  it('configures payment gateways securely, runs Stripe checkout + signed webhook idempotently, and verifies Razorpay signatures', async () => {
    // 1. Admin creates Stripe and Razorpay gateways with encrypted credentials
    const stripeCreate = await reqJson<{ id: number; slug: string }>(
      baseUrl,
      adminJar,
      'POST',
      '/api/admin/payment-methods',
      {
        name: 'Stripe Test Gateway',
        type: 'stripe',
        min_amount: 5,
        max_amount: 5000,
        fee_pct: 2,
        bonus_pct: 5,
        is_active: true,
        config: {
          publishable_key: 'pk_test_starpro_123',
          secret_key: 'sk_test_starpro_secret_999',
          webhook_secret: 'whsec_starpro_test_secret_abc',
        },
      }
    );
    assert.equal(stripeCreate.status, 201);
    const stripeMethodId = stripeCreate.data.id;
    assert.ok(stripeMethodId > 0);

    const rzpCreate = await reqJson<{ id: number; slug: string }>(
      baseUrl,
      adminJar,
      'POST',
      '/api/admin/payment-methods',
      {
        name: 'Razorpay UPI & Cards',
        type: 'razorpay',
        min_amount: 5,
        max_amount: 5000,
        fee_pct: 0,
        bonus_pct: 0,
        is_active: true,
        config: {
          currency: 'INR',
          key_id: 'rzp_test_starpro_key',
          key_secret: 'rzp_test_starpro_secret_xyz',
        },
      }
    );
    assert.equal(rzpCreate.status, 201);
    const rzpMethodId = rzpCreate.data.id;
    assert.ok(rzpMethodId > 0);

    // Admin listing shows configuration flags cleanly without raw secrets
    const adminMethods = await reqJson<{
      methods: Array<{
        id: number;
        is_automated: boolean;
        is_configured: boolean;
        secrets_status: Record<string, boolean>;
        config_enc?: string;
        secret_key?: string;
      }>;
    }>(baseUrl, adminJar, 'GET', '/api/admin/payment-methods');
    assert.equal(adminMethods.status, 200);
    const stripeAdminRow = adminMethods.data.methods.find((m) => m.id === stripeMethodId);
    const rzpAdminRow = adminMethods.data.methods.find((m) => m.id === rzpMethodId);
    assert.ok(stripeAdminRow);
    assert.ok(rzpAdminRow);
    assert.equal(stripeAdminRow.is_automated, true);
    assert.equal(stripeAdminRow.is_configured, true);
    assert.equal(stripeAdminRow.secrets_status.secret_key_set, true);
    assert.equal(stripeAdminRow.secrets_status.webhook_secret_set, true);
    assert.equal(stripeAdminRow.secret_key, undefined);
    assert.equal(stripeAdminRow.config_enc, undefined);
    assert.equal(rzpAdminRow.is_configured, true);
    assert.equal(rzpAdminRow.secrets_status.key_secret_set, true);
    const adminSerialized = JSON.stringify(adminMethods.data.methods);
    assert.equal(adminSerialized.includes('sk_test_starpro_secret_999'), false);
    assert.equal(adminSerialized.includes('whsec_starpro_test_secret_abc'), false);
    assert.equal(adminSerialized.includes('rzp_test_starpro_secret_xyz'), false);

    // 2. Customer listing must never leak secret keys or webhook secrets
    const freshUserJar = new CookieJar();
    const u1Login = await reqJson(baseUrl, freshUserJar, 'POST', '/api/auth/login', {
      identifier: 'creator1',
      password: 'UpdatedPass!2026',
    });
    assert.equal(u1Login.status, 200);

    const methodsList = await reqJson<{ methods: Array<Record<string, unknown>> }>(
      baseUrl,
      freshUserJar,
      'GET',
      '/api/panel/funds/methods'
    );
    assert.equal(methodsList.status, 200);
    const serialized = JSON.stringify(methodsList.data.methods);
    assert.equal(serialized.includes('sk_test_starpro_secret_999'), false);
    assert.equal(serialized.includes('whsec_starpro_test_secret_abc'), false);
    assert.equal(serialized.includes('rzp_test_starpro_secret_xyz'), false);

    // Automated gateway rejects manual /funds/deposit submission
    const manualAttemptOnStripe = await reqJson(baseUrl, freshUserJar, 'POST', '/api/panel/funds/deposit', {
      method_id: stripeMethodId,
      amount: 20,
      transaction_ref: 'FAKE_REF',
    });
    assert.equal(manualAttemptOnStripe.status, 400);

    const beforeProfile = await reqJson<{ user: { balance: number } }>(
      baseUrl,
      freshUserJar,
      'GET',
      '/api/auth/me'
    );
    const initialBalance = Number(beforeProfile.data.user.balance);

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === 'https://api.stripe.com/v1/checkout/sessions') {
        return new Response(
          JSON.stringify({
            id: 'cs_test_session_001',
            url: 'https://checkout.stripe.com/c/pay/cs_test_session_001',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr === 'https://api.razorpay.com/v1/orders') {
        return new Response(
          JSON.stringify({
            id: 'order_rzp_test_001',
            amount: 84000,
            currency: 'INR',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      // 3. Stripe checkout initiation + signed webhook delivery + replay protection
      const stripeCheckout = await reqJson<{
        action: string;
        paymentId: number;
        totalCredited: number;
        sessionId: string;
      }>(baseUrl, freshUserJar, 'POST', '/api/panel/funds/checkout', {
        method_id: stripeMethodId,
        amount: 100,
      });
      assert.equal(stripeCheckout.status, 201);
      assert.equal(stripeCheckout.data.action, 'redirect');
      assert.equal(stripeCheckout.data.sessionId, 'cs_test_session_001');
      // $100 + 5% bonus ($5) - 2% fee ($2) = $103
      assert.equal(stripeCheckout.data.totalCredited, 103);

      const stripePayload = JSON.stringify({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_session_001',
            payment_status: 'paid',
            amount_total: 10000,
            payment_intent: 'pi_test_999',
            metadata: { payment_id: String(stripeCheckout.data.paymentId) },
          },
        },
      });

      // Invalid Stripe webhook signature must return 401
      const badWebhook = await origFetch(`${baseUrl}/api/webhooks/stripe/${stripeMethodId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': 't=1700000000,v1=deadbeef',
        },
        body: stripePayload,
      });
      assert.equal(badWebhook.status, 401);

      // Valid signed Stripe webhook credits wallet
      const ts = Math.floor(Date.now() / 1000);
      const validSig = crypto
        .createHmac('sha256', 'whsec_starpro_test_secret_abc')
        .update(`${ts}.${stripePayload}`)
        .digest('hex');
      const goodWebhook = await origFetch(`${baseUrl}/api/webhooks/stripe/${stripeMethodId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${ts},v1=${validSig}`,
        },
        body: stripePayload,
      });
      assert.equal(goodWebhook.status, 200);

      // Replay same signed webhook must remain idempotent (no double credit)
      const replayWebhook = await origFetch(`${baseUrl}/api/webhooks/stripe/${stripeMethodId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${ts},v1=${validSig}`,
        },
        body: stripePayload,
      });
      assert.equal(replayWebhook.status, 200);

      const afterStripe = await reqJson<{ user: { balance: number } }>(
        baseUrl,
        freshUserJar,
        'GET',
        '/api/auth/me'
      );
      assert.equal(
        Number((Number(afterStripe.data.user.balance) - initialBalance).toFixed(2)),
        103
      );

      // 4. Razorpay modal order creation + signature verification
      const rzpCheckout = await reqJson<{
        action: string;
        paymentId: number;
        orderId: string;
        keyId: string;
        currency: string;
      }>(baseUrl, freshUserJar, 'POST', '/api/panel/funds/checkout', {
        method_id: rzpMethodId,
        amount: 10,
      });
      assert.equal(rzpCheckout.status, 201);
      assert.equal(rzpCheckout.data.action, 'razorpay_modal');
      assert.equal(rzpCheckout.data.orderId, 'order_rzp_test_001');
      assert.equal(rzpCheckout.data.keyId, 'rzp_test_starpro_key');
      assert.equal(rzpCheckout.data.currency, 'INR');

      const badRzpVerify = await reqJson(baseUrl, freshUserJar, 'POST', '/api/panel/funds/verify', {
        payment_id: rzpCheckout.data.paymentId,
        razorpay_order_id: 'order_rzp_test_001',
        razorpay_payment_id: 'pay_rzp_test_555',
        razorpay_signature: 'tampered_signature',
      });
      assert.equal(badRzpVerify.status, 400);

      const validRzpSig = computeRazorpaySignature(
        'order_rzp_test_001',
        'pay_rzp_test_555',
        'rzp_test_starpro_secret_xyz'
      );
      const goodRzpVerify = await reqJson<{ status: string; credited: number }>(
        baseUrl,
        freshUserJar,
        'POST',
        '/api/panel/funds/verify',
        {
          payment_id: rzpCheckout.data.paymentId,
          razorpay_order_id: 'order_rzp_test_001',
          razorpay_payment_id: 'pay_rzp_test_555',
          razorpay_signature: validRzpSig,
        }
      );
      assert.equal(goodRzpVerify.status, 200);
      assert.equal(goodRzpVerify.data.status, 'completed');
      assert.equal(goodRzpVerify.data.credited, 10);

      const afterRzp = await reqJson<{ user: { balance: number } }>(
        baseUrl,
        freshUserJar,
        'GET',
        '/api/auth/me'
      );
      assert.equal(
        Number((Number(afterRzp.data.user.balance) - initialBalance).toFixed(2)),
        113
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('auto-imports, auto-updates, soft-disables removed upstream provider services, and enforces CRON_SECRET', async () => {
    // Public IP literal bypasses DNS flakiness while preserving SSRF private-network blocking
    const remoteApiUrl = 'https://93.184.216.34/api/v2';

    let remoteCatalog = [
      {
        service: '501',
        name: 'Instagram Real Followers [Fast]',
        category: 'Instagram Synced',
        type: 'Default',
        rate: '2.00',
        min: '100',
        max: '25000',
        refill: true,
        cancel: true,
        dripfeed: false,
        desc: 'Synced v1 description',
      },
      {
        service: '502',
        name: 'YouTube Views High Retention',
        category: 'YouTube Synced',
        type: 'Default',
        rate: '4.00',
        min: '500',
        max: '50000',
        refill: false,
        cancel: false,
        dripfeed: true,
      },
    ];

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === remoteApiUrl) {
        const bodyText = typeof init?.body === 'string' ? init.body : '';
        const params = new URLSearchParams(bodyText);
        assert.equal(params.get('key'), 'upstream_secret_key_777');
        const action = params.get('action');
        if (action === 'balance') {
          return new Response(JSON.stringify({ balance: '142.50', currency: 'USD' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (action === 'services') {
          return new Response(JSON.stringify(remoteCatalog), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return origFetch(input, init);
    }) as typeof fetch;

    const prevCronSecret = config.cronSecret;
    config.cronSecret = 'test_cron_secret_xyz_123';

    try {
      // 1. Creating provider with auto_import_new = true checks balance and auto-imports 2 services with 50% markup
      const createProv = await reqJson<{
        id: number;
        balance: number;
        imported_services: number;
      }>(baseUrl, adminJar, 'POST', '/api/admin/providers', {
        name: 'Permitted Upstream Provider',
        api_url: remoteApiUrl,
        api_key: 'upstream_secret_key_777',
        auto_sync_enabled: true,
        sync_interval_minutes: 15,
        auto_disable_missing: true,
        auto_import_new: true,
        default_markup_pct: 50,
      });
      assert.equal(createProv.status, 201);
      const providerId = createProv.data.id;
      assert.ok(providerId > 0);
      assert.equal(createProv.data.balance, 142.5);
      assert.equal(createProv.data.imported_services, 2);

      // Admin provider listing shows auto-sync metadata cleanly
      const listProv = await reqJson<{
        providers: Array<{
          id: number;
          auto_sync_enabled: number;
          sync_interval_minutes: number;
          service_count: number;
        }>;
      }>(baseUrl, adminJar, 'GET', '/api/admin/providers');
      const createdProvRow = listProv.data.providers.find((p) => p.id === providerId);
      assert.ok(createdProvRow);
      assert.equal(Number(createdProvRow.auto_sync_enabled), 1);
      assert.equal(Number(createdProvRow.sync_interval_minutes), 15);
      assert.equal(Number(createdProvRow.service_count), 2);

      // Force explicit syncSingleProvider call and inspect public services catalog
      await syncSingleProvider(db, providerId);

      const publicList1 = await reqJson<{
        services: Array<{
          name: string;
          rate_per_1000: number;
          min_qty: number;
          provider_service_id: string | null;
        }>;
      }>(baseUrl, null, 'GET', '/api/public/services');
      assert.equal(publicList1.status, 200);
      const igSynced = publicList1.data.services.find((s) => s.name === 'Instagram Real Followers [Fast]');
      const ytSynced = publicList1.data.services.find((s) => s.name === 'YouTube Views High Retention');
      assert.ok(igSynced);
      assert.ok(ytSynced);
      // $2.00 + 50% markup = $3.00, $4.00 + 50% markup = $6.00
      assert.equal(Number(igSynced.rate_per_1000), 3);
      assert.equal(Number(ytSynced.rate_per_1000), 6);

      // 2. Upstream updates service 501 price/name/min and removes service 502; mark provider due
      remoteCatalog = [
        {
          service: '501',
          name: 'Instagram Real Followers [Ultra Fast]',
          category: 'Instagram Synced',
          type: 'Default',
          rate: '3.00',
          min: '200',
          max: '40000',
          refill: true,
          cancel: false,
          dripfeed: false,
          desc: 'Synced v2 description',
        },
      ];
      await db.execute(
        "UPDATE providers SET last_service_sync_at = '2020-01-01 00:00:00' WHERE id = ?",
        [providerId]
      );

      // Unauthorized cron must return 401
      const badCron = await origFetch(`${baseUrl}/api/cron/sync-providers`, {
        method: 'GET',
        headers: { Authorization: 'Bearer wrong-secret' },
      });
      assert.equal(badCron.status, 401);

      // Valid CRON_SECRET runs due auto-sync
      const goodCron = await origFetch(`${baseUrl}/api/cron/sync-providers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.cronSecret}` },
      });
      assert.equal(goodCron.status, 200);
      const cronJson = (await goodCron.json()) as {
        ok: boolean;
        synced_providers: number;
        services_updated: number;
        services_disabled: number;
      };
      assert.equal(cronJson.ok, true);
      assert.equal(cronJson.synced_providers, 1);
      assert.equal(cronJson.services_updated, 1);
      assert.equal(cronJson.services_disabled, 1);

      // Verify updated service rate ($3.00 + 50% = $4.50) and soft-disabled removed service
      const publicList2 = await reqJson<{
        services: Array<{ name: string; rate_per_1000: number; min_qty: number }>;
      }>(baseUrl, null, 'GET', '/api/public/services');
      const igUpdated = publicList2.data.services.find(
        (s) => s.name === 'Instagram Real Followers [Ultra Fast]'
      );
      const ytRemoved = publicList2.data.services.find((s) => s.name === 'YouTube Views High Retention');
      assert.ok(igUpdated);
      assert.equal(Number(igUpdated.rate_per_1000), 4.5);
      assert.equal(Number(igUpdated.min_qty), 200);
      assert.equal(ytRemoved, undefined);

      // Non-due subsequent scheduler run skips provider cleanly
      const secondAutoCheck = await runDueProviderAutoSyncs(db);
      assert.equal(secondAutoCheck.due_providers, 0);
    } finally {
      config.cronSecret = prevCronSecret;
      globalThis.fetch = origFetch;
    }
  });

  it('manages hashed customer API keys, enforces DB rate limits & idempotency, logs usage safely, and isolates orders on /api/v2', async () => {
    const c1Jar = new CookieJar();
    const c1Login = await reqJson(baseUrl, c1Jar, 'POST', '/api/auth/login', {
      identifier: 'creator1',
      password: 'UpdatedPass!2026',
    });
    assert.equal(c1Login.status, 200);

    // /api/auth/me never leaks plaintext API key; returns masked prefix instead
    const meRes = await reqJson<{
      user: {
        api_key: string;
        api_key_prefix: string;
        api_key_status: string;
      };
    }>(baseUrl, c1Jar, 'GET', '/api/auth/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.api_key, '');
    assert.ok(meRes.data.user.api_key_prefix.includes('••••'));
    assert.equal(meRes.data.user.api_key_status, 'active');

    // Generate a fresh hashed key via Customer API Console
    const genRes = await reqJson<{ id: number; api_key: string; prefix: string }>(
      baseUrl,
      c1Jar,
      'POST',
      '/api/panel/api-keys/generate',
      { label: 'Reseller Automation' }
    );
    assert.equal(genRes.status, 201);
    const freshKey = genRes.data.api_key;
    assert.ok(freshKey.startsWith('sp_'));
    assert.ok(genRes.data.prefix.includes('••••'));

    // Previously active key for creator1 is revoked immediately
    const oldKeyCheck = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: userApiKey,
      action: 'balance',
    });
    assert.equal(oldKeyCheck.status, 401);

    // Services action includes full metadata including description, refill, cancel
    const svcList = await reqJson<
      Array<{ service: number; description: string; refill: boolean; cancel: boolean }>
    >(baseUrl, null, 'POST', '/api/v2', {
      key: freshKey,
      action: 'services',
    });
    assert.equal(svcList.status, 200);
    assert.ok(Array.isArray(svcList.data) && svcList.data.length > 0);
    assert.equal(typeof svcList.data[0].description, 'string');
    assert.equal(typeof svcList.data[0].refill, 'boolean');
    assert.equal(typeof svcList.data[0].cancel, 'boolean');

    // Idempotency-Key prevents duplicate orders & double wallet deductions
    const balBefore = await reqJson<{ balance: string }>(baseUrl, null, 'POST', '/api/v2', {
      key: freshKey,
      action: 'balance',
    });
    assert.equal(balBefore.status, 200);
    const startBalance = Number(balBefore.data.balance);

    const idemAdd1 = await reqJson<{ order: number }>(
      baseUrl,
      null,
      'POST',
      '/api/v2',
      {
        key: freshKey,
        action: 'add',
        service: 1,
        link: 'https://instagram.com/idempotent_reseller_test',
        quantity: 100,
      },
      false,
      { 'Idempotency-Key': 'idem-key-starpro-001' }
    );
    assert.equal(idemAdd1.status, 200);
    const createdOrderId = idemAdd1.data.order;
    assert.ok(createdOrderId > 0);

    const balAfterFirst = await reqJson<{ balance: string }>(baseUrl, null, 'POST', '/api/v2', {
      key: freshKey,
      action: 'balance',
    });
    const balanceAfterFirst = Number(balAfterFirst.data.balance);
    assert.ok(balanceAfterFirst < startBalance);

    // Replay same Idempotency-Key with same params -> returns same order ID, zero extra debit
    const idemReplay = await reqJson<{ order: number }>(
      baseUrl,
      null,
      'POST',
      '/api/v2',
      {
        key: freshKey,
        action: 'add',
        service: 1,
        link: 'https://instagram.com/idempotent_reseller_test',
        quantity: 100,
      },
      false,
      { 'Idempotency-Key': 'idem-key-starpro-001' }
    );
    assert.equal(idemReplay.status, 200);
    assert.equal(idemReplay.data.order, createdOrderId);

    const balAfterReplay = await reqJson<{ balance: string }>(baseUrl, null, 'POST', '/api/v2', {
      key: freshKey,
      action: 'balance',
    });
    assert.equal(Number(balAfterReplay.data.balance), balanceAfterFirst);

    // Reuse same Idempotency-Key with DIFFERENT parameters -> 409 conflict
    const idemMismatch = await reqJson<{ error: string }>(
      baseUrl,
      null,
      'POST',
      '/api/v2',
      {
        key: freshKey,
        action: 'add',
        service: 1,
        link: 'https://instagram.com/idempotent_reseller_test',
        quantity: 200,
      },
      false,
      { 'Idempotency-Key': 'idem-key-starpro-001' }
    );
    assert.equal(idemMismatch.status, 409);

    // Batch multi-order status lookup + isolation for creator2
    const genSecond = await reqJson<{ api_key: string }>(
      baseUrl,
      secondUserJar,
      'POST',
      '/api/panel/api-keys/generate',
      { label: 'Creator2 Key' }
    );
    assert.equal(genSecond.status, 201);
    const secondKey = genSecond.data.api_key;

    const batchStatus = await reqJson<Record<string, { status?: string; error?: string }>>(
      baseUrl,
      null,
      'POST',
      '/api/v2',
      {
        key: freshKey,
        action: 'status',
        orders: `${createdOrderId},999999`,
      }
    );
    assert.equal(batchStatus.status, 200);
    assert.equal(batchStatus.data[String(createdOrderId)]?.status, 'pending');
    assert.equal(batchStatus.data['999999']?.error, 'Incorrect order ID');

    // Cross-customer order status & cancel blocked
    const crossStatus = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: secondKey,
      action: 'status',
      order: createdOrderId,
    });
    assert.equal(crossStatus.status, 404);
    const crossCancel = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: secondKey,
      action: 'cancel',
      order: createdOrderId,
    });
    assert.equal(crossCancel.status, 404);

    // API summary returns usage logs + last_used_at, without exposing raw key
    const apiConsole = await reqJson<{
      key: { key_prefix: string; last_used_at: string | null } | null;
      stats: { total_calls: number; error_calls: number };
      logs: Array<{ action: string; outcome: string }>;
    }>(baseUrl, c1Jar, 'GET', '/api/panel/api-keys');
    assert.equal(apiConsole.status, 200);
    assert.ok(apiConsole.data.key?.last_used_at);
    assert.ok(apiConsole.data.stats.total_calls >= 4);
    assert.ok(apiConsole.data.logs.some((l) => l.outcome === 'replayed'));
    assert.equal(JSON.stringify(apiConsole.data).includes(freshKey), false);

    // Rate-limit enforcement on a fresh key bucket using x-test-rate-limit=1
    const genRl = await reqJson<{ api_key: string }>(
      baseUrl,
      secondUserJar,
      'POST',
      '/api/panel/api-keys/generate',
      { label: 'RateLimit Test Key' }
    );
    assert.equal(genRl.status, 201);
    const rlKey = genRl.data.api_key;

    const rlFirst = await fetch(`${baseUrl}/api/v2`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-rate-limit': '1' },
      body: JSON.stringify({ key: rlKey, action: 'balance' }),
    });
    assert.equal(rlFirst.status, 200);
    assert.equal(rlFirst.headers.get('x-ratelimit-remaining'), '0');

    const rlSecond = await fetch(`${baseUrl}/api/v2`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-rate-limit': '1' },
      body: JSON.stringify({ key: rlKey, action: 'balance' }),
    });
    assert.equal(rlSecond.status, 429);
    assert.ok(rlSecond.headers.get('retry-after'));

    // Revoking key blocks subsequent /api/v2 calls
    const revokeRes = await reqJson(baseUrl, c1Jar, 'POST', '/api/panel/api-keys/revoke');
    assert.equal(revokeRes.status, 200);
    const afterRevoke = await reqJson(baseUrl, null, 'POST', '/api/v2', {
      key: freshKey,
      action: 'balance',
    });
    assert.equal(afterRevoke.status, 401);

    // Re-issue an active key for subsequent test
    const reissue = await reqJson<{ api_key: string }>(
      baseUrl,
      c1Jar,
      'POST',
      '/api/panel/api-keys/generate',
      { label: 'Active Reseller Key' }
    );
    assert.equal(reissue.status, 201);
    userApiKey = reissue.data.api_key;
  });

  it('auto-detects v2_json provider adapter, supports fixed margins & locked custom prices, routes orders with refill_status, and handles explicit vs ambiguous dispatch failures', async () => {
    const remoteJsonUrl = 'https://93.184.216.35/api/v2';
    let catalogRate = '2.00';

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === remoteJsonUrl) {
        const headers = new Headers(init?.headers || {});
        const ct = headers.get('content-type') || '';
        // Reject form-urlencoded so auto-detection falls through cleanly to v2_json
        if (!ct.includes('application/json')) {
          return new Response(JSON.stringify({ error: 'JSON body required' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const payload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        assert.equal(payload.key, 'json_provider_secret_888');
        const action = String(payload.action || '');

        if (action === 'balance') {
          return new Response(JSON.stringify({ balance: '250.00', currency: 'USD' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (action === 'services') {
          return new Response(
            JSON.stringify([
              {
                service: '701',
                name: 'TikTok Real Likes [JSON API]',
                category: 'TikTok Synced',
                type: 'Default',
                rate: catalogRate,
                min: '100',
                max: '10000',
                refill: true,
                cancel: true,
                dripfeed: false,
                description: 'JSON v2 service',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (action === 'add') {
          const link = String(payload.link || '');
          if (link.includes('explicit-reject')) {
            return new Response(JSON.stringify({ error: 'Invalid target link rejected by provider' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (link.includes('timeout-hang')) {
            return new Response('Upstream Gateway Timeout', { status: 504 });
          }
          return new Response(JSON.stringify({ order: 88001 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (action === 'status') {
          if (payload.orders) {
            return new Response(
              JSON.stringify({
                '88001': {
                  status: 'Completed',
                  start_count: '150',
                  remains: '0',
                  charge: '2.00',
                  currency: 'USD',
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              status: 'Completed',
              start_count: '150',
              remains: '0',
              charge: '2.00',
              currency: 'USD',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (action === 'refill') {
          return new Response(JSON.stringify({ refill: 9901 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (action === 'refill_status') {
          assert.equal(String(payload.refill), '9901');
          return new Response(JSON.stringify({ status: 'Completed' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      // 1. Add provider with api_version='auto' -> auto-detects v2_json
      const createProv = await reqJson<{ id: number; detected_format: string }>(
        baseUrl,
        adminJar,
        'POST',
        '/api/admin/providers',
        {
          name: 'JSON Protocol Provider',
          api_url: remoteJsonUrl,
          api_key: 'json_provider_secret_888',
          api_version: 'auto',
          auto_sync_enabled: false,
        }
      );
      assert.equal(createProv.status, 201);
      const provId = createProv.data.id;
      assert.equal(createProv.data.detected_format, 'v2_json');

      const testProv = await reqJson<{ ok: boolean; detected_format: string }>(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/providers/${provId}/test`
      );
      assert.equal(testProv.status, 200);
      assert.equal(testProv.data.detected_format, 'v2_json');

      // 2. Import All with fixed margin (+$1.50/1k -> $2.00 + $1.50 = $3.50)
      const importAllRes = await reqJson<{ imported: number; skipped: number }>(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/providers/${provId}/import-services`,
        {
          import_all: true,
          margin_type: 'fixed',
          fixed_margin: 1.5,
          sync_price: true,
        }
      );
      assert.equal(importAllRes.status, 201);
      assert.equal(importAllRes.data.imported, 1);

      // Duplicate import without update_existing skips existing mapped service
      const dupImport = await reqJson<{ imported: number; skipped: number }>(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/providers/${provId}/import-services`,
        {
          import_all: true,
          margin_type: 'fixed',
          fixed_margin: 1.5,
        }
      );
      assert.equal(dupImport.status, 201);
      assert.equal(dupImport.data.imported, 0);
      assert.equal(dupImport.data.skipped, 1);

      const importedSvc = await db.queryOne<{
        id: number;
        category_id: number;
        name: string;
        rate_per_1000: number;
        min_qty: number;
        max_qty: number;
      }>(
        'SELECT id, category_id, name, rate_per_1000, min_qty, max_qty FROM services WHERE provider_id = ? AND provider_service_id = ?',
        [provId, '701']
      );
      assert.ok(importedSvc);
      assert.equal(Number(importedSvc.rate_per_1000), 3.5);

      // 3. Admin locks custom price ($9.99) -> upstream price change must NOT overwrite it during sync
      const lockPriceRes = await reqJson(
        baseUrl,
        adminJar,
        'PUT',
        `/api/admin/services/${importedSvc.id}`,
        {
          category_id: importedSvc.category_id,
          name: importedSvc.name,
          package_type: 'default',
          rate_per_1000: 9.99,
          custom_price_locked: true,
          sync_price: true,
          min_qty: importedSvc.min_qty,
          max_qty: importedSvc.max_qty,
          refill_enabled: true,
          cancel_enabled: true,
        }
      );
      assert.equal(lockPriceRes.status, 200);

      catalogRate = '4.00';
      const syncAfterLock = await reqJson(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/providers/${provId}/sync-services`
      );
      assert.equal(syncAfterLock.status, 200);

      const svcAfterSync = await db.queryOne<{ rate_per_1000: number; provider_rate: number }>(
        'SELECT rate_per_1000, provider_rate FROM services WHERE id = ?',
        [importedSvc.id]
      );
      assert.equal(Number(svcAfterSync?.rate_per_1000), 9.99);
      assert.equal(Number(svcAfterSync?.provider_rate), 4);

      // 4A. Successful order dispatch -> status sync -> refill -> refill_status
      const okOrder = await reqJson<{ order: number }>(baseUrl, null, 'POST', '/api/v2', {
        key: userApiKey,
        action: 'add',
        service: importedSvc.id,
        link: 'https://tiktok.com/@creator/video/1',
        quantity: 100,
      });
      assert.equal(okOrder.status, 200);
      const okOrderRow = await db.queryOne<{ provider_order_id: string; dispatch_state: string }>(
        'SELECT provider_order_id, dispatch_state FROM orders WHERE id = ?',
        [okOrder.data.order]
      );
      assert.equal(okOrderRow?.provider_order_id, '88001');
      assert.equal(okOrderRow?.dispatch_state, 'submitted');

      const syncOrderRes = await reqJson(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/orders/${okOrder.data.order}/sync`
      );
      assert.equal(syncOrderRes.status, 200);

      const refillReq = await reqJson<{ refill: number }>(baseUrl, null, 'POST', '/api/v2', {
        key: userApiKey,
        action: 'refill',
        order: okOrder.data.order,
      });
      assert.equal(refillReq.status, 200);
      assert.ok(refillReq.data.refill > 0);

      const taskRow = await db.queryOne<{ provider_task_id: string }>(
        'SELECT provider_task_id FROM order_tasks WHERE id = ?',
        [refillReq.data.refill]
      );
      assert.equal(taskRow?.provider_task_id, '9901');

      const refillStatusRes = await reqJson<{ status: string }>(baseUrl, null, 'POST', '/api/v2', {
        key: userApiKey,
        action: 'refill_status',
        refill: refillReq.data.refill,
      });
      assert.equal(refillStatusRes.status, 200);
      assert.equal(refillStatusRes.data.status, 'Completed');

      // 4B. Explicit provider error -> immediate atomic auto-refund & wallet ledger entry
      const balBeforeExplicit = await reqJson<{ balance: string }>(baseUrl, null, 'POST', '/api/v2', {
        key: userApiKey,
        action: 'balance',
      });
      const explicitFail = await reqJson<{ error: string; order: number }>(
        baseUrl,
        null,
        'POST',
        '/api/v2',
        {
          key: userApiKey,
          action: 'add',
          service: importedSvc.id,
          link: 'https://tiktok.com/@creator/explicit-reject',
          quantity: 100,
        }
      );
      assert.equal(explicitFail.status, 400);
      assert.ok(explicitFail.data.order > 0);

      const balAfterExplicit = await reqJson<{ balance: string }>(baseUrl, null, 'POST', '/api/v2', {
        key: userApiKey,
        action: 'balance',
      });
      assert.equal(Number(balAfterExplicit.data.balance), Number(balBeforeExplicit.data.balance));

      const failedRow = await db.queryOne<{ status: string; dispatch_state: string }>(
        'SELECT status, dispatch_state FROM orders WHERE id = ?',
        [explicitFail.data.order]
      );
      assert.equal(failedRow?.status, 'canceled');
      assert.equal(failedRow?.dispatch_state, 'failed_refunded');

      const ledgerRefund = await db.queryOne<{ type: string }>(
        "SELECT type FROM wallet_transactions WHERE reference_type = 'order' AND reference_id = ? AND type = 'order_refund'",
        [explicitFail.data.order]
      );
      assert.equal(ledgerRefund?.type, 'order_refund');

      // 4C. Ambiguous timeout / 504 -> holds balance in pending_reconciliation until admin reconciles
      const balBeforeTimeout = Number(balAfterExplicit.data.balance);
      const timeoutOrder = await reqJson<{ order: number }>(baseUrl, null, 'POST', '/api/v2', {
        key: userApiKey,
        action: 'add',
        service: importedSvc.id,
        link: 'https://tiktok.com/@creator/timeout-hang',
        quantity: 100,
      });
      assert.equal(timeoutOrder.status, 200);
      const holdOrderId = timeoutOrder.data.order;

      const holdRow = await db.queryOne<{ dispatch_state: string; provider_order_id: string | null }>(
        'SELECT dispatch_state, provider_order_id FROM orders WHERE id = ?',
        [holdOrderId]
      );
      assert.equal(holdRow?.dispatch_state, 'pending_reconciliation');
      assert.equal(holdRow?.provider_order_id, null);

      const balDuringHold = await reqJson<{ balance: string }>(baseUrl, null, 'POST', '/api/v2', {
        key: userApiKey,
        action: 'balance',
      });
      // Charged 0.999 ($9.99/1000 * 100), not auto-refunded while uncertain
      assert.equal(Number((balBeforeTimeout - Number(balDuringHold.data.balance)).toFixed(4)), 0.999);

      // Admin manually reconciles and refunds
      const reconcileRes = await reqJson<{ ok: boolean; refunded_amount: number }>(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/orders/${holdOrderId}/reconcile`,
        { resolution: 'refund', note: 'Verified upstream did not create order' }
      );
      assert.equal(reconcileRes.status, 200);
      assert.equal(reconcileRes.data.ok, true);
      assert.equal(Number(reconcileRes.data.refunded_amount), 0.999);

      const balAfterReconcile = await reqJson<{ balance: string }>(baseUrl, null, 'POST', '/api/v2', {
        key: userApiKey,
        action: 'balance',
      });
      assert.equal(Number(balAfterReconcile.data.balance), balBeforeTimeout);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('verifies Supabase project connection probe, enforces admin RBAC, and exchanges valid Supabase JWTs securely', async () => {
    const prevUrl = config.supabaseUrl;
    const prevProj = config.supabaseProjectId;
    const prevPub = config.supabasePublishableKey;
    const prevJwks = config.supabaseJwksUrl;
    const prevEnabled = config.supabaseAuthSyncEnabled;

    // Non-admin cannot invoke /api/admin/supabase/test
    const forbiddenSupabase = await reqJson(baseUrl, secondUserJar, 'POST', '/api/admin/supabase/test');
    assert.equal(forbiddenSupabase.status, 403);

    // Disabled /supabase-session returns 503 cleanly
    config.supabaseAuthSyncEnabled = false;
    const disabledSession = await reqJson(baseUrl, null, 'POST', '/api/auth/supabase-session', {
      access_token: 'header.payload.signature_placeholder_value',
    });
    assert.equal(disabledSession.status, 503);

    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    jwk.kid = 'test-rsa-kid-1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';

    const mockSupabaseUrl = 'https://mockproj123.supabase.co';
    config.supabaseUrl = mockSupabaseUrl;
    config.supabaseProjectId = 'mockproj123';
    config.supabasePublishableKey = 'sb_publishable_mock_test_key_001';
    config.supabaseJwksUrl = `${mockSupabaseUrl}/auth/v1/.well-known/jwks.json`;
    config.supabaseAuthSyncEnabled = true;

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === `${mockSupabaseUrl}/auth/v1/settings`) {
        const headers = new Headers(init?.headers || {});
        assert.equal(headers.get('apikey'), 'sb_publishable_mock_test_key_001');
        return new Response(
          JSON.stringify({ external: { email: true }, disable_signup: false }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr === `${mockSupabaseUrl}/auth/v1/.well-known/jwks.json`) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      // 1. Admin Supabase connectivity test returns verified status
      const probeRes = await reqJson<{
        ok: boolean;
        project_id: string | null;
        auth_reachable: boolean;
        jwks_reachable: boolean;
        email_auth_enabled: boolean | null;
      }>(baseUrl, adminJar, 'POST', '/api/admin/supabase/test');
      assert.equal(probeRes.status, 200);
      assert.equal(probeRes.data.ok, true);
      assert.equal(probeRes.data.project_id, 'mockproj123');
      assert.equal(probeRes.data.auth_reachable, true);
      assert.equal(probeRes.data.jwks_reachable, true);
      assert.equal(probeRes.data.email_auth_enabled, true);

      // 2. Tampered JWT is rejected with 401
      const badJwt = await reqJson(baseUrl, null, 'POST', '/api/auth/supabase-session', {
        access_token: 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1MSJ9.invalid_signature',
      });
      assert.equal(badJwt.status, 401);

      // 3. Valid RS256-signed Supabase JWT verifies against JWKS & issues HttpOnly session cookie
      const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-rsa-kid-1' })).toString('base64url');
      const payloadB64 = Buffer.from(
        JSON.stringify({
          sub: '11111111-2222-3333-4444-555555555555',
          email: 'supabase.member@starprosmm.test',
          iss: `${mockSupabaseUrl}/auth/v1`,
          exp: Math.floor(Date.now() / 1000) + 3600,
        })
      ).toString('base64url');
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(`${headerB64}.${payloadB64}`);
      const sigB64 = signer.sign(privateKey).toString('base64url');

      const sbJar = new CookieJar();
      const sessionRes = await reqJson<{ user: { email: string; role: string } }>(
        baseUrl,
        sbJar,
        'POST',
        '/api/auth/supabase-session',
        { access_token: `${headerB64}.${payloadB64}.${sigB64}` }
      );
      assert.equal(sessionRes.status, 200);
      assert.equal(sessionRes.data.user.email, 'supabase.member@starprosmm.test');
      assert.equal(sessionRes.data.user.role, 'user');
      assert.ok(sbJar.get('starpro_sid'));

      // 4. Public bootstrap exposes non-secret browser Supabase config when enabled
      const bootRes = await reqJson<{
        site: {
          supabase_auth_enabled: boolean;
          supabase_url: string;
          supabase_publishable_key: string;
        };
      }>(baseUrl, null, 'GET', '/api/public/bootstrap');
      assert.equal(bootRes.status, 200);
      assert.equal(bootRes.data.site.supabase_auth_enabled, true);
      assert.equal(bootRes.data.site.supabase_url, mockSupabaseUrl);
      assert.equal(bootRes.data.site.supabase_publishable_key, 'sb_publishable_mock_test_key_001');

      // 5. Admin database schema verify endpoint & RBAC + reports secret readiness booleans
      const forbiddenVerify = await reqJson(baseUrl, secondUserJar, 'POST', '/api/admin/database/verify');
      assert.equal(forbiddenVerify.status, 403);

      const verifyRes = await reqJson<{
        ok: boolean;
        expected_migration_version: number;
        present_tables: string[];
        missing_tables: string[];
        applied_migrations: Array<{ version: number }>;
      }>(baseUrl, adminJar, 'POST', '/api/admin/database/verify');
      assert.equal(verifyRes.status, 200);
      assert.equal(verifyRes.data.ok, true);
      assert.equal(verifyRes.data.expected_migration_version, 9);
      assert.equal(verifyRes.data.missing_tables.length, 0);
      assert.ok(verifyRes.data.present_tables.includes('api_keys'));
      assert.ok(verifyRes.data.present_tables.includes('provider_service_mappings'));
      assert.ok(verifyRes.data.present_tables.includes('wallet_transactions'));
      assert.ok(verifyRes.data.applied_migrations.some((m) => m.version === 9));

      const reportsRes = await reqJson<{
        database: {
          secrets: {
            has_supabase_project_id: boolean;
            has_publishable_key: boolean;
            has_pg_password: boolean;
          };
        };
      }>(baseUrl, adminJar, 'GET', '/api/admin/reports');
      assert.equal(reportsRes.status, 200);
      assert.equal(reportsRes.data.database.secrets.has_supabase_project_id, true);
      assert.equal(reportsRes.data.database.secrets.has_publishable_key, true);
    } finally {
      config.supabaseUrl = prevUrl;
      config.supabaseProjectId = prevProj;
      config.supabasePublishableKey = prevPub;
      config.supabaseJwksUrl = prevJwks;
      config.supabaseAuthSyncEnabled = prevEnabled;
      globalThis.fetch = origFetch;
    }
  });

  it('supports single-slot open admin signup without token, returns customer details on bookings, and persists Light/Dark theme_mode', async () => {
    // 1. Admin bookings endpoint includes customer email, phone, status, balance, service & category details
    const ordersRes = await reqJson<{
      orders: Array<{
        id: number;
        username: string;
        user_email: string;
        user_phone: string | null;
        user_status: string;
        service_name: string;
        category_name: string;
        link: string;
      }>;
    }>(baseUrl, adminJar, 'GET', '/api/admin/orders?q=creator2');
    assert.equal(ordersRes.status, 200);
    assert.ok(ordersRes.data.orders.length >= 1);
    const sampleBooking = ordersRes.data.orders[0];
    assert.equal(sampleBooking.username, 'creator2');
    assert.equal(sampleBooking.user_email, 'creator2@example.com');
    assert.ok(sampleBooking.service_name);
    assert.ok(sampleBooking.link);

    // 2. Theme mode persists via /api/admin/settings and surfaces in /api/public/bootstrap
    const setLight = await reqJson(baseUrl, adminJar, 'PUT', '/api/admin/settings', {
      theme_mode: 'light',
    });
    assert.equal(setLight.status, 200);

    const bootLight = await reqJson<{ site: { theme_mode: string } }>(
      baseUrl,
      null,
      'GET',
      '/api/public/bootstrap'
    );
    assert.equal(bootLight.status, 200);
    assert.equal(bootLight.data.site.theme_mode, 'light');

    const setDark = await reqJson(baseUrl, adminJar, 'PUT', '/api/admin/settings', {
      theme_mode: 'dark',
    });
    assert.equal(setDark.status, 200);

    // 3. Fresh instance without ADMIN_SETUP_TOKEN allows 1 open admin slot then permanently locks
    const prevTok = process.env.ADMIN_SETUP_TOKEN;
    delete process.env.ADMIN_SETUP_TOKEN;
    const rawFresh = new DatabaseSync(':memory:');
    rawFresh.exec('PRAGMA foreign_keys = ON;');
    const freshDb = createSqliteAdapter(rawFresh);
    await runMigrations(freshDb);
    await seedDatabase(freshDb);
    const freshApp = createApp(freshDb);
    const freshServer = http.createServer(freshApp);
    await new Promise<void>((resolve) => freshServer.listen(0, '127.0.0.1', () => resolve()));
    const freshUrl = `http://127.0.0.1:${(freshServer.address() as AddressInfo).port}`;

    try {
      const s1 = await reqJson<{ locked: boolean; single_slot_remaining: number; requires_token: boolean }>(
        freshUrl,
        null,
        'GET',
        '/api/admin-install/status'
      );
      assert.equal(s1.status, 200);
      assert.equal(s1.data.locked, false);
      assert.equal(s1.data.single_slot_remaining, 1);
      assert.equal(s1.data.requires_token, false);

      const firstSlot = await reqJson<{ user: { role: string; username: string } }>(
        freshUrl,
        new CookieJar(),
        'POST',
        '/api/admin-install/complete',
        {
          username: 'soleowner',
          email: 'owner@starprosmm.test',
          password: 'OwnerPassword!123',
          first_name: 'Sole',
          last_name: 'Owner',
        }
      );
      assert.equal(firstSlot.status, 201);
      assert.equal(firstSlot.data.user.role, 'superadmin');

      const s2 = await reqJson<{ locked: boolean; single_slot_remaining: number }>(
        freshUrl,
        null,
        'GET',
        '/api/admin-install/status'
      );
      assert.equal(s2.status, 200);
      assert.equal(s2.data.locked, true);
      assert.equal(s2.data.single_slot_remaining, 0);

      const secondSlot = await reqJson<{ locked?: boolean }>(
        freshUrl,
        new CookieJar(),
        'POST',
        '/api/admin-install/complete',
        {
          username: 'intruderadmin',
          email: 'intruder@starprosmm.test',
          password: 'OwnerPassword!123',
        }
      );
      assert.equal(secondSlot.status, 403);
      assert.equal(secondSlot.data.locked, true);
    } finally {
      if (prevTok !== undefined) process.env.ADMIN_SETUP_TOKEN = prevTok;
      await new Promise<void>((resolve) => freshServer.close(() => resolve()));
      await freshDb.close();
    }
  });

  it('validates Add Funds lifecycle, single-credit idempotency, Super Admin config lock, New Order filtering/diagnostics, and individual/bulk/same-name service renaming', async () => {
    const custJar = new CookieJar();
    const custLogin = await reqJson(baseUrl, custJar, 'POST', '/api/auth/login', {
      identifier: 'creator1',
      password: 'UpdatedPass!2026',
    });
    assert.equal(custLogin.status, 200);

    // 1. Add Funds validation: limits, duplicate UTR prevention, receipt upload, unique payment_reference
    const methodsRes = await reqJson<{
      methods: Array<{ id: number; name: string; type: string; min_amount: number; max_amount: number; is_automated: boolean }>;
    }>(baseUrl, custJar, 'GET', '/api/panel/funds/methods');
    assert.equal(methodsRes.status, 200);
    const manualMethod = methodsRes.data.methods.find((m) => !m.is_automated);
    assert.ok(manualMethod, 'Should have a manual payment method configured');

    const tooLow = await reqJson(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
      method_id: manualMethod.id,
      amount: Math.max(0.01, manualMethod.min_amount - 1),
      transaction_ref: 'UTR-TOO-LOW-1',
    });
    assert.equal(tooLow.status, 400);

    const tooHigh = await reqJson(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
      method_id: manualMethod.id,
      amount: manualMethod.max_amount + 50000,
      transaction_ref: 'UTR-TOO-HIGH-1',
    });
    assert.equal(tooHigh.status, 400);

    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const dep1 = await reqJson<{
      paymentId: number;
      paymentReference: string;
      status: string;
      totalCredited: number;
    }>(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
      method_id: manualMethod.id,
      amount: 25,
      transaction_ref: 'UTR-UNIQUE-9901',
      proof_note: 'Paid via IMPS transfer',
      proof_image_data: tinyPng,
    });
    assert.equal(dep1.status, 201);
    assert.ok(dep1.data.paymentReference.startsWith('PAY-'));
    assert.equal(dep1.data.status, 'pending');

    // Duplicate UTR blocked with 409
    const dupDep = await reqJson(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
      method_id: manualMethod.id,
      amount: 25,
      transaction_ref: 'UTR-UNIQUE-9901',
    });
    assert.equal(dupDep.status, 409);

    // Ordinary customer cannot approve own deposit or configure payment methods
    const selfApprove = await reqJson(baseUrl, custJar, 'POST', `/api/admin/payments/${dep1.data.paymentId}/approve`);
    assert.equal(selfApprove.status, 403);
    const nonAdminCfg = await reqJson(baseUrl, custJar, 'POST', '/api/admin/payment-methods', {
      name: 'Hack',
      type: 'custom',
      min_amount: 1,
      max_amount: 100,
    });
    assert.equal(nonAdminCfg.status, 403);

    // Non-superadmin staff with payments permission can approve/reject deposits, but gets 403 changing gateway settings
    const staffEmail = `paystaff_${Date.now()}@example.com`;
    const staffCreate = await reqJson<{ user: { id: number } }>(baseUrl, adminJar, 'POST', '/api/admin/users', {
      username: 'paystaff1',
      email: staffEmail,
      password: 'StaffPassword!123',
      role: 'staff',
      permissions: { payments: true },
    });
    assert.equal(staffCreate.status, 201);
    const staffJar = new CookieJar();
    const staffLogin = await reqJson(baseUrl, staffJar, 'POST', '/api/auth/login', {
      identifier: 'paystaff1',
      password: 'StaffPassword!123',
    });
    assert.equal(staffLogin.status, 200);
    const staffCfgAttempt = await reqJson(baseUrl, staffJar, 'PUT', `/api/admin/payment-methods/${manualMethod.id}`, {
      min_amount: 2,
    });
    assert.equal(staffCfgAttempt.status, 403);

    // Approve dep1 and verify exact single-credit + ledger + audit log + repeated approve blocked
    const uBeforeRes = await reqJson<{ user: { id: number; balance: number } }>(baseUrl, custJar, 'GET', '/api/auth/me');
    const balBefore = Number(uBeforeRes.data.user.balance);
    const approve1 = await reqJson<{ ok: boolean; credited: number; paymentReference: string }>(
      baseUrl,
      adminJar,
      'POST',
      `/api/admin/payments/${dep1.data.paymentId}/approve`
    );
    assert.equal(approve1.status, 200);
    assert.ok(approve1.data.credited > 0);
    const approveAgain = await reqJson(baseUrl, adminJar, 'POST', `/api/admin/payments/${dep1.data.paymentId}/approve`);
    assert.equal(approveAgain.status, 400);

    const uAfterRes = await reqJson<{ user: { id: number; balance: number } }>(baseUrl, custJar, 'GET', '/api/auth/me');
    assert.equal(Number(uAfterRes.data.user.balance), Number((balBefore + approve1.data.credited).toFixed(4)));

    const ledgerHit = await db.queryOne<{ id: number; type: string; amount: number }>(
      "SELECT id, type, amount FROM wallet_transactions WHERE user_id = ? AND reference_type = 'payment' AND reference_id = ?",
      [uBeforeRes.data.user.id, dep1.data.paymentId]
    );
    assert.ok(ledgerHit);
    assert.equal(ledgerHit.type, 'deposit');
    const auditApprove = await db.queryOne<{ action: string }>(
      "SELECT action FROM activity_logs WHERE action = 'payment_approved' ORDER BY id DESC LIMIT 1"
    );
    assert.equal(auditApprove?.action, 'payment_approved');

    // Second deposit rejected with reason -> wallet untouched, audit log recorded
    const dep2 = await reqJson<{ paymentId: number }>(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
      method_id: manualMethod.id,
      amount: 15,
      transaction_ref: 'UTR-REJECT-9902',
    });
    assert.equal(dep2.status, 201);
    const rej2 = await reqJson(baseUrl, staffJar, 'POST', `/api/admin/payments/${dep2.data.paymentId}/reject`, {
      reason: 'Statement reference not received',
    });
    assert.equal(rej2.status, 200);
    const uAfterReject = await reqJson<{ user: { balance: number } }>(baseUrl, custJar, 'GET', '/api/auth/me');
    assert.equal(Number(uAfterReject.data.user.balance), Number(uAfterRes.data.user.balance));

    // Customer payment history reflects both completed and rejected records including payment_reference & failure_reason
    const histRes = await reqJson<{
      payments: Array<{ id: number; payment_reference: string; status: string; failure_reason: string; proof_image_data: string }>;
    }>(baseUrl, custJar, 'GET', '/api/panel/funds/transactions');
    assert.equal(histRes.status, 200);
    const h1 = histRes.data.payments.find((p) => p.id === dep1.data.paymentId);
    const h2 = histRes.data.payments.find((p) => p.id === dep2.data.paymentId);
    assert.equal(h1?.status, 'completed');
    assert.equal(h1?.proof_image_data, tinyPng);
    assert.equal(h2?.status, 'rejected');
    assert.equal(h2?.failure_reason, 'Statement reference not received');

    // 2. Provider diagnostics + New Order filtering + Service Name Editing (individual, bulk, same-name, re-sync preservation)
    const diagApiUrl = 'https://93.184.216.35/api/v2';
    const remoteItems = [
      {
        service: '701',
        name: 'Instagram Likes [Fast] Server',
        category: 'Instagram Renamed Tests',
        type: 'Default',
        rate: '1.20',
        min: '50',
        max: '10000',
        refill: true,
        cancel: false,
        dripfeed: false,
        desc: 'High speed likes',
      },
      {
        service: '702',
        name: 'Instagram Likes [Fast] Server',
        category: 'Instagram Renamed Tests',
        type: 'Default',
        rate: '1.50',
        min: '100',
        max: '20000',
        refill: true,
        cancel: true,
        dripfeed: false,
        desc: 'Same original name second tier',
      },
      {
        service: '703',
        name: 'TikTok Views [Fast]',
        category: 'TikTok Renamed Tests',
        type: 'Default',
        rate: '0.80',
        min: '100',
        max: '50000',
        refill: false,
        cancel: false,
        dripfeed: false,
      },
    ];

    const origFetch = globalThis.fetch;
    let shouldFailRemote = false;
    let dispatchedServiceId = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === diagApiUrl) {
        if (shouldFailRemote) {
          return new Response(JSON.stringify({ error: 'Upstream timeout 504' }), {
            status: 504,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const bodyText = typeof init?.body === 'string' ? init.body : '';
        const params = new URLSearchParams(bodyText);
        const action = params.get('action');
        if (action === 'balance') {
          return new Response(JSON.stringify({ balance: '88.00', currency: 'USD' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (action === 'services') {
          return new Response(JSON.stringify(remoteItems), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (action === 'add') {
          dispatchedServiceId = params.get('service') || '';
          return new Response(JSON.stringify({ order: '991122' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const provCreate = await reqJson<{ id: number; imported_services: number }>(
        baseUrl,
        adminJar,
        'POST',
        '/api/admin/providers',
        {
          name: 'Diag Provider One',
          api_url: diagApiUrl,
          api_key: 'super_secret_provider_key_hidden',
          auto_import_new: true,
          default_markup_pct: 25,
        }
      );
      assert.equal(provCreate.status, 201);
      const diagProvId = provCreate.data.id;
      assert.equal(provCreate.data.imported_services, 3);

      // Admin provider diagnostics expose counts, connection status, and never expose API keys
      const provList = await reqJson<{
        providers: Array<{
          id: number;
          fetched_count: number;
          imported_count: number;
          unavailable_count: number;
          connection_status: string;
          api_key_enc?: string;
        }>;
      }>(baseUrl, adminJar, 'GET', '/api/admin/providers');
      const diagProv = provList.data.providers.find((p) => p.id === diagProvId);
      assert.ok(diagProv);
      assert.equal(diagProv.fetched_count, 3);
      assert.equal(diagProv.imported_count, 3);
      assert.equal(diagProv.unavailable_count, 0);
      assert.equal(diagProv.connection_status, 'connected');
      assert.equal(diagProv.api_key_enc, undefined);
      assert.ok(!JSON.stringify(provList.data).includes('super_secret_provider_key_hidden'));

      // Individual rename + preview + restore on service 703
      const svcListAdmin1 = await reqJson<{
        services: Array<{ id: number; provider_id: number | null; provider_service_id: string | null; original_service_name: string; custom_service_name: string; name: string }>;
      }>(baseUrl, adminJar, 'GET', '/api/admin/services');
      const s701 = svcListAdmin1.data.services.find((s) => s.provider_id === diagProvId && s.provider_service_id === '701')!;
      const s702 = svcListAdmin1.data.services.find((s) => s.provider_id === diagProvId && s.provider_service_id === '702')!;
      const s703 = svcListAdmin1.data.services.find((s) => s.provider_id === diagProvId && s.provider_service_id === '703')!;
      assert.ok(s701 && s702 && s703);

      const singleRename = await reqJson<{ name: string; original_service_name: string; custom_service_name: string }>(
        baseUrl,
        adminJar,
        'PUT',
        `/api/admin/services/${s703.id}/name`,
        { custom_service_name: 'TikTok Views — Express Delivery' }
      );
      assert.equal(singleRename.status, 200);
      assert.equal(singleRename.data.name, 'TikTok Views — Express Delivery');
      assert.equal(singleRename.data.original_service_name, 'TikTok Views [Fast]');

      // Same-name group keeps s701 and s702 together without merging/deleting
      const sameGroupsRes = await reqJson<{
        groups: Array<{ original_service_name: string; count: number; services: Array<{ id: number; provider_service_id: string }> }>;
      }>(baseUrl, adminJar, 'GET', '/api/admin/services/same-name-groups');
      assert.equal(sameGroupsRes.status, 200);
      const igGroup = sameGroupsRes.data.groups.find((g) => g.original_service_name === 'Instagram Likes [Fast] Server');
      assert.ok(igGroup);
      assert.equal(igGroup.count, 2);

      // Bulk find_replace + prefix_suffix across s701 and s702
      const bulkFindReplace = await reqJson<{ updated_count: number }>(
        baseUrl,
        adminJar,
        'POST',
        '/api/admin/services/bulk-rename',
        {
          service_ids: [s701.id, s702.id],
          mode: 'find_replace',
          find_text: '[Fast]',
          replace_text: '[Premium]',
        }
      );
      assert.equal(bulkFindReplace.status, 200);
      assert.equal(bulkFindReplace.data.updated_count, 2);

      const bulkPrefix = await reqJson<{ updated_count: number }>(
        baseUrl,
        adminJar,
        'POST',
        '/api/admin/services/bulk-rename',
        {
          service_ids: [s701.id, s702.id],
          mode: 'prefix_suffix',
          prefix: 'VIP ',
          suffix: ' Guaranteed',
        }
      );
      assert.equal(bulkPrefix.status, 200);

      // Re-syncing provider updates original_service_name without overwriting custom_service_name
      remoteItems[0].name = 'Instagram Likes [Upstream Updated Name]';
      await syncSingleProvider(db, diagProvId, { syncOrders: false });

      const panelCatalog1 = await reqJson<{
        services: Array<{ id: number; name: string; rate_per_1000: number; min_qty: number; max_qty: number; provider_service_id?: string }>;
        diagnostics: { active_count: number; hidden_unavailable_count: number; disconnected_providers_count: number };
      }>(baseUrl, custJar, 'GET', '/api/panel/services');
      assert.equal(panelCatalog1.status, 200);
      const customerS701 = panelCatalog1.data.services.find((s) => s.id === s701.id);
      assert.ok(customerS701);
      assert.equal(customerS701.name, 'VIP Instagram Likes [Premium] Server Guaranteed');

      // Placing an order on renamed service still routes to exact provider_service_id '701'
      const orderOnRenamed = await reqJson<{ id: number }>(baseUrl, custJar, 'POST', '/api/panel/orders', {
        service_id: s701.id,
        link: 'https://instagram.com/p/renamed_routing_test',
        quantity: 100,
      });
      assert.equal(orderOnRenamed.status, 201);
      assert.equal(dispatchedServiceId, '701');

      // Restore original name restores upstream original name
      const restoreRes = await reqJson<{ name: string; custom_service_name: string }>(
        baseUrl,
        adminJar,
        'PUT',
        `/api/admin/services/${s701.id}/name`,
        { restore_original: true }
      );
      assert.equal(restoreRes.status, 200);
      assert.equal(restoreRes.data.name, 'Instagram Likes [Upstream Updated Name]');
      assert.equal(restoreRes.data.custom_service_name, '');

      // Simulate provider API error -> diagnostics updates last_sync_error & last_sync_error_at; New Order surfaces safe alert when provider disconnected
      shouldFailRemote = true;
      const failTest = await reqJson<{ error: string }>(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/providers/${diagProvId}/test`
      );
      assert.equal(failTest.status, 502);

      const provAfterFail = await reqJson<{
        providers: Array<{ id: number; connection_status: string; last_sync_error: string; last_sync_error_at: string | null }>;
      }>(baseUrl, adminJar, 'GET', '/api/admin/providers');
      const failedProv = provAfterFail.data.providers.find((p) => p.id === diagProvId);
      assert.equal(failedProv?.connection_status, 'error');
      assert.ok(failedProv?.last_sync_error_at);

      // Disconnect provider -> its services are hidden from New Order active catalog and diagnostic alert is returned safely
      await reqJson(baseUrl, adminJar, 'PUT', `/api/admin/providers/${diagProvId}`, { status: 'inactive' });
      const panelAfterDisconnect = await reqJson<{
        services: Array<{ id: number }>;
        diagnostics: { disconnected_providers_count: number; provider_alerts: Array<{ status: string }> };
      }>(baseUrl, custJar, 'GET', '/api/panel/services');
      assert.equal(panelAfterDisconnect.status, 200);
      assert.equal(panelAfterDisconnect.data.services.find((s) => s.id === s701.id), undefined);
      assert.ok(panelAfterDisconnect.data.diagnostics.disconnected_providers_count >= 1);
      assert.ok(!JSON.stringify(panelAfterDisconnect.data).includes('super_secret_provider_key_hidden'));
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('verifies v7 catalog indexes, single-JOIN custom rates in panel & API v2, live catalog diagnostics, and auto-fix repair', async () => {
    // 1. Verify v7 performance indexes exist
    const idxRows = await db.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_services_active_category', 'idx_categories_active_secret', 'idx_provider_mappings_lookup')"
    );
    assert.equal(idxRows.length, 3);

    // 2. Create a mock live provider returning INR balance + 2 services, then remove a mapping & clear detected_format to test diagnostics + auto-fix
    const liveDiagUrl = 'https://93.184.216.36/api/v2';
    const remoteCatalog = [
      {
        service: '901',
        name: 'YouTube Watch Hours [Live Diag]',
        category: 'YouTube Diag Category',
        type: 'Default',
        rate: '10.00',
        min: '100',
        max: '5000',
        refill: true,
        cancel: false,
        dripfeed: false,
      },
      {
        service: '902',
        name: 'YouTube Subscribers [Unimported]',
        category: 'YouTube Diag Category',
        type: 'Default',
        rate: '25.00',
        min: '50',
        max: '1000',
        refill: false,
        cancel: false,
        dripfeed: false,
      },
    ];

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === liveDiagUrl) {
        const params = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
        const action = params.get('action');
        if (action === 'balance') {
          return new Response(JSON.stringify({ balance: '420.50', currency: 'EUR' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (action === 'services') {
          return new Response(JSON.stringify(remoteCatalog), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      if (urlStr.includes('93.184.216.')) {
        return new Response(JSON.stringify({ error: 'Mock provider offline in test 23' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      const provCreate = await reqJson<{ id: number }>(baseUrl, adminJar, 'POST', '/api/admin/providers', {
        name: 'Live Diag EUR Provider',
        api_url: liveDiagUrl,
        api_key: 'live_diag_secret_key_never_expose',
        auto_import_new: false,
        default_markup_pct: 20,
      });
      assert.equal(provCreate.status, 201);
      const provId = provCreate.data.id;

      // Import only service 901 so service 902 remains unimported remotely
      const catRows = await db.query<{ id: number }>('SELECT id FROM categories WHERE is_active = 1 LIMIT 1');
      const targetCatId = catRows[0].id;
      const impRes = await reqJson<{ imported: number }>(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/providers/${provId}/import-services`,
        {
          target_category_id: targetCatId,
          markup_pct: 20,
          services: [remoteCatalog[0]],
        }
      );
      assert.equal(impRes.status, 201);
      assert.equal(impRes.data.imported, 1);

      const svcRow = await db.queryOne<{ id: number }>(
        "SELECT id FROM services WHERE provider_id = ? AND provider_service_id = '901'",
        [provId]
      );
      assert.ok(svcRow);

      // Assign custom rate for creator1 and verify single-JOIN override in both /api/panel/services and /api/v2
      const diagCustJar = new CookieJar();
      const diagCustLogin = await reqJson<{ user: { id: number } }>(baseUrl, diagCustJar, 'POST', '/api/auth/login', {
        identifier: 'creator1',
        password: 'UpdatedPass!2026',
      });
      assert.equal(diagCustLogin.status, 200);
      const userIdForRate = diagCustLogin.data.user.id;

      const keyGenRes = await reqJson<{ api_key: string }>(
        baseUrl,
        diagCustJar,
        'POST',
        '/api/panel/api-keys/generate',
        {}
      );
      assert.equal(keyGenRes.status, 201);
      const diagApiKey = keyGenRes.data.api_key;
      assert.ok(diagApiKey);

      await db.execute(
        `INSERT INTO user_custom_rates (user_id, service_id, custom_rate) VALUES (?, ?, ?)
         ON CONFLICT(user_id, service_id) DO UPDATE SET custom_rate = excluded.custom_rate`,
        [userIdForRate, svcRow.id, 7.77]
      );

      const panelSvcRes = await reqJson<{
        services: Array<{ id: number; rate_per_1000: number }>;
        meta?: { query_ms: number; total_active: number };
      }>(baseUrl, diagCustJar, 'GET', '/api/panel/services');
      assert.equal(panelSvcRes.status, 200);
      assert.ok(typeof panelSvcRes.data.meta?.query_ms === 'number');
      const userSvc = panelSvcRes.data.services.find((s) => s.id === svcRow.id);
      assert.equal(userSvc?.rate_per_1000, 7.77);

      const apiV2Res = await reqJson<Array<{ service: number; rate: string }>>(
        baseUrl,
        null,
        'POST',
        '/api/v2',
        { key: diagApiKey, action: 'services' }
      );
      assert.equal(apiV2Res.status, 200);
      const v2Svc = apiV2Res.data.find((s) => s.service === svcRow.id);
      assert.equal(Number(v2Svc?.rate), 7.77);

      // Simulate missing provider_service_mappings + empty detected_format + EUR currency mismatch (panel default is INR)
      await db.execute(
        "DELETE FROM provider_service_mappings WHERE provider_id = ? AND provider_service_id = '901'",
        [provId]
      );
      await db.execute("UPDATE providers SET detected_format = '', currency = 'EUR' WHERE id = ?", [provId]);

      const diagRes = await reqJson<{
        catalog_query_ms: number;
        panel_currency: string;
        summary: {
          visible_in_new_order: number;
          repairable: {
            missing_mappings_count: number;
            undetected_format_count: number;
            currency_mismatch_count: number;
          };
        };
        providers: Array<{
          id: number;
          currency_mismatch: boolean;
          missing_mappings_count: number;
          live_probe: {
            checked: boolean;
            reachable: boolean;
            adapter: string;
            currency: string | null;
            remote_services_count: number | null;
            unimported_count: number | null;
          } | null;
        }>;
      }>(baseUrl, adminJar, 'GET', '/api/admin/diagnostics/catalog?live=1&deep=1');
      assert.equal(diagRes.status, 200);
      assert.equal(diagRes.data.panel_currency, 'INR');
      assert.ok(diagRes.data.catalog_query_ms >= 0);
      assert.ok(diagRes.data.summary.visible_in_new_order >= 1);
      assert.ok(diagRes.data.summary.repairable.missing_mappings_count >= 1);
      assert.ok(diagRes.data.summary.repairable.undetected_format_count >= 1);
      assert.ok(diagRes.data.summary.repairable.currency_mismatch_count >= 1);
      assert.ok(!JSON.stringify(diagRes.data).includes('live_diag_secret_key_never_expose'));

      const liveProv = diagRes.data.providers.find((p) => p.id === provId);
      assert.ok(liveProv);
      assert.equal(liveProv.currency_mismatch, true);
      assert.equal(liveProv.missing_mappings_count, 1);
      assert.equal(liveProv.live_probe?.checked, true);
      assert.equal(liveProv.live_probe?.reachable, true);
      assert.equal(liveProv.live_probe?.adapter, 'v2_form');
      assert.equal(liveProv.live_probe?.currency, 'EUR');
      assert.equal(liveProv.live_probe?.remote_services_count, 2);
      assert.equal(liveProv.live_probe?.unimported_count, 1);

      // Run auto-fix and verify missing mapping + detected_format were repaired
      const fixRes = await reqJson<{
        ok: boolean;
        fixed_adapters: number;
        created_mappings: number;
      }>(baseUrl, adminJar, 'POST', '/api/admin/diagnostics/auto-fix', {
        fix_mappings: true,
        detect_adapters: true,
        sync_stale: false,
      });
      assert.equal(fixRes.status, 200);
      assert.equal(fixRes.data.ok, true);
      assert.ok(fixRes.data.created_mappings >= 1);
      assert.ok(fixRes.data.fixed_adapters >= 1);

      const diagAfter = await reqJson<{
        summary: {
          repairable: {
            missing_mappings_count: number;
            undetected_format_count: number;
          };
        };
      }>(baseUrl, adminJar, 'GET', '/api/admin/diagnostics/catalog?live=0');
      assert.equal(diagAfter.status, 200);
      assert.equal(diagAfter.data.summary.repairable.missing_mappings_count, 0);
      assert.equal(diagAfter.data.summary.repairable.undetected_format_count, 0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('defaults storefront currency to INR, enforces Super Admin FX/currency RBAC, locks FX rates on pending deposits, and reverses completed payments cleanly', async () => {
    // 1. Public bootstrap defaults to INR and exposes all 8 seeded currencies
    const bootRes = await reqJson<{
      site: { default_currency: string };
      currencies: Array<{ code: string; is_default: number; deposit_enabled: number }>;
    }>(baseUrl, null, 'GET', '/api/public/bootstrap');
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.data.site.default_currency, 'INR');
    for (const reqCode of ['INR', 'USD', 'EUR', 'GBP', 'AED', 'BDT', 'PKR', 'NPR']) {
      assert.ok(bootRes.data.currencies.some((c) => c.code === reqCode), `Missing seeded currency ${reqCode}`);
    }
    const defaultRow = bootRes.data.currencies.find((c) => c.code === 'INR');
    assert.equal(defaultRow?.is_default, 1);

    // 2. Non-superadmin staff with settings permission cannot modify currency/FX configuration (403)
    const staffEmail = `fxstaff_${Date.now()}@example.com`;
    const staffCreate = await reqJson(baseUrl, adminJar, 'POST', '/api/admin/users', {
      username: 'fxstaff1',
      email: staffEmail,
      password: 'StaffPassword!123',
      role: 'staff',
      permissions: { settings: true },
    });
    assert.equal(staffCreate.status, 201);
    const fxStaffJar = new CookieJar();
    await reqJson(baseUrl, fxStaffJar, 'POST', '/api/auth/login', {
      identifier: 'fxstaff1',
      password: 'StaffPassword!123',
    });

    const staffSyncBlocked = await reqJson(baseUrl, fxStaffJar, 'POST', '/api/admin/currencies/sync-rates');
    assert.equal(staffSyncBlocked.status, 403);
    const staffAddCurBlocked = await reqJson(baseUrl, fxStaffJar, 'POST', '/api/admin/currencies', {
      code: 'CAD',
      symbol: 'C$',
    });
    assert.equal(staffAddCurBlocked.status, 403);

    // 3. Super Admin syncs live exchange rates via ExchangeRate-API feed & applies FX margin on INR
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith('https://open.er-api.com/v6/latest/USD')) {
        return new Response(
          JSON.stringify({
            result: 'success',
            rates: { USD: 1, INR: 80, EUR: 0.9, GBP: 0.78, AED: 3.6725, BDT: 120, PKR: 278, NPR: 134 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;

    let inrId = 0;
    try {
      const syncRes = await reqJson<{ ok: boolean; updated_count: number; provider: string }>(
        baseUrl,
        adminJar,
        'POST',
        '/api/admin/currencies/sync-rates'
      );
      assert.equal(syncRes.status, 200);
      assert.equal(syncRes.data.ok, true);
      assert.ok(syncRes.data.updated_count >= 7);

      const adminCurList = await reqJson<{
        currencies: Array<{ id: number; code: string; auto_rate: number; rate_to_usd: number; min_deposit: number; max_deposit: number }>;
      }>(baseUrl, adminJar, 'GET', '/api/admin/currencies');
      assert.equal(adminCurList.status, 200);
      const inrCur = adminCurList.data.currencies.find((c) => c.code === 'INR')!;
      assert.ok(inrCur);
      inrId = inrCur.id;
      assert.equal(Number(inrCur.auto_rate), 80);

      // Apply +5% margin -> 80 * 1.05 = 84 INR/USD and confirm min/max deposit validation bounds
      const marginUpdate = await reqJson<{ ok: boolean; rate_to_usd: number }>(
        baseUrl,
        adminJar,
        'PUT',
        `/api/admin/currencies/${inrId}`,
        { rate_mode: 'auto', margin_pct: 5, min_deposit: 100, max_deposit: 100000 }
      );
      assert.equal(marginUpdate.status, 200);
      assert.equal(marginUpdate.data.rate_to_usd, 84);

      // 4. Customer initiates an INR deposit at locked rate 84 -> USD = 840 / 84 = 10.00
      const custJar = new CookieJar();
      const custLogin = await reqJson(baseUrl, custJar, 'POST', '/api/auth/login', {
        identifier: 'creator1',
        password: 'UpdatedPass!2026',
      });
      assert.equal(custLogin.status, 200);

      const methodsRes = await reqJson<{
        methods: Array<{ id: number; name: string; is_automated: boolean; fee_pct: number; bonus_pct: number }>;
        currencies: Array<{ code: string }>;
      }>(baseUrl, custJar, 'GET', '/api/panel/funds/methods');
      assert.equal(methodsRes.status, 200);
      const manualMethod = methodsRes.data.methods.find((m) => !m.is_automated)!;
      assert.ok(manualMethod);

      // Below INR min_deposit (100) rejected with 400
      const lowInr = await reqJson(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
        method_id: manualMethod.id,
        amount: 50,
        currency: 'INR',
        transaction_ref: 'UTR-INR-LOW-1',
      });
      assert.equal(lowInr.status, 400);

      // Gateway currency filter enforcement (EUR-only gateway rejects INR)
      const eurOnlyGateway = await reqJson<{ id: number }>(
        baseUrl,
        adminJar,
        'POST',
        '/api/admin/payment-methods',
        {
          name: 'SEPA Euro Bank',
          type: 'manual_bank',
          min_amount: 5,
          max_amount: 5000,
          supported_currencies: ['EUR'],
          is_active: true,
        }
      );
      assert.equal(eurOnlyGateway.status, 201);

      const incompatibleInr = await reqJson(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
        method_id: eurOnlyGateway.data.id,
        amount: 840,
        currency: 'INR',
        transaction_ref: 'UTR-INR-WRONG-GW',
      });
      assert.equal(incompatibleInr.status, 400);

      // Valid EUR deposit on EUR-only gateway succeeds cleanly
      const validEur = await reqJson<{
        paymentId: number;
        originalCurrency: string;
        originalAmount: number;
        exchangeRate: number;
        convertedAmountUsd: number;
      }>(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
        method_id: eurOnlyGateway.data.id,
        amount: 45,
        currency: 'EUR',
        transaction_ref: 'SEPA-EUR-5501',
      });
      assert.equal(validEur.status, 201);
      assert.equal(validEur.data.originalCurrency, 'EUR');
      assert.equal(validEur.data.originalAmount, 45);
      assert.equal(validEur.data.exchangeRate, 0.9);
      assert.equal(validEur.data.convertedAmountUsd, 50);

      // Valid INR deposit created at locked FX rate 84
      const pendingInr = await reqJson<{
        paymentId: number;
        originalAmount: number;
        originalCurrency: string;
        exchangeRate: number;
        convertedAmountUsd: number;
        totalCredited: number;
      }>(baseUrl, custJar, 'POST', '/api/panel/funds/deposit', {
        method_id: manualMethod.id,
        amount: 840,
        currency: 'INR',
        transaction_ref: 'UTR-INR-LOCK-840',
      });
      assert.equal(pendingInr.status, 201);
      assert.equal(pendingInr.data.originalAmount, 840);
      assert.equal(pendingInr.data.originalCurrency, 'INR');
      assert.equal(pendingInr.data.exchangeRate, 84);
      assert.equal(pendingInr.data.convertedAmountUsd, 10);

      // 5. Super Admin changes INR rate to 100 AFTER customer submitted pending deposit -> locked rate 84 remains immutable!
      const rateShift = await reqJson(baseUrl, adminJar, 'PUT', `/api/admin/currencies/${inrId}`, {
        rate_mode: 'manual',
        manual_rate: 100,
        margin_pct: 0,
      });
      assert.equal(rateShift.status, 200);

      const balBeforeApprove = (await reqJson<{ user: { balance: number } }>(baseUrl, custJar, 'GET', '/api/auth/me')).data.user.balance;
      const approveInr = await reqJson<{ ok: boolean; credited: number }>(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/payments/${pendingInr.data.paymentId}/approve`
      );
      assert.equal(approveInr.status, 200);
      assert.equal(approveInr.data.credited, pendingInr.data.totalCredited);

      const balAfterApprove = (await reqJson<{ user: { balance: number } }>(baseUrl, custJar, 'GET', '/api/auth/me')).data.user.balance;
      assert.equal(Number((balAfterApprove - balBeforeApprove).toFixed(4)), pendingInr.data.totalCredited);

      // Verify wallet_transactions recorded original_amount=840, original_currency='INR', exchange_rate=84
      const ledgerInr = await db.queryOne<{
        original_amount: number;
        original_currency: string;
        exchange_rate: number;
        settlement_currency: string;
      }>(
        "SELECT original_amount, original_currency, exchange_rate, settlement_currency FROM wallet_transactions WHERE reference_type = 'payment' AND reference_id = ? AND type = 'deposit'",
        [pendingInr.data.paymentId]
      );
      assert.equal(Number(ledgerInr?.original_amount), 840);
      assert.equal(ledgerInr?.original_currency, 'INR');
      assert.equal(Number(ledgerInr?.exchange_rate), 84);
      assert.equal(ledgerInr?.settlement_currency, 'USD');

      // 6. Completed payment reversal debits exact credited USD and logs reversal entry
      const reverseRes = await reqJson<{ ok: boolean; debited: number }>(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/payments/${pendingInr.data.paymentId}/refund`,
        { reason: 'Customer bank transfer reversed' }
      );
      assert.equal(reverseRes.status, 200);
      assert.equal(reverseRes.data.ok, true);
      assert.equal(reverseRes.data.debited, pendingInr.data.totalCredited);

      const balAfterReverse = (await reqJson<{ user: { balance: number } }>(baseUrl, custJar, 'GET', '/api/auth/me')).data.user.balance;
      assert.equal(Number(balAfterReverse.toFixed(4)), Number(balBeforeApprove.toFixed(4)));

      // Double reversal rejected cleanly with 400
      const doubleReverse = await reqJson(
        baseUrl,
        adminJar,
        'POST',
        `/api/admin/payments/${pendingInr.data.paymentId}/refund`,
        { reason: 'Duplicate check' }
      );
      assert.equal(doubleReverse.status, 400);

      // 7. Re-login verifies persistence across fresh session cookies
      const freshCustJar = new CookieJar();
      const freshLogin = await reqJson(baseUrl, freshCustJar, 'POST', '/api/auth/login', {
        identifier: 'creator1',
        password: 'UpdatedPass!2026',
      });
      assert.equal(freshLogin.status, 200);
      const persistedTx = await reqJson<{
        payments: Array<{ id: number; status: string; failure_reason: string; original_currency: string; original_amount: number; exchange_rate: number }>;
        walletTransactions: Array<{ type: string; reference_type: string; original_currency: string }>;
      }>(baseUrl, freshCustJar, 'GET', '/api/panel/funds/transactions');
      assert.equal(persistedTx.status, 200);
      const reversedRow = persistedTx.data.payments.find((p) => p.id === pendingInr.data.paymentId);
      assert.equal(reversedRow?.status, 'rejected');
      assert.ok(reversedRow?.failure_reason?.startsWith('Reversed: '));
      assert.equal(reversedRow?.original_currency, 'INR');
      assert.equal(Number(reversedRow?.original_amount), 840);
      assert.equal(Number(reversedRow?.exchange_rate), 84);
      assert.ok(
        persistedTx.data.walletTransactions.some(
          (t) => t.type === 'admin_debit' && t.reference_type === 'payment_reversal'
        )
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('uses bcrypt password hashes, migrates legacy scrypt hashes transparently on login, enforces 409 duplicates, and syncs user currency preferences', async () => {
    // 1. New signup uses bcrypt ($2a$/$2b$) and persists permanent ID across logout/relogin
    const jarA = new CookieJar();
    const regRes = await reqJson<{ user: { id: number; email: string; currency_code: string } }>(
      baseUrl,
      jarA,
      'POST',
      '/api/auth/signup',
      {
        username: 'bcrypt_customer',
        email: 'Bcrypt.Customer@Example.com',
        phone: '+91-9876501234',
        password: 'PermanentPass!2026',
      }
    );
    assert.equal(regRes.status, 201);
    const permanentId = regRes.data.user.id;
    assert.equal(regRes.data.user.email, 'bcrypt.customer@example.com');

    const storedHashRow = await db.queryOne<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = ?',
      [permanentId]
    );
    assert.ok(storedHashRow?.password_hash.startsWith('$2'));

    // Duplicate email (case-insensitive) and duplicate username both return 409 without touching existing record
    const dupEmail = await reqJson(baseUrl, new CookieJar(), 'POST', '/api/auth/signup', {
      username: 'different_user_xyz',
      email: 'bcrypt.customer@example.com',
      password: 'AnotherPass!123',
    });
    assert.equal(dupEmail.status, 409);

    const dupUsername = await reqJson(baseUrl, new CookieJar(), 'POST', '/api/auth/signup', {
      username: 'BCRYPT_CUSTOMER',
      email: 'unique_email_xyz@example.com',
      password: 'AnotherPass!123',
    });
    assert.equal(dupUsername.status, 409);

    // Update currency preference via /api/panel/account/preferences & verify persistence on fresh login
    const prefRes = await reqJson<{ currency_code: string }>(
      baseUrl,
      jarA,
      'PUT',
      '/api/panel/account/preferences',
      { currency_code: 'USD' }
    );
    assert.equal(prefRes.status, 200);
    assert.equal(prefRes.data.currency_code, 'USD');

    // Simulate logout + cross-device login with fresh CookieJar
    await reqJson(baseUrl, jarA, 'POST', '/api/auth/logout');
    const crossDeviceJar = new CookieJar();
    const relogin = await reqJson<{ user: { id: number; currency_code: string; phone: string } }>(
      baseUrl,
      crossDeviceJar,
      'POST',
      '/api/auth/login',
      {
        identifier: 'Bcrypt.Customer@Example.com',
        password: 'PermanentPass!2026',
      }
    );
    assert.equal(relogin.status, 200);
    assert.equal(relogin.data.user.id, permanentId);
    assert.equal(relogin.data.user.currency_code, 'USD');
    assert.equal(relogin.data.user.phone, '+91-9876501234');

    // 2. Legacy scrypt hash still verifies and automatically upgrades to bcrypt on login
    const legacySalt = crypto.randomBytes(16).toString('hex');
    const legacyDerived = crypto.scryptSync('LegacyPass!99', legacySalt, 64).toString('hex');
    const legacyHash = `${legacySalt}:${legacyDerived}`;
    assert.equal(verifyPassword('LegacyPass!99', legacyHash), true);
    await db.execute('UPDATE users SET password_hash = ? WHERE id = ?', [legacyHash, permanentId]);

    const legacyLoginJar = new CookieJar();
    const legacyLogin = await reqJson<{ user: { id: number } }>(
      baseUrl,
      legacyLoginJar,
      'POST',
      '/api/auth/login',
      {
        identifier: 'bcrypt_customer',
        password: 'LegacyPass!99',
      }
    );
    assert.equal(legacyLogin.status, 200);
    assert.equal(legacyLogin.data.user.id, permanentId);

    const upgradedRow = await db.queryOne<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id = ?',
      [permanentId]
    );
    assert.ok(upgradedRow?.password_hash.startsWith('$2'));
  });

  it('supports Admin User search by #ID/phone, full profile inspection, diagnostics, safe CSV/JSON export, and session revocation on suspend', async () => {
    const custJar = new CookieJar();
    const reg = await reqJson<{ user: { id: number; username: string } }>(
      baseUrl,
      custJar,
      'POST',
      '/api/auth/signup',
      {
        username: 'admin_inspect_target',
        email: 'inspect.target@example.com',
        phone: '+919988776655',
        first_name: '=SUM(A1:A2)',
        last_name: 'Tester',
        password: 'TargetPass!123',
      }
    );
    assert.equal(reg.status, 201);
    const targetId = reg.data.user.id;

    // Search by exact #ID and phone
    const byId = await reqJson<{ users: Array<{ id: number; username: string }> }>(
      baseUrl,
      adminJar,
      'GET',
      `/api/admin/users?q=%23${targetId}`
    );
    assert.equal(byId.status, 200);
    assert.equal(byId.data.users.length, 1);
    assert.equal(byId.data.users[0].id, targetId);

    const byPhone = await reqJson<{ users: Array<{ id: number }> }>(
      baseUrl,
      adminJar,
      'GET',
      '/api/admin/users?q=9988776655'
    );
    assert.equal(byPhone.status, 200);
    assert.ok(byPhone.data.users.some((u) => u.id === targetId));

    // Full customer details endpoint excludes password_hash & raw API keys
    const details = await reqJson<{
      user: { id: number; phone: string };
      summary: { total_deposited: number; orders_count: number };
      walletTransactions: unknown[];
      orders: unknown[];
      payments: unknown[];
      apiKeys: unknown[];
    }>(baseUrl, adminJar, 'GET', `/api/admin/users/${targetId}/details`);
    assert.equal(details.status, 200);
    assert.equal(details.data.user.id, targetId);
    assert.equal(details.data.user.phone, '+919988776655');
    assert.equal(JSON.stringify(details.data).includes('password_hash'), false);

    // Account diagnostics runs cleanly
    const diag = await reqJson<{
      summary: { total_users: number; duplicate_email_groups: number; duplicate_username_groups: number };
    }>(baseUrl, adminJar, 'GET', '/api/admin/users/diagnostics');
    assert.equal(diag.status, 200);
    assert.ok(diag.data.summary.total_users >= 3);
    assert.equal(diag.data.summary.duplicate_email_groups, 0);
    assert.equal(diag.data.summary.duplicate_username_groups, 0);

    // Export CSV neutralizes formula injection and never leaks password hashes
    const csvRes = await fetch(`${baseUrl}/api/admin/users/export?format=csv`, {
      headers: { Cookie: adminJar.header() },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('admin_inspect_target'));
    assert.ok(csvText.includes("'=SUM(A1:A2)"));
    assert.equal(csvText.includes('password_hash'), false);
    assert.equal(csvText.includes('$2b$'), false);

    // Export JSON excludes credentials
    const jsonRes = await fetch(`${baseUrl}/api/admin/users/export?format=json`, {
      headers: { Cookie: adminJar.header() },
    });
    assert.equal(jsonRes.status, 200);
    const jsonText = await jsonRes.text();
    assert.equal(jsonText.includes('password_hash'), false);

    // Suspending user via admin PUT revokes active customer session immediately
    const suspendRes = await reqJson<{ user: { status: string; phone: string; currency_code: string } }>(
      baseUrl,
      adminJar,
      'PUT',
      `/api/admin/users/${targetId}`,
      { status: 'suspended', phone: '+919900112233', currency_code: 'USD' }
    );
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.data.user.status, 'suspended');
    assert.equal(suspendRes.data.user.phone, '+919900112233');
    assert.equal(suspendRes.data.user.currency_code, 'USD');

    const suspendedMe = await reqJson<{ user: unknown | null }>(
      baseUrl,
      custJar,
      'GET',
      '/api/auth/me'
    );
    assert.equal(suspendedMe.data.user, null);

    // Reactivate user -> customer can log back in with the exact same permanent User ID
    const reactivate = await reqJson(baseUrl, adminJar, 'PUT', `/api/admin/users/${targetId}`, {
      status: 'active',
    });
    assert.equal(reactivate.status, 200);

    const freshJar = new CookieJar();
    const relogin = await reqJson<{ user: { id: number; status: string } }>(
      baseUrl,
      freshJar,
      'POST',
      '/api/auth/login',
      {
        identifier: 'admin_inspect_target',
        password: 'TargetPass!123',
      }
    );
    assert.equal(relogin.status, 200);
    assert.equal(relogin.data.user.id, targetId);
    assert.equal(relogin.data.user.status, 'active');
  });
});

describe('Permanent File-Backed Persistence, Cold-Boot Restart & Fail-Closed Production Checks', () => {
  it('enforces fail-closed Postgres requirement in production / Vercel unless explicitly overridden', () => {
    assert.equal(shouldRequirePersistentPostgres({ VERCEL: '1' } as NodeJS.ProcessEnv), true);
    assert.equal(shouldRequirePersistentPostgres({ NODE_ENV: 'production' } as NodeJS.ProcessEnv), true);
    assert.equal(shouldRequirePersistentPostgres({ DB_STRICT_POSTGRES: 'true' } as NodeJS.ProcessEnv), true);
    assert.equal(
      shouldRequirePersistentPostgres({
        NODE_ENV: 'production',
        ALLOW_EPHEMERAL_SQLITE: 'true',
      } as NodeJS.ProcessEnv),
      false
    );
    assert.equal(
      shouldRequirePersistentPostgres({
        NODE_ENV: 'production',
        VERCEL: '1',
        ALLOW_EPHEMERAL_SQLITE: 'true',
      } as NodeJS.ProcessEnv),
      true
    );
    assert.equal(
      shouldRequirePersistentPostgres({ NODE_ENV: 'test' } as NodeJS.ProcessEnv),
      false
    );
  });

  it('persists user IDs, balances, orders, deposits, ledger entries, API keys, and sessions across full database/server restarts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starprosmm-restart-'));
    const dbFile = path.join(dir, 'persistent.db');

    let userId = 0;
    let orderId = 0;
    let paymentId = 0;
    let activeApiKey = '';
    const existingSessionJar = new CookieJar();

    try {
      // Boot #1
      const raw1 = new DatabaseSync(dbFile);
      raw1.exec('PRAGMA foreign_keys = ON;');
      const db1 = createSqliteAdapter(raw1);
      await runMigrations(db1);
      await seedDatabase(db1);
      const server1 = http.createServer(createApp(db1));
      await new Promise<void>((resolve) => server1.listen(0, '127.0.0.1', () => resolve()));
      const url1 = `http://127.0.0.1:${(server1.address() as AddressInfo).port}`;

      const signup = await reqJson<{ user: { id: number } }>(url1, existingSessionJar, 'POST', '/api/auth/signup', {
        username: 'survivor_user',
        email: 'survivor@starprosmm.test',
        phone: '+919111222333',
        password: 'SurvivorPass!2026',
      });
      assert.equal(signup.status, 201);
      userId = signup.data.user.id;

      // Update currency pref, generate API key, credit wallet, create manual deposit, and place an order
      const pref = await reqJson(url1, existingSessionJar, 'PUT', '/api/panel/account/preferences', {
        currency_code: 'USD',
      });
      assert.equal(pref.status, 200);

      const genKey = await reqJson<{ api_key: string }>(
        url1,
        existingSessionJar,
        'POST',
        '/api/panel/api-keys/generate',
        { label: 'Restart Key' }
      );
      assert.equal(genKey.status, 201);
      activeApiKey = genKey.data.api_key;

      await db1.execute('UPDATE users SET balance = 50 WHERE id = ?', [userId]);

      const orderRes = await reqJson<{ orderId: number }>(url1, existingSessionJar, 'POST', '/api/panel/orders', {
        service_id: 1,
        link: 'https://instagram.com/restart_check',
        quantity: 100,
      });
      assert.equal(orderRes.status, 201);
      orderId = orderRes.data.orderId;

      const methodRow = await db1.queryOne<{ id: number }>(
        "SELECT id FROM payment_methods WHERE is_active = 1 AND type LIKE 'manual%' LIMIT 1"
      );
      assert.ok(methodRow);
      const depRes = await reqJson<{ paymentId: number }>(
        url1,
        existingSessionJar,
        'POST',
        '/api/panel/funds/deposit',
        {
          method_id: methodRow.id,
          amount: 25,
          currency: 'USD',
          transaction_ref: 'RESTART-DEP-25',
        }
      );
      assert.equal(depRes.status, 201);
      paymentId = depRes.data.paymentId;

      const health1 = await reqJson<{ status: string; db: string; persistent: boolean }>(
        url1,
        null,
        'GET',
        '/api/health'
      );
      assert.equal(health1.status, 200);
      assert.equal(health1.data.status, 'ok');
      assert.equal(health1.data.persistent, true);

      // Clean shutdown simulating server restart / container recycle
      await new Promise<void>((resolve) => server1.close(() => resolve()));
      await db1.close();

      // Boot #2 against same database file
      const raw2 = new DatabaseSync(dbFile);
      raw2.exec('PRAGMA foreign_keys = ON;');
      const db2 = createSqliteAdapter(raw2);
      await runMigrations(db2);
      await seedDatabase(db2);
      const server2 = http.createServer(createApp(db2));
      await new Promise<void>((resolve) => server2.listen(0, '127.0.0.1', () => resolve()));
      const url2 = `http://127.0.0.1:${(server2.address() as AddressInfo).port}`;

      // 1. Existing session cookie survives restart
      const sessionAfterRestart = await reqJson<{ user: { id: number; currency_code: string; balance: number } }>(
        url2,
        existingSessionJar,
        'GET',
        '/api/auth/me'
      );
      assert.equal(sessionAfterRestart.status, 200);
      assert.equal(sessionAfterRestart.data.user.id, userId);
      assert.equal(sessionAfterRestart.data.user.currency_code, 'USD');
      assert.ok(sessionAfterRestart.data.user.balance > 0 && sessionAfterRestart.data.user.balance < 50);

      // 2. Fresh browser / cleared cache login gets the EXACT SAME permanent User ID + orders + deposits + ledger
      const cleanJar = new CookieJar();
      const loginAfterRestart = await reqJson<{ user: { id: number; phone: string } }>(
        url2,
        cleanJar,
        'POST',
        '/api/auth/login',
        {
          identifier: 'survivor@starprosmm.test',
          password: 'SurvivorPass!2026',
        }
      );
      assert.equal(loginAfterRestart.status, 200);
      assert.equal(loginAfterRestart.data.user.id, userId);
      assert.equal(loginAfterRestart.data.user.phone, '+919111222333');

      const ordersRes = await reqJson<{ orders: Array<{ id: number }> }>(
        url2,
        cleanJar,
        'GET',
        '/api/panel/orders'
      );
      assert.equal(ordersRes.status, 200);
      assert.ok(ordersRes.data.orders.some((o) => o.id === orderId));

      const fundsRes = await reqJson<{
        payments: Array<{ id: number; transaction_ref: string }>;
        walletTransactions: Array<{ type: string; reference_id: number | null }>;
      }>(url2, cleanJar, 'GET', '/api/panel/funds/transactions');
      assert.equal(fundsRes.status, 200);
      assert.ok(fundsRes.data.payments.some((p) => p.id === paymentId && p.transaction_ref === 'RESTART-DEP-25'));
      assert.ok(fundsRes.data.walletTransactions.some((t) => t.reference_id === orderId));

      // 3. Previously generated API key still authenticates /api/v2 after restart
      const apiV2Bal = await reqJson<{ balance: string }>(url2, null, 'POST', '/api/v2', {
        key: activeApiKey,
        action: 'balance',
      });
      assert.equal(apiV2Bal.status, 200);
      assert.ok(Number(apiV2Bal.data.balance) > 0);

      await new Promise<void>((resolve) => server2.close(() => resolve()));
      await db2.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});





