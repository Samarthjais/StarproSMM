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
import { createApp } from '../app.js';
import { sha256 } from '../utils/crypto.js';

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
  includeCsrf = true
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

  it('bootstraps public config with StarproSMM branding without leaking admin setup state', async () => {
    const res = await reqJson<{ site: Record<string, unknown>; currencies: unknown[] }>(
      baseUrl,
      null,
      'GET',
      '/api/public/bootstrap'
    );
    assert.equal(res.status, 200);
    assert.equal(res.data.site.site_name, 'StarproSMM');
    assert.equal('needs_admin_setup' in res.data.site, false);
    assert.ok(res.data.currencies.length >= 4);
  });

  it('enforces owner-only Super Admin install token, never promotes first registrant, and permanently locks after creation', async () => {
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

    // 3. Owner install routes must reject when ADMIN_SETUP_TOKEN is not configured
    const unconfigured = await reqJson<{ disabled?: boolean }>(
      baseUrl,
      null,
      'POST',
      '/api/admin-install/verify',
      { install_token: 'any-token-value-here-12345' }
    );
    assert.equal(unconfigured.status, 403);
    assert.equal(unconfigured.data.disabled, true);

    // Configure owner-only installation token on server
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
});

