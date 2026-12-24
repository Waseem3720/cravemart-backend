// Centralized company-owned Stripe grocery payment orchestration.
// All Stripe SDK calls & webhook HMAC verification run inside platform-service via x-internal-key.
// NO Stripe Connect / stripeAccount usage.
const crypto = require('crypto');
const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { customerOf, assertCashier } = require('../utils/actors');
const { parsePagination, paginated } = require('../utils/pagination');
const paymentModel = require('../models/payment.model');
const refundModel = require('../models/refund.model');
const settingsModel = require('../models/settings.model');
const groceryEventModel = require('../models/grocery-webhook-event.model');
const platformClient = require('./platform.client');
const orderClient = require('./order.client');
const {
  resolveEffectiveFees,
  computeOrderCharges,
  computeNetStoreAmount,
} = require('../utils/fees');

const HANDLED_EVENTS = new Set([
  'payment_intent.succeeded',
  'payment_intent.processing',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
]);

async function getCheckoutConfig(auth) {
  const storeId = auth && auth.storeId;
  if (!storeId) throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');
  const [storeSettings, groceryCfg] = await Promise.all([
    settingsModel.getSettings(storeId),
    platformClient.getGroceryConfig({ requireEnabled: false }).catch(() => ({
      enabled: false,
      configured: false,
      environment: 'test',
      publishable_key: null,
      commission_enabled: true,
      default_commission_bps: 0,
      fixed_fee_enabled: true,
      default_fixed_fee_pence: 0,
      processing_fee_policy: 'deduct_from_store_settlement',
    })),
  ]);
  const onlineReady = Boolean(storeSettings.online_enabled && groceryCfg.enabled && groceryCfg.publishable_key);
  const effectiveFees = resolveEffectiveFees(groceryCfg, storeSettings);
  return {
    online_enabled: Boolean(storeSettings.online_enabled),
    stripe_enabled: Boolean(groceryCfg.enabled),
    online_ready: onlineReady,
    environment: groceryCfg.environment || 'test',
    publishable_key: onlineReady ? groceryCfg.publishable_key : null,
    currency: storeSettings.currency || 'GBP',
    ...(auth.actorType === 'user' ? { effective_fees: effectiveFees } : {}),
  };
}

