const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { riderOf } = require('../utils/actors');
const { isUuid } = require('../utils/normalize');
const { cleanText } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const deliveryModel = require('../models/delivery.model');
const orderModel = require('../models/order.model');
const shiftModel = require('../models/shift.model');
const identityClient = require('./identity.client');
const inventoryClient = require('./inventory.client');
const orderService = require('./order.service');
const { enrichRiders, enrichRider } = require('./enrich');

const ACTIVE_STATUSES = deliveryModel.ACTIVE_STATUSES;

function actorType(auth) {
  return auth.isService ? 'system' : 'user';
}

async function validateRiderForStore(storeId, riderId) {
  let rider;
  try {
    rider = await identityClient.getRider(riderId);
  } catch (err) {
    if (err.status === 404) throw new HttpError(400, 'RIDER_NOT_FOUND', 'Rider not found.');
    throw err;
  }
  if (!rider || rider.store_id !== storeId) {
    throw new HttpError(400, 'RIDER_NOT_FOUND', 'Rider not found in this store.');
  }
  if (rider.status !== 'active') {
    throw new HttpError(400, 'RIDER_UNAVAILABLE', 'This rider account is not active.');
  }
  return rider;
}

// ---------- Staff ----------

async function assignDelivery(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const orderId = payload.order_id;
  const riderId = payload.rider_id;

  const order = await orderModel.findById(orderId, storeId);
  if (!order) throw HttpError.notFound('Order not found.');
  if (order.order_type !== 'delivery') {
    throw new HttpError(400, 'NOT_DELIVERY_ORDER', 'Only delivery orders can be assigned to a rider.');
  }
  if (!['confirmed', 'preparing', 'ready'].includes(order.status)) {
    throw new HttpError(409, 'INVALID_STATUS', 'Confirm the order before you assign a rider.');
  }
  await validateRiderForStore(storeId, riderId);

  return db.withTransaction(async (client) => {
    const locked = await orderModel.findById(orderId, storeId, client, { forUpdate: true });
    if (!locked) throw HttpError.notFound('Order not found.');
    if (locked.status !== order.status) {
      throw new HttpError(409, 'STALE_STATUS', 'The order status changed. Reload and try again.');
    }
    const active = await deliveryModel.findActiveByOrder(orderId, storeId, client);
    if (active) throw new HttpError(409, 'DELIVERY_EXISTS', 'This order already has an active delivery.');

    const delivery = await deliveryModel.create(
      { store_id: storeId, order_id: orderId, rider_id: riderId, assigned_by: auth.id || null },
      client
    );
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: delivery.id,
        status: 'assigned',
        note: 'Rider assigned',
        created_by_type: actorType(auth),
        created_by_id: auth.id || null,
      },
      client
    );
    return delivery;
  });
}

async function listDeliveries(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await deliveryModel.list({
    storeId,
    riderId: query.rider_id || null,
    orderId: query.order_id || null,
    statuses: query.status ? [query.status] : null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(await enrichRiders(rows), total, page, limit);
}

async function getDelivery(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const delivery = await deliveryModel.findById(id, storeId);
  if (!delivery) throw HttpError.notFound('Delivery not found.');
  const events = await deliveryModel.listEvents(storeId, id);
  const enriched = await enrichRider(delivery);
  return { ...enriched, events };
}

async function cancelDelivery(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const delivery = await deliveryModel.findById(id, storeId);
  if (!delivery) throw HttpError.notFound('Delivery not found.');
  if (!['assigned', 'accepted'].includes(delivery.status)) {
    throw new HttpError(409, 'INVALID_STATUS', `A delivery in status "${delivery.status}" cannot be cancelled.`);
  }
  return db.withTransaction(async (client) => {
    const locked = await deliveryModel.findById(id, storeId, client, { forUpdate: true });
    if (!locked) throw HttpError.notFound('Delivery not found.');
    if (!['assigned', 'accepted'].includes(locked.status)) {
      throw new HttpError(409, 'STALE_STATUS', 'The delivery status changed. Reload and try again.');
    }
    await deliveryModel.update(id, storeId, { status: 'cancelled' }, client);
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: id,
        status: 'cancelled',
        note: 'Delivery cancelled by store',
        created_by_type: actorType(auth),
        created_by_id: auth.id || null,
      },
      client
    );
    const updated = await deliveryModel.findById(id, storeId, client);
    const events = await deliveryModel.listEvents(storeId, id, client);
    return { ...updated, events };
  });
}

