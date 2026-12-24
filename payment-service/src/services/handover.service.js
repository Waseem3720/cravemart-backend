const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { riderOf } = require('../utils/actors');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const handoverModel = require('../models/handover.model');
const { enrichRiders, enrichOne } = require('./enrich');

const HANDOVER_STATUSES = ['submitted', 'confirmed', 'rejected'];

async function submitHandover(auth, payload = {}) {
  const { storeId, riderId } = riderOf(auth);
  const amount = intOr(payload.amount_pence, -1);
  if (amount < 1) throw HttpError.badRequest('amount_pence must be 1 or more.');
  const orderCash = payload.order_cash_pence === undefined ? 0 : intOr(payload.order_cash_pence, -1);
  const floatAmount =
    payload.float_amount_pence === undefined ? 0 : intOr(payload.float_amount_pence, -1);
  if (orderCash < 0) throw HttpError.badRequest('order_cash_pence must be 0 or more.');
  if (floatAmount < 0) throw HttpError.badRequest('float_amount_pence must be 0 or more.');
  if (payload.shift_id !== undefined && payload.shift_id !== null && !isUuid(payload.shift_id)) {
    throw HttpError.badRequest('shift_id must be a valid id.');
  }

  const pending = await handoverModel.findSubmittedByRider(storeId, riderId);
  if (pending) {
    throw new HttpError(
      409,
      'HANDOVER_PENDING',
      'You already have a cash handover waiting for store confirmation.'
    );
  }

  try {
    return await handoverModel.create({
      store_id: storeId,
      rider_id: riderId,
      shift_id: payload.shift_id || null,
      amount_pence: amount,
      order_cash_pence: orderCash,
      float_amount_pence: floatAmount,
      reference: cleanText(payload.reference, 190),
      submitted_at: new Date(),
      note: cleanText(payload.note, 500),
    });
  } catch (err) {
    if (err && err.code === '23505') {
      throw new HttpError(
        409,
        'HANDOVER_PENDING',
        'You already have a cash handover waiting for store confirmation.'
      );
    }
    throw err;
  }
}

async function listMyHandovers(auth, query = {}) {
  const { storeId, riderId } = riderOf(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await handoverModel.list({
    storeId,
    riderId,
    status: query.status || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function myHandoverSummary(auth) {
  const { storeId, riderId } = riderOf(auth);
  const summary = await handoverModel.summaryForRider(storeId, riderId);
  const pending = await handoverModel.findSubmittedByRider(storeId, riderId);
  return { ...summary, pending_handover: pending || null };
}

async function listHandovers(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await handoverModel.list({
    storeId,
    riderId: query.rider_id || null,
    status: query.status || null,
    limit,
    offset,
  });
  return paginated(await enrichRiders(rows), total, page, limit);
}

async function getHandover(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const handover = await handoverModel.findById(id, storeId);
  if (!handover) throw HttpError.notFound('Cash handover not found.');
  return enrichOne(enrichRiders, handover);
}

async function confirmHandover(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return db.withTransaction(async (client) => {
    const handover = await handoverModel.findById(id, storeId, client, { forUpdate: true });
    if (!handover) throw HttpError.notFound('Cash handover not found.');
    if (handover.status !== 'submitted') {
      throw new HttpError(
        409,
        'INVALID_STATUS',
        `A cash handover in status "${handover.status}" cannot be confirmed.`
      );
    }
    return handoverModel.update(
      id,
      storeId,
      { status: 'confirmed', confirmed_at: new Date(), confirmed_by: auth.id || null },
      client
    );
  });
}

async function rejectHandover(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const reason = cleanText(payload.reason, 500);
  if (!reason) throw HttpError.badRequest('reason is required.');

  return db.withTransaction(async (client) => {
    const handover = await handoverModel.findById(id, storeId, client, { forUpdate: true });
    if (!handover) throw HttpError.notFound('Cash handover not found.');
    if (handover.status !== 'submitted') {
      throw new HttpError(
        409,
        'INVALID_STATUS',
        `A cash handover in status "${handover.status}" cannot be rejected.`
      );
    }
    return handoverModel.update(
      id,
      storeId,
      { status: 'rejected', confirmed_by: auth.id || null, rejection_reason: reason },
      client
    );
  });
}

module.exports = {
  HANDOVER_STATUSES,
  submitHandover,
  listMyHandovers,
  myHandoverSummary,
  listHandovers,
  getHandover,
  confirmHandover,
  rejectHandover,
};
