import { Router } from 'express';
import { getClientIp } from '../middleware/auth.js';
import { parsePositiveIntId } from '../utils/validation.js';
import {
  creditPendingPayment,
  markPaymentFailed,
  parseGatewayConfig,
  verifyHmacSha256Signature,
  verifyStripeWebhookSignature,
  type PaymentMethodRow,
} from '../services/paymentGatewayService.js';
import { toMinorUnits } from '../services/currencyService.js';

export const webhooksRouter = Router();

webhooksRouter.post('/stripe/:methodId', async (req, res) => {
  const methodId = parsePositiveIntId(req.params.methodId);
  if (!methodId) {
    res.status(400).json({ error: 'Invalid method ID.' });
    return;
  }
  const method = await req.db.queryOne<PaymentMethodRow>(
    "SELECT * FROM payment_methods WHERE id = ? AND type = 'stripe'",
    [methodId]
  );
  if (!method) {
    res.status(404).json({ error: 'Stripe gateway not found.' });
    return;
  }

  const cfg = parseGatewayConfig(method.config_enc);
  if (!cfg.webhook_secret) {
    res.status(400).json({ error: 'Stripe webhook secret not configured.' });
    return;
  }

  const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body || {}));
  const sigHeader = req.headers['stripe-signature'] as string | undefined;
  if (!verifyStripeWebhookSignature(rawBody, sigHeader, cfg.webhook_secret)) {
    res.status(401).json({ error: 'Invalid Stripe webhook signature.' });
    return;
  }

  const event = req.body as {
    type?: string;
    data?: { object?: Record<string, unknown> };
  };

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    const session = event.data?.object || {};
    if (session.payment_status === 'paid') {
      const sessionId = String(session.id || '').trim();
      const meta = (session.metadata || {}) as Record<string, unknown>;
      const metaPaymentId = parsePositiveIntId(meta.payment_id);

      const payment = sessionId
        ? await req.db.queryOne<{
            id: number;
            user_id: number;
            amount: number;
            original_amount: number | null;
            original_currency: string | null;
          }>(
            'SELECT id, user_id, amount, original_amount, original_currency FROM payments WHERE gateway_session_id = ? OR id = ?',
            [sessionId, metaPaymentId || 0]
          )
        : null;

      if (payment) {
        const expectedMinor = toMinorUnits(
          Number(payment.original_amount ?? payment.amount),
          payment.original_currency || 'USD'
        );
        if (Number(session.amount_total) === expectedMinor) {
          await creditPendingPayment(req.db, payment.id, {
            actorUserId: payment.user_id,
            ipAddress: getClientIp(req),
            actionName: 'stripe_webhook_credited',
            transactionRef: String(session.payment_intent || sessionId),
            gatewayPayload: JSON.stringify({ event: event.type, sessionId }),
            note: `Stripe webhook credited payment #${payment.id}`,
          });
        }
      }
    }
  } else if (
    event.type === 'checkout.session.expired' ||
    event.type === 'checkout.session.async_payment_failed'
  ) {
    const session = event.data?.object || {};
    const sessionId = String(session.id || '').trim();
    const meta = (session.metadata || {}) as Record<string, unknown>;
    const metaPaymentId = parsePositiveIntId(meta.payment_id);
    const payment = sessionId
      ? await req.db.queryOne<{ id: number }>(
          'SELECT id FROM payments WHERE gateway_session_id = ? OR id = ?',
          [sessionId, metaPaymentId || 0]
        )
      : null;
    if (payment) {
      await markPaymentFailed(
        req.db,
        payment.id,
        `Stripe event: ${event.type}`,
        JSON.stringify({ event: event.type, sessionId })
      );
    }
  }

  res.json({ received: true });
});