async function createOrderPaymentIntent(auth, payload = {}) {
  const isCustomer = auth.actorType === 'customer';
  const storeId = isCustomer ? customerOf(auth).storeId : auth.storeId;
  if (!isCustomer) assertCashier(auth);
  if (!storeId) throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');

  const orderId = payload.order_id;
  if (!orderId || !isUuid(orderId)) {
    throw HttpError.badRequest('order_id must be a valid id.');
  }

  const [storeSettings, groceryCfg] = await Promise.all([
    settingsModel.getSettings(storeId),
    platformClient.getGroceryConfig({ requireEnabled: true }),
  ]);

  if (!storeSettings.online_enabled) {
    throw new HttpError(400, 'PAYMENT_METHOD_DISABLED', 'Online card payments are not enabled for this store.');
  }

  const order = await orderClient.getOrder(storeId, orderId);
  if (isCustomer && order.customer_id !== auth.id) {
    throw HttpError.notFound('Order not found.');
  }
  if (['cancelled', 'failed'].includes(order.status)) {
    throw new HttpError(409, 'ORDER_CLOSED', 'This order is closed and cannot take a payment.');
  }
  if (order.payment_status === 'paid') {
    throw new HttpError(409, 'ORDER_ALREADY_PAID', 'This order is already paid.');
  }

  const totalPence = Math.trunc(Number(order.total_pence) || 0);
  if (totalPence < 1) {
    throw new HttpError(400, 'NOTHING_TO_PAY', 'This order has nothing to pay.');
  }

  // Return existing open PaymentIntent if one already exists for this order to prevent double charges.
  const open = await paymentModel.findOpenByOrder(storeId, order.id);
  if (open) {
    if (open.status === 'captured') {
      throw new HttpError(409, 'ORDER_ALREADY_PAID', 'This order is already paid.');
    }
    if (open.gateway === 'stripe' && open.gateway_payment_id) {
      const pi = await platformClient.retrievePaymentIntent(open.gateway_payment_id, open.stripe_environment);
      if (['requires_payment_method', 'requires_confirmation', 'requires_action', 'processing'].includes(pi.status)) {
        return {
          payment_id: open.id,
          order_id: order.id,
          status: open.status,
          amount_pence: open.amount_pence,
          currency: open.currency,
          environment: open.stripe_environment || groceryCfg.environment,
          publishable_key: groceryCfg.publishable_key,
          payment_intent_id: open.gateway_payment_id,
          reused: true,
        };
      }
    } else {
      throw new HttpError(409, 'PAYMENT_EXISTS', 'This order already has an open payment.');
    }
  }

  const effectiveFees = resolveEffectiveFees(groceryCfg, storeSettings);
  const charges = computeOrderCharges(totalPence, effectiveFees);
  const currency = String(storeSettings.currency || 'GBP').toUpperCase();
  const paymentId = crypto.randomUUID();
  const idempotencyKey = payload.idempotency_key
    ? String(payload.idempotency_key).trim().slice(0, 120)
    : `cravemart:pi:${groceryCfg.environment}:${storeId}:${order.id}:${totalPence}`;

  // Create PaymentIntent on CraveMart's centralized company Stripe account (NO stripeAccount).
  const pi = await platformClient.createPaymentIntent({
    store_id: storeId,
    order_id: order.id,
    order_number: order.order_number || order.id,
    payment_id: paymentId,
    amount_pence: totalPence,
    currency,
    customer_email: order.customer_email || (isCustomer ? auth.email : undefined),
    description: `CraveMart order ${order.order_number || order.id}`,
    idempotency_key: idempotencyKey,
    environment: groceryCfg.environment,
  });

  const payment = await db.withTransaction(async (client) => {
    const row = await paymentModel.create(
      {
        id: paymentId,
        store_id: storeId,
        order_id: order.id,
        customer_id: order.customer_id || (isCustomer ? auth.id : null),
        method: 'online',
        gateway: 'stripe',
        status: pi.status === 'processing' ? 'processing' : 'pending',
        amount_pence: totalPence,
        currency,
        reference: order.order_number || null,
        gateway_payment_id: pi.id,
        stripe_environment: pi.environment || groceryCfg.environment,
        commission_bps_snapshot: charges.commission_bps_snapshot,
        fixed_fee_pence_snapshot: charges.fixed_fee_pence_snapshot,
        commission_pence: charges.commission_pence,
        fixed_fee_pence: charges.fixed_fee_pence,
        application_fee_pence: charges.application_fee_pence,
        stripe_fee_pence: null,
        stripe_fee_status: 'pending',
        net_amount_pence: charges.estimated_net_before_stripe_fee_pence,
        idempotency_key: idempotencyKey,
      },
      client
    );
    await paymentModel.addTransaction(
      {
        store_id: storeId,
        payment_id: row.id,
        type: 'authorize',
        status: 'pending',
        amount_pence: totalPence,
        reference: pi.id,
        metadata: {
          source: isCustomer ? 'customer' : 'staff',
          environment: pi.environment || groceryCfg.environment,
          commission_bps_snapshot: charges.commission_bps_snapshot,
          fixed_fee_pence_snapshot: charges.fixed_fee_pence_snapshot,
        },
      },
      client
    );
    return row;
  });

  return {
    payment_id: payment.id,
    order_id: order.id,
    status: payment.status,
    amount_pence: totalPence,
    currency,
    environment: pi.environment || groceryCfg.environment,
    publishable_key: pi.publishable_key,
    payment_intent_id: pi.id,
    client_secret: pi.client_secret,
    reused: false,
  };
}

