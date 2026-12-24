const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { customerOf } = require('../utils/actors');
const { includedTax } = require('../utils/tax');
const { cleanText, intOr } = require('../utils/values');
const cartModel = require('../models/cart.model');
const zoneModel = require('../models/zone.model');
const couponModel = require('../models/coupon.model');
const catalogClient = require('./catalog.client');
const couponService = require('./coupon.service');
const zoneService = require('./zone.service');

function cartView(cart) {
  return {
    id: cart.id,
    store_id: cart.store_id,
    customer_id: cart.customer_id,
    order_type: cart.order_type,
    status: cart.status,
    coupon_code: cart.coupon_code,
    created_at: cart.created_at,
    updated_at: cart.updated_at,
  };
}

// Cart with product details and totals (discount, delivery fee, tax).
async function buildCartView(storeId, customerId, { postcode } = {}) {
  const emptyTotals = {
    items_count: 0,
    units_count: 0,
    subtotal_pence: 0,
    discount_pence: 0,
    delivery_fee_pence: 0,
    tax_pence: 0,
    total_pence: 0,
    coupon_code: null,
    coupon_applied: false,
    coupon_error: null,
    postcode: zoneService.normalizePostcode(postcode) || null,
    deliverable: null,
    zone_id: null,
    zone_name: null,
    meets_minimum: null,
  };

  const cart = await cartModel.findActiveByCustomer(storeId, customerId);
  if (!cart) return { cart: null, items: [], totals: emptyTotals };

  const rows = await cartModel.listItems(cart.id, storeId);
  const items = [];
  for (const row of rows) {
    let product = null;
    try {
      product = await catalogClient.getProduct(storeId, row.product_id);
    } catch (err) {
      if (err.status !== 404) throw err;
    }
    const available = Boolean(product && product.is_active);
    const unitPrice = available ? Number(product.price_pence) : 0;
    items.push({
      id: row.id,
      product_id: row.product_id,
      product_name: product ? product.name : null,
      product_slug: product ? product.slug : null,
      image_url: product ? product.image_url : null,
      unit: product ? product.unit : null,
      quantity: row.quantity,
      unit_price_pence: unitPrice,
      tax_rate: available ? Number(product.tax_rate || 0) : 0,
      line_total_pence: unitPrice * row.quantity,
      notes: row.notes,
      available,
    });
  }

  const availableItems = items.filter((item) => item.available);
  const subtotalPence = availableItems.reduce((sum, item) => sum + item.line_total_pence, 0);
  const taxPence = includedTax(availableItems);
  const unitsCount = availableItems.reduce((sum, item) => sum + item.quantity, 0);

  let discountPence = 0;
  let couponApplied = false;
  let couponError = null;
  const couponCode = cart.coupon_code ? couponService.normalizeCouponCode(cart.coupon_code) : null;
  if (couponCode) {
    const coupon = await couponModel.findByCode(storeId, couponCode);
    const problem = couponService.couponProblem(coupon, { now: new Date(), subtotalPence });
    if (problem) {
      couponError = problem.message;
    } else {
      couponApplied = true;
      discountPence = couponService.computeDiscount(subtotalPence, coupon);
    }
  }

  let deliveryFeePence = 0;
  let deliverable = null;
  let zoneId = null;
  let zoneName = null;
  let meetsMinimum = null;
  const pc = zoneService.normalizePostcode(postcode);
  if (cart.order_type === 'delivery' && pc) {
    const zones = await zoneModel.findActiveZones(storeId);
    const zone = zoneService.matchZone(zones, pc);
    deliverable = Boolean(zone);
    if (zone) {
      zoneId = zone.id;
      zoneName = zone.name;
      meetsMinimum = subtotalPence >= zone.minimum_order_pence;
      deliveryFeePence = zoneService.deliveryFeeFor(zone, subtotalPence);
    }
  }

  return {
    cart: cartView(cart),
    items,
    totals: {
      items_count: availableItems.length,
      units_count: unitsCount,
      subtotal_pence: subtotalPence,
      discount_pence: discountPence,
      delivery_fee_pence: deliveryFeePence,
      tax_pence: taxPence,
      total_pence: Math.max(0, subtotalPence - discountPence + deliveryFeePence),
      coupon_code: couponCode,
      coupon_applied: couponApplied,
      coupon_error: couponError,
      postcode: pc || null,
      deliverable,
      zone_id: zoneId,
      zone_name: zoneName,
      meets_minimum: meetsMinimum,
    },
  };
}