async function reassignDelivery(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const delivery = await deliveryModel.findById(id, storeId);
  if (!delivery) throw HttpError.notFound('Delivery not found.');
  if (!['assigned', 'accepted'].includes(delivery.status)) {
    throw new HttpError(409, 'INVALID_STATUS', 'Only a delivery that is not picked up can be reassigned.');
  }
  await validateRiderForStore(storeId, payload.rider_id);

  return db.withTransaction(async (client) => {
    const locked = await deliveryModel.findById(id, storeId, client, { forUpdate: true });
    if (!locked) throw HttpError.notFound('Delivery not found.');
    if (!['assigned', 'accepted'].includes(locked.status)) {
      throw new HttpError(409, 'STALE_STATUS', 'The delivery status changed. Reload and try again.');
    }
    await deliveryModel.update(id, storeId, { status: 'cancelled' }, client);
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: id,
        status: 'cancelled',
        note: 'Delivery reassigned to another rider',
        created_by_type: actorType(auth),
        created_by_id: auth.id || null,
      },
      client
    );
    const next = await deliveryModel.create(
      { store_id: storeId, order_id: locked.order_id, rider_id: payload.rider_id, assigned_by: auth.id || null },
      client
    );
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: next.id,
        status: 'assigned',
        note: 'Rider assigned',
        created_by_type: actorType(auth),
        created_by_id: auth.id || null,
      },
      client
    );
    return next;
  });
}

// ---------- Rider ----------

async function listMyDeliveries(auth, query = {}) {
  const { storeId, riderId } = riderOf(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const filter = query.filter || 'active';
  const statuses =
    filter === 'completed' ? ['delivered'] : filter === 'failed' ? ['failed'] : ACTIVE_STATUSES;
  const { rows, total } = await deliveryModel.list({ storeId, riderId, statuses, limit, offset });
  return paginated(rows, total, page, limit);
}

async function getMyDelivery(auth, id) {
  const { storeId, riderId } = riderOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const delivery = await deliveryModel.findById(id, storeId, undefined, { riderId });
  if (!delivery) throw HttpError.notFound('Delivery not found.');
  const events = await deliveryModel.listEvents(storeId, id);
  const order = await orderModel.findById(delivery.order_id, storeId);
  const items = order ? await orderModel.listItems(storeId, delivery.order_id) : [];
  return {
    ...delivery,
    events,
    order: order
      ? {
          id: order.id,
          order_number: order.order_number,
          status: order.status,
          order_type: order.order_type,
          customer_name: order.customer_name,
          customer_phone: order.customer_phone,
          address_line1: order.address_line1,
          address_line2: order.address_line2,
          city: order.city,
          postcode: order.postcode,
          latitude: order.latitude,
          longitude: order.longitude,
          customer_note: order.customer_note,
          payment_method: order.payment_method,
          payment_status: order.payment_status,
          subtotal_pence: order.subtotal_pence,
          discount_pence: order.discount_pence,
          delivery_fee_pence: order.delivery_fee_pence,
          total_pence: order.total_pence,
          items,
        }
      : null,
  };
}

async function acceptDelivery(auth, id) {
  const { storeId, riderId } = riderOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return db.withTransaction(async (client) => {
    const delivery = await deliveryModel.findById(id, storeId, client, { forUpdate: true, riderId });
    if (!delivery) throw HttpError.notFound('Delivery not found.');
    if (delivery.status !== 'assigned') {
      throw new HttpError(409, 'INVALID_STATUS', 'Only a newly assigned delivery can be accepted.');
    }
    if (['delivered', 'cancelled', 'failed'].includes(delivery.order_status)) {
      throw new HttpError(409, 'ORDER_CLOSED', 'This order is no longer active.');
    }
    await deliveryModel.update(id, storeId, { status: 'accepted', accepted_at: new Date() }, client);
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: id,
        status: 'accepted',
        note: 'Delivery accepted by rider',
        created_by_type: 'rider',
        created_by_id: riderId,
      },
      client
    );
    return deliveryModel.findById(id, storeId, client, { riderId });
  });
}

