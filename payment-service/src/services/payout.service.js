const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { riderOf } = require('../utils/actors');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const payoutModel = require('../models/payout.model');
const tipModel = require('../models/tip.model');
const settingsModel = require('../models/settings.model');
const identityClient = require('./identity.client');
const orderClient = require('./order.client');
const { enrichRiders, enrichOne } = require('./enrich');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function checkPeriod(periodStart, periodEnd) {
  if (!DATE_RE.test(String(periodStart || '')) || !DATE_RE.test(String(periodEnd || ''))) {
    throw HttpError.badRequest('period_start and period_end must use YYYY-MM-DD.');
  }
  if (String(periodEnd) < String(periodStart)) {
    throw HttpError.badRequest('period_end must be on or after period_start.');
  }
}

async function listPayouts(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await payoutModel.list({
    storeId,
    riderId: query.rider_id || null,
    status: query.status || null,
    limit,
    offset,
  });
  return paginated(await enrichRiders(rows), total, page, limit);
}

async function getPayout(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const payout = await payoutModel.findById(id, storeId);
  if (!payout) throw HttpError.notFound('Rider payout not found.');
  return enrichOne(enrichRiders, payout);
}

// Builds a payout from the pay policy, delivered deliveries in order-service
// and confirmed tips in this service.
async function createPayout(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(payload.rider_id)) throw HttpError.badRequest('rider_id must be a valid id.');
  checkPeriod(payload.period_start, payload.period_end);

  let rider;
  try {
    rider = await identityClient.getRider(payload.rider_id);
  } catch (err) {
    if (err.status === 404) throw new HttpError(400, 'RIDER_NOT_FOUND', 'Rider not found.');
    throw err;
  }
  if (!rider || rider.store_id !== storeId) {
    throw new HttpError(400, 'RIDER_NOT_FOUND', 'Rider not found in this store.');
  }

  const overlap = await payoutModel.findOverlapping(
    storeId,
    payload.rider_id,
    payload.period_start,
    payload.period_end
  );
  if (overlap) {
    throw new HttpError(
      409,
      'PAYOUT_EXISTS',
      `A payout for this rider already covers ${overlap.period_start} to ${overlap.period_end}.`
    );
  }

  const bonus = payload.bonus_pence === undefined ? 0 : intOr(payload.bonus_pence, -1);
  const deductions =
    payload.deductions_pence === undefined ? 0 : intOr(payload.deductions_pence, -1);
  if (bonus < 0) throw HttpError.badRequest('bonus_pence must be 0 or more.');
  if (deductions < 0) throw HttpError.badRequest('deductions_pence must be 0 or more.');

  const policy = await settingsModel.getRiderPayPolicy(storeId);
  const deliveriesCount = await orderClient.countDeliveredDeliveries(
    storeId,
    payload.rider_id,
    payload.period_start,
    payload.period_end
  );
  const deliveryPay = deliveriesCount * intOr(policy.pay_per_delivery_pence, 0);
  const tipsPence = policy.tips_kept_by_rider
    ? await tipModel.sumForRiderInPeriod(storeId, payload.rider_id, payload.period_start, payload.period_end)
    : 0;
  const total = deliveryPay + tipsPence + bonus - deductions;
  if (total < 0) {
    throw new HttpError(
      400,
      'NEGATIVE_PAYOUT',
      'The deductions are more than the pay for this period.',
      [{ delivery_pay_pence: deliveryPay, tips_pence: tipsPence, bonus_pence: bonus, deductions_pence: deductions }]
    );
  }

  return payoutModel.create({
    store_id: storeId,
    rider_id: payload.rider_id,
    period_start: payload.period_start,
    period_end: payload.period_end,
    deliveries_count: deliveriesCount,
    delivery_pay_pence: deliveryPay,
    tips_pence: tipsPence,
    bonus_pence: bonus,
    deductions_pence: deductions,
    total_pence: total,
    note: cleanText(payload.note, 500),
  });
}

async function approvePayout(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const payout = await payoutModel.findById(id, storeId);
  if (!payout) throw HttpError.notFound('Rider payout not found.');
  if (payout.status !== 'pending') {
    throw new HttpError(409, 'INVALID_STATUS', `A payout in status "${payout.status}" cannot be approved.`);
  }
  return payoutModel.update(id, storeId, {
    status: 'approved',
    note: payload.note !== undefined ? cleanText(payload.note, 500) : payout.note,
  });
}

async function payPayout(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const payout = await payoutModel.findById(id, storeId);
  if (!payout) throw HttpError.notFound('Rider payout not found.');
  if (payout.status !== 'approved') {
    throw new HttpError(409, 'INVALID_STATUS', `A payout in status "${payout.status}" cannot be paid. Approve it first.`);
  }
  const note = cleanText(payload.note, 500);
  return payoutModel.update(id, storeId, {
    status: 'paid',
    paid_at: new Date(),
    paid_by: auth.id || null,
    reference: cleanText(payload.reference, 190),
    note: note || payout.note,
  });
}

async function cancelPayout(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const payout = await payoutModel.findById(id, storeId);
  if (!payout) throw HttpError.notFound('Rider payout not found.');
  if (!['pending', 'approved'].includes(payout.status)) {
    throw new HttpError(409, 'INVALID_STATUS', `A payout in status "${payout.status}" cannot be cancelled.`);
  }
  const reason = cleanText(payload.reason, 500);
  return payoutModel.update(id, storeId, {
    status: 'cancelled',
    note: reason || payout.note,
  });
}

async function listMyPayouts(auth, query = {}) {
  const { storeId, riderId } = riderOf(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await payoutModel.list({
    storeId,
    riderId,
    status: query.status || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function myPayoutSummary(auth) {
  const { storeId, riderId } = riderOf(auth);
  const summary = await payoutModel.summaryForRider(storeId, riderId);
  const policy = await settingsModel.getRiderPayPolicy(storeId);
  return {
    ...summary,
    policy: {
      pay_per_delivery_pence: Number(policy.pay_per_delivery_pence),
      tips_kept_by_rider: policy.tips_kept_by_rider,
    },
  };
}

module.exports = {
  listPayouts,
  getPayout,
  createPayout,
  approvePayout,
  payPayout,
  cancelPayout,
  listMyPayouts,
  myPayoutSummary,
};
