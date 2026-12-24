const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { riderOf } = require('../utils/actors');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const shiftModel = require('../models/shift.model');
const deliveryModel = require('../models/delivery.model');
const identityClient = require('./identity.client');
const { enrichRiders, enrichRider } = require('./enrich');

async function assertActiveRider(riderId) {
  let rider;
  try {
    rider = await identityClient.getRider(riderId);
  } catch (err) {
    if (err.status === 404) throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This rider account is not active.');
    throw err;
  }
  if (!rider || rider.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This rider account is not active.');
  }
  return rider;
}

async function startShift(auth, payload = {}) {
  const { storeId, riderId } = riderOf(auth);
  await assertActiveRider(riderId);
  const openingFloat = intOr(payload.opening_float_pence, 0);
  const floatOwner = payload.float_owner === 'restaurant' ? 'restaurant' : 'rider';

  return db.withTransaction(async (client) => {
    const open = await shiftModel.findOpenByRider(storeId, riderId, client);
    if (open) throw new HttpError(409, 'SHIFT_ALREADY_OPEN', 'You already have an open shift.');
    try {
      return await shiftModel.create(
        {
          store_id: storeId,
          rider_id: riderId,
          opening_float_pence: openingFloat,
          float_owner: floatOwner,
        },
        client
      );
    } catch (err) {
      if (err && err.code === '23505') {
        throw new HttpError(409, 'SHIFT_ALREADY_OPEN', 'You already have an open shift.');
      }
      throw err;
    }
  });
}

async function endShift(auth, payload = {}) {
  const { storeId, riderId } = riderOf(auth);
  const actualClosing = intOr(payload.actual_closing_pence, 0);
  if (actualClosing < 0) throw HttpError.badRequest('actual_closing_pence must be 0 or more.');

  return db.withTransaction(async (client) => {
    const shift = await shiftModel.findOpenByRider(storeId, riderId, client, { forUpdate: true });
    if (!shift) throw new HttpError(404, 'NO_OPEN_SHIFT', 'You have no open shift.');

    const inProgress = await deliveryModel.countInProgress(storeId, riderId, client);
    if (inProgress > 0) {
      throw new HttpError(409, 'ACTIVE_DELIVERIES', 'Complete your active deliveries before you end the shift.');
    }

    const endedAt = new Date();
    const stats = await deliveryModel.shiftStats(storeId, riderId, shift.started_at, endedAt, client);
    const cashCollected = Number(stats.cash_collected_pence || 0);
    const expectedClosing = shift.opening_float_pence + cashCollected;

    return shiftModel.closeShift(
      shift.id,
      {
        ended_at: endedAt,
        orders_delivered: Number(stats.orders_delivered || 0),
        cash_collected_pence: cashCollected,
        expected_closing_pence: expectedClosing,
        actual_closing_pence: actualClosing,
        variance_pence: actualClosing - expectedClosing,
        z_number: `RZ-${endedAt.getTime()}`,
        closing_note: cleanText(payload.closing_note, 500),
      },
      client
    );
  });
}

async function currentShift(auth) {
  const { storeId, riderId } = riderOf(auth);
  const shift = await shiftModel.findOpenByRider(storeId, riderId);
  return shift;
}

async function xReport(auth) {
  const { storeId, riderId } = riderOf(auth);
  const shift = await shiftModel.findOpenByRider(storeId, riderId);
  if (!shift) throw new HttpError(404, 'NO_OPEN_SHIFT', 'You have no open shift.');
  const stats = await deliveryModel.shiftStats(storeId, riderId, shift.started_at, null);
  return {
    shift_id: shift.id,
    started_at: shift.started_at,
    opening_float_pence: shift.opening_float_pence,
    float_owner: shift.float_owner,
    orders_delivered: Number(stats.orders_delivered || 0),
    cash_collected_pence: Number(stats.cash_collected_pence || 0),
    expected_closing_pence: shift.opening_float_pence + Number(stats.cash_collected_pence || 0),
    generated_at: new Date().toISOString(),
  };
}

async function listMyShifts(auth, query = {}) {
  const { storeId, riderId } = riderOf(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await shiftModel.list({
    storeId,
    riderId,
    status: query.status || null,
    date: query.date || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getMyShift(auth, id) {
  const { storeId, riderId } = riderOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const shift = await shiftModel.findById(id, storeId);
  if (!shift || shift.rider_id !== riderId) throw HttpError.notFound('Shift not found.');
  return shift;
}

// ---------- Staff ----------

async function listShifts(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await shiftModel.list({
    storeId,
    riderId: query.rider_id || null,
    status: query.status || null,
    date: query.date || null,
    limit,
    offset,
  });
  return paginated(await enrichRiders(rows), total, page, limit);
}

async function getShift(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const shift = await shiftModel.findById(id, storeId);
  if (!shift) throw HttpError.notFound('Shift not found.');
  return enrichRider(shift);
}

module.exports = {
  startShift,
  endShift,
  currentShift,
  xReport,
  listMyShifts,
  getMyShift,
  listShifts,
  getShift,
};