async function getMyPayment(auth, paymentId) {
  const { storeId, customerId } = customerOf(auth);
  if (!isUuid(paymentId)) throw HttpError.badRequest('id must be a valid id.');
  const payment = await paymentModel.findByIdForCustomer(paymentId, storeId, customerId);
  if (!payment) throw HttpError.notFound('Payment not found.');
  // Never expose internal platform fee breakdown to customers.
  return {
    id: payment.id,
    order_id: payment.order_id,
    method: payment.method,
    gateway: payment.gateway,
    status: payment.status,
    amount_pence: payment.amount_pence,
    currency: payment.currency,
    failure_reason: payment.failure_reason || null,
    captured_at: payment.captured_at || null,
    created_at: payment.created_at,
    updated_at: payment.updated_at,
  };
}

// Reconcile actual Stripe processing fee from Stripe balance_transaction (never estimated).
async function reconcilePaymentFee(paymentId, storeId = null) {
  if (!isUuid(paymentId)) throw HttpError.badRequest('id must be a valid id.');
  const payment = storeId
    ? await paymentModel.findById(paymentId, storeId)
    : await paymentModel.findByIdAny(paymentId);
  if (!payment) throw HttpError.notFound('Payment not found.');
  if (payment.gateway !== 'stripe' || !payment.gateway_payment_id) {
    throw HttpError.badRequest('Only Stripe payments have Stripe processing fees.');
  }

  let feeInfo;
  if (payment.stripe_charge_id) {
    feeInfo = await platformClient.getChargeFee(payment.stripe_charge_id, payment.stripe_environment);
  } else {
    feeInfo = await platformClient.retrievePaymentIntent(payment.gateway_payment_id, payment.stripe_environment);
  }

  const patch = {};
  if (feeInfo.stripe_charge_id) patch.stripe_charge_id = feeInfo.stripe_charge_id;
  if (feeInfo.stripe_balance_tx_id) patch.stripe_balance_tx_id = feeInfo.stripe_balance_tx_id;
  if (feeInfo.stripe_fee_status === 'actual' && feeInfo.stripe_fee_pence !== null) {
    patch.stripe_fee_pence = feeInfo.stripe_fee_pence;
    patch.stripe_fee_status = 'actual';
    patch.net_amount_pence = computeNetStoreAmount({
      ...payment,
      stripe_fee_pence: feeInfo.stripe_fee_pence,
    });
  } else {
    patch.stripe_fee_status = 'pending';
  }
  return paymentModel.update(payment.id, payment.store_id, patch);
}

async function reconcilePendingFees(query = {}) {
  const pending = await paymentModel.listPendingFeePayments(query.store_id || null, Number(query.limit) || 50);
  let reconciled = 0;
  let stillPending = 0;
  let failed = 0;
  for (const p of pending) {
    try {
      const updated = await reconcilePaymentFee(p.id, p.store_id);
      if (updated && updated.stripe_fee_status === 'actual') reconciled++;
      else stillPending++;
    } catch {
      failed++;
    }
  }
  return { checked: pending.length, reconciled, still_pending: stillPending, failed };
}

function assertMetadataMatch(payment, meta = {}, environment) {
  if (meta.store_id && String(meta.store_id) !== String(payment.store_id)) {
    throw new HttpError(400, 'WEBHOOK_METADATA_MISMATCH', 'Webhook store_id does not match payment.');
  }
  if (meta.order_id && String(meta.order_id) !== String(payment.order_id)) {
    throw new HttpError(400, 'WEBHOOK_METADATA_MISMATCH', 'Webhook order_id does not match payment.');
  }
  if (meta.payment_id && String(meta.payment_id) !== String(payment.id)) {
    throw new HttpError(400, 'WEBHOOK_METADATA_MISMATCH', 'Webhook payment_id does not match payment.');
  }
  if (payment.stripe_environment && environment && payment.stripe_environment !== environment) {
    throw new HttpError(400, 'WEBHOOK_ENV_MISMATCH', 'Webhook environment does not match payment.');
  }
}

