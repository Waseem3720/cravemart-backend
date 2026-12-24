const { body, param, query, validationResult } = require('express-validator');
const HttpError = require('../utils/http-error');

const MOVEMENT_TYPES = [
  'opening',
  'purchase_receipt',
  'sale',
  'return',
  'adjustment',
  'wastage',
  'reservation_release',
];
const ADJUSTMENT_TYPES = ['adjustment', 'wastage', 'return'];
const RESERVATION_STATUSES = ['reserved', 'released', 'consumed'];

function validate(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  const details = errors.array().map((e) => ({ field: e.path || e.param, message: e.msg }));
  return next(HttpError.validation('Validation failed.', details));
}

const uuid = (field, location = 'body', required = false) => {
  const chain =
    location === 'query' ? query(field) : location === 'body' ? body(field) : param(field);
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

// Store reference for public storefront requests.
const storeRefQueryRules = [
  query('store_slug').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  query('store_id').optional({ nullable: true }).isString().trim(),
];

const storeQueryRule = query('store_id').optional().isUUID().withMessage('store_id must be a valid id.');
const storeBodyRule = body('store_id').optional().isUUID().withMessage('store_id must be a valid id.');

// ---------- Public availability ----------

const availabilityRules = [
  ...storeRefQueryRules,
  query('product_id').optional({ nullable: true }).isUUID().withMessage('product_id must be a valid id.'),
  query('product_ids').optional({ nullable: true }).isString().trim().isLength({ max: 4000 }),
  validate,
];

// ---------- Stock levels ----------

const levelListRules = [
  ...paginationRules,
  optionalBool('low_stock', 'query'),
  optionalBool('track_stock', 'query'),
  storeQueryRule,
  validate,
];

const lowStockListRules = [...paginationRules, storeQueryRule, validate];

const levelParamRules = [uuid('productId', 'param', true), storeQueryRule, validate];

const createLevelRules = [
  uuid('product_id', 'body', true),
  body('quantity_on_hand')
    .optional()
    .isInt({ min: 0, max: 100000000 })
    .withMessage('quantity_on_hand must be a whole number, 0 or more.')
    .toInt(),
  body('reorder_level')
    .optional()
    .isInt({ min: 0, max: 100000000 })
    .withMessage('reorder_level must be a whole number, 0 or more.')
    .toInt(),
  body('reorder_quantity')
    .optional()
    .isInt({ min: 0, max: 100000000 })
    .withMessage('reorder_quantity must be a whole number, 0 or more.')
    .toInt(),
  body('track_stock').optional().isBoolean().withMessage('track_stock must be true or false.').toBoolean(),
  storeBodyRule,
  validate,
];

const updateLevelRules = [
  body('reorder_level')
    .optional()
    .isInt({ min: 0, max: 100000000 })
    .withMessage('reorder_level must be a whole number, 0 or more.')
    .toInt(),
  body('reorder_quantity')
    .optional()
    .isInt({ min: 0, max: 100000000 })
    .withMessage('reorder_quantity must be a whole number, 0 or more.')
    .toInt(),
  body('track_stock').optional().isBoolean().withMessage('track_stock must be true or false.').toBoolean(),
  storeBodyRule,
  validate,
];

// ---------- Stock changes ----------

const adjustRules = [
  uuid('product_id', 'body', true),
  body('movement_type')
    .exists({ values: 'falsy' })
    .withMessage('movement_type is required.')
    .isIn(ADJUSTMENT_TYPES)
    .withMessage(`movement_type must be one of: ${ADJUSTMENT_TYPES.join(', ')}.`),
  body('quantity_change')
    .exists({ values: 'undefined' })
    .withMessage('quantity_change is required.')
    .isInt({ min: -100000000, max: 100000000 })
    .withMessage('quantity_change must be a whole number.')
    .toInt()
    .custom((value) => Number(value) !== 0)
    .withMessage('quantity_change must not be 0.'),
  body('reason').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  body('note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('reference_type').optional({ nullable: true }).isString().trim().isLength({ max: 40 }),
  uuid('reference_id', 'body'),
  storeBodyRule,
  validate,
];

const wastageRules = [
  uuid('product_id', 'body', true),
  body('quantity')
    .exists({ values: 'undefined' })
    .withMessage('quantity is required.')
    .isInt({ min: 1, max: 100000000 })
    .withMessage('quantity must be a whole number, 1 or more.')
    .toInt(),
  body('reason').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  body('note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  storeBodyRule,
  validate,
];

const stockTakeRules = [
  body('counts').isArray({ min: 1, max: 500 }).withMessage('counts must be an array of 1 to 500 entries.'),
  uuid('counts.*.product_id', 'body', true),
  body('counts.*.counted_quantity')
    .exists({ values: 'undefined' })
    .withMessage('counts.counted_quantity is required.')
    .isInt({ min: 0, max: 100000000 })
    .withMessage('counts.counted_quantity must be a whole number, 0 or more.')
    .toInt(),
  body('note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  storeBodyRule,
  validate,
];

// Called by procurement-service when goods arrive. Staff with owner or manager role can also use it.
const receiptRules = [
  uuid('receipt_id', 'body', true),
  body('items').isArray({ min: 1, max: 500 }).withMessage('items must be an array of 1 to 500 entries.'),
  uuid('items.*.product_id', 'body', true),
  body('items.*.quantity')
    .exists({ values: 'undefined' })
    .withMessage('items.quantity is required.')
    .isInt({ min: 1, max: 100000000 })
    .withMessage('items.quantity must be a whole number, 1 or more.')
    .toInt(),
  body('note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  uuid('received_by', 'body'),
  storeBodyRule,
  validate,
];

// ---------- Stock movements ledger ----------

const movementListRules = [
  ...paginationRules,
  uuid('product_id', 'query'),
  query('movement_type')
    .optional()
    .isIn(MOVEMENT_TYPES)
    .withMessage(`movement_type must be one of: ${MOVEMENT_TYPES.join(', ')}.`),
  query('reference_type').optional().isString().trim().isLength({ max: 40 }),
  uuid('reference_id', 'query'),
  query('from').optional({ nullable: true }).isISO8601().withMessage('from must be an ISO date.'),
  query('to').optional({ nullable: true }).isISO8601().withMessage('to must be an ISO date.'),
  storeQueryRule,
  validate,
];

const movementIdParamRules = [uuid('id', 'param', true), storeQueryRule, validate];

// ---------- Stock reservations ----------

const reservationListRules = [
  ...paginationRules,
  uuid('order_id', 'query'),
  uuid('product_id', 'query'),
  query('status')
    .optional()
    .isIn(RESERVATION_STATUSES)
    .withMessage(`status must be one of: ${RESERVATION_STATUSES.join(', ')}.`),
  storeQueryRule,
  validate,
];

const reservationIdParamRules = [uuid('id', 'param', true), storeQueryRule, validate];

const orderReservationRules = [
  uuid('orderId', 'param', true),
  query('status')
    .optional()
    .isIn(RESERVATION_STATUSES)
    .withMessage(`status must be one of: ${RESERVATION_STATUSES.join(', ')}.`),
  storeQueryRule,
  validate,
];

const orderIdActionRules = [uuid('orderId', 'param', true), storeBodyRule, validate];

// Holds stock for an order. Called by order-service on checkout, or by POS staff.
const reserveRules = [
  uuid('order_id', 'body', true),
  body('items').isArray({ min: 1, max: 200 }).withMessage('items must be an array of 1 to 200 entries.'),
  uuid('items.*.product_id', 'body', true),
  body('items.*.quantity')
    .exists({ values: 'undefined' })
    .withMessage('items.quantity is required.')
    .isInt({ min: 1, max: 1000000 })
    .withMessage('items.quantity must be a whole number, 1 or more.')
    .toInt(),
  storeBodyRule,
  validate,
];

module.exports = {
  MOVEMENT_TYPES,
  ADJUSTMENT_TYPES,
  RESERVATION_STATUSES,
  validate,
  availabilityRules,
  levelListRules,
  lowStockListRules,
  levelParamRules,
  createLevelRules,
  updateLevelRules,
  adjustRules,
  wastageRules,
  stockTakeRules,
  receiptRules,
  movementListRules,
  movementIdParamRules,
  reservationListRules,
  reservationIdParamRules,
  orderReservationRules,
  orderIdActionRules,
  reserveRules,
};
