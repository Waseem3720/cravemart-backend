const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { customerOf, riderOf } = require('../utils/actors');
const { isUuid } = require('../utils/normalize');
const { intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const tipModel = require('../models/tip.model');
const orderClient = require('./order.client');
const { enrichTips, enrichOne } = require('./enrich');

const TIP_METHODS = ['cash', 'online'];

async function createTip(auth, payload = {}) {
  const { storeId, customerId } = customerOf(auth);
  if (!isUuid(payload.order_id)) throw HttpError.badRequest('order_id must be a valid id.');
  const amount = intOr(payload.amount_pence, -1);
  if (amount < 1) throw HttpError.badRequest('amount_pence must be 1 or more.');
  const method = payload.method;
  if (!TIP_METHODS.includes(method)) {
    throw HttpError.badRequest(`method must be one of: ${TIP_METHODS.join(', ')}.`);
  }

  const order = await orderClient.getOrder(storeId, payload.order_id);
  if (order.customer_id !== customerId) throw HttpError.notFound('Order not found.');
  if (order.status !== 'delivered') {
    throw new HttpError(409, 'ORDER_NOT_DELIVERED', 'You can add a tip after the order is delivered.');
  }

  const existing = await tipModel.findByOrder(storeId, order.id);
  if (existing) {
    throw new HttpError(409, 'TIP_EXISTS', 'This order already has a tip.');
  }

  const delivery = order.delivery || null;
  return tipModel.create({
    store_id: storeId,
    order_id: order.id,
    delivery_id: delivery ? delivery.id : null,
    rider_id: delivery ? delivery.rider_id : null,
    customer_id: customerId,
    amount_pence: amount,
    method,
    status: 'confirmed',
  });
}

async function listTips(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await tipModel.list({
    storeId,
    riderId: query.rider_id || null,
    status: query.status || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(await enrichTips(storeId, rows), total, page, limit);
}

async function getTip(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const tip = await tipModel.findById(id, storeId);
  if (!tip) throw HttpError.notFound('Tip not found.');
  return enrichOne((arr) => enrichTips(storeId, arr), tip);
}

async function tipsSummary(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  return tipModel.summary(storeId, {
    riderId: query.rider_id || null,
    from: query.from || null,
    to: query.to || null,
  });
}

async function listMyTips(auth, query = {}) {
  const { storeId, riderId } = riderOf(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await tipModel.list({
    storeId,
    riderId,
    status: null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function myTipSummary(auth, query = {}) {
  const { storeId, riderId } = riderOf(auth);
  const summary = await tipModel.summary(storeId, {
    riderId,
    from: query.from || null,
    to: query.to || null,
  });
  return {
    count: summary.count,
    total_pence: summary.total_pence,
    cash_pence: summary.cash_pence,
    online_pence: summary.online_pence,
  };
}

module.exports = {
  createTip,
  listTips,
  getTip,
  tipsSummary,
  listMyTips,
  myTipSummary,
};
