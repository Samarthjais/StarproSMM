import crypto from 'node:crypto';
import type { DbClient } from '../db/adapter.js';
import { nowSqlStr } from '../db/adapter.js';
import { decryptSecret, encryptSecret } from '../utils/crypto.js';
import { getSettingsMap } from './settings.js';
import { logActivity } from './audit.js';
import { recordWalletTransaction } from './walletLedger.js';
import { toMinorUnits } from './currencyService.js';

export type PaymentMethodType =
  | 'manual_bank'
  | 'stripe'
  | 'coinbase'
  | 'paypal'
  | 'payeer'
  | 'razorpay'
  | 'custom';

export interface GatewayConfig {
  mode?: 'live' | 'sandbox';
  currency?: 'USD' | 'INR';
  publishable_key?: string;
  secret_key?: string;
  webhook_secret?: string;
  key_id?: string;
  key_secret?: string;
  client_id?: string;
  client_secret?: string;
  api_key?: string;
  upi_id?: string;
  upi_name?: string;
  wallet_address?: string;
  wallet_network?: string;
}

export interface PaymentMethodRow {
  id: number;
  name: string;
  slug: string;
  type: PaymentMethodType;
  min_amount: number;
  max_amount: number;
  fee_pct: number;
  bonus_pct: number;
  instructions: string;
  config_enc: string;
  supported_currencies?: string;
  is_active: number;
  sort_order: number;
}

export function parseSupportedCurrencies(raw?: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of String(raw).split(',')) {
    const code = part.trim().toUpperCase();
    if (/^[A-Z]{2,8}$/.test(code)) {
      seen.add(code);
    }
  }
  return Array.from(seen);
}

export interface PublicGatewayConfig {
  mode?: 'live' | 'sandbox';
  currency?: 'USD' | 'INR';
  publishable_key?: string;
  key_id?: string;
  client_id?: string;
  upi_id?: string;
  upi_name?: string;
  wallet_address?: string;
  wallet_network?: string;
}

export function isAutomatedGatewayType(type: string): boolean {
  return type === 'stripe' || type === 'razorpay' || type === 'paypal' || type === 'coinbase';
}

export function parseGatewayConfig(configEnc: string | null | undefined): GatewayConfig {
  if (!configEnc) return {};
  const raw = decryptSecret(configEnc);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as GatewayConfig;
    }
  } catch {
    return {};
  }
  return {};
}

export function serializeGatewayConfig(cfg: GatewayConfig): string {
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (typeof v === 'string' && v.trim() !== '') {
      cleaned[k] = v.trim();
    }
  }
  if (Object.keys(cleaned).length === 0) return '';
  return encryptSecret(JSON.stringify(cleaned));
}

export function mergeGatewayConfig(
  existingEnc: string | null | undefined,
  incoming: Partial<GatewayConfig> | undefined,
  clearKeys: string[] = []
): string {
  const current = parseGatewayConfig(existingEnc);
  const next: GatewayConfig = { ...current };

  for (const key of clearKeys) {
    delete next[key as keyof GatewayConfig];
  }

  if (incoming) {
    const stringFields: Array<keyof GatewayConfig> = [
      'publishable_key',
      'secret_key',
      'webhook_secret',
      'key_id',
      'key_secret',
      'client_id',
      'client_secret',
      'api_key',
      'upi_id',
      'upi_name',
      'wallet_address',
      'wallet_network',
    ];
    for (const f of stringFields) {
      if (incoming[f] !== undefined) {
        const val = String(incoming[f] ?? '').trim();
        if (val) {
          (next as Record<string, string>)[f] = val;
        }
      }
    }
    if (incoming.mode === 'live' || incoming.mode === 'sandbox') {
      next.mode = incoming.mode;
    }
    if (incoming.currency === 'USD' || incoming.currency === 'INR') {
      next.currency = incoming.currency;
    }
  }

  return serializeGatewayConfig(next);
}

export function isGatewayConfigured(type: string, cfg: GatewayConfig): boolean {
  switch (type) {
    case 'stripe':
      return Boolean(cfg.secret_key);
    case 'razorpay':
      return Boolean(cfg.key_id && cfg.key_secret);
    case 'paypal':
      return Boolean(cfg.client_id && cfg.client_secret);
    case 'coinbase':
      return Boolean(cfg.api_key);
    default:
      return true;
  }
}

