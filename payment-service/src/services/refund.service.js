const crypto = require('crypto');
const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const refundModel = require('../models/refund.model');
const paymentModel = require('../models/payment.model');
const walletService = require('./wallet.service');
const orderClient = require('./order.client');
const platformClient = require('./platform.client');
const { computeRefundReversals } = require('../utils/fees');
const { enrichOrders, enrichOne } = require('./enrich');

const ACTIVE_REFUND_STATUSES = ['requested', 'approved', 'processed'];

async function listRefunds(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await refundModel.list({
    storeId,
    status: query.status || null,
    orderId: query.order_id || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(await enrichOrders(storeId, rows), total, page, limit);
}

async function getRefund(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const refund = await refundModel.findById(id, storeId);
  if (!refund) throw HttpError.notFound('Refund not found.');
  return enrichOne((arr) => enrichOrders(storeId, arr), refund);
}

async function createRefund(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(payload.order_id)) throw HttpError.badRequest('order_id must be a valid id.');
  const amount = intOr(payload.amount_pence, -1);
  if (amount < 1) throw HttpError.badRequest('amount_pence must be 1 or more.');
  const reason = cleanText(payload.reason, 500);
  if (!reason) throw HttpError.badRequest('reason is required.');

  const order = await orderClient.getOrder(storeId, payload.order_id);

  let payment = null;
  if (payload.payment_id) {
    if (!isUuid(payload.payment_id)) throw HttpError.badRequest('payment_id must be a valid id.');
    payment = await paymentModel.findById(payload.payment_id, storeId);
    if (!payment || payment.order_id !== order.id) {
      throw new HttpError(400, 'PAYMENT_NOT_FOUND', 'The payment does not belong to this order.');
    }
  } else {
    payment = await paymentModel.findByOrder(storeId, order.id);
  }

  const refundableBase = payment ? intOr(payment.amount_pence, 0) : intOr(order.total_pence, 0);
  const already = await refundModel.sumForOrder(storeId, order.id, ACTIVE_REFUND_STATUSES);
  const remaining = refundableBase - already;
  if (amount > remaining) {
    throw new HttpError(
      400,
      'REFUND_EXCEEDS_AMOUNT',
      `Only ${Math.max(0, remaining)} pence can still be refunded on this order.`,
      [{ refundable_pence: Math.max(0, remaining), requested_pence: amount }]
    );
  }

  const refund = await refundModel.create({
    id: crypto.randomUUID(),
    store_id: storeId,
    order_id: order.id,
    payment_id: payment ? payment.id : null,
    amount_pence: amount,
    reason,
    status: 'requested',
    notes: cleanText(payload.notes, 500),
    requested_by: auth.id || null,
  });
  return refund;
}

async function approveRefund(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const refund = await refundModel.findById(id, storeId);
  if (!refund) throw HttpError.notFound('Refund not found.');
  if (refund.status !== 'requested') {
    throw new HttpError(409, 'INVALID_STATUS', `A refund in status "${refund.status}" cannot be approved.`);
  }
  return refundModel.update(id, storeId, {
    status: 'approved',
    approved_by: auth.id || null,
    notes: payload.notes !== undefined ? cleanText(payload.notes, 500) : refund.notes,
  });
}

async function rejectRefund(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const refund = await refundModel.findById(id, storeId);
  if (!refund) throw HttpError.notFound('Refund not found.');
  if (refund.status !== 'requested') {
    throw new HttpError(409, 'INVALID_STATUS', `A refund in status "${refund.status}" cannot be rejected.`);
  }
  const note = cleanText(payload.reason || payload.notes, 500);
  return refundModel.update(id, storeId, {
    status: 'rejected',
    approved_by: auth.id || null,
    notes: note || refund.notes,
  });
}

async function listAdminRefunds(query = {}) {
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await refundModel.listAdmin({
    storeId: query.store_id || null,
    status: query.status || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

// Pays the refund back.
// - Wallet refunds go back into the customer wallet atomically.
// - Centralized Stripe refunds call Stripe Refunds API via platform-service with idempotency key.
// - Commission & fixed-fee reversals are calculated from historical payment snapshots.
async function processRefund(auth, id, payload = {}) {
  const isAdmin = auth && auth.role === 'platform_admin';
  const storeId = isAdmin ? (payload.store_id || null) : storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');

  return db.withTransaction(async (client) => {
    const refund = storeId
      ? await refundModel.findById(id, storeId, client, { forUpdate: true })
      : null;
    if (!refund) throw HttpError.notFound('Refund not found.');
    if (refund.status !== 'approved') {
      throw new HttpError(
        409,
        'INVALID_STATUS',
        `A refund in status "${refund.status}" cannot be processed. Approve it first.`
      );
    }

    const payment = refund.payment_id
      ? await paymentModel.findById(refund.payment_id, refund.store_id, client, { forUpdate: true })
      : null;

    let stripeRefundId = refund.stripe_refund_id || null;
    let stripeRefundStatus = refund.stripe_refund_status || null;
    let stripeFeeAdjustment = null;
    let commissionReversal = 0;
    let fixedFeeReversal = 0;

    if (payment && payment.gateway === 'stripe') {
      if (!payment.gateway_payment_id) {
        throw new HttpError(409, 'MISSING_PAYMENT_INTENT', 'This Stripe payment has no PaymentIntent ID.');
      }
      const prior = await refundModel.sumReversalsForPayment(refund.store_id, payment.id, client);
      const groceryCfg = await platformClient.getGroceryConfig({ requireEnabled: false }).catch(() => ({
        refund_commission_on_refund: true,
        refund_fixed_fee_on_full_refund: false,
      }));
      const rev = computeRefundReversals({
        payment,
        refundAmountPence: refund.amount_pence,
        alreadyRefundedPence: prior.refunded_pence,
        alreadyReversedCommissionPence: prior.commission_reversed_pence,
        alreadyReversedFixedFeePence: prior.fixed_fee_reversed_pence,
        refundCommissionOnRefund: groceryCfg.refund_commission_on_refund !== false,
        refundFixedFeeOnFullRefund: Boolean(groceryCfg.refund_fixed_fee_on_full_refund),
      });
      commissionReversal = rev.commission_reversal_pence;
      fixedFeeReversal = rev.fixed_fee_reversal_pence;

      let stripeRefund;
      try {
        stripeRefund = await platformClient.createRefund({
          payment_intent_id: payment.gateway_payment_id,
          amount_pence: refund.amount_pence,
          store_id: refund.store_id,
          order_id: refund.order_id,
          refund_id: refund.id,
          reason: 'requested_by_customer',
          idempotency_key: `cravemart:refund:${refund.id}`,
          environment: payment.stripe_environment || null,
        });
      } catch (err) {
        await refundModel.update(
          id,
          refund.store_id,
          {
            stripe_refund_status: 'failed',
            failure_reason: String(err.message || 'Stripe refund failed').slice(0, 300),
          },
          client
        );
        throw err;
      }

      stripeRefundId = stripeRefund.id;
      stripeRefundStatus = stripeRefund.status || 'succeeded';
      stripeFeeAdjustment = stripeRefund.stripe_fee_adjustment_pence;
      if (stripeRefundStatus === 'failed' || stripeRefundStatus === 'canceled') {
        await refundModel.update(
          id,
          refund.store_id,
          {
            stripe_refund_id: stripeRefundId,
            stripe_refund_status: stripeRefundStatus,
            failure_reason: stripeRefund.failure_reason || 'Stripe refund did not succeed.',
          },
          client
        );
        throw new HttpError(502, 'STRIPE_REFUND_FAILED', stripeRefund.failure_reason || 'Stripe refund failed.');
      }
    }

    if (payment && payment.method === 'wallet' && payment.customer_id) {
      await walletService.creditWithClient(client, refund.store_id, payment.customer_id, refund.amount_pence, {
        type: 'refund',
        referenceType: 'refund',
        referenceId: refund.id,
        note: refund.reason,
        createdBy: auth.id || null,
      });
    }

    const processed = await refundModel.update(
      id,
      refund.store_id,
      {
        status: 'processed',
        processed_by: auth.id || null,
        processed_at: new Date(),
        stripe_refund_id: stripeRefundId,
        stripe_refund_status: stripeRefundStatus,
        commission_reversal_pence: commissionReversal,
        fixed_fee_reversal_pence: fixedFeeReversal,
        stripe_fee_adjustment_pence: stripeFeeAdjustment,
        failure_reason: null,
      },
      client
    );

    if (payment) {
      await paymentModel.addTransaction(
        {
          store_id: refund.store_id,
          payment_id: payment.id,
          type: 'refund',
          status: 'succeeded',
          amount_pence: refund.amount_pence,
          reference: stripeRefundId || refund.id,
          metadata: {
            refund_id: refund.id,
            commission_reversal_pence: commissionReversal,
            fixed_fee_reversal_pence: fixedFeeReversal,
          },
        },
        client
      );
      const refundedTotal = await refundModel.sumForOrder(refund.store_id, refund.order_id, ['processed'], client);
      const paymentStatus = refundedTotal >= intOr(payment.amount_pence, 0) ? 'refunded' : 'partially_refunded';
      await paymentModel.update(payment.id, refund.store_id, { status: paymentStatus }, client);
    }

    const refundedTotal = await refundModel.sumForOrder(refund.store_id, refund.order_id, ['processed'], client);
    const order = await orderClient.getOrder(refund.store_id, refund.order_id);
    const orderStatus =
      refundedTotal >= intOr(order.total_pence, 0) ? 'refunded' : 'partially_refunded';
    await orderClient.setOrderPaymentStatus(refund.store_id, order.id, orderStatus);

    return processed;
  });
}

module.exports = {
  listRefunds,
  listAdminRefunds,
  getRefund,
  createRefund,
  approveRefund,
  rejectRefund,
  processRefund,
};