async function getCart(auth, query = {}) {
  const { storeId, customerId } = customerOf(auth);
  return buildCartView(storeId, customerId, { postcode: query.postcode });
}

async function addItem(auth, payload = {}, query = {}) {
  const { storeId, customerId } = customerOf(auth);
  const quantity = intOr(payload.quantity, 1);
  if (quantity < 1) throw HttpError.badRequest('quantity must be 1 or more.');

  let product;
  try {
    product = await catalogClient.getProduct(storeId, payload.product_id);
  } catch (err) {
    if (err.status === 404) throw new HttpError(400, 'PRODUCT_UNAVAILABLE', 'This product is not available.');
    throw err;
  }
  if (!product.is_active) {
    throw new HttpError(400, 'PRODUCT_UNAVAILABLE', `Product "${product.name}" is not available.`);
  }

  await db.withTransaction(async (client) => {
    const cart = await cartModel.getOrCreateActive(storeId, customerId, null, client);
    const existing = await cartModel.findItem(cart.id, storeId, payload.product_id, client);
    const next = (existing ? existing.quantity : 0) + quantity;
    if (next > 10000) {
      throw new HttpError(400, 'QUANTITY_LIMIT', 'You can add at most 10000 units of one product.');
    }
    await cartModel.addItem(
      {
        storeId,
        cartId: cart.id,
        productId: payload.product_id,
        quantity,
        notes: cleanText(payload.notes, 500),
      },
      client
    );
  });

  return buildCartView(storeId, customerId, { postcode: query.postcode });
}

async function updateItem(auth, productId, payload = {}, query = {}) {
  const { storeId, customerId } = customerOf(auth);
  const patch = {};
  if (payload.quantity !== undefined) {
    const quantity = intOr(payload.quantity, 0);
    if (quantity < 1 || quantity > 10000) {
      throw HttpError.badRequest('quantity must be 1 to 10000.');
    }
    patch.quantity = quantity;
  }
  if (payload.notes !== undefined) patch.notes = cleanText(payload.notes, 500);
  if (Object.keys(patch).length === 0) throw HttpError.badRequest('Provide quantity or notes.');

  await db.withTransaction(async (client) => {
    const cart = await cartModel.findActiveByCustomer(storeId, customerId, client);
    if (!cart) throw new HttpError(404, 'CART_NOT_FOUND', 'No active cart.');
    const updated = await cartModel.updateItem(cart.id, storeId, productId, patch, client);
    if (!updated) throw new HttpError(404, 'CART_ITEM_NOT_FOUND', 'This product is not in your cart.');
  });

  return buildCartView(storeId, customerId, { postcode: query.postcode });
}

async function removeItem(auth, productId, query = {}) {
  const { storeId, customerId } = customerOf(auth);
  await db.withTransaction(async (client) => {
    const cart = await cartModel.findActiveByCustomer(storeId, customerId, client);
    if (!cart) throw new HttpError(404, 'CART_NOT_FOUND', 'No active cart.');
    const removed = await cartModel.removeItem(cart.id, storeId, productId, client);
    if (!removed) throw new HttpError(404, 'CART_ITEM_NOT_FOUND', 'This product is not in your cart.');
  });
  return buildCartView(storeId, customerId, { postcode: query.postcode });
}

async function updateCart(auth, payload = {}, query = {}) {
  const { storeId, customerId } = customerOf(auth);
  const patch = {};
  if (payload.order_type !== undefined) patch.order_type = payload.order_type;
  if (payload.coupon_code !== undefined) {
    patch.coupon_code =
      payload.coupon_code === null || payload.coupon_code === ''
        ? null
        : couponService.normalizeCouponCode(payload.coupon_code);
  }
  if (Object.keys(patch).length === 0) throw HttpError.badRequest('Provide order_type or coupon_code.');

  await db.withTransaction(async (client) => {
    const cart = await cartModel.getOrCreateActive(storeId, customerId, patch.order_type || null, client);
    await cartModel.updateCart(cart.id, storeId, patch, client);
  });

  return buildCartView(storeId, customerId, { postcode: query.postcode });
}

async function abandonCart(auth) {
  const { storeId, customerId } = customerOf(auth);
  const cart = await cartModel.findActiveByCustomer(storeId, customerId);
  if (!cart) throw new HttpError(404, 'CART_NOT_FOUND', 'No active cart.');
  const updated = await cartModel.updateCart(cart.id, storeId, { status: 'abandoned' });
  return { cart_id: updated.id, status: updated.status };
}

module.exports = { getCart, addItem, updateItem, removeItem, updateCart, abandonCart, buildCartView };