export function sanitizeMethodForAdmin(row: PaymentMethodRow) {
  const cfg = parseGatewayConfig(row.config_enc);
  return {
    id: Number(row.id),
    name: row.name,
    slug: row.slug,
    type: row.type,
    min_amount: Number(row.min_amount),
    max_amount: Number(row.max_amount),
    fee_pct: Number(row.fee_pct),
    bonus_pct: Number(row.bonus_pct),
    instructions: row.instructions,
    supported_currencies: parseSupportedCurrencies(row.supported_currencies),
    is_active: Boolean(row.is_active),
    sort_order: Number(row.sort_order),
    is_automated: isAutomatedGatewayType(row.type),
    is_configured: isGatewayConfigured(row.type, cfg),
    public_config: {
      mode: cfg.mode || 'live',
      currency: cfg.currency || 'USD',
      publishable_key: cfg.publishable_key || '',
      key_id: cfg.key_id || '',
      client_id: cfg.client_id || '',
      upi_id: cfg.upi_id || '',
      upi_name: cfg.upi_name || '',
      wallet_address: cfg.wallet_address || '',
      wallet_network: cfg.wallet_network || '',
    } satisfies PublicGatewayConfig,
    secrets_status: {
      secret_key_set: Boolean(cfg.secret_key),
      webhook_secret_set: Boolean(cfg.webhook_secret),
      key_secret_set: Boolean(cfg.key_secret),
      client_secret_set: Boolean(cfg.client_secret),
      api_key_set: Boolean(cfg.api_key),
    },
  };
}

export function sanitizeMethodForCustomer(row: PaymentMethodRow) {
  const cfg = parseGatewayConfig(row.config_enc);
  const automated = isAutomatedGatewayType(row.type);
  const configured = isGatewayConfigured(row.type, cfg);
  return {
    id: Number(row.id),
    name: row.name,
    slug: row.slug,
    type: row.type,
    min_amount: Number(row.min_amount),
    max_amount: Number(row.max_amount),
    fee_pct: Number(row.fee_pct),
    bonus_pct: Number(row.bonus_pct),
    instructions: row.instructions,
    supported_currencies: parseSupportedCurrencies(row.supported_currencies),
    is_automated: automated,
    is_configured: configured,
    public_config: {
      mode: cfg.mode || 'live',
      currency: cfg.currency || 'USD',
      key_id: row.type === 'razorpay' ? cfg.key_id || '' : '',
      upi_id: cfg.upi_id || '',
      upi_name: cfg.upi_name || '',
      wallet_address: cfg.wallet_address || '',
      wallet_network: cfg.wallet_network || '',
    } satisfies PublicGatewayConfig,
  };
}

export function generatePaymentReference(): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `PAY-${ts}-${rnd}`;
}