async function pickupDelivery(auth, id) {
  const { storeId, riderId } = riderOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return db.withTransaction(async (client) => {
    const delivery = await deliveryModel.findById(id, storeId, client, { forUpdate: true, riderId });
    if (!delivery) throw HttpError.notFound('Delivery not found.');
    if (!['assigned', 'accepted'].includes(delivery.status)) {
      throw new HttpError(409, 'INVALID_STATUS', 'This delivery cannot be picked up from its current status.');
    }
    const order = await orderModel.findById(delivery.order_id, storeId, client, { forUpdate: true });
    if (!order) throw HttpError.notFound('Order not found.');
    if (order.status !== 'ready') {
      throw new HttpError(409, 'ORDER_NOT_READY', 'The store has not marked this order ready yet.');
    }
    await deliveryModel.update(id, storeId, { status: 'picked_up', picked_up_at: new Date() }, client);
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: id,
        status: 'picked_up',
        note: 'Order picked up by rider',
        created_by_type: 'rider',
        created_by_id: riderId,
      },
      client
    );
    return deliveryModel.findById(id, storeId, client, { riderId });
  });
}

async function startDelivery(auth, id) {
  const { storeId, riderId } = riderOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return db.withTransaction(async (client) => {
    const delivery = await deliveryModel.findById(id, storeId, client, { forUpdate: true, riderId });
    if (!delivery) throw HttpError.notFound('Delivery not found.');
    if (delivery.status !== 'picked_up') {
      throw new HttpError(409, 'INVALID_STATUS', 'Pick up the order before you start the delivery.');
    }
    const order = await orderModel.findById(delivery.order_id, storeId, client, { forUpdate: true });
    if (!order) throw HttpError.notFound('Order not found.');
    if (order.status !== 'ready') {
      throw new HttpError(409, 'INVALID_STATUS', `This order cannot start delivery from status "${order.status}".`);
    }
    const now = new Date();
    await deliveryModel.update(
      id,
      storeId,
      { status: 'out_for_delivery', out_for_delivery_at: now },
      client
    );
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: id,
        status: 'out_for_delivery',
        note: 'Order out for delivery',
        created_by_type: 'rider',
        created_by_id: riderId,
      },
      client
    );
    await orderModel.update(delivery.order_id, storeId, { status: 'out_for_delivery', out_for_delivery_at: now }, client);
    await orderModel.addHistory(
      {
        storeId,
        orderId: delivery.order_id,
        status: 'out_for_delivery',
        note: 'Out for delivery',
        changedByType: 'rider',
        changedById: riderId,
      },
      client
    );
    return deliveryModel.findById(id, storeId, client, { riderId });
  });
}

