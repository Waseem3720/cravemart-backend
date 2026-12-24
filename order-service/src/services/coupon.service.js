const couponModel = require('../models/coupon.model');
const identityClient = require('./identity.client');
const { customerOf } = require('../utils/actors');
const { storeIdFor, parseBool } = require('../utils/store-scope');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const { cleanText, intOr, boolOr } = require('../utils/values');

function normalizeCouponCode(value) {
  const code = String(value || '').trim().toUpperCase().slice(0, 40);
  return code || null;
}

// Rules for coupon use. Returns null when the coupon can be used, or a code and message.
function couponProblem(coupon, { now = new Date(), subtotalPence = 0 } = {}) {
  if (!coupon) return { code: 'COUPON_NOT_FOUND', message: 'Coupon code was not found.' };
  if (!coupon.is_active) return { code: 'COUPON_INACTIVE', message: 'This coupon is not active.' };
  if (coupon.starts_at && new Date(coupon.starts_at).getTime() > now.getTime()) {
    return { code: 'COUPON_NOT_STARTED', message: 'This coupon is not active yet.' };
  }
  if (coupon.ends_at && new Date(coupon.ends_at).getTime() < now.getTime()) {
    return { code: 'COUPON_EXPIRED', message: 'This coupon has expired.' };
  }
  if (coupon.usage_limit !== null && coupon.usage_limit !== undefined && coupon.used_count >= coupon.usage_limit) {
    return { code: 'COUPON_USED_UP', message: 'This coupon has been used up.' };
  }
  if (subtotalPence < Number(coupon.min_order_pence || 0)) {
    return {
      code: 'COUPON_MIN_ORDER',
      message: `This coupon needs a subtotal of at least ${coupon.min_order_pence} pence.`,
    };
  }
  if (coupon.discount_type === 'percentage' && (coupon.discount_value < 1 || coupon.discount_value > 100)) {
    return { code: 'COUPON_INVALID', message: 'This coupon is not valid.' };
  }
  return null;
}

function computeDiscount(subtotalPence, coupon) {
  if (!coupon || subtotalPence <= 0) return 0;
  let discount =
    coupon.discount_type === 'percentage'
      ? Math.floor((subtotalPence * Number(coupon.discount_value)) / 100)
      : Math.trunc(Number(coupon.discount_value));
  if (coupon.max_discount_pence !== null && coupon.max_discount_pence !== undefined) {
    discount = Math.min(discount, Number(coupon.max_discount_pence));
  }
  return Math.max(0, Math.min(discount, subtotalPence));
}

function publicCouponView(coupon) {
  return {
    id: coupon.id,
    code: coupon.code,
    description: coupon.description,
    discount_type: coupon.discount_type,
    discount_value: coupon.discount_value,
    min_order_pence: coupon.min_order_pence,
    max_discount_pence: coupon.max_discount_pence,
    starts_at: coupon.starts_at,
    ends_at: coupon.ends_at,
  };
}

// ---------- Public ----------

async function publicCoupons(query = {}) {
  const store = await identityClient.resolvePublicStore(query);
  const rows = await couponModel.listPublic(store.id);
  return { store_id: store.id, items: rows.map(publicCouponView) };
}

// ---------- Customer ----------

async function validateCoupon(auth, payload = {}) {
  const { storeId, customerId } = customerOf(auth);
  const code = normalizeCouponCode(payload.code);
  if (!code) throw HttpError.badRequest('code is required.');
  const subtotalPence = intOr(payload.subtotal_pence, 0);
  const coupon = await couponModel.findByCode(storeId, code);
  const problem = couponProblem(coupon, { now: new Date(), subtotalPence });
  if (problem) throw new HttpError(400, problem.code, problem.message);
  if (coupon.per_customer_limit !== null && coupon.per_customer_limit !== undefined) {
    const used = await couponModel.countRedemptions(coupon.id, customerId);
    if (used >= coupon.per_customer_limit) {
      throw new HttpError(400, 'COUPON_LIMIT_REACHED', 'You have already used this coupon the maximum number of times.');
    }
  }
  return { ...publicCouponView(coupon), valid: true, discount_pence: computeDiscount(subtotalPence, coupon) };
}