export async function markPaymentFailed(
  db: DbClient,
  paymentId: number,
  reason: string,
  gatewayPayload?: string
): Promise<boolean> {
  const cleanReason = reason.trim().slice(0, 400) || 'Payment failed or expired.';
  const cleanPayload = gatewayPayload ? gatewayPayload.slice(0, 1800) : '';
  const upd = await db.execute(
    `UPDATE payments
     SET status = 'failed',
         failure_reason = ?,
         proof_note = CASE WHEN ? != '' AND proof_note = '' THEN ? ELSE proof_note END,
         gateway_payload = CASE WHEN ? != '' THEN ? ELSE gateway_payload END,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
    [cleanReason, cleanReason, cleanReason, cleanPayload, cleanPayload, nowSqlStr(), paymentId]
  );
  return upd.changes > 0;
}

export async function creditPendingPayment(
  db: DbClient,
  paymentId: number,
  options: {
    actorUserId: number;
    ipAddress: string;
    actionName?: string;
    transactionRef?: string;
    gatewayPayload?: string;
    note?: string;
  }
): Promise<{ ok: boolean; alreadyCompleted: boolean; credited: number; paymentReference?: string }> {
  const settings = await getSettingsMap(db);

  return db.transaction(async (tx) => {
    const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const p = await tx.queryOne<{
      id: number;
      user_id: number;
      amount: number;
      total_credited: number;
      status: string;
      transaction_ref: string;
      payment_reference: string;
      original_amount: number | null;
      original_currency: string | null;
      exchange_rate: number | null;
      settlement_currency: string | null;
    }>(
      `SELECT id, user_id, amount, total_credited, status, transaction_ref, payment_reference,
              original_amount, original_currency, exchange_rate, settlement_currency
       FROM payments WHERE id = ?${lockSuffix}`,
      [paymentId]
    );

    if (!p) {
      throw new Error('Payment not found.');
    }
    if (p.status === 'completed') {
      return {
        ok: true,
        alreadyCompleted: true,
        credited: 0,
        paymentReference: p.payment_reference || `PAY-${p.id}`,
      };
    }
    if (p.status !== 'pending') {
      throw new Error('Only pending payments can be credited.');
    }

    const nextRef = options.transactionRef ? options.transactionRef.slice(0, 160) : p.transaction_ref;
    const nextPayload = options.gatewayPayload ? options.gatewayPayload.slice(0, 1800) : '';
    const payRef = p.payment_reference || `PAY-${p.id}`;
    const origCurrency = String(p.original_currency || 'USD').toUpperCase();
    const origAmount = Number(p.original_amount ?? p.amount);
    const exRate = Number(p.exchange_rate || 1);
    const settleCur = String(p.settlement_currency || 'USD').toUpperCase();

    const upd = await tx.execute(
      `UPDATE payments
       SET status = 'completed',
           transaction_ref = ?,
           payment_reference = CASE WHEN COALESCE(payment_reference, '') = '' THEN ? ELSE payment_reference END,
           gateway_payload = CASE WHEN ? != '' THEN ? ELSE gateway_payload END,
           failure_reason = '',
           updated_at = ?
       WHERE id = ? AND status = 'pending'`,
      [nextRef, payRef, nextPayload, nextPayload, nowSqlStr(), paymentId]
    );
    if (upd.changes === 0) {
      return { ok: true, alreadyCompleted: true, credited: 0, paymentReference: payRef };
    }

    const payer = await tx.queryOne<{ balance: number; referred_by: number | null }>(
      `SELECT balance, referred_by FROM users WHERE id = ?${lockSuffix}`,
      [p.user_id]
    );
    if (!payer) {
      throw new Error('Payer account not found.');
    }

    const credited = Number(p.total_credited);
    const payerBefore = Number(payer.balance);
    const payerAfter = Number((payerBefore + credited).toFixed(4));
    await tx.execute('UPDATE users SET balance = ? WHERE id = ?', [
      payerAfter,
      p.user_id,
    ]);
    await recordWalletTransaction(tx, {
      userId: p.user_id,
      type: 'deposit',
      amount: credited,
      balanceBefore: payerBefore,
      balanceAfter: payerAfter,
      referenceType: 'payment',
      referenceId: paymentId,
      note:
        options.note ||
        `Deposit #${paymentId} (${origAmount} ${origCurrency} @ ${exRate} -> $${credited} ${settleCur})`,
      originalAmount: origAmount,
      originalCurrency: origCurrency,
      exchangeRate: exRate,
      settlementCurrency: settleCur,
    });

    if (settings.referral_enabled !== '0' && payer.referred_by) {
      const pct = Number(settings.referral_commission_pct || 5);
      const comm = Number(((Number(p.amount) * pct) / 100).toFixed(4));
      if (comm > 0) {
        const refUser = await tx.queryOne<{ balance: number }>(
          `SELECT balance FROM users WHERE id = ?${lockSuffix}`,
          [payer.referred_by]
        );
        if (refUser) {
          const refBefore = Number(refUser.balance);
          const refAfter = Number((refBefore + comm).toFixed(4));
          await tx.execute('UPDATE users SET balance = ? WHERE id = ?', [
            refAfter,
            payer.referred_by,
          ]);
          await tx.execute(
            "INSERT INTO referral_commissions (referrer_id, referred_user_id, payment_id, amount, status) VALUES (?, ?, ?, ?, 'credited')",
            [payer.referred_by, p.user_id, paymentId, comm]
          );
          await recordWalletTransaction(tx, {
            userId: payer.referred_by,
            type: 'referral_commission',
            amount: comm,
            balanceBefore: refBefore,
            balanceAfter: refAfter,
            referenceType: 'payment',
            referenceId: paymentId,
            note: `Referral commission from payment #${paymentId}`,
            originalAmount: comm,
            originalCurrency: settleCur,
            exchangeRate: 1,
            settlementCurrency: settleCur,
          });
        }
      }
    }

    await logActivity(
      tx,
      options.actorUserId,
      options.actionName || 'payment_approved',
      options.note ||
        `Credited payment #${paymentId} (${payRef}: ${origAmount} ${origCurrency} @ ${exRate} = $${credited} ${settleCur} to user #${p.user_id})`,
      options.ipAddress
    );

    return { ok: true, alreadyCompleted: false, credited, paymentReference: payRef };
  });
}