async function completeDelivery(auth, id, payload = {}) {
  const { storeId, riderId } = riderOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');

  const current = await deliveryModel.findById(id, storeId, undefined, { riderId });
  if (!current) throw HttpError.notFound('Delivery not found.');
  if (current.status !== 'out_for_delivery') {
    throw new HttpError(409, 'INVALID_STATUS', 'Only a delivery on the road can be completed.');
  }
  // Turn the stock hold into a sale first. Safe to repeat when a retry follows.
  await inventoryClient.consumeOrderStock(storeId, current.order_id);

  return db.withTransaction(async (client) => {
    const delivery = await deliveryModel.findById(id, storeId, client, { forUpdate: true, riderId });
    if (!delivery) throw HttpError.notFound('Delivery not found.');
    if (delivery.status !== 'out_for_delivery') {
      throw new HttpError(409, 'STALE_STATUS', 'The delivery status changed. Reload and try again.');
    }
    const note = cleanText(payload.note, 500);
    const now = new Date();
    await deliveryModel.update(
      id,
      storeId,
      {
        status: 'delivered',
        delivered_at: now,
        delivery_note: note,
        delivery_photo: cleanText(payload.photo, 500),
        customer_rating: payload.rating ?? null,
        customer_rating_note: cleanText(payload.rating_note, 500),
      },
      client
    );
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: id,
        status: 'delivered',
        note: note || 'Order delivered',
        created_by_type: 'rider',
        created_by_id: riderId,
      },
      client
    );
    await orderService.markDelivered(
      delivery.order_id,
      storeId,
      { changedByType: 'rider', changedById: riderId, note: note || 'Delivered' },
      client
    );
    const updated = await deliveryModel.findById(id, storeId, client, { riderId });
    return updated;
  });
}

async function failDelivery(auth, id, payload = {}) {
  const { storeId, riderId } = riderOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');

  const current = await deliveryModel.findById(id, storeId, undefined, { riderId });
  if (!current) throw HttpError.notFound('Delivery not found.');
  if (!['picked_up', 'out_for_delivery'].includes(current.status)) {
    throw new HttpError(409, 'INVALID_STATUS', 'A delivery can be marked failed only after pickup.');
  }
  const reason = cleanText(payload.reason, 200);
  const note = cleanText(payload.note, 500);
  const failureText = note ? `${reason}: ${note}` : reason;

  // Give the held stock back first. Safe to repeat when a retry follows.
  await inventoryClient.releaseOrderStock(storeId, current.order_id);

  return db.withTransaction(async (client) => {
    const delivery = await deliveryModel.findById(id, storeId, client, { forUpdate: true, riderId });
    if (!delivery) throw HttpError.notFound('Delivery not found.');
    if (!['picked_up', 'out_for_delivery'].includes(delivery.status)) {
      throw new HttpError(409, 'STALE_STATUS', 'The delivery status changed. Reload and try again.');
    }
    await deliveryModel.update(
      id,
      storeId,
      { status: 'failed', failed_at: new Date(), failure_reason: cleanText(failureText, 500) },
      client
    );
    await deliveryModel.addEvent(
      {
        store_id: storeId,
        delivery_id: id,
        status: 'failed',
        note: cleanText(failureText, 500),
        created_by_type: 'rider',
        created_by_id: riderId,
      },
      client
    );
    await orderService.markFailed(
      delivery.order_id,
      storeId,
      { changedByType: 'rider', changedById: riderId, reason: failureText },
      client
    );
    return deliveryModel.findById(id, storeId, client, { riderId });
  });
}

async function riderDashboard(auth) {
  const { storeId, riderId } = riderOf(auth);
  const counts = await deliveryModel.riderCounts(storeId, riderId);
  const shift = await shiftModel.findOpenByRider(storeId, riderId);
  return {
    assigned_orders_count: counts.active_count,
    delivered_today_count: counts.delivered_today_count,
    active_shift: shift
      ? {
          id: shift.id,
          started_at: shift.started_at,
          opening_float_pence: shift.opening_float_pence,
          float_owner: shift.float_owner,
        }
      : null,
  };
}

module.exports = {
  assignDelivery,
  listDeliveries,
  getDelivery,
  cancelDelivery,
  reassignDelivery,
  listMyDeliveries,
  getMyDelivery,
  acceptDelivery,
  pickupDelivery,
  startDelivery,
  completeDelivery,
  failDelivery,
  riderDashboard,
};