webhooksRouter.post('/razorpay/:methodId', async (req, res) => {
  const methodId = parsePositiveIntId(req.params.methodId);
  if (!methodId) {
    res.status(400).json({ error: 'Invalid method ID.' });
    return;
  }
  const method = await req.db.queryOne<PaymentMethodRow>(
    "SELECT * FROM payment_methods WHERE id = ? AND type = 'razorpay'",
    [methodId]
  );
  if (!method) {
    res.status(404).json({ error: 'Razorpay gateway not found.' });
    return;
  }

  const cfg = parseGatewayConfig(method.config_enc);
  const webhookSecret = cfg.webhook_secret || cfg.key_secret || '';
  if (!webhookSecret) {
    res.status(400).json({ error: 'Razorpay webhook secret not configured.' });
    return;
  }

  const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body || {}));
  const sigHeader = req.headers['x-razorpay-signature'] as string | undefined;
  if (!verifyHmacSha256Signature(rawBody, webhookSecret, sigHeader)) {
    res.status(401).json({ error: 'Invalid Razorpay webhook signature.' });
    return;
  }

  const event = req.body as {
    event?: string;
    payload?: {
      payment?: { entity?: Record<string, unknown> };
      order?: { entity?: Record<string, unknown> };
    };
  };

  if (event.event === 'payment.captured' || event.event === 'order.paid') {
    const payEntity = event.payload?.payment?.entity || {};
    const ordEntity = event.payload?.order?.entity || {};
    const orderId = String(payEntity.order_id || ordEntity.id || '').trim();
    const rzpPaymentId = String(payEntity.id || orderId).trim();

    if (orderId) {
      const payment = await req.db.queryOne<{ id: number; user_id: number }>(
        'SELECT id, user_id FROM payments WHERE gateway_session_id = ?',
        [orderId]
      );
      if (payment) {
        await creditPendingPayment(req.db, payment.id, {
          actorUserId: payment.user_id,
          ipAddress: getClientIp(req),
          actionName: 'razorpay_webhook_credited',
          transactionRef: rzpPaymentId,
          gatewayPayload: JSON.stringify({ event: event.event, orderId, rzpPaymentId }),
          note: `Razorpay webhook credited payment #${payment.id}`,
        });
      }
    }
  } else if (event.event === 'payment.failed') {
    const payEntity = event.payload?.payment?.entity || {};
    const ordEntity = event.payload?.order?.entity || {};
    const orderId = String(payEntity.order_id || ordEntity.id || '').trim();
    if (orderId) {
      const payment = await req.db.queryOne<{ id: number }>(
        'SELECT id FROM payments WHERE gateway_session_id = ?',
        [orderId]
      );
      if (payment) {
        await markPaymentFailed(
          req.db,
          payment.id,
          String(payEntity.error_description || 'Razorpay payment failed'),
          JSON.stringify({ event: event.event, orderId })
        );
      }
    }
  }

  res.json({ received: true });
});

webhooksRouter.post('/coinbase/:methodId', async (req, res) => {
  const methodId = parsePositiveIntId(req.params.methodId);
  if (!methodId) {
    res.status(400).json({ error: 'Invalid method ID.' });
    return;
  }
  const method = await req.db.queryOne<PaymentMethodRow>(
    "SELECT * FROM payment_methods WHERE id = ? AND type = 'coinbase'",
    [methodId]
  );
  if (!method) {
    res.status(404).json({ error: 'Coinbase gateway not found.' });
    return;
  }

  const cfg = parseGatewayConfig(method.config_enc);
  if (!cfg.webhook_secret) {
    res.status(400).json({ error: 'Coinbase webhook shared secret not configured.' });
    return;
  }

  const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(req.body || {}));
  const sigHeader = req.headers['x-cc-webhook-signature'] as string | undefined;
  if (!verifyHmacSha256Signature(rawBody, cfg.webhook_secret, sigHeader)) {
    res.status(401).json({ error: 'Invalid Coinbase webhook signature.' });
    return;
  }

  const body = req.body as {
    event?: {
      type?: string;
      data?: Record<string, unknown>;
    };
  };
  const eventType = String(body.event?.type || '');
  if (eventType === 'charge:confirmed' || eventType === 'charge:resolved') {
    const charge = body.event?.data || {};
    const code = String(charge.code || charge.id || '').trim();
    const meta = (charge.metadata || {}) as Record<string, unknown>;
    const metaPaymentId = parsePositiveIntId(meta.payment_id);

    const payment = await req.db.queryOne<{ id: number; user_id: number }>(
      'SELECT id, user_id FROM payments WHERE gateway_session_id = ? OR id = ?',
      [code, metaPaymentId || 0]
    );
    if (payment) {
      await creditPendingPayment(req.db, payment.id, {
        actorUserId: payment.user_id,
        ipAddress: getClientIp(req),
        actionName: 'coinbase_webhook_credited',
        transactionRef: code || String(payment.id),
        gatewayPayload: JSON.stringify({ event: eventType, code }),
        note: `Coinbase Commerce webhook credited payment #${payment.id}`,
      });
    }
  } else if (eventType === 'charge:failed' || eventType === 'charge:expired') {
    const charge = body.event?.data || {};
    const code = String(charge.code || charge.id || '').trim();
    const meta = (charge.metadata || {}) as Record<string, unknown>;
    const metaPaymentId = parsePositiveIntId(meta.payment_id);
    const payment = await req.db.queryOne<{ id: number }>(
      'SELECT id FROM payments WHERE gateway_session_id = ? OR id = ?',
      [code, metaPaymentId || 0]
    );
    if (payment) {
      await markPaymentFailed(
        req.db,
        payment.id,
        `Coinbase Commerce event: ${eventType}`,
        JSON.stringify({ event: eventType, code })
      );
    }
  }

  res.json({ received: true });
});