export async function reverseCompletedPayment(
  db: DbClient,
  paymentId: number,
  options: {
    actorUserId: number;
    ipAddress: string;
    reason?: string;
  }
): Promise<{ ok: boolean; debited: number; paymentReference: string }> {
  return db.transaction(async (tx) => {
    const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const p = await tx.queryOne<{
      id: number;
      user_id: number;
      amount: number;
      total_credited: number;
      status: string;
      payment_reference: string;
      original_amount: number | null;
      original_currency: string | null;
      exchange_rate: number | null;
      settlement_currency: string | null;
    }>(
      `SELECT id, user_id, amount, total_credited, status, payment_reference,
              original_amount, original_currency, exchange_rate, settlement_currency
       FROM payments WHERE id = ?${lockSuffix}`,
      [paymentId]
    );
    if (!p) throw new Error('Payment not found.');
    if (p.status !== 'completed') {
      throw new Error('Only completed deposits can be reversed or refunded.');
    }

    const payer = await tx.queryOne<{ balance: number }>(
      `SELECT balance FROM users WHERE id = ?${lockSuffix}`,
      [p.user_id]
    );
    if (!payer) throw new Error('Payer account not found.');

    const debitUsd = Number(p.total_credited);
    const before = Number(payer.balance);
    if (before < debitUsd) {
      throw new Error(
        `Customer balance ($${before.toFixed(2)}) is lower than deposit credit ($${debitUsd.toFixed(2)}).`
      );
    }

    const origCurrency = String(p.original_currency || 'USD').toUpperCase();
    const origAmount = Number(p.original_amount ?? p.amount);
    const exRate = Number(p.exchange_rate || 1);
    const settleCur = String(p.settlement_currency || 'USD').toUpperCase();
    const payRef = p.payment_reference || `PAY-${p.id}`;
    const cleanReason = (options.reason || 'Payment reversed / refunded by administrator').trim().slice(0, 380);

    const upd = await tx.execute(
      `UPDATE payments
       SET status = 'rejected',
           failure_reason = ?,
           updated_at = ?
       WHERE id = ? AND status = 'completed'`,
      [`Reversed: ${cleanReason}`, nowSqlStr(), paymentId]
    );
    if (upd.changes === 0) {
      throw new Error('Deposit was already reversed.');
    }

    const after = Number((before - debitUsd).toFixed(4));
    await tx.execute('UPDATE users SET balance = ? WHERE id = ?', [after, p.user_id]);
    await recordWalletTransaction(tx, {
      userId: p.user_id,
      type: 'admin_debit',
      amount: -debitUsd,
      balanceBefore: before,
      balanceAfter: after,
      referenceType: 'payment_reversal',
      referenceId: paymentId,
      note: `Payment reversal #${paymentId} (${origAmount} ${origCurrency} @ ${exRate}): ${cleanReason}`,
      originalAmount: -origAmount,
      originalCurrency: origCurrency,
      exchangeRate: exRate,
      settlementCurrency: settleCur,
    });
    await logActivity(
      tx,
      options.actorUserId,
      'payment_reversed',
      `Reversed payment #${paymentId} (${payRef}: -${origAmount} ${origCurrency} @ ${exRate} = -$${debitUsd} ${settleCur})`,
      options.ipAddress
    );

    return { ok: true, debited: debitUsd, paymentReference: payRef };
  });
}

function constantTimeHexEqual(expectedHex: string, actualHex: string): boolean {
  const a = Buffer.from(expectedHex.trim().toLowerCase(), 'utf8');
  const b = Buffer.from(actualHex.trim().toLowerCase(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyHmacSha256Signature(
  rawBody: Buffer | string,
  secret: string,
  providedHex: string | undefined
): boolean {
  if (!secret || !providedHex) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return constantTimeHexEqual(expected, providedHex);
}

export function verifyStripeWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  webhookSecret: string,
  toleranceSeconds = 300
): boolean {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(',').map((s) => s.trim());
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of parts) {
    const [k, v] = part.split('=');
    if (k === 't' && v) timestamp = v;
    if (k === 'v1' && v) signatures.push(v);
  }
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || signatures.length === 0) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > toleranceSeconds) return false;

  const payload = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
  const signedPayload = `${timestamp}.${payload}`;
  const expected = crypto.createHmac('sha256', webhookSecret).update(signedPayload).digest('hex');
  return signatures.some((sig) => constantTimeHexEqual(expected, sig));
}

export function computeRazorpaySignature(
  orderId: string,
  paymentId: string,
  keySecret: string
): string {
  return crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
}

export function verifyRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string
): boolean {
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = computeRazorpaySignature(orderId, paymentId, keySecret);
  return constantTimeHexEqual(expected, signature);
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 20000
): Promise<{ status: number; data: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      const json = JSON.parse(text);
      if (json && typeof json === 'object') {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      parsed = { raw: text.slice(0, 300) };
    }
    return { status: res.status, data: parsed };
  } finally {
    clearTimeout(timer);
  }
}

