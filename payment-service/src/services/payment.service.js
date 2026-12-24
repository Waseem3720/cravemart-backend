const crypto = require('crypto');
const config = require('../config/config');
const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { customerOf, assertCashier } = require('../utils/actors');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const paymentModel = require('../models/payment.model');
const settingsModel = require('../models/settings.model');
const walletService = require('./wallet.service');
const orderClient = require('./order.client');
const { enrichOrders, enrichOne } = require('./enrich');

const METHODS = ['card', 'cash', 'online', 'wallet'];
const GATEWAYS = ['stripe', 'internal', 'cash'];

function methodEnabled(settings, method) {
  if (method === 'cash') return settings.cod_enabled !== false;
  if (method === 'card') return settings.card_enabled !== false;
  if (method === 'online') return settings.online_enabled === true;
  if (method === 'wallet') return settings.wallet_enabled === true;
  return false;
}

async function paymentWithTransactions(payment) {
  if (!payment) return null;
  const transactions = await paymentModel.listTransactions(payment.store_id, payment.id);
  return { ...payment, transactions };
}

async function createPayment(auth, payload = {}) {
  const isCustomer = auth.actorType === 'customer';
  let storeId;
  if (isCustomer) {
    storeId = customerOf(auth).storeId;
  } else {
    assertCashier(auth);
    storeId = storeIdFor(auth, payload);
  }

  if (!isUuid(payload.order_id)) throw HttpError.badRequest('order_id must be a valid id.');
  const method = payload.method;
  if (!METHODS.includes(method)) {
    throw HttpError.badRequest(`method must be one of: ${METHODS.join(', ')}.`);
  }
  if (isCustomer && !['card', 'online', 'wallet'].includes(method)) {
    throw HttpError.forbidden('Customers can pay by card, online or wallet.');
  }

  const settings = await settingsModel.getSettings(storeId);
  if (!methodEnabled(settings, method)) {
    throw new HttpError(
      400,
      'PAYMENT_METHOD_DISABLED',
      `The ${method} payment method is not enabled for this store.`
    );
  }

  const order = await orderClient.getOrder(storeId, payload.order_id);
  if (isCustomer && order.customer_id !== auth.id) {
    throw HttpError.notFound('Order not found.');
  }
  if (['cancelled', 'failed'].includes(order.status)) {
    throw new HttpError(409, 'ORDER_CLOSED', 'This order is closed. It cannot take a payment.');
  }
  if (order.payment_status === 'paid') {
    throw new HttpError(409, 'ORDER_ALREADY_PAID', 'This order is already paid.');
  }

  const totalPence = intOr(order.total_pence, 0);
  if (totalPence < 1) {
    throw new HttpError(400, 'NOTHING_TO_PAY', 'This order has nothing to pay.');
  }
  const amount = payload.amount_pence === undefined ? totalPence : intOr(payload.amount_pence, -1);
  if (amount !== totalPence) {
    throw new HttpError(400, 'AMOUNT_MISMATCH', `The payment must equal the order total of ${totalPence} pence.`);
  }

  const open = await paymentModel.findOpenByOrder(storeId, order.id);
  if (open) {
    throw new HttpError(409, 'PAYMENT_EXISTS', 'This order already has an open or completed payment.');
  }

  let gateway = GATEWAYS.includes(payload.gateway)
    ? payload.gateway
    : method === 'cash'
      ? 'cash'
      : 'internal';
  if (method === 'cash') gateway = 'cash';
  if (method === 'wallet') gateway = 'internal';

  const immediateCapture =
    method === 'wallet' || method === 'cash' || (!isCustomer && gateway === 'internal');
  const status = immediateCapture ? 'captured' : 'pending';
  const customerId = order.customer_id || (isCustomer ? auth.id : payload.customer_id) || null;
  if (method === 'wallet' && !customerId) {
    throw new HttpError(400, 'CUSTOMER_REQUIRED', 'This order has no customer for a wallet payment.');
  }

  const paymentId = crypto.randomUUID();
  const now = new Date();

  return db.withTransaction(async (client) => {
    if (method === 'wallet') {
      await walletService.debitWithClient(client, storeId, customerId, amount, {
        type: 'payment',
        referenceType: 'payment',
        referenceId: paymentId,
        note: `Order ${order.order_number || order.id}`,
        createdBy: auth.id || null,
      });
    }

    const payment = await paymentModel.create(
      {
        id: paymentId,
        store_id: storeId,
        order_id: order.id,
        customer_id: customerId,
        method,
        gateway,
        status,
        amount_pence: amount,
        currency: settings.currency || 'GBP',
        reference: cleanText(payload.reference, 190),
        gateway_payment_id: cleanText(payload.gateway_payment_id, 190),
        captured_at: immediateCapture ? now : null,
      },
      client
    );

    let txType;
    let txStatus;
    if (method === 'cash') {
      txType = 'cod_collection';
      txStatus = 'succeeded';
    } else if (immediateCapture) {
      txType = 'capture';
      txStatus = 'succeeded';
    } else {
      txType = 'authorize';
      txStatus = 'pending';
    }
    const tx = await paymentModel.addTransaction(
      {
        store_id: storeId,
        payment_id: payment.id,
        type: txType,
        status: txStatus,
        amount_pence: amount,
        reference: cleanText(payload.reference, 190) || payment.gateway_payment_id || null,
        metadata: { source: isCustomer ? 'customer' : 'staff' },
      },
      client
    );

    if (immediateCapture) {
      await orderClient.setOrderPaymentStatus(storeId, order.id, 'paid', method);
    }

    return { ...payment, transactions: [tx] };
  });
}

