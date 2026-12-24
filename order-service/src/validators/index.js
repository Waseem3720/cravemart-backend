const { body, param, query, validationResult } = require('express-validator');
const HttpError = require('../utils/http-error');

const ORDER_STATUSES = ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled', 'failed'];
const PAYMENT_STATUSES = ['unpaid', 'paid', 'refunded', 'partially_refunded'];
const PAYMENT_METHODS = ['card', 'cash', 'online', 'wallet'];
const DELIVERY_STATUSES = ['assigned', 'accepted', 'picked_up', 'out_for_delivery', 'delivered', 'failed', 'cancelled'];
const SHIFT_STATUSES = ['open', 'closed'];

function validate(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  const details = errors.array().map((e) => ({ field: e.path || e.param, message: e.msg }));
  return next(HttpError.validation('Validation failed.', details));
}

const uuid = (field, location = 'body', required = false) => {
  const chain = location === 'query' ? query(field) : location === 'body' ? body(field) : param(field);
  const base = required
    ? chain.exists({ values: 'falsy' }).withMessage(`${field} is required.`)
    : chain.optional({ nullable: true });
  return base.isUUID().withMessage(`${field} must be a valid id.`);
};

const optionalBool = (field, location = 'body') =>
  (location === 'query' ? query(field) : body(field))
    .optional()
    .isIn(['true', 'false', true, false])
    .withMessage(`${field} must be true or false.`);

const paginationRules = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 200 }),
];

const storeRefQueryRules = [
  query('store_slug').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  query('store_id').optional({ nullable: true }).isString().trim(),
];

const storeQueryRule = query('store_id').optional().isUUID().withMessage('store_id must be a valid id.');
const storeBodyRule = body('store_id').optional().isUUID().withMessage('store_id must be a valid id.');

const idParamRules = [uuid('id', 'param', true), storeQueryRule, validate];
const idWithStoreBodyRules = [uuid('id', 'param', true), storeBodyRule, validate];
const plainIdParamRules = [uuid('id', 'param', true), validate];

const DATE_RULE = (chain) => chain.optional().isString().trim().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('date must use YYYY-MM-DD.');

// ---------- Zones ----------

const publicZoneCheckRules = [
  ...storeRefQueryRules,
  query('postcode').exists({ values: 'falsy' }).withMessage('postcode is required.').isString().trim().isLength({ min: 2, max: 20 }),
  query('subtotal_pence').optional().isInt({ min: 0, max: 100000000 }).withMessage('subtotal_pence must be a whole number, 0 or more.').toInt(),
  validate,
];

const zoneListRules = [...paginationRules, optionalBool('is_active', 'query'), storeQueryRule, validate];

const zoneFields = (required) => [
  required
    ? body('name').exists({ values: 'falsy' }).withMessage('name is required.').isString().trim().isLength({ min: 1, max: 100 })
    : body('name').optional().isString().trim().isLength({ min: 1, max: 100 }),
  required
    ? body('postcode_prefixes').isArray({ min: 1, max: 50 }).withMessage('postcode_prefixes must be an array of 1 to 50 prefixes.')
    : body('postcode_prefixes').optional().isArray({ min: 1, max: 50 }).withMessage('postcode_prefixes must be an array of 1 to 50 prefixes.'),
  body('postcode_prefixes.*').optional().isString().trim().isLength({ min: 1, max: 12 }).withMessage('Each postcode prefix must be 1 to 12 characters.'),
  body('delivery_fee_pence').optional().isInt({ min: 0, max: 100000000 }).withMessage('delivery_fee_pence must be a whole number, 0 or more.').toInt(),
  body('free_delivery_threshold_pence').optional({ nullable: true }).isInt({ min: 0, max: 100000000 }).withMessage('free_delivery_threshold_pence must be a whole number, 0 or more.').toInt(),
  body('minimum_order_pence').optional().isInt({ min: 0, max: 100000000 }).withMessage('minimum_order_pence must be a whole number, 0 or more.').toInt(),
  body('estimated_minutes').optional({ nullable: true }).isInt({ min: 0, max: 100000 }).withMessage('estimated_minutes must be a whole number, 0 or more.').toInt(),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.').toBoolean(),
  storeBodyRule,
  validate,
];