async function getPayPalAccessToken(cfg: GatewayConfig): Promise<{ baseUrl: string; token: string }> {
  const baseUrl =
    cfg.mode === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
  const auth = Buffer.from(`${cfg.client_id}:${cfg.client_secret}`).toString('base64');
  const { status, data } = await fetchJsonWithTimeout(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (status < 200 || status >= 300 || typeof data.access_token !== 'string') {
    throw new Error(
      String(data.error_description || data.error || 'PayPal authentication failed.')
    );
  }
  return { baseUrl, token: data.access_token };
}

export interface CheckoutSessionResult {
  action: 'redirect' | 'razorpay_modal';
  paymentId: number;
  paymentReference: string;
  totalCredited: number;
  originalAmount: number;
  originalCurrency: string;
  exchangeRate: number;
  settlementCurrency: string;
  checkoutUrl?: string;
  sessionId: string;
  keyId?: string;
  orderId?: string;
  amountSubunits?: number;
  currency?: string;
  methodName?: string;
}

const PAYPAL_SUPPORTED_CURRENCIES = new Set([
  'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'CHF', 'SGD', 'HKD', 'JPY', 'BRL', 'MYR', 'NZD', 'SEK', 'NOK', 'DKK', 'PLN',
]);

export async function createGatewayCheckout(
  db: DbClient,
  params: {
    userId: number;
    userEmail: string;
    method: PaymentMethodRow;
    amountUsd: number;
    originalAmount?: number;
    originalCurrency?: string;
    exchangeRate?: number;
    returnBaseUrl: string;
    ipAddress: string;
  }
): Promise<CheckoutSessionResult> {
  const { userId, userEmail, method, amountUsd, returnBaseUrl, ipAddress } = params;
  const cfg = parseGatewayConfig(method.config_enc);
  if (!isGatewayConfigured(method.type, cfg)) {
    throw new Error(`${method.name} is not configured yet. Please add API credentials in Admin -> Payments.`);
  }

  const origCurrency = String(params.originalCurrency || 'USD').toUpperCase();
  const exRate = params.exchangeRate && params.exchangeRate > 0 ? Number(params.exchangeRate) : 1;
  const origAmount = Number((params.originalAmount ?? amountUsd).toFixed(2));
  const amount = Number(amountUsd.toFixed(4));
  const fee = Number(((amount * Number(method.fee_pct)) / 100).toFixed(4));
  const bonus = Number(((amount * Number(method.bonus_pct)) / 100).toFixed(4));
  const totalCredited = Number(Math.max(0, amount + bonus - fee).toFixed(2));
  const paymentReference = generatePaymentReference();

  const ins = await db.execute(
    `INSERT INTO payments (
      user_id, method_id, amount, bonus_amount, fee_amount, total_credited,
      original_amount, original_currency, exchange_rate, converted_amount, settlement_currency,
      transaction_ref, proof_note, payment_reference, status, ip_address, gateway_type
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', '', ?, ?, 'pending', ?, ?)`,
    [
      userId,
      method.id,
      Number(amount.toFixed(2)),
      Number(bonus.toFixed(2)),
      Number(fee.toFixed(2)),
      totalCredited,
      origAmount,
      origCurrency,
      exRate,
      Number(amount.toFixed(2)),
      `Online checkout initiated via ${method.name} (${origAmount} ${origCurrency} @ ${exRate})`,
      paymentReference,
      ipAddress,
      method.type,
    ]
  );
  const paymentId = ins.lastInsertRowid;

  const base = returnBaseUrl.replace(/\/+$/, '');
  const successUrl = `${base}/add-funds?gateway=${encodeURIComponent(method.type)}&payment_id=${paymentId}&status=success`;
  const cancelUrl = `${base}/add-funds?gateway=${encodeURIComponent(method.type)}&payment_id=${paymentId}&status=cancelled`;

  try {
    if (method.type === 'stripe') {
      const form = new URLSearchParams();
      form.set('mode', 'payment');
      form.set('success_url', `${successUrl}&session_id={CHECKOUT_SESSION_ID}`);
      form.set('cancel_url', cancelUrl);
      form.set('client_reference_id', String(paymentId));
      form.set('customer_email', userEmail);
      form.set('line_items[0][quantity]', '1');
      form.set('line_items[0][price_data][currency]', origCurrency.toLowerCase());
      form.set('line_items[0][price_data][unit_amount]', String(toMinorUnits(origAmount, origCurrency)));
      form.set(
        'line_items[0][price_data][product_data][name]',
        `StarproSMM Wallet Deposit (${origAmount.toFixed(2)} ${origCurrency})`
      );
      form.set('metadata[payment_id]', String(paymentId));
      form.set('metadata[user_id]', String(userId));
      form.set('metadata[method_id]', String(method.id));
      form.set('metadata[original_currency]', origCurrency);
      form.set('metadata[original_amount]', String(origAmount));

      const { status, data } = await fetchJsonWithTimeout('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.secret_key}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      if (status < 200 || status >= 300 || typeof data.id !== 'string' || typeof data.url !== 'string') {
        const errObj = data.error as { message?: string } | undefined;
        throw new Error(errObj?.message || 'Unable to create Stripe Checkout session.');
      }

      await db.execute(
        'UPDATE payments SET gateway_session_id = ?, transaction_ref = ?, updated_at = ? WHERE id = ?',
        [data.id, data.id, nowSqlStr(), paymentId]
      );
      await logActivity(
        db,
        userId,
        'checkout_initiated',
        `Stripe checkout #${paymentId} for ${origAmount} ${origCurrency} ($${amount.toFixed(2)} USD)`,
        ipAddress
      );
      return {
        action: 'redirect',
        paymentId,
        paymentReference,
        totalCredited,
        originalAmount: origAmount,
        originalCurrency: origCurrency,
        exchangeRate: exRate,
        settlementCurrency: 'USD',
        checkoutUrl: data.url,
        sessionId: data.id,
      };
    }

    if (method.type === 'razorpay') {
      const targetCurrency = origCurrency === 'INR' || cfg.currency === 'INR' ? 'INR' : 'USD';
      let chargeAmount = amount;
      if (targetCurrency === 'INR') {
        if (origCurrency === 'INR') {
          chargeAmount = origAmount;
        } else {
          const inrRow = await db.queryOne<{ rate_to_usd: number }>(
            "SELECT rate_to_usd FROM currencies WHERE code = 'INR' AND is_active = 1"
          );
          const rate = Number(inrRow?.rate_to_usd || 84.5);
          chargeAmount = Number((amount * rate).toFixed(2));
        }
      }
      const amountSubunits = Math.max(100, toMinorUnits(chargeAmount, targetCurrency));
      const auth = Buffer.from(`${cfg.key_id}:${cfg.key_secret}`).toString('base64');

      const { status, data } = await fetchJsonWithTimeout('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountSubunits,
          currency: targetCurrency,
          receipt: `sp_${paymentId}`,
          notes: {
            payment_id: String(paymentId),
            user_id: String(userId),
            usd_amount: amount.toFixed(2),
            original_currency: origCurrency,
            original_amount: String(origAmount),
            exchange_rate: String(exRate),
          },
        }),
      });
      if (status < 200 || status >= 300 || typeof data.id !== 'string') {
        const errObj = data.error as { description?: string } | undefined;
        throw new Error(errObj?.description || 'Unable to create Razorpay order.');
      }

      await db.execute(
        'UPDATE payments SET gateway_session_id = ?, transaction_ref = ?, updated_at = ? WHERE id = ?',
        [data.id, data.id, nowSqlStr(), paymentId]
      );
      await logActivity(
        db,
        userId,
        'checkout_initiated',
        `Razorpay order #${paymentId} for ${chargeAmount} ${targetCurrency} (locked $${amount.toFixed(2)} USD)`,
        ipAddress
      );
      return {
        action: 'razorpay_modal',
        paymentId,
        paymentReference,
        totalCredited,
        originalAmount: origAmount,
        originalCurrency: origCurrency,
        exchangeRate: exRate,
        settlementCurrency: 'USD',
        sessionId: data.id,
        orderId: data.id,
        keyId: cfg.key_id,
        amountSubunits,
        currency: targetCurrency,
        methodName: method.name,
      };
    }

    if (method.type === 'paypal') {
      const ppCurrency = PAYPAL_SUPPORTED_CURRENCIES.has(origCurrency) ? origCurrency : 'USD';
      const ppValue = ppCurrency === origCurrency ? origAmount.toFixed(2) : amount.toFixed(2);
      const { baseUrl, token } = await getPayPalAccessToken(cfg);
      const { status, data } = await fetchJsonWithTimeout(`${baseUrl}/v2/checkout/orders`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          intent: 'CAPTURE',
          purchase_units: [
            {
              reference_id: String(paymentId),
              custom_id: String(paymentId),
              description: `StarproSMM Wallet Deposit (${ppValue} ${ppCurrency})`,
              amount: {
                currency_code: ppCurrency,
                value: ppValue,
              },
            },
          ],
          application_context: {
            brand_name: 'StarproSMM',
            landing_page: 'NO_PREFERENCE',
            user_action: 'PAY_NOW',
            return_url: successUrl,
            cancel_url: cancelUrl,
          },
        }),
      });

      const links = Array.isArray(data.links)
        ? (data.links as Array<{ rel?: string; href?: string }>)
        : [];
      const approveHref = links.find((l) => l.rel === 'approve')?.href;
      if (status < 200 || status >= 300 || typeof data.id !== 'string' || !approveHref) {
        throw new Error(String(data.message || 'Unable to create PayPal checkout order.'));
      }

      await db.execute(
        'UPDATE payments SET gateway_session_id = ?, transaction_ref = ?, updated_at = ? WHERE id = ?',
        [data.id, data.id, nowSqlStr(), paymentId]
      );
      await logActivity(
        db,
        userId,
        'checkout_initiated',
        `PayPal order #${paymentId} for ${ppValue} ${ppCurrency}`,
        ipAddress
      );
      return {
        action: 'redirect',
        paymentId,
        paymentReference,
        totalCredited,
        originalAmount: origAmount,
        originalCurrency: origCurrency,
        exchangeRate: exRate,
        settlementCurrency: 'USD',
        checkoutUrl: approveHref,
        sessionId: data.id,
      };
    }

    if (method.type === 'coinbase') {
      const { status, data } = await fetchJsonWithTimeout('https://api.commerce.coinbase.com/charges', {
        method: 'POST',
        headers: {
          'X-CC-Api-Key': cfg.api_key || '',
          'X-CC-Version': '2018-03-22',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'StarproSMM Wallet Deposit',
          description: `Wallet deposit #${paymentId} (${origAmount.toFixed(2)} ${origCurrency})`,
          pricing_type: 'fixed_price',
          local_price: {
            amount: origAmount.toFixed(2),
            currency: origCurrency,
          },
          metadata: {
            payment_id: String(paymentId),
            user_id: String(userId),
            method_id: String(method.id),
            original_currency: origCurrency,
            original_amount: String(origAmount),
          },
          redirect_url: successUrl,
          cancel_url: cancelUrl,
        }),
      });

      const charge = (data.data || data) as Record<string, unknown>;
      const sessionId = String(charge.code || charge.id || '').trim();
      const hostedUrl = typeof charge.hosted_url === 'string' ? charge.hosted_url : '';
      if (status < 200 || status >= 300 || !sessionId || !hostedUrl) {
        const errObj = data.error as { message?: string } | undefined;
        throw new Error(errObj?.message || 'Unable to create Coinbase Commerce charge.');
      }

      await db.execute(
        'UPDATE payments SET gateway_session_id = ?, transaction_ref = ?, updated_at = ? WHERE id = ?',
        [sessionId, sessionId, nowSqlStr(), paymentId]
      );
      await logActivity(
        db,
        userId,
        'checkout_initiated',
        `Coinbase charge #${paymentId} for ${origAmount} ${origCurrency}`,
        ipAddress
      );
      return {
        action: 'redirect',
        paymentId,
        paymentReference,
        totalCredited,
        originalAmount: origAmount,
        originalCurrency: origCurrency,
        exchangeRate: exRate,
        settlementCurrency: 'USD',
        checkoutUrl: hostedUrl,
        sessionId,
      };
    }

    throw new Error('Selected payment method uses manual verification rather than instant checkout.');
  } catch (err) {
    const reason = err instanceof Error ? err.message.slice(0, 400) : 'Gateway initialization failed';
    await db.execute(
      "UPDATE payments SET status = 'failed', failure_reason = ?, proof_note = ?, updated_at = ? WHERE id = ?",
      [reason, reason, nowSqlStr(), paymentId]
    );
    throw err;
  }
}