async function listPayments(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await paymentModel.list({
    storeId,
    status: query.status || null,
    method: query.method || null,
    orderId: query.order_id || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(await enrichOrders(storeId, rows), total, page, limit);
}

async function getPayment(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const payment = await paymentModel.findById(id, storeId);
  if (!payment) throw HttpError.notFound('Payment not found.');
  const withTx = await paymentWithTransactions(payment);
  return enrichOne((arr) => enrichOrders(storeId, arr), withTx);
}

async function paymentSummary(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  return paymentModel.summary(storeId, {
    from: query.from || null,
    to: query.to || null,
  });
}

async function capturePayment(auth, id, payload = {}) {
  assertCashier(auth);
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');

  return db.withTransaction(async (client) => {
    const payment = await paymentModel.findById(id, storeId, client, { forUpdate: true });
    if (!payment) throw HttpError.notFound('Payment not found.');
    if (!['pending', 'authorized'].includes(payment.status)) {
      throw new HttpError(
        409,
        'INVALID_STATUS',
        `A payment in status "${payment.status}" cannot be captured.`
      );
    }
    const now = new Date();
    const patch = { status: 'captured', captured_at: now };
    if (payload.reference !== undefined) patch.reference = cleanText(payload.reference, 190);
    if (payload.gateway_payment_id !== undefined) {
      patch.gateway_payment_id = cleanText(payload.gateway_payment_id, 190);
    }
    const updated = await paymentModel.update(payment.id, storeId, patch, client);
    await paymentModel.addTransaction(
      {
        store_id: storeId,
        payment_id: payment.id,
        type: 'capture',
        status: 'succeeded',
        amount_pence: payment.amount_pence,
        reference: patch.gateway_payment_id || updated.reference || null,
        metadata: { source: 'capture' },
      },
      client
    );
    await orderClient.setOrderPaymentStatus(storeId, payment.order_id, 'paid', payment.method);
    return paymentWithTransactions(updated);
  });
}

async function failPayment(auth, id, payload = {}) {
  assertCashier(auth);
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const reason = cleanText(payload.failure_reason || payload.reason, 300);

  return db.withTransaction(async (client) => {
    const payment = await paymentModel.findById(id, storeId, client, { forUpdate: true });
    if (!payment) throw HttpError.notFound('Payment not found.');
    if (!['pending', 'authorized'].includes(payment.status)) {
      throw new HttpError(
        409,
        'INVALID_STATUS',
        `A payment in status "${payment.status}" cannot be marked failed.`
      );
    }
    const updated = await paymentModel.update(
      payment.id,
      storeId,
      { status: 'failed', failure_reason: reason || 'Payment failed' },
      client
    );
    await paymentModel.addTransaction(
      {
        store_id: storeId,
        payment_id: payment.id,
        type: 'failure',
        status: 'failed',
        amount_pence: payment.amount_pence,
        reference: cleanText(payload.reference, 190) || payment.gateway_payment_id || null,
        metadata: reason ? { reason } : {},
      },
      client
    );
    return paymentWithTransactions(updated);
  });
}

// ---------- Webhooks ----------

async function findWebhookPayment(gateway, event, dataObj) {
  const gatewayPaymentId = cleanText(
    dataObj.id || dataObj.payment_intent || dataObj.payment_id || event.payment_id,
    190
  );
  if (event.payment_id && isUuid(String(event.payment_id))) {
    const byId = await paymentModel.findByIdAny(String(event.payment_id));
    if (byId) return byId;
  }
  if (!gatewayPaymentId) return null;
  return paymentModel.findByGatewayId(gateway, gatewayPaymentId);
}

async function listAdminPayments(query = {}) {
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await paymentModel.listAdmin({
    storeId: query.store_id || null,
    status: query.status || null,
    method: query.method || null,
    gateway: query.gateway || null,
    feeStatus: query.stripe_fee_status || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function reconciliationSummary(query = {}) {
  return paymentModel.reconciliationSummary({
    storeId: query.store_id || null,
    from: query.from || null,
    to: query.to || null,
  });
}

// Applies a payment provider event. Safe to call again with the same event id.
// For Stripe webhooks: delegates to centralized grocery webhook verification in platform-service.
async function handleWebhook(gateway, req, body = {}) {
  if (gateway === 'stripe') {
    const stripeGroceryService = require('./stripe-grocery.service');
    return stripeGroceryService.handleGroceryWebhook(req);
  }

  const event = body && typeof body === 'object' ? body : {};
  const type = String(event.type || '').toLowerCase();
  const dataObj = (event.data && (event.data.object || event.data)) || event.object || {};
  const eventId = cleanText(event.id, 190);

  const isCapture = ['payment_intent.succeeded', 'charge.succeeded', 'payment.succeeded'].includes(type);
  const isFailure = ['payment_intent.payment_failed', 'charge.failed', 'payment.failed'].includes(type);
  const isRefund = ['charge.refunded', 'refund.succeeded', 'refund.created'].includes(type);

  const processEvent = async (client) => {
    const payment = await findWebhookPayment(gateway, event, dataObj);
    if (!payment) return { received: true, handled: false, reason: 'payment_not_found' };
    if (!isCapture && !isFailure && !isRefund) {
      return { received: true, handled: false, reason: 'event_ignored' };
    }

    const storeId = payment.store_id;
    const locked = await paymentModel.findById(payment.id, storeId, client, { forUpdate: true });
    if (!locked) return { received: true, handled: false, reason: 'payment_not_found' };
    if (eventId) {
      const seen = await paymentModel.findTransactionByReference(storeId, eventId, client);
      if (seen) return { received: true, handled: false, reason: 'duplicate_event' };
    }

    if (isCapture) {
      if (!['pending', 'authorized'].includes(locked.status)) {
        return { received: true, handled: false, reason: 'invalid_status' };
      }
      const updated = await paymentModel.update(
        locked.id,
        storeId,
        {
          status: 'captured',
          captured_at: new Date(),
          gateway_response: event,
          gateway_payment_id: locked.gateway_payment_id || cleanText(dataObj.id, 190),
        },
        client
      );
      await paymentModel.addTransaction(
        {
          store_id: storeId,
          payment_id: locked.id,
          type: 'capture',
          status: 'succeeded',
          amount_pence: locked.amount_pence,
          reference: eventId || cleanText(dataObj.id, 190),
          metadata: { event_type: type },
        },
        client
      );
      await orderClient.setOrderPaymentStatus(storeId, locked.order_id, 'paid', locked.method);
      return { received: true, handled: true, payment_id: updated.id, status: 'captured' };
    }

    if (isFailure) {
      if (!['pending', 'authorized'].includes(locked.status)) {
        return { received: true, handled: false, reason: 'invalid_status' };
      }
      const failureReason =
        cleanText(
          dataObj.failure_message ||
            (dataObj.last_payment_error && dataObj.last_payment_error.message) ||
            event.failure_reason,
          300
        ) || 'Payment failed';
      await paymentModel.update(
        locked.id,
        storeId,
        { status: 'failed', failure_reason: failureReason, gateway_response: event },
        client
      );
      await paymentModel.addTransaction(
        {
          store_id: storeId,
          payment_id: locked.id,
          type: 'failure',
          status: 'failed',
          amount_pence: locked.amount_pence,
          reference: eventId || cleanText(dataObj.id, 190),
          metadata: { event_type: type },
        },
        client
      );
      return { received: true, handled: true, payment_id: locked.id, status: 'failed' };
    }

    // Refund event from the provider.
    const refundedPence = intOr(dataObj.amount_refunded ?? dataObj.amount, locked.amount_pence);
    if (refundedPence < 1) return { received: true, handled: false, reason: 'nothing_refunded' };
    const fullyRefunded = refundedPence >= locked.amount_pence;
    const updated = await paymentModel.update(
      locked.id,
      storeId,
      {
        status: fullyRefunded ? 'refunded' : 'partially_refunded',
        gateway_response: event,
      },
      client
    );
    await paymentModel.addTransaction(
      {
        store_id: storeId,
        payment_id: locked.id,
        type: 'refund',
        status: 'succeeded',
        amount_pence: refundedPence,
        reference: eventId || cleanText(dataObj.id, 190),
        metadata: { event_type: type },
      },
      client
    );
    await orderClient.setOrderPaymentStatus(
      storeId,
      locked.order_id,
      fullyRefunded ? 'refunded' : 'partially_refunded'
    );
    return {
      received: true,
      handled: true,
      payment_id: updated.id,
      status: updated.status,
    };
  };

  return db.withTransaction(processEvent);
}

module.exports = {
  createPayment,
  listPayments,
  listAdminPayments,
  reconciliationSummary,
  getPayment,
  paymentSummary,
  capturePayment,
  failPayment,
  handleWebhook,
};
