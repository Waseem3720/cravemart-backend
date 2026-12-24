// Centralized store settlements for CraveMart's company-owned Stripe account.
// - Only platform_admin may generate, approve, adjust, or mark settlements paid/failed.
// - Store owners/managers have read-only access to their own store settlements & line items.
// - Only unsettled gateway='stripe' payments and processed Stripe refunds are included.
//   Cash, wallet, and store-terminal card payments are excluded.
// - Formula (integer pence):
//   net = gross - commission - fixed_fees - stripe_fees - refunds
//         + commission_reversals + fixed_fee_reversals - disputes + adjustments
const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const settlementModel = require('../models/settlement.model');
const paymentModel = require('../models/payment.model');
const refundModel = require('../models/refund.model');

const SETTLEMENT_STATUSES = ['pending', 'approved', 'processing', 'paid', 'failed'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const ALLOWED_TRANSITIONS = {
  pending: ['approved', 'processing', 'paid', 'failed'],
  approved: ['processing', 'paid', 'failed'],
  processing: ['paid', 'failed'],
  paid: [],
  failed: [],
};

async function listSettlements(auth, query = {}) {
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  if (auth && auth.role === 'platform_admin') {
    const { rows, total } = await settlementModel.listAdmin({
      storeId: query.store_id || null,
      status: query.status || null,
      limit,
      offset,
    });
    return paginated(rows, total, page, limit);
  }
  const storeId = storeIdFor(auth, query);
  const { rows, total } = await settlementModel.list({
    storeId,
    status: query.status || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getSettlement(auth, id, query = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  let settlement;
  if (auth && auth.role === 'platform_admin') {
    settlement = await settlementModel.findByIdAny(id);
  } else {
    const storeId = storeIdFor(auth, query);
    settlement = await settlementModel.findById(id, storeId);
  }
  if (!settlement) throw HttpError.notFound('Settlement not found.');
  const lineItems = await settlementModel.listLineItems(settlement.id);
  return { ...settlement, line_items: lineItems };
}

// Platform Admin only. Generates an atomic, traceable settlement for one store & period.
async function createSettlement(auth, payload = {}) {
  const storeId = payload.store_id;
  if (!storeId || !isUuid(storeId)) {
    throw HttpError.badRequest('store_id must be a valid id.');
  }
  if (!DATE_RE.test(String(payload.period_start || '')) || !DATE_RE.test(String(payload.period_end || ''))) {
    throw HttpError.badRequest('period_start and period_end must use YYYY-MM-DD.');
  }
  if (String(payload.period_end) < String(payload.period_start)) {
    throw HttpError.badRequest('period_end must be on or after period_start.');
  }
  const adjustmentsPence = payload.adjustments_pence !== undefined ? intOr(payload.adjustments_pence, 0) : 0;

  return db.withTransaction(async (client) => {
    // Advisory lock serializes settlement generation per store to prevent overlapping/double runs.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`settlement:${storeId}`]);

    const overlap = await settlementModel.findOverlappingPeriod(
      storeId,
      payload.period_start,
      payload.period_end,
      client
    );
    if (overlap) {
      throw new HttpError(
        409,
        'SETTLEMENT_OVERLAP',
        `A settlement already covers ${overlap.period_start} to ${overlap.period_end}.`
      );
    }

    const payments = await paymentModel.listUnsettledStripeInPeriod(
      storeId,
      payload.period_start,
      payload.period_end,
      client
    );
    const refunds = await refundModel.listUnsettledStripeInPeriod(
      storeId,
      payload.period_start,
      payload.period_end,
      client
    );

    // Block settlement generation if any included Stripe payment still has a pending processing fee
    // unless caller explicitly passes allow_pending_fees: true.
    const pendingFeePayments = payments.filter((p) => p.stripe_fee_status === 'pending');
    if (pendingFeePayments.length > 0 && payload.allow_pending_fees !== true) {
      throw new HttpError(
        409,
        'STRIPE_FEES_PENDING',
        `${pendingFeePayments.length} Stripe payment(s) still have pending processing fees. Reconcile fees first or pass allow_pending_fees.`
      );
    }

    let gross = 0;
    let commission = 0;
    let fixedFees = 0;
    let stripeFees = 0;
    let disputes = 0;
    for (const p of payments) {
      gross += Number(p.amount_pence || 0);
      commission += Number(p.commission_pence || 0);
      fixedFees += Number(p.fixed_fee_pence || 0);
      stripeFees += p.stripe_fee_pence !== null && p.stripe_fee_pence !== undefined ? Number(p.stripe_fee_pence) : 0;
      if (p.dispute_status === 'open' || p.dispute_status === 'lost') {
        disputes += Number(p.disputed_pence || 0);
      }
    }

    let refundsTotal = 0;
    let commReversals = 0;
    let fixedReversals = 0;
    for (const r of refunds) {
      refundsTotal += Number(r.amount_pence || 0);
      commReversals += Number(r.commission_reversal_pence || 0);
      fixedReversals += Number(r.fixed_fee_reversal_pence || 0);
    }

    const net =
      gross -
      commission -
      fixedFees -
      stripeFees -
      refundsTotal +
      commReversals +
      fixedReversals -
      disputes +
      adjustmentsPence;

    const settlement = await settlementModel.create(
      {
        store_id: storeId,
        period_start: payload.period_start,
        period_end: payload.period_end,
        gross_pence: gross,
        commission_pence: commission,
        fixed_fees_pence: fixedFees,
        stripe_fees_pence: stripeFees,
        refunds_pence: refundsTotal,
        commission_reversals_pence: commReversals,
        fixed_fee_reversals_pence: fixedReversals,
        disputes_pence: disputes,
        adjustments_pence: adjustmentsPence,
        net_pence: net,
        payout_method: 'manual_recorded',
        settlement_source: 'stripe_centralized',
        created_by: auth.id || null,
        note: cleanText(payload.note, 500),
      },
      client
    );

    const lineItems = [];
    for (const p of payments) {
      const pStripeFee = p.stripe_fee_pence !== null && p.stripe_fee_pence !== undefined ? Number(p.stripe_fee_pence) : 0;
      const pDispute = p.dispute_status === 'open' || p.dispute_status === 'lost' ? Number(p.disputed_pence || 0) : 0;
      const netImpact =
        Number(p.amount_pence || 0) -
        Number(p.commission_pence || 0) -
        Number(p.fixed_fee_pence || 0) -
        pStripeFee -
        pDispute;
      lineItems.push(
        await settlementModel.insertLineItem(
          {
            settlement_id: settlement.id,
            store_id: storeId,
            item_type: 'payment',
            payment_id: p.id,
            order_id: p.order_id,
            gross_pence: Number(p.amount_pence || 0),
            commission_pence: Number(p.commission_pence || 0),
            fixed_fee_pence: Number(p.fixed_fee_pence || 0),
            stripe_fee_pence: pStripeFee,
            dispute_pence: pDispute,
            net_impact_pence: netImpact,
            description: `Order payment ${p.reference || p.gateway_payment_id || p.id.slice(0, 8)}`,
          },
          client
        )
      );
      await paymentModel.update(p.id, storeId, { settled_in_id: settlement.id }, client);
    }

    for (const r of refunds) {
      const netImpact =
        -Number(r.amount_pence || 0) +
        Number(r.commission_reversal_pence || 0) +
        Number(r.fixed_fee_reversal_pence || 0);
      lineItems.push(
        await settlementModel.insertLineItem(
          {
            settlement_id: settlement.id,
            store_id: storeId,
            item_type: 'refund',
            payment_id: r.payment_id,
            refund_id: r.id,
            order_id: r.order_id,
            refund_pence: Number(r.amount_pence || 0),
            commission_reversal_pence: Number(r.commission_reversal_pence || 0),
            fixed_fee_reversal_pence: Number(r.fixed_fee_reversal_pence || 0),
            net_impact_pence: netImpact,
            description: `Refund: ${r.reason || r.stripe_refund_id || r.id.slice(0, 8)}`,
          },
          client
        )
      );
      await refundModel.update(r.id, storeId, { settled_in_id: settlement.id }, client);
    }

    if (adjustmentsPence !== 0) {
      lineItems.push(
        await settlementModel.insertLineItem(
          {
            settlement_id: settlement.id,
            store_id: storeId,
            item_type: 'adjustment',
            adjustment_pence: adjustmentsPence,
            net_impact_pence: adjustmentsPence,
            description: cleanText(payload.adjustment_note || payload.note, 300) || 'Manual settlement adjustment',
          },
          client
        )
      );
    }

    return { ...settlement, line_items: lineItems };
  });
}

async function setSettlementStatus(auth, id, payload = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const target = payload.status;
  if (!SETTLEMENT_STATUSES.includes(target)) {
    throw HttpError.badRequest(`status must be one of: ${SETTLEMENT_STATUSES.join(', ')}.`);
  }

  return db.withTransaction(async (client) => {
    const settlement = await settlementModel.findByIdAny(id, client, { forUpdate: true });
    if (!settlement) throw HttpError.notFound('Settlement not found.');
    if (!ALLOWED_TRANSITIONS[settlement.status].includes(target)) {
      throw new HttpError(
        409,
        'INVALID_STATUS',
        `A settlement in status "${settlement.status}" cannot change to "${target}".`
      );
    }
    const patch = { status: target };
    if (target === 'approved') {
      patch.approved_by = auth.id || null;
      patch.approved_at = new Date();
    }
    if (target === 'paid') {
      patch.paid_at = new Date();
      patch.payout_method = 'manual_recorded';
    }
    if (payload.reference !== undefined) patch.reference = cleanText(payload.reference, 190);
    if (payload.note !== undefined) patch.note = cleanText(payload.note, 500);
    const updated = await settlementModel.update(id, settlement.store_id, patch, client);
    const lineItems = await settlementModel.listLineItems(id, client);
    return { ...updated, line_items: lineItems };
  });
}

module.exports = {
  SETTLEMENT_STATUSES,
  listSettlements,
  getSettlement,
  createSettlement,
  setSettlementStatus,
};