export async function verifyGatewayReturn(
  db: DbClient,
  params: {
    userId: number;
    paymentId: number;
    ipAddress: string;
    sessionId?: string;
    paypalOrderId?: string;
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    razorpaySignature?: string;
  }
): Promise<{ status: 'completed' | 'pending'; credited: number; alreadyCompleted: boolean; message: string }> {
  const payment = await db.queryOne<{
    id: number;
    user_id: number;
    method_id: number | null;
    amount: number;
    total_credited: number;
    original_amount: number | null;
    original_currency: string | null;
    status: string;
    gateway_type: string;
    gateway_session_id: string;
  }>('SELECT * FROM payments WHERE id = ? AND user_id = ?', [params.paymentId, params.userId]);

  if (!payment) {
    throw new Error('Payment record not found.');
  }
  if (payment.status === 'completed') {
    return {
      status: 'completed',
      credited: 0,
      alreadyCompleted: true,
      message: 'Payment already confirmed and credited to your wallet.',
    };
  }
  if (payment.status !== 'pending') {
    throw new Error(
      payment.status === 'failed'
        ? 'This payment failed. Please initiate a new deposit.'
        : 'This payment request was cancelled or rejected.'
    );
  }
  if (!payment.method_id) {
    throw new Error('Payment method configuration missing.');
  }

  const method = await db.queryOne<PaymentMethodRow>('SELECT * FROM payment_methods WHERE id = ?', [
    payment.method_id,
  ]);
  if (!method) {
    throw new Error('Payment method not found.');
  }
  const cfg = parseGatewayConfig(method.config_enc);

  if (method.type === 'stripe') {
    const sid = params.sessionId || payment.gateway_session_id;
    if (!sid || sid !== payment.gateway_session_id) {
      throw new Error('Invalid Stripe Checkout session reference.');
    }
    if (!cfg.secret_key) throw new Error('Stripe secret key is missing.');
    const { status, data } = await fetchJsonWithTimeout(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sid)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${cfg.secret_key}` },
      }
    );
    if (status < 200 || status >= 300) {
      throw new Error('Unable to verify Stripe payment session.');
    }
    if (data.payment_status !== 'paid') {
      return {
        status: 'pending',
        credited: 0,
        alreadyCompleted: false,
        message: 'Stripe payment is still processing.',
      };
    }
    const expectedMinor = toMinorUnits(
      Number(payment.original_amount ?? payment.amount),
      payment.original_currency || 'USD'
    );
    if (Number(data.amount_total) !== expectedMinor) {
      throw new Error('Stripe payment amount mismatch.');
    }
    const creditRes = await creditPendingPayment(db, payment.id, {
      actorUserId: params.userId,
      ipAddress: params.ipAddress,
      actionName: 'stripe_payment_completed',
      transactionRef: String(data.payment_intent || sid),
      gatewayPayload: JSON.stringify({ id: data.id, payment_status: data.payment_status }),
      note: `Stripe payment #${payment.id} verified ($${payment.total_credited})`,
    });
    return {
      status: 'completed',
      credited: creditRes.credited,
      alreadyCompleted: creditRes.alreadyCompleted,
      message: `Payment confirmed! Wallet credited with $${Number(payment.total_credited).toFixed(2)}.`,
    };
  }

  if (method.type === 'razorpay') {
    if (!cfg.key_secret) throw new Error('Razorpay key secret is missing.');
    const orderId = params.razorpayOrderId || payment.gateway_session_id;
    const payId = params.razorpayPaymentId || '';
    const sig = params.razorpaySignature || '';
    if (!orderId || orderId !== payment.gateway_session_id) {
      throw new Error('Razorpay order mismatch.');
    }
    if (!verifyRazorpayPaymentSignature(orderId, payId, sig, cfg.key_secret)) {
      throw new Error('Invalid Razorpay payment signature.');
    }
    const creditRes = await creditPendingPayment(db, payment.id, {
      actorUserId: params.userId,
      ipAddress: params.ipAddress,
      actionName: 'razorpay_payment_completed',
      transactionRef: payId,
      gatewayPayload: JSON.stringify({ orderId, payId }),
      note: `Razorpay payment #${payment.id} verified ($${payment.total_credited})`,
    });
    return {
      status: 'completed',
      credited: creditRes.credited,
      alreadyCompleted: creditRes.alreadyCompleted,
      message: `Razorpay payment verified! Wallet credited with $${Number(payment.total_credited).toFixed(2)}.`,
    };
  }

  if (method.type === 'paypal') {
    const orderId = params.paypalOrderId || payment.gateway_session_id;
    if (!orderId || orderId !== payment.gateway_session_id) {
      throw new Error('PayPal order reference mismatch.');
    }
    const { baseUrl, token } = await getPayPalAccessToken(cfg);
    let orderRes = await fetchJsonWithTimeout(
      `${baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      }
    );
    if (orderRes.status === 422 || orderRes.data.status !== 'COMPLETED') {
      orderRes = await fetchJsonWithTimeout(
        `${baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}`,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
    }
    if (orderRes.data.status !== 'COMPLETED') {
      return {
        status: 'pending',
        credited: 0,
        alreadyCompleted: false,
        message: 'PayPal payment has not completed yet.',
      };
    }
    const creditRes = await creditPendingPayment(db, payment.id, {
      actorUserId: params.userId,
      ipAddress: params.ipAddress,
      actionName: 'paypal_payment_completed',
      transactionRef: orderId,
      gatewayPayload: JSON.stringify({ id: orderRes.data.id, status: orderRes.data.status }),
      note: `PayPal payment #${payment.id} captured ($${payment.total_credited})`,
    });
    return {
      status: 'completed',
      credited: creditRes.credited,
      alreadyCompleted: creditRes.alreadyCompleted,
      message: `PayPal payment confirmed! Wallet credited with $${Number(payment.total_credited).toFixed(2)}.`,
    };
  }

  if (method.type === 'coinbase') {
    if (!cfg.api_key) throw new Error('Coinbase Commerce API key is missing.');
    const chargeId = payment.gateway_session_id;
    const { status, data } = await fetchJsonWithTimeout(
      `https://api.commerce.coinbase.com/charges/${encodeURIComponent(chargeId)}`,
      {
        method: 'GET',
        headers: {
          'X-CC-Api-Key': cfg.api_key,
          'X-CC-Version': '2018-03-22',
        },
      }
    );
    if (status < 200 || status >= 300) {
      throw new Error('Unable to inspect Coinbase charge status.');
    }
    const charge = (data.data || data) as Record<string, unknown>;
    const timeline = Array.isArray(charge.timeline)
      ? (charge.timeline as Array<{ status?: string }>)
      : [];
    const confirmed = timeline.some((t) => {
      const s = String(t.status || '').toUpperCase();
      return s === 'COMPLETED' || s === 'CONFIRMED' || s === 'RESOLVED';
    });
    if (!confirmed) {
      return {
        status: 'pending',
        credited: 0,
        alreadyCompleted: false,
        message: 'Awaiting blockchain confirmation from Coinbase Commerce.',
      };
    }
    const creditRes = await creditPendingPayment(db, payment.id, {
      actorUserId: params.userId,
      ipAddress: params.ipAddress,
      actionName: 'coinbase_payment_completed',
      transactionRef: chargeId,
      gatewayPayload: JSON.stringify({ code: charge.code, timeline }),
      note: `Coinbase Commerce payment #${payment.id} confirmed ($${payment.total_credited})`,
    });
    return {
      status: 'completed',
      credited: creditRes.credited,
      alreadyCompleted: creditRes.alreadyCompleted,
      message: `Crypto payment confirmed! Wallet credited with $${Number(payment.total_credited).toFixed(2)}.`,
    };
  }

  throw new Error('Selected payment method requires manual admin review.');
}
