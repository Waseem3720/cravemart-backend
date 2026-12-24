const { body, param, query, validationResult } = require('express-validator');
const HttpError = require('../utils/http-error');

const SUPPLIER_STATUSES = ['active', 'inactive'];
const PO_STATUSES = ['draft', 'ordered', 'partially_received', 'received', 'cancelled'];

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

const storeQueryRule = query('store_id').optional().isUUID().withMessage('store_id must be a valid id.');
const storeBodyRule = body('store_id').optional().isUUID().withMessage('store_id must be a valid id.');

const idParamRules = [uuid('id', 'param', true), storeQueryRule, validate];
const idWithStoreBodyRules = [uuid('id', 'param', true), storeBodyRule, validate];
const plainIdParamRules = [uuid('id', 'param', true), validate];

const DATE_QUERY_RULE = (chain) =>
  chain.optional().isISO8601().withMessage('date must be an ISO date.');
const DATE_FIELD_RULE = (chain) =>
  chain
    .optional({ nullable: true })
    .isString()
    .trim()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('date must use YYYY-MM-DD.');

const money = (chain, field) =>
  chain
    .optional()
    .isInt({ min: 0, max: 1000000000 })
    .withMessage(`${field} must be a whole number, 0 or more.`)
    .toInt();

// ---------- Suppliers ----------

const supplierListRules = [
  ...paginationRules,
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('status').optional().isIn(SUPPLIER_STATUSES).withMessage(`status must be one of: ${SUPPLIER_STATUSES.join(', ')}.`),
  storeQueryRule,
  validate,
];

const supplierFields = (required) => [
  required
    ? body('name').exists({ values: 'falsy' }).withMessage('name is required.').isString().trim().isLength({ min: 1, max: 150 })
    : body('name').optional().isString().trim().isLength({ min: 1, max: 150 }),
  body('contact_person').optional({ nullable: true }).isString().trim().isLength({ max: 150 }),
  body('email').optional({ nullable: true }).isEmail().withMessage('email must be a valid email.').isLength({ max: 190 }),
  body('phone').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('address_line1').optional({ nullable: true }).isString().trim().isLength({ max: 250 }),
  body('city').optional({ nullable: true }).isString().trim().isLength({ max: 100 }),
  body('postcode').optional({ nullable: true }).isString().trim().isLength({ max: 20 }),
  body('payment_terms').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  body('lead_time_days').optional({ nullable: true }).isInt({ min: 0, max: 3650 }).withMessage('lead_time_days must be 0 or more.').toInt(),
  body('notes').optional({ nullable: true }).isString().trim().isLength({ max: 1000 }),
  body('status').optional().isIn(SUPPLIER_STATUSES).withMessage(`status must be one of: ${SUPPLIER_STATUSES.join(', ')}.`),
  storeBodyRule,
  validate,
];

const createSupplierRules = supplierFields(true);
const updateSupplierRules = supplierFields(false);

const supplierProductListRules = [uuid('id', 'param', true), storeQueryRule, validate];
const supplierProductParamRules = [
  uuid('id', 'param', true),
  uuid('productId', 'param', true),
  storeQueryRule,
  validate,
];

const addSupplierProductRules = [
  uuid('id', 'param', true),
  uuid('product_id', 'body', true),
  body('supplier_sku').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  body('purchase_price_pence')
    .exists({ values: 'undefined' })
    .withMessage('purchase_price_pence is required.')
    .isInt({ min: 0, max: 1000000000 })
    .withMessage('purchase_price_pence must be a whole number, 0 or more.')
    .toInt(),
  body('pack_size').optional().isInt({ min: 1, max: 1000000 }).withMessage('pack_size must be 1 or more.').toInt(),
  body('min_order_quantity').optional().isInt({ min: 1, max: 1000000 }).withMessage('min_order_quantity must be 1 or more.').toInt(),
  body('is_preferred').optional().isBoolean().withMessage('is_preferred must be true or false.').toBoolean(),
  storeBodyRule,
  validate,
];

const updateSupplierProductRules = [
  uuid('id', 'param', true),
  uuid('productId', 'param', true),
  body('supplier_sku').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  money(body('purchase_price_pence'), 'purchase_price_pence'),
  body('pack_size').optional().isInt({ min: 1, max: 1000000 }).withMessage('pack_size must be 1 or more.').toInt(),
  body('min_order_quantity').optional().isInt({ min: 1, max: 1000000 }).withMessage('min_order_quantity must be 1 or more.').toInt(),
  body('is_preferred').optional().isBoolean().withMessage('is_preferred must be true or false.').toBoolean(),
  storeBodyRule,
  validate,
];

