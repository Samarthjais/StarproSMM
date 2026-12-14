import type { DbClient } from '../db/adapter.js';
import { nowSqlStr } from '../db/adapter.js';
import { callSmmProvider } from './providerClient.js';
import { decryptSecret } from '../utils/crypto.js';
import { logActivity } from './audit.js';

export interface PlaceOrderInput {
  userId: number;
  serviceId: number;
  link: string;
  quantity?: number;
  comments?: string;
  runs?: number;
  interval?: number;
  isDripfeed?: boolean;
  subUsername?: string;
  subPosts?: number;
  subMin?: number;
  subMax?: number;
  subDelay?: number;
  subExpiry?: string;
  ipAddress: string;
}

interface ServiceRow {
  id: number;
  category_id: number;
  provider_id: number | null;
  provider_service_id: string | null;
  name: string;
  package_type: 'default' | 'package' | 'custom_comments' | 'subscriptions';
  rate_per_1000: number;
  provider_rate: number;
  min_qty: number;
  max_qty: number;
  dripfeed_enabled: number;
  is_active: number;
}

export class OrderValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export async function getEffectiveServiceRate(
  db: DbClient,
  userId: number,
  serviceId: number,
  baseRate: number
): Promise<number> {
  const custom = await db.queryOne<{ custom_rate: number }>(
    'SELECT custom_rate FROM user_custom_rates WHERE user_id = ? AND service_id = ?',
    [userId, serviceId]
  );
  return custom ? Number(custom.custom_rate) : Number(baseRate);
}

