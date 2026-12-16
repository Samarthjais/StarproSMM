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
    const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const userRow = await tx.queryOne<{
      id: number;
      balance: number;
      spent: number;
      debit_limit: number;
      status: string;
    }>(`SELECT id, balance, spent, debit_limit, status FROM users WHERE id = ?${lockSuffix}`, [
      input.userId,
    ]);

    if (!userRow || userRow.status !== 'active') {
      throw new OrderValidationError('User account is not active.', 403);
    }

    if (Number(userRow.balance) + Number(userRow.debit_limit) < charge) {
      throw new OrderValidationError('Insufficient balance for this order.', 402);
    }

    const nextBalance = Number((Number(userRow.balance) - charge).toFixed(4));
    const nextSpent = Number((Number(userRow.spent || 0) + charge).toFixed(4));

    const debitRes = await tx.execute(
      "UPDATE users SET balance = ?, spent = ? WHERE id = ? AND status = 'active' AND (balance + debit_limit) >= ?",
      [nextBalance, nextSpent, input.userId, charge]
    );
    if (debitRes.changes !== 1) {
      throw new OrderValidationError('Insufficient balance for this order.', 402);
    }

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
    const dispatch = await dispatchOrderToProvider(db, orderId);
    if (dispatch.ok) {
      finalStatus = 'processing';
    }
  }

  return { orderId, charge, status: finalStatus };
}

export async function dispatchOrderToProvider(
  db: DbClient,
  orderId: number
): Promise<{ ok: boolean; providerOrderId?: string; error?: string }> {
  const order = await db.queryOne<{
    id: number;
    service_id: number;
    provider_id: number | null;
    provider_order_id: string | null;
    link: string;
    quantity: number;
    package_type: string;
    comments: string;
    is_dripfeed: number;
    dripfeed_runs: number;
    dripfeed_interval: number;
    is_subscription: number;
    sub_username: string;
    sub_posts: number;
    sub_min: number;
    sub_max: number;
    sub_delay: number;
    sub_expiry: string | null;
  }>('SELECT * FROM orders WHERE id = ?', [orderId]);

  if (!order) {
    return { ok: false, error: 'Order not found.' };
  }
  if (order.provider_order_id) {
    return { ok: true, providerOrderId: order.provider_order_id };
  }

  const service = await db.queryOne<{
    provider_id: number | null;
    provider_service_id: string | null;
  }>('SELECT provider_id, provider_service_id FROM services WHERE id = ?', [order.service_id]);

  const targetProviderId = order.provider_id || service?.provider_id || null;
  const remoteServiceId = service?.provider_service_id || null;

  if (!targetProviderId || !remoteServiceId) {
    return { ok: false, error: 'Service is not linked to an external provider service.' };
  }

  const provider = await db.queryOne<{
    id: number;
    api_url: string;
    api_key_enc: string;
    status: string;
  }>("SELECT id, api_url, api_key_enc, status FROM providers WHERE id = ? AND status = 'active'", [
    targetProviderId,
  ]);

  if (!provider) {
    const msg = 'Linked provider is inactive or not found.';
    await db.execute('UPDATE orders SET error_message = ?, updated_at = ? WHERE id = ?', [
      msg,
      nowSqlStr(),
      orderId,
    ]);
    return { ok: false, error: msg };
  }

  const apiKey = decryptSecret(provider.api_key_enc);
  if (!apiKey) {
    const msg = 'Provider API key could not be decrypted. Please re-save the provider API key.';
    await db.execute('UPDATE orders SET error_message = ?, updated_at = ? WHERE id = ?', [
      msg,
      nowSqlStr(),
      orderId,
    ]);
    return { ok: false, error: msg };
  }

  try {
    const params: Record<string, string | number | undefined> = {
      action: 'add',
      service: remoteServiceId,
      link: order.link,
    };

    if (order.is_subscription) {
      params.username = order.sub_username || order.link;
      params.min = order.sub_min;
      params.max = order.sub_max;
      params.posts = order.sub_posts;
      params.delay = order.sub_delay;
      if (order.sub_expiry) params.expiry = order.sub_expiry;
    } else if (order.package_type === 'custom_comments') {
      params.comments = order.comments;
    } else if (order.package_type === 'package') {
      params.quantity = 1;
    } else if (order.is_dripfeed) {
      params.quantity = Math.max(1, Math.floor(order.quantity / Math.max(1, order.dripfeed_runs)));
      params.runs = order.dripfeed_runs;
      params.interval = order.dripfeed_interval;
    } else {
      params.quantity = order.quantity;
    }

    const resp = await callSmmProvider(provider.api_url, apiKey, params);
    if (resp.order !== undefined && resp.order !== null && String(resp.order).trim() !== '') {
      const providerOrderId = String(resp.order).trim();
      await db.execute(
        "UPDATE orders SET provider_id = ?, provider_order_id = ?, status = 'processing', error_message = '', updated_at = ? WHERE id = ?",
        [provider.id, providerOrderId, nowSqlStr(), orderId]
      );
      return { ok: true, providerOrderId };
    }

    const errMsg = resp.error ? String(resp.error) : 'Provider did not return an order ID.';
    await db.execute('UPDATE orders SET error_message = ?, updated_at = ? WHERE id = ?', [
      errMsg,
      nowSqlStr(),
      orderId,
    ]);
    return { ok: false, error: errMsg };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Provider request failed.';
    await db.execute('UPDATE orders SET error_message = ?, updated_at = ? WHERE id = ?', [
      errMsg,
      nowSqlStr(),
      orderId,
    ]);
    return { ok: false, error: errMsg };
  }
}