// ---------- Purchase orders ----------

const poListRules = [
  ...paginationRules,
  query('status').optional().isIn(PO_STATUSES).withMessage(`status must be one of: ${PO_STATUSES.join(', ')}.`),
  uuid('supplier_id', 'query'),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  storeQueryRule,
  validate,
];

const poSummaryRules = [storeQueryRule, validate];

const poItemRules = [
  uuid('items.*.product_id', 'body', true),
  body('items.*.quantity_ordered').optional().isInt({ min: 1, max: 1000000 }).withMessage('quantity_ordered must be 1 to 1000000.').toInt(),
  body('items.*.quantity').optional().isInt({ min: 1, max: 1000000 }).withMessage('quantity must be 1 to 1000000.').toInt(),
  money(body('items.*.unit_cost_pence'), 'unit_cost_pence'),
];

const createPurchaseOrderRules = [
  uuid('supplier_id', 'body', true),
  DATE_FIELD_RULE(body('expected_at')),
  money(body('tax_pence'), 'tax_pence'),
  body('notes').optional({ nullable: true }).isString().trim().isLength({ max: 1000 }),
  body('items').isArray({ min: 1, max: 200 }).withMessage('items must be an array of 1 to 200 entries.'),
  ...poItemRules,
  storeBodyRule,
  validate,
];

const updatePurchaseOrderRules = [
  uuid('id', 'param', true),
  uuid('supplier_id', 'body'),
  DATE_FIELD_RULE(body('expected_at')),
  money(body('tax_pence'), 'tax_pence'),
  body('notes').optional({ nullable: true }).isString().trim().isLength({ max: 1000 }),
  body('items').optional().isArray({ min: 1, max: 200 }).withMessage('items must be an array of 1 to 200 entries.'),
  uuid('items.*.product_id', 'body'),
  body('items.*.quantity_ordered').optional().isInt({ min: 1, max: 1000000 }).withMessage('quantity_ordered must be 1 to 1000000.').toInt(),
  body('items.*.quantity').optional().isInt({ min: 1, max: 1000000 }).withMessage('quantity must be 1 to 1000000.').toInt(),
  money(body('items.*.unit_cost_pence'), 'unit_cost_pence'),
  storeBodyRule,
  validate,
];

const markOrderedRules = [
  uuid('id', 'param', true),
  DATE_FIELD_RULE(body('expected_at')),
  body('notes').optional({ nullable: true }).isString().trim().isLength({ max: 1000 }),
  storeBodyRule,
  validate,
];

const cancelPurchaseOrderRules = [
  uuid('id', 'param', true),
  body('reason').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  storeBodyRule,
  validate,
];

// ---------- Purchase receipts ----------

const receiptListRules = [
  ...paginationRules,
  uuid('purchase_order_id', 'query'),
  uuid('supplier_id', 'query'),
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  storeQueryRule,
  validate,
];

const createReceiptRules = [
  uuid('purchase_order_id', 'body', true),
  body('note').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('received_by').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  body('received_at').optional({ nullable: true }).isISO8601().withMessage('received_at must be an ISO date.'),
  body('items').isArray({ min: 1, max: 200 }).withMessage('items must be an array of 1 to 200 entries.'),
  uuid('items.*.purchase_order_item_id', 'body'),
  uuid('items.*.product_id', 'body'),
  body('items.*.quantity')
    .exists({ values: 'undefined' })
    .withMessage('items.quantity is required.')
    .isInt({ min: 1, max: 1000000 })
    .withMessage('items.quantity must be 1 to 1000000.')
    .toInt(),
  storeBodyRule,
  validate,
];

module.exports = {
  SUPPLIER_STATUSES,
  PO_STATUSES,
  validate,
  idParamRules,
  idWithStoreBodyRules,
  plainIdParamRules,
  supplierListRules,
  createSupplierRules,
  updateSupplierRules,
  supplierProductListRules,
  supplierProductParamRules,
  addSupplierProductRules,
  updateSupplierProductRules,
  poListRules,
  poSummaryRules,
  createPurchaseOrderRules,
  updatePurchaseOrderRules,
  markOrderedRules,
  cancelPurchaseOrderRules,
  receiptListRules,
  createReceiptRules,
};