const createZoneRules = zoneFields(true);
const updateZoneRules = zoneFields(false);

// ---------- Coupons ----------

const publicCouponsRules = [...storeRefQueryRules, validate];

const validateCouponRules = [
  body('code').exists({ values: 'falsy' }).withMessage('code is required.').isString().trim().isLength({ max: 40 }),
  body('subtotal_pence').exists({ values: 'undefined' }).withMessage('subtotal_pence is required.').isInt({ min: 0, max: 100000000 }).withMessage('subtotal_pence must be a whole number, 0 or more.').toInt(),
  validate,
];

const couponListRules = [
  ...paginationRules,
  query('search').optional().isString().trim().isLength({ max: 100 }),
  optionalBool('is_active', 'query'),
  storeQueryRule,
  validate,
];

const couponFields = (required) => [
  required
    ? body('code').exists({ values: 'falsy' }).withMessage('code is required.').isString().trim().isLength({ min: 3, max: 40 }).withMessage('code must be 3 to 40 characters.').matches(/^[A-Za-z0-9_-]+$/).withMessage('code must use letters, numbers, hyphens or underscores.')
    : body('code').optional().isString().trim().isLength({ min: 3, max: 40 }).withMessage('code must be 3 to 40 characters.').matches(/^[A-Za-z0-9_-]+$/).withMessage('code must use letters, numbers, hyphens or underscores.'),
  body('description').optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  required
    ? body('discount_type').exists({ values: 'falsy' }).withMessage('discount_type is required.').isIn(['percentage', 'fixed']).withMessage('discount_type must be percentage or fixed.')
    : body('discount_type').optional().isIn(['percentage', 'fixed']).withMessage('discount_type must be percentage or fixed.'),
  required
    ? body('discount_value').exists({ values: 'undefined' }).withMessage('discount_value is required.').isInt({ min: 1, max: 100000000 }).withMessage('discount_value must be a whole number, 1 or more.').toInt()
    : body('discount_value').optional().isInt({ min: 1, max: 100000000 }).withMessage('discount_value must be a whole number, 1 or more.').toInt(),
  body('min_order_pence').optional().isInt({ min: 0, max: 100000000 }).withMessage('min_order_pence must be a whole number, 0 or more.').toInt(),
  body('max_discount_pence').optional({ nullable: true }).isInt({ min: 0, max: 100000000 }).withMessage('max_discount_pence must be a whole number, 0 or more.').toInt(),
  body('usage_limit').optional({ nullable: true }).isInt({ min: 1, max: 1000000 }).withMessage('usage_limit must be 1 to 1000000, or null for no limit.').toInt(),
  body('per_customer_limit').optional({ nullable: true }).isInt({ min: 1, max: 1000000 }).withMessage('per_customer_limit must be 1 to 1000000, or null for no limit.').toInt(),
  body('starts_at').optional({ nullable: true }).isISO8601().withMessage('starts_at must be an ISO date.'),
  body('ends_at').optional({ nullable: true }).isISO8601().withMessage('ends_at must be an ISO date.'),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.').toBoolean(),
  storeBodyRule,
  validate,
];

const createCouponRules = couponFields(true);
const updateCouponRules = couponFields(false);

// ---------- Cart ----------

const cartGetRules = [query('postcode').optional({ nullable: true }).isString().trim().isLength({ max: 20 }), validate];

const cartUpdateRules = [
  body('order_type').optional().isIn(['delivery', 'pickup']).withMessage('order_type must be delivery or pickup.'),
  body('coupon_code').optional({ nullable: true }).isString().trim().isLength({ max: 40 }),
  validate,
];