export async function placeOrder(
  db: DbClient,
  input: PlaceOrderInput
): Promise<{ orderId: number; charge: number; status: string }> {
  const service = await db.queryOne<ServiceRow>(
    `SELECT s.* FROM services s
     JOIN categories c ON c.id = s.category_id
     WHERE s.id = ? AND s.is_active = 1 AND c.is_active = 1`,
    [input.serviceId]
  );

  if (!service) {
    throw new OrderValidationError('Selected service is unavailable.', 404);
  }

  const link = input.link.trim();
  if (!link || link.length > 500) {
    throw new OrderValidationError('A valid target link or username is required.');
  }

  const rate = await getEffectiveServiceRate(db, input.userId, service.id, service.rate_per_1000);
  let effectiveQty = Number(input.quantity || 0);
  let charge = 0;
  let cost = 0;
  let commentsText = '';
  let isDrip = 0;
  let dripRuns = 0;
  let dripInterval = 0;
  let isSub = 0;
  let subPosts = 0;
  let subMin = 0;
  let subMax = 0;
  let subDelay = 0;
  let subUsername = '';
  let subExpiry: string | null = null;

  if (service.package_type === 'package') {
    effectiveQty = 1;
    charge = Number(rate.toFixed(4));
    cost = Number(Number(service.provider_rate).toFixed(4));
  } else if (service.package_type === 'custom_comments') {
    const lines = (input.comments || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      throw new OrderValidationError('Please enter at least one comment (one per line).');
    }
    effectiveQty = lines.length;
    commentsText = lines.join('\n');
    if (effectiveQty < service.min_qty || effectiveQty > service.max_qty) {
      throw new OrderValidationError(
        `Comment count must be between ${service.min_qty} and ${service.max_qty}.`
      );
    }
    charge = Number(((effectiveQty / 1000) * rate).toFixed(4));
    cost = Number(((effectiveQty / 1000) * Number(service.provider_rate)).toFixed(4));
  } else if (service.package_type === 'subscriptions') {
    subUsername = (input.subUsername || link).trim();
    subPosts = Math.max(1, Math.floor(Number(input.subPosts || 1)));
    subMin = Math.floor(Number(input.subMin || service.min_qty));
    subMax = Math.floor(Number(input.subMax || subMin));
    subDelay = Math.max(0, Math.floor(Number(input.subDelay || 0)));
    subExpiry = input.subExpiry ? input.subExpiry.trim() : null;
    if (!subUsername) {
      throw new OrderValidationError('Subscription username is required.');
    }
    if (subMin < service.min_qty || subMax > service.max_qty || subMin > subMax) {
      throw new OrderValidationError(
        `Subscription min/max must stay within ${service.min_qty} - ${service.max_qty}.`
      );
    }
    isSub = 1;
    effectiveQty = subPosts * subMax;
    charge = Number(((effectiveQty / 1000) * rate).toFixed(4));
    cost = Number(((effectiveQty / 1000) * Number(service.provider_rate)).toFixed(4));
  } else {
    if (!Number.isInteger(effectiveQty) || effectiveQty < service.min_qty || effectiveQty > service.max_qty) {
      throw new OrderValidationError(
        `Quantity must be an integer between ${service.min_qty} and ${service.max_qty}.`
      );
    }
    if (input.isDripfeed) {
      if (!service.dripfeed_enabled) {
        throw new OrderValidationError('Drip-feed is not enabled for this service.');
      }
      dripRuns = Math.floor(Number(input.runs || 0));
      dripInterval = Math.floor(Number(input.interval || 0));
      if (dripRuns < 2 || dripInterval < 1) {
        throw new OrderValidationError('Drip-feed requires at least 2 runs and interval >= 1 minute.');
      }
      const totalQty = effectiveQty * dripRuns;
      if (totalQty > service.max_qty * 10) {
        throw new OrderValidationError('Total drip-feed quantity exceeds safety limit.');
      }
      isDrip = 1;
      effectiveQty = totalQty;
    }
    charge = Number(((effectiveQty / 1000) * rate).toFixed(4));
    cost = Number(((effectiveQty / 1000) * Number(service.provider_rate)).toFixed(4));
  }

  const profit = Number((charge - cost).toFixed(4));

  const orderId = await db.transaction(async (tx) => {
    const userRow = await tx.queryOne<{
      id: number;
      balance: number;
      debit_limit: number;
      status: string;
    }>('SELECT id, balance, debit_limit, status FROM users WHERE id = ?', [input.userId]);

    if (!userRow || userRow.status !== 'active') {
      throw new OrderValidationError('User account is not active.', 403);
    }

    if (Number(userRow.balance) + Number(userRow.debit_limit) < charge) {
      throw new OrderValidationError('Insufficient balance for this order.', 402);
    }

    const nextBalance = Number((Number(userRow.balance) - charge).toFixed(4));
    const currentUserSpent = await tx.queryOne<{ spent: number }>(
      'SELECT spent FROM users WHERE id = ?',
      [input.userId]
    );
    const nextSpent = Number((Number(currentUserSpent?.spent || 0) + charge).toFixed(4));

    await tx.execute('UPDATE users SET balance = ?, spent = ? WHERE id = ?', [
      nextBalance,
      nextSpent,
      input.userId,
    ]);

    const ins = await tx.execute(
      `INSERT INTO orders (
        user_id, service_id, provider_id, link, quantity, charge, cost, profit,
        remains, status, package_type, comments,
        is_dripfeed, dripfeed_runs, dripfeed_interval, dripfeed_status,
        is_subscription, sub_username, sub_posts, sub_min, sub_max, sub_delay, sub_expiry, sub_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.userId,
        service.id,
        service.provider_id,
        link,
        effectiveQty,
        charge,
        cost,
        profit,
        effectiveQty,
        service.package_type,
        commentsText,
        isDrip,
        dripRuns,
        dripInterval,
        isDrip ? 'active' : 'none',
        isSub,
        subUsername,
        subPosts,
        subMin,
        subMax,
        subDelay,
        subExpiry,
        isSub ? 'active' : 'none',
      ]
    );

    const id = ins.lastInsertRowid;
    await logActivity(
      tx,
      input.userId,
      'order_placed',
      `Order #${id} for service #${service.id} (qty ${effectiveQty}, charge $${charge})`,
      input.ipAddress
    );
    return id;
  });

  let finalStatus = 'pending';
  if (service.provider_id && service.provider_service_id) {
    const provider = await db.queryOne<{
      id: number;
      api_url: string;
      api_key_enc: string;
      status: string;
    }>("SELECT id, api_url, api_key_enc, status FROM providers WHERE id = ? AND status = 'active'", [
      service.provider_id,
    ]);

    if (provider) {
      const apiKey = decryptSecret(provider.api_key_enc);
      if (apiKey) {
        try {
          const resp = await callSmmProvider(provider.api_url, apiKey, {
            action: 'add',
            service: service.provider_service_id,
            link,
            quantity: isDrip ? Math.floor(effectiveQty / Math.max(1, dripRuns)) : effectiveQty,
            runs: isDrip ? dripRuns : undefined,
            interval: isDrip ? dripInterval : undefined,
            comments: commentsText || undefined,
          });
          if (resp.order) {
            finalStatus = 'processing';
            await db.execute(
              "UPDATE orders SET provider_order_id = ?, status = 'processing', updated_at = ? WHERE id = ?",
              [String(resp.order), nowSqlStr(), orderId]
            );
          } else if (resp.error) {
            await db.execute('UPDATE orders SET error_message = ?, updated_at = ? WHERE id = ?', [
              String(resp.error),
              nowSqlStr(),
              orderId,
            ]);
          }
        } catch (err) {
          await db.execute('UPDATE orders SET error_message = ?, updated_at = ? WHERE id = ?', [
            err instanceof Error ? err.message : 'Provider request failed',
            nowSqlStr(),
            orderId,
          ]);
        }
      }
    }
  }

  return { orderId, charge, status: finalStatus };
}