async function findPaymentForEvent(obj, type) {
  const meta = obj.metadata || {};
  if (meta.payment_id && isUuid(String(meta.payment_id))) {
    const byId = await paymentModel.findByIdAny(String(meta.payment_id));
    if (byId) return byId;
  }
  if (type.startsWith('payment_intent.') && obj.id) {
    return paymentModel.findByGatewayId('stripe', obj.id);
  }
  if (obj.payment_intent) {
    const piId = typeof obj.payment_intent === 'string' ? obj.payment_intent : obj.payment_intent.id;
    if (piId) {
      const byPi = await paymentModel.findByGatewayId('stripe', piId);
      if (byPi) return byPi;
    }
  }
  if (obj.charge) {
    const chId = typeof obj.charge === 'string' ? obj.charge : obj.charge.id;
    if (chId) {
      const byCh = await paymentModel.findByChargeId(chId);
      if (byCh) return byCh;
    }
  }
  if (type.startsWith('charge.') && obj.id) {
    return paymentModel.findByChargeId(obj.id);
  }
  return null;
}

// Authoritative webhook handler for centralized grocery payments.
// Verifies raw body HMAC in platform-service using the encrypted grocery webhook secret.
async function handleGroceryWebhook(req) {
  const signature = req.headers && req.headers['stripe-signature'];
  if (!signature) {
    throw new HttpError(400, 'MISSING_SIGNATURE', 'Missing Stripe-Signature header.');
  }
  if (!req.rawBody || !Buffer.isBuffer(req.rawBody)) {
    throw new HttpError(400, 'MISSING_RAW_BODY', 'Raw request body is required.');
  }

  const { event, environment } = await platformClient.verifyGroceryWebhook(req.rawBody, signature);
  const type = String(event.type || '').toLowerCase();
  const obj = event.data && event.data.object ? event.data.object : {};

  return groceryEventModel.runIdempotentEvent(
    {
      id: event.id,
      eventType: type || 'unknown',
      environment,
      objectId: obj.id || null,
    },
    async (client) => {
      if (!HANDLED_EVENTS.has(type)) {
        return { received: true, handled: false, reason: 'event_ignored', event_id: event.id };
      }

      const found = await findPaymentForEvent(obj, type);
      if (!found) {
        return { received: true, handled: false, reason: 'payment_not_found', event_id: event.id };
      }

      assertMetadataMatch(found, obj.metadata || {}, environment);

      const payment = await paymentModel.findById(found.id, found.store_id, client, { forUpdate: true });
      if (!payment) {
        return { received: true, handled: false, reason: 'payment_not_found', event_id: event.id };
      }

      if (type === 'payment_intent.processing') {
        if (payment.status === 'pending') {
          await paymentModel.update(payment.id, payment.store_id, { status: 'processing' }, client);
        }
        return { received: true, handled: true, payment_id: payment.id, status: 'processing' };
      }

      if (type === 'payment_intent.succeeded') {
        if (!['pending', 'processing', 'authorized'].includes(payment.status)) {
          return { received: true, handled: false, reason: 'invalid_status', payment_id: payment.id };
        }
        const chargeId = typeof obj.latest_charge === 'string'
          ? obj.latest_charge
          : (obj.latest_charge && obj.latest_charge.id) || payment.stripe_charge_id || null;

        await paymentModel.update(
          payment.id,
          payment.store_id,
          {
            status: 'captured',
            captured_at: new Date(),
            stripe_charge_id: chargeId,
            stripe_fee_status: payment.stripe_fee_status === 'actual' ? 'actual' : 'pending',
            gateway_response: event,
          },
          client
        );
        await paymentModel.addTransaction(
          {
            store_id: payment.store_id,
            payment_id: payment.id,
            type: 'capture',
            status: 'succeeded',
            amount_pence: payment.amount_pence,
            reference: event.id,
            metadata: { event_type: type, charge_id: chargeId },
          },
          client
        );
        await orderClient.setOrderPaymentStatus(payment.store_id, payment.order_id, 'paid', payment.method);
        return { received: true, handled: true, payment_id: payment.id, status: 'captured', stripe_charge_id: chargeId };
      }

      if (type === 'payment_intent.payment_failed') {
        if (!['pending', 'processing', 'authorized'].includes(payment.status)) {
          return { received: true, handled: false, reason: 'invalid_status', payment_id: payment.id };
        }
        const reason = (obj.last_payment_error && obj.last_payment_error.message) || 'Payment failed';
        await paymentModel.update(
          payment.id,
          payment.store_id,
          { status: 'failed', failure_reason: String(reason).slice(0, 300), gateway_response: event },
          client
        );
        await paymentModel.addTransaction(
          {
            store_id: payment.store_id,
            payment_id: payment.id,
            type: 'failure',
            status: 'failed',
            amount_pence: payment.amount_pence,
            reference: event.id,
            metadata: { event_type: type },
          },
          client
        );
        return { received: true, handled: true, payment_id: payment.id, status: 'failed' };
      }

      if (type === 'payment_intent.canceled') {
        if (!['pending', 'processing', 'authorized'].includes(payment.status)) {
          return { received: true, handled: false, reason: 'invalid_status', payment_id: payment.id };
        }
        await paymentModel.update(
          payment.id,
          payment.store_id,
          { status: 'cancelled', failure_reason: obj.cancellation_reason || 'Cancelled', gateway_response: event },
          client
        );
        return { received: true, handled: true, payment_id: payment.id, status: 'cancelled' };
      }

      if (type === 'charge.refunded') {
        const refundedPence = Math.max(0, Math.trunc(Number(obj.amount_refunded || 0)));
        if (refundedPence < 1) {
          return { received: true, handled: false, reason: 'nothing_refunded', payment_id: payment.id };
        }
        const full = refundedPence >= payment.amount_pence;
        const nextStatus = full ? 'refunded' : 'partially_refunded';
        await paymentModel.update(
          payment.id,
          payment.store_id,
          { status: nextStatus, stripe_charge_id: obj.id || payment.stripe_charge_id, gateway_response: event },
          client
        );
        await paymentModel.addTransaction(
          {
            store_id: payment.store_id,
            payment_id: payment.id,
            type: 'refund',
            status: 'succeeded',
            amount_pence: refundedPence,
            reference: event.id,
            metadata: { event_type: type },
          },
          client
        );
        await orderClient.setOrderPaymentStatus(payment.store_id, payment.order_id, nextStatus);
        return { received: true, handled: true, payment_id: payment.id, status: nextStatus };
      }

      if (type === 'charge.dispute.created') {
        const amt = Math.max(0, Math.trunc(Number(obj.amount || payment.amount_pence)));
        await paymentModel.update(
          payment.id,
          payment.store_id,
          { disputed_pence: amt, dispute_status: 'open' },
          client
        );
        await paymentModel.addTransaction(
          {
            store_id: payment.store_id,
            payment_id: payment.id,
            type: 'chargeback',
            status: 'pending',
            amount_pence: amt,
            reference: event.id,
            metadata: { dispute_id: obj.id || null, reason: obj.reason || null },
          },
          client
        );
        return { received: true, handled: true, payment_id: payment.id, status: 'dispute_open' };
      }

      if (type === 'charge.dispute.closed') {
        const won = obj.status === 'won';
        await paymentModel.update(
          payment.id,
          payment.store_id,
          {
            dispute_status: won ? 'won' : 'lost',
            disputed_pence: won ? 0 : Math.max(0, Math.trunc(Number(obj.amount || payment.disputed_pence || 0))),
          },
          client
        );
        await paymentModel.addTransaction(
          {
            store_id: payment.store_id,
            payment_id: payment.id,
            type: 'chargeback',
            status: won ? 'succeeded' : 'failed',
            amount_pence: Math.max(0, Math.trunc(Number(obj.amount || payment.disputed_pence || 0))),
            reference: event.id,
            metadata: { dispute_id: obj.id || null, outcome: obj.status || null },
          },
          client
        );
        return { received: true, handled: true, payment_id: payment.id, status: won ? 'dispute_won' : 'dispute_lost' };
      }

      return { received: true, handled: false, reason: 'unhandled', event_id: event.id };
    }
  );
}

async function listWebhookEvents(query = {}) {
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await groceryEventModel.list({
    eventType: query.event_type || null,
    status: query.status || null,
    environment: query.environment || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

module.exports = {
  HANDLED_EVENTS,
  getCheckoutConfig,
  createOrderPaymentIntent,
  getMyPayment,
  reconcilePaymentFee,
  reconcilePendingFees,
  handleGroceryWebhook,
  listWebhookEvents,
};
