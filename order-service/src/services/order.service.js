const crypto = require('crypto');
const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { customerOf } = require('../utils/actors');
const { isUuid } = require('../utils/normalize');
const { uniqueByProduct } = require('../utils/items');
const { includedTax } = require('../utils/tax');
const { cleanText, intOr, numberOrNull } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const orderModel = require('../models/order.model');
const cartModel = require('../models/cart.model');
const couponModel = require('../models/coupon.model');
const zoneModel = require('../models/zone.model');
const deliveryModel = require('../models/delivery.model');
const couponService = require('./coupon.service');
const zoneService = require('./zone.service');
const catalogClient = require('./catalog.client');
const inventoryClient = require('./inventory.client');

function generateOrderNumber() {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  return `ORD-${date}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function loadOrderDetails(orderId, storeId, client) {
  const order = await orderModel.findById(orderId, storeId, client);
  if (!order) throw HttpError.notFound('Order not found.');
  const items = await orderModel.listItems(storeId, orderId, client);
  const history = await orderModel.listHistory(storeId, orderId, client);
  const delivery = await deliveryModel.findLatestByOrder(orderId, storeId, client);
  let deliveryView = null;
  if (delivery) {
    const events = await deliveryModel.listEvents(storeId, delivery.id, client);
    deliveryView = { ...delivery, events };
  }
  return { ...order, items, history, delivery: deliveryView };
}

// ---------- Customer: place order ----------

async function placeOrder(auth, payload = {}) {
  const { customerId, storeId, email, fullName } = customerOf(auth);

  let rawItems;
  let cart = null;
  if (Array.isArray(payload.items) && payload.items.length > 0) {
    rawItems = payload.items;
  } else {
    cart = await cartModel.findActiveByCustomer(storeId, customerId);
    if (!cart) throw new HttpError(400, 'CART_EMPTY', 'Your cart is empty.');
    const cartItems = await cartModel.listItems(cart.id, storeId);
    if (!cartItems.length) throw new HttpError(400, 'CART_EMPTY', 'Your cart is empty.');
    rawItems = cartItems.map((item) => ({
      product_id: item.product_id,
      quantity: item.quantity,
      notes: item.notes,
    }));
  }
  const requested = uniqueByProduct(rawItems, 'items');

  const lines = [];
  for (const item of requested) {
    const quantity = intOr(item.quantity, 0);
    if (quantity < 1 || quantity > 10000) throw HttpError.badRequest('items.quantity must be 1 to 10000.');

    let product;
    try {
      product = await catalogClient.getProduct(storeId, item.product_id);
    } catch (err) {
      if (err.status === 404) {
        throw new HttpError(400, 'PRODUCT_UNAVAILABLE', `Product ${item.product_id} is not available.`);
      }
      throw err;
    }
    if (!product.is_active) {
      throw new HttpError(400, 'PRODUCT_UNAVAILABLE', `Product "${product.name}" is no longer available.`);
    }

    const unitPrice = Number(product.price_pence);
    lines.push({
      product_id: product.id,
      product_name: product.name,
      sku: product.sku ?? null,
      unit: product.unit ?? null,
      quantity,
      unit_price_pence: unitPrice,
      tax_rate: Number(product.tax_rate || 0),
      line_total_pence: unitPrice * quantity,
      notes: cleanText(item.notes, 500),
    });
  }

  const subtotalPence = lines.reduce((sum, line) => sum + line.line_total_pence, 0);
  const taxPence = includedTax(lines);

  const orderType = payload.order_type || (cart ? cart.order_type : 'delivery');
  const postcode = cleanText(payload.postcode, 20);
  let zone = null;
  if (orderType === 'delivery') {
    if (!postcode) throw new HttpError(400, 'POSTCODE_REQUIRED', 'A postcode is required for delivery.');
    const zones = await zoneModel.findActiveZones(storeId);
    zone = zoneService.matchZone(zones, postcode);
    if (!zone) throw new HttpError(400, 'DELIVERY_UNAVAILABLE', 'We do not deliver to this postcode.');
    if (subtotalPence < zone.minimum_order_pence) {
      throw new HttpError(
        400,
        'MINIMUM_ORDER',
        `The minimum order for this delivery zone is ${zone.minimum_order_pence} pence.`
      );
    }
    if (!cleanText(payload.address_line1, 200)) {
      throw new HttpError(400, 'ADDRESS_REQUIRED', 'address_line1 is required for delivery.');
    }
  }

  const paymentMethod = payload.payment_method || null;
  const couponCode =
    payload.coupon_code !== undefined
      ? couponService.normalizeCouponCode(payload.coupon_code)
      : cart && cart.coupon_code
        ? couponService.normalizeCouponCode(cart.coupon_code)
        : null;
  const orderId = crypto.randomUUID();
  const orderNumber = generateOrderNumber();

  // Hold the stock first. Without stock the order is not written.
  await inventoryClient.reserveOrderStock(
    storeId,
    orderId,
    lines.map((line) => ({ product_id: line.product_id, quantity: line.quantity }))
  );

  try {
    return await db.withTransaction(async (client) => {
      let coupon = null;
      let discountPence = 0;
      let deliveryFeePence = 0;

      if (couponCode) {
        coupon = await couponModel.findByCode(storeId, couponCode, client, { forUpdate: true });
        const problem = couponService.couponProblem(coupon, { now: new Date(), subtotalPence });
        if (problem) throw new HttpError(400, problem.code, problem.message);
        if (coupon.per_customer_limit !== null && coupon.per_customer_limit !== undefined) {
          const used = await couponModel.countRedemptions(coupon.id, customerId, client);
          if (used >= coupon.per_customer_limit) {
            throw new HttpError(400, 'COUPON_LIMIT_REACHED', 'You have already used this coupon the maximum number of times.');
          }
        }
        discountPence = couponService.computeDiscount(subtotalPence, coupon);
      }
      if (orderType === 'delivery' && zone) {
        deliveryFeePence = zoneService.deliveryFeeFor(zone, subtotalPence);
      }
      const tipPence = Math.max(0, intOr(payload.tip_pence, 0));
      const totalPence = Math.max(0, subtotalPence - discountPence + deliveryFeePence + tipPence);

      const branchId = isUuid(payload.branch_id) ? payload.branch_id : (isUuid(auth.branchId) ? auth.branchId : null);
      const tillId = isUuid(payload.till_id) ? payload.till_id : null;
      const source = ['online', 'epos', 'app', 'admin'].includes(payload.source) ? payload.source : 'online';
      const clientId = cleanText(payload.client_id, 120);

      const order = await orderModel.createOrder(
        {
          id: orderId,
          store_id: storeId,
          branch_id: branchId,
          till_id: tillId,
          source,
          client_id: clientId,
          order_number: orderNumber,
          customer_id: customerId,
          customer_name: cleanText(payload.customer_name, 120) || cleanText(fullName, 120) || 'Customer',
          customer_email: cleanText(payload.customer_email, 190) || email || null,
          customer_phone: cleanText(payload.customer_phone, 30),
          order_type: orderType,
          status: 'pending',
          payment_status: 'unpaid',
          payment_method: paymentMethod,
          subtotal_pence: subtotalPence,
          discount_pence: discountPence,
          delivery_fee_pence: deliveryFeePence,
          tax_pence: taxPence,
          tip_pence: tipPence,
          total_pence: totalPence,
          coupon_code: coupon ? coupon.code : null,
          zone_id: zone ? zone.id : null,
          address_line1: orderType === 'delivery' ? cleanText(payload.address_line1, 200) : null,
          address_line2: orderType === 'delivery' ? cleanText(payload.address_line2, 200) : null,
          city: orderType === 'delivery' ? cleanText(payload.city, 100) : null,
          postcode: orderType === 'delivery' ? zoneService.normalizePostcode(postcode) : null,
          latitude: orderType === 'delivery' ? numberOrNull(payload.latitude) : null,
          longitude: orderType === 'delivery' ? numberOrNull(payload.longitude) : null,
          customer_note: cleanText(payload.customer_note, 500),
          scheduled_at: payload.scheduled_at || null,
        },
        client
      );

      const items = await orderModel.insertItems(orderId, storeId, lines, client);
      await orderModel.addHistory(
        {
          storeId,
          orderId,
          status: 'pending',
          note: 'Order placed',
          changedByType: 'customer',
          changedById: customerId,
        },
        client
      );
      if (coupon) {
        await couponModel.createRedemption(
          { storeId, couponId: coupon.id, orderId, customerId, discountPence },
          client
        );
        await couponModel.incrementUsed(coupon.id, client);
      }
      if (cart) await cartModel.updateCart(cart.id, storeId, { status: 'converted' }, client);
      const history = await orderModel.listHistory(storeId, orderId, client);
      return { ...order, items, history, delivery: null };
    });
  } catch (err) {
    // The hold is not tied to an order. Give it back so the stock is free.
    try {
      await inventoryClient.releaseOrderStock(storeId, orderId);
    } catch (releaseErr) {
      console.error(
        `[order-service] could not release stock holds for failed order ${orderId}: ${releaseErr.message}`
      );
    }
    throw err;
  }
}

// ---------- Customer: read and cancel own orders ----------

async function listMyOrders(auth, query = {}) {
  const { storeId, customerId } = customerOf(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await orderModel.list({
    storeId,
    customerId,
    status: query.status || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getMyOrder(auth, id) {
  const { storeId, customerId } = customerOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const order = await orderModel.findByIdForCustomer(id, storeId, customerId);
  if (!order) throw HttpError.notFound('Order not found.');
  return loadOrderDetails(order.id, storeId);
}

async function cancelMyOrder(auth, id) {
  const { storeId, customerId } = customerOf(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const order = await orderModel.findByIdForCustomer(id, storeId, customerId);
  if (!order) throw HttpError.notFound('Order not found.');
  if (order.status !== 'pending') {
    throw new HttpError(409, 'INVALID_STATUS', 'This order can no longer be cancelled. Please contact the store.');
  }
  return applyTransition({
    order,
    storeId,
    target: 'cancelled',
    note: 'Cancelled by customer',
    cancelReason: 'Cancelled by customer',
    changedByType: 'customer',
    changedById: customerId,
  });
}

// ---------- Staff: read orders ----------

async function listOrders(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await orderModel.list({
    storeId,
    customerId: query.customer_id || null,
    status: query.status || null,
    paymentStatus: query.payment_status || null,
    orderType: query.order_type || null,
    search: query.search ? String(query.search).trim() : null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getOrder(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return loadOrderDetails(id, storeId);
}

// ---------- Status flow ----------

function staffTransitions(order) {
  switch (order.status) {
    case 'pending':
      return ['confirmed', 'cancelled'];
    case 'confirmed':
      return ['preparing', 'cancelled'];
    case 'preparing':
      return ['ready', 'cancelled'];
    case 'ready':
      // A pickup order is handed over at the counter. A delivery order is completed by the rider.
      return order.order_type === 'pickup' ? ['delivered', 'cancelled'] : ['cancelled'];
    default:
      return [];
  }
}

async function revertCouponForOrder(order, client) {
  const redemption = await couponModel.findRedemptionByOrder(order.store_id, order.id, client);
  if (!redemption) return;
  await couponModel.deleteRedemption(redemption.id, client);
  await couponModel.decrementUsed(redemption.coupon_id, client);
}

// One status change with its stock effect: delivered consumes the hold, cancelled or
// failed releases it. The inventory call runs first and is safe to repeat.
async function applyTransition({
  order,
  storeId,
  target,
  note = null,
  cancelReason = null,
  changedByType,
  changedById,
}) {
  if (target === 'delivered') {
    await inventoryClient.consumeOrderStock(storeId, order.id);
  }
  if (target === 'cancelled' || target === 'failed') {
    await inventoryClient.releaseOrderStock(storeId, order.id);
  }

  return db.withTransaction(async (client) => {
    const locked = await orderModel.findById(order.id, storeId, client, { forUpdate: true });
    if (!locked) throw HttpError.notFound('Order not found.');
    if (locked.status !== order.status) {
      throw new HttpError(409, 'STALE_STATUS', 'The order status changed. Reload and try again.');
    }

    const now = new Date();
    const patch = { status: target };
    if (target === 'confirmed') patch.confirmed_at = now;
    if (target === 'ready') patch.ready_at = now;
    if (target === 'out_for_delivery') patch.out_for_delivery_at = now;
    if (target === 'delivered') patch.delivered_at = now;
    if (target === 'cancelled') {
      patch.cancelled_at = now;
      patch.cancel_reason = cleanText(cancelReason || note, 500);
    }
    if (target === 'failed') {
      patch.cancel_reason = cleanText(cancelReason || note, 500);
    }

    await orderModel.update(order.id, storeId, patch, client);
    await orderModel.addHistory(
      {
        storeId,
        orderId: order.id,
        status: target,
        note: cleanText(note, 500),
        changedByType,
        changedById: changedById || null,
      },
      client
    );
    if (target === 'cancelled' || target === 'failed') await revertCouponForOrder(locked, client);
    return loadOrderDetails(order.id, storeId, client);
  });
}

async function updateStatus(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const order = await orderModel.findById(id, storeId);
  if (!order) throw HttpError.notFound('Order not found.');

  const target = payload.status;
  const allowed = staffTransitions(order);
  if (!allowed.includes(target)) {
    throw new HttpError(
      409,
      'INVALID_TRANSITION',
      `An order in status "${order.status}" cannot change to "${target}".`
    );
  }
  return applyTransition({
    order,
    storeId,
    target,
    note: payload.note || null,
    cancelReason: payload.cancel_reason || null,
    changedByType: auth.isService ? 'system' : 'user',
    changedById: auth.id || null,
  });
}

async function cancelOrder(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  return updateStatus(auth, id, {
    store_id: storeId,
    status: 'cancelled',
    note: payload.reason ? `Cancelled: ${payload.reason}` : 'Cancelled by store',
    cancel_reason: payload.reason || null,
  });
}

// Payment-service and store staff record the payment result here. Stock does not change.
async function setPaymentStatus(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return db.withTransaction(async (client) => {
    const order = await orderModel.findById(id, storeId, client, { forUpdate: true });
    if (!order) throw HttpError.notFound('Order not found.');
    const patch = { payment_status: payload.payment_status };
    if (payload.payment_method !== undefined) patch.payment_method = payload.payment_method || null;
    await orderModel.update(id, storeId, patch, client);
    return loadOrderDetails(id, storeId, client);
  });
}

// Used by the rider delivery flow inside its own transaction.
async function markDelivered(orderId, storeId, { changedByType, changedById, note = null }, client) {
  const order = await orderModel.findById(orderId, storeId, client, { forUpdate: true });
  if (!order) throw HttpError.notFound('Order not found.');
  if (order.status !== 'out_for_delivery') {
    throw new HttpError(409, 'INVALID_STATUS', `An order in status "${order.status}" cannot be delivered.`);
  }
  const now = new Date();
  await orderModel.update(orderId, storeId, { status: 'delivered', delivered_at: now }, client);
  await orderModel.addHistory(
    { storeId, orderId, status: 'delivered', note: cleanText(note, 500), changedByType, changedById },
    client
  );
  return orderModel.findById(orderId, storeId, client);
}

async function markFailed(orderId, storeId, { changedByType, changedById, reason }, client) {
  const order = await orderModel.findById(orderId, storeId, client, { forUpdate: true });
  if (!order) throw HttpError.notFound('Order not found.');
  if (['delivered', 'cancelled', 'failed'].includes(order.status)) {
    throw new HttpError(409, 'INVALID_STATUS', 'This order is already closed.');
  }
  await orderModel.update(orderId, storeId, { status: 'failed', cancel_reason: cleanText(reason, 500) }, client);
  await orderModel.addHistory(
    { storeId, orderId, status: 'failed', note: cleanText(reason, 500), changedByType, changedById },
    client
  );
  await revertCouponForOrder(order, client);
  return orderModel.findById(orderId, storeId, client);
}

module.exports = {
  placeOrder,
  listMyOrders,
  getMyOrder,
  cancelMyOrder,
  listOrders,
  getOrder,
  updateStatus,
  cancelOrder,
  setPaymentStatus,
  applyTransition,
  markDelivered,
  markFailed,
  loadOrderDetails,
};
