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

  before(async () => {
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('bootstraps public config with StarproSMM branding and clean seed', async () => {
    const res = await reqJson<{ site: { site_name: string; needs_admin_setup: boolean }; currencies: unknown[] }>(
      baseUrl,
      null,
      'GET',
      '/api/public/bootstrap'
    );
    assert.equal(res.status, 200);
    assert.equal(res.data.site.site_name, 'StarproSMM');
    assert.equal(res.data.site.needs_admin_setup, true);
    assert.ok(res.data.currencies.length >= 4);
  });

  it('creates initial superadmin once and blocks duplicate bootstrap', async () => {
    const first = await reqJson<{ user: { role: string } }>(
      baseUrl,
      adminJar,
      'POST',
      '/api/auth/setup-admin',
      {
        username: 'staradmin',
        email: 'admin@starprosmm.test',
        password: 'StrongPassword!123',
      }
    );
    assert.equal(first.status, 201);
    assert.equal(first.data.user.role, 'superadmin');

    const second = await reqJson(baseUrl, new CookieJar(), 'POST', '/api/auth/setup-admin', {
      username: 'attacker',
      email: 'bad@example.com',
      password: 'Password1234',
    });
    assert.equal(second.status, 403);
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

    const relogin = await reqJson(baseUrl, new CookieJar(), 'POST', '/api/auth/login', {
      identifier: 'creator1',
      password: 'NewSecurePass!999',
    });
    assert.equal(relogin.status, 200);
  });
});