export async function syncProviderOrders(
  db: DbClient,
  options: { providerId?: number; orderId?: number } = {}
): Promise<{ checked: number; updated: number; refunded: number; errors: string[] }> {
  const { fetchProviderOrderStatuses, normalizeProviderStatus } = await import('./providerClient.js');

  let sql = `
    SELECT id, user_id, provider_id, provider_order_id, status, charge, quantity, start_count, remains
    FROM orders
    WHERE provider_id IS NOT NULL
      AND provider_order_id IS NOT NULL
      AND provider_order_id != ''
  `;
  const params: (number | string)[] = [];

  if (options.orderId) {
    sql += ' AND id = ?';
    params.push(options.orderId);
  } else {
    sql += " AND status IN ('pending', 'processing', 'in_progress')";
  }

  if (options.providerId) {
    sql += ' AND provider_id = ?';
    params.push(options.providerId);
  }

  sql += ' ORDER BY id DESC LIMIT 200';

  const orders = await db.query<{
    id: number;
    user_id: number;
    provider_id: number;
    provider_order_id: string;
    status: string;
    charge: number;
    quantity: number;
    start_count: number;
    remains: number;
  }>(sql, params);

  if (orders.length === 0) {
    return { checked: 0, updated: 0, refunded: 0, errors: [] };
  }

  const byProvider = new Map<number, typeof orders>();
  for (const o of orders) {
    const list = byProvider.get(o.provider_id) || [];
    list.push(o);
    byProvider.set(o.provider_id, list);
  }

  let checked = 0;
  let updated = 0;
  let refunded = 0;
  const errors: string[] = [];

  for (const [providerId, group] of byProvider.entries()) {
    const provider = await db.queryOne<{
      id: number;
      name: string;
      api_url: string;
      api_key_enc: string;
      status: string;
    }>('SELECT id, name, api_url, api_key_enc, status FROM providers WHERE id = ?', [providerId]);

    if (!provider || provider.status !== 'active') continue;
    const apiKey = decryptSecret(provider.api_key_enc);
    if (!apiKey) {
      errors.push(`${provider.name}: API key missing or unreadable.`);
      continue;
    }

    try {
      const statusMap = await fetchProviderOrderStatuses(
        provider.api_url,
        apiKey,
        group.map((o) => o.provider_order_id)
      );

      for (const o of group) {
        checked++;
        const remote = statusMap[o.provider_order_id];
        if (!remote) continue;
        if (remote.error) {
          errors.push(`Order #${o.id}: ${remote.error}`);
          continue;
        }

        const nextStatus = normalizeProviderStatus(remote.status) || o.status;
        const nextStart =
          remote.start_count !== undefined && Number.isFinite(remote.start_count)
            ? Math.max(0, Math.floor(remote.start_count))
            : o.start_count;
        const nextRemains =
          remote.remains !== undefined && Number.isFinite(remote.remains)
            ? Math.max(0, Math.floor(remote.remains))
            : nextStatus === 'completed'
            ? 0
            : o.remains;

        const changed =
          nextStatus !== o.status || nextStart !== o.start_count || nextRemains !== o.remains;

        if (!changed) continue;

        await db.transaction(async (tx) => {
          const lockSuffix = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
          const fresh = await tx.queryOne<{
            status: string;
            charge: number;
            quantity: number;
            refunded_amount: number;
            user_id: number;
          }>(
            `SELECT status, charge, quantity, refunded_amount, user_id FROM orders WHERE id = ?${lockSuffix}`,
            [o.id]
          );
          if (!fresh) return;

          const chargeTotal = Number(fresh.charge);
          const alreadyRefunded = Number(fresh.refunded_amount || 0);
          const isTerminalRefund = nextStatus === 'canceled' || nextStatus === 'refunded';
          let deltaRefund = 0;
          let nextRefundedAmount = alreadyRefunded;

          if (isTerminalRefund) {
            deltaRefund = Math.max(0, Number((chargeTotal - alreadyRefunded).toFixed(4)));
            nextRefundedAmount = chargeTotal;
          } else if (
            nextStatus === 'partial' &&
            nextRemains > 0 &&
            nextRemains < fresh.quantity
          ) {
            const targetRefund = Math.min(
              chargeTotal,
              Number(((nextRemains / fresh.quantity) * chargeTotal).toFixed(4))
            );
            deltaRefund = Math.max(0, Number((targetRefund - alreadyRefunded).toFixed(4)));
            nextRefundedAmount = Number((alreadyRefunded + deltaRefund).toFixed(4));
          }

          if (deltaRefund > 0) {
            const u = await tx.queryOne<{ balance: number; spent: number }>(
              `SELECT balance, spent FROM users WHERE id = ?${lockSuffix}`,
              [fresh.user_id]
            );
            if (u) {
              await tx.execute('UPDATE users SET balance = ?, spent = ? WHERE id = ?', [
                Number((Number(u.balance) + deltaRefund).toFixed(4)),
                Math.max(0, Number((Number(u.spent) - deltaRefund).toFixed(4))),
                fresh.user_id,
              ]);
              refunded++;
            }
          }

          await tx.execute(
            "UPDATE orders SET status = ?, start_count = ?, remains = ?, refunded_amount = ?, error_message = '', updated_at = ? WHERE id = ?",
            [nextStatus, nextStart, nextRemains, nextRefundedAmount, nowSqlStr(), o.id]
          );
          updated++;
        });
      }
    } catch (err) {
      errors.push(`${provider.name}: ${err instanceof Error ? err.message : 'Order sync failed'}`);
    }
  }

  return { checked, updated, refunded, errors };
}