const addCartItemRules = [
  uuid('product_id', 'body', true),
  body('quantity').optional().isInt({ min: 1, max: 10000 }).withMessage('quantity must be a whole number, 1 to 10000.').toInt(),
  body('notes').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  validate,
];

const updateCartItemRules = [
  uuid('productId', 'param', true),
  body('quantity').optional().isInt({ min: 1, max: 10000 }).withMessage('quantity must be a whole number, 1 to 10000.').toInt(),
  body('notes').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  validate,
];

const cartItemParamRules = [uuid('productId', 'param', true), validate];

// ---------- Orders ----------

const placeOrderRules = [
  body('items').optional().isArray({ min: 1, max: 200 }).withMessage('items must be an array of 1 to 200 entries.'),
  uuid('items.*.product_id', 'body', true),
  body('items.*.quantity').exists({ values: 'undefined' }).withMessage('items.quantity is required.').isInt({ min: 1, max: 10000 }).withMessage('items.quantity must be a whole number, 1 to 10000.').toInt(),
  body('items.*.notes').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('order_type').optional().isIn(['delivery', 'pickup']).withMessage('order_type must be delivery or pickup.'),
  body('customer_name').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  body('customer_email').optional({ nullable: true }).isEmail().withMessage('customer_email must be a valid email.').isLength({ max: 190 }),
  body('customer_phone').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('address_line1').optional({ nullable: true }).isString().trim().isLength({ max: 200 }),
  body('address_line2').optional({ nullable: true }).isString().trim().isLength({ max: 200 }),
  body('city').optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body('postcode').optional({ nullable: true }).isString().trim().isLength({ max: 20 }),
  body('latitude').optional({ nullable: true }).isFloat({ min: -90, max: 90 }).withMessage('latitude must be between -90 and 90.'),
  body('longitude').optional({ nullable: true }).isFloat({ min: -180, max: 180 }).withMessage('longitude must be between -180 and 180.'),
  body('customer_note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('payment_method').optional({ nullable: true }).isIn(PAYMENT_METHODS).withMessage(`payment_method must be one of: ${PAYMENT_METHODS.join(', ')}.`),
  body('coupon_code').optional({ nullable: true }).isString().trim().isLength({ max: 40 }),
  body('scheduled_at').optional({ nullable: true }).isISO8601().withMessage('scheduled_at must be an ISO date.'),
  validate,
];

const myOrdersRules = [
  ...paginationRules,
  query('status').optional().isIn(ORDER_STATUSES).withMessage(`status must be one of: ${ORDER_STATUSES.join(', ')}.`),
  validate,
];

const listOrdersRules = [
  ...paginationRules,
  query('status').optional().isIn(ORDER_STATUSES).withMessage(`status must be one of: ${ORDER_STATUSES.join(', ')}.`),
  query('payment_status').optional().isIn(PAYMENT_STATUSES).withMessage(`payment_status must be one of: ${PAYMENT_STATUSES.join(', ')}.`),
  query('order_type').optional().isIn(['delivery', 'pickup']).withMessage('order_type must be delivery or pickup.'),
  uuid('customer_id', 'query'),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('from').optional({ nullable: true }).isISO8601().withMessage('from must be an ISO date.'),
  query('to').optional({ nullable: true }).isISO8601().withMessage('to must be an ISO date.'),
  storeQueryRule,
  validate,
];

const orderStatusRules = [
  uuid('id', 'param', true),
  body('status').exists({ values: 'falsy' }).withMessage('status is required.').isIn(ORDER_STATUSES).withMessage(`status must be one of: ${ORDER_STATUSES.join(', ')}.`),
  body('note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  storeBodyRule,
  validate,
];

const orderCancelRules = [
  uuid('id', 'param', true),
  body('reason').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  storeBodyRule,
  validate,
];

const orderPaymentRules = [
  uuid('id', 'param', true),
  body('payment_status').exists({ values: 'falsy' }).withMessage('payment_status is required.').isIn(PAYMENT_STATUSES).withMessage(`payment_status must be one of: ${PAYMENT_STATUSES.join(', ')}.`),
  body('payment_method').optional({ nullable: true }).isIn(PAYMENT_METHODS).withMessage(`payment_method must be one of: ${PAYMENT_METHODS.join(', ')}.`),
  storeBodyRule,
  validate,
];

// ---------- Deliveries ----------

const assignDeliveryRules = [uuid('order_id', 'body', true), uuid('rider_id', 'body', true), storeBodyRule, validate];

const deliveryListRules = [
  ...paginationRules,
  uuid('rider_id', 'query'),
  uuid('order_id', 'query'),
  query('status').optional().isIn(DELIVERY_STATUSES).withMessage(`status must be one of: ${DELIVERY_STATUSES.join(', ')}.`),
  query('from').optional().isISO8601().withMessage('from must be an ISO date.'),
  query('to').optional().isISO8601().withMessage('to must be an ISO date.'),
  storeQueryRule,
  validate,
];

const myDeliveriesRules = [
  ...paginationRules,
  query('filter').optional().isIn(['active', 'completed', 'failed']).withMessage('filter must be active, completed or failed.'),
  validate,
];

const completeDeliveryRules = [
  uuid('id', 'param', true),
  body('note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('photo').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('rating').optional({ nullable: true }).isInt({ min: 1, max: 5 }).withMessage('rating must be 1 to 5.').toInt(),
  body('rating_note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  validate,
];

const failDeliveryRules = [
  uuid('id', 'param', true),
  body('reason').exists({ values: 'falsy' }).withMessage('reason is required.').isString().trim().isLength({ min: 2, max: 200 }),
  body('note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  validate,
];

const reassignDeliveryRules = [uuid('id', 'param', true), uuid('rider_id', 'body', true), storeBodyRule, validate];

// ---------- Rider shifts ----------

const startShiftRules = [
  body('opening_float_pence').optional().isInt({ min: 0, max: 100000000 }).withMessage('opening_float_pence must be a whole number, 0 or more.').toInt(),
  body('float_owner').optional().isIn(['rider', 'restaurant']).withMessage('float_owner must be rider or restaurant.'),
  validate,
];

const endShiftRules = [
  body('actual_closing_pence').exists({ values: 'undefined' }).withMessage('actual_closing_pence is required.').isInt({ min: 0, max: 100000000 }).withMessage('actual_closing_pence must be a whole number, 0 or more.').toInt(),
  body('closing_note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  validate,
];

const myShiftsRules = [
  ...paginationRules,
  query('status').optional().isIn(SHIFT_STATUSES).withMessage(`status must be one of: ${SHIFT_STATUSES.join(', ')}.`),
  DATE_RULE(query('date')),
  validate,
];

const listShiftsRules = [
  ...paginationRules,
  uuid('rider_id', 'query'),
  query('status').optional().isIn(SHIFT_STATUSES).withMessage(`status must be one of: ${SHIFT_STATUSES.join(', ')}.`),
  DATE_RULE(query('date')),
  storeQueryRule,
  validate,
];

module.exports = {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  DELIVERY_STATUSES,
  validate,
  idParamRules,
  idWithStoreBodyRules,
  plainIdParamRules,
  publicZoneCheckRules,
  zoneListRules,
  createZoneRules,
  updateZoneRules,
  publicCouponsRules,
  validateCouponRules,
  couponListRules,
  createCouponRules,
  updateCouponRules,
  cartGetRules,
  cartUpdateRules,
  addCartItemRules,
  updateCartItemRules,
  cartItemParamRules,
  placeOrderRules,
  myOrdersRules,
  listOrdersRules,
  orderStatusRules,
  orderCancelRules,
  orderPaymentRules,
  assignDeliveryRules,
  deliveryListRules,
  myDeliveriesRules,
  completeDeliveryRules,
  failDeliveryRules,
  reassignDeliveryRules,
  startShiftRules,
  endShiftRules,
  myShiftsRules,
  listShiftsRules,
};