// ---------- Staff ----------

async function listCoupons(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await couponModel.list({
    storeId,
    search: query.search ? String(query.search).trim() : null,
    isActive: parseBool(query.is_active),
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getCoupon(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const coupon = await couponModel.findById(id, storeId);
  if (!coupon) throw HttpError.notFound('Coupon not found.');
  return coupon;
}

function couponData(payload, { partial = false } = {}) {
  const data = {};
  const nullableInt = (value) => (value === null || value === undefined || value === '' ? null : intOr(value));

  if (!partial || payload.code !== undefined) data.code = normalizeCouponCode(payload.code);
  if (!partial || payload.description !== undefined) data.description = cleanText(payload.description, 300);
  if (!partial || payload.discount_type !== undefined) data.discount_type = payload.discount_type;
  if (!partial || payload.discount_value !== undefined) data.discount_value = intOr(payload.discount_value, 0);
  if (!partial || payload.min_order_pence !== undefined) data.min_order_pence = intOr(payload.min_order_pence, 0);
  if (!partial || payload.max_discount_pence !== undefined) data.max_discount_pence = nullableInt(payload.max_discount_pence);
  if (!partial || payload.usage_limit !== undefined) data.usage_limit = nullableInt(payload.usage_limit);
  if (!partial || payload.per_customer_limit !== undefined) data.per_customer_limit = nullableInt(payload.per_customer_limit);
  if (!partial || payload.starts_at !== undefined) data.starts_at = payload.starts_at || null;
  if (!partial || payload.ends_at !== undefined) data.ends_at = payload.ends_at || null;
  if (!partial || payload.is_active !== undefined) data.is_active = boolOr(payload.is_active, true);
  return data;
}

function assertCouponValues(data) {
  if (data.discount_type === 'percentage' && (data.discount_value < 1 || data.discount_value > 100)) {
    throw HttpError.validation('Validation failed.', [
      { field: 'discount_value', message: 'A percentage coupon needs discount_value from 1 to 100.' },
    ]);
  }
  if (data.starts_at && data.ends_at && new Date(data.ends_at).getTime() <= new Date(data.starts_at).getTime()) {
    throw HttpError.validation('Validation failed.', [
      { field: 'ends_at', message: 'ends_at must be after starts_at.' },
    ]);
  }
}

async function createCoupon(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const data = couponData(payload);
  if (!data.code) throw HttpError.badRequest('code is required.');
  assertCouponValues(data);
  if (await couponModel.findByCode(storeId, data.code)) {
    throw new HttpError(409, 'COUPON_CODE_IN_USE', 'A coupon with this code already exists.');
  }
  return couponModel.create({ ...data, store_id: storeId });
}

async function updateCoupon(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await couponModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Coupon not found.');

  const data = couponData(payload, { partial: true });
  if (Object.keys(data).length === 0) throw HttpError.badRequest('Provide at least one field to update.');
  assertCouponValues({ ...existing, ...data });
  if (data.code !== undefined) {
    if (!data.code) throw HttpError.badRequest('code must not be empty.');
    const clash = await couponModel.findByCode(storeId, data.code);
    if (clash && clash.id !== existing.id) {
      throw new HttpError(409, 'COUPON_CODE_IN_USE', 'A coupon with this code already exists.');
    }
  }
  return couponModel.update(id, storeId, data);
}

async function deleteCoupon(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await couponModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Coupon not found.');
  const redemptions = await couponModel.countAllRedemptions(id);
  if (redemptions > 0) {
    throw new HttpError(
      409,
      'COUPON_IN_USE',
      'This coupon has redemptions. Set is_active to false to stop it instead.'
    );
  }
  await couponModel.remove(id, storeId);
  return { deleted: true };
}

module.exports = {
  normalizeCouponCode,
  couponProblem,
  computeDiscount,
  publicCoupons,
  validateCoupon,
  listCoupons,
  getCoupon,
  createCoupon,
  updateCoupon,
  deleteCoupon,
};
