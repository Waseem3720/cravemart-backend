const { body, param, query, validationResult } = require('express-validator');
const HttpError = require('../utils/http-error');

const PAYMENT_METHODS = ['card', 'cash', 'online', 'wallet'];
const PAYMENT_GATEWAYS = ['stripe', 'internal', 'cash'];
const PAYMENT_STATUSES = ['pending', 'processing', 'authorized', 'captured', 'failed', 'cancelled', 'refunded', 'partially_refunded'];
const STRIPE_FEE_STATUSES = ['not_applicable', 'pending', 'actual', 'unavailable'];
const REFUND_STATUSES = ['requested', 'approved', 'rejected', 'processed'];
const TIP_METHODS = ['cash', 'online'];
const TIP_STATUSES = ['pending', 'confirmed', 'cancelled'];
const HANDOVER_STATUSES = ['submitted', 'confirmed', 'rejected'];
const PAYOUT_STATUSES = ['pending', 'approved', 'paid', 'cancelled'];
const SETTLEMENT_STATUSES = ['pending', 'approved', 'processing', 'paid', 'failed'];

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

const optionalBool = (field) =>
  body(field)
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

const DATE_QUERY_RULE = (chain) => chain.optional().isISO8601().withMessage('date must be an ISO date.');
const DATE_DAY_RULE = (chain, field, required = false) => {
  const base = required
    ? chain.exists({ values: 'falsy' }).withMessage(`${field} is required.`)
    : chain.optional({ nullable: true });
  return base
    .isString()
    .trim()
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage(`${field} must use YYYY-MM-DD.`);
};

const money = (chain, field, { required = false, min = 0 } = {}) => {
  const base = required
    ? chain.exists({ values: 'undefined' }).withMessage(`${field} is required.`)
    : chain.optional();
  return base
    .isInt({ min, max: 1000000000 })
    .withMessage(`${field} must be a whole number, ${min} or more.`)
    .toInt();
};

const shortText = (field, max) =>
  body(field).optional({ nullable: true }).isString().trim().isLength({ max });

// ---------- Payments ----------

const createPaymentRules = [
  uuid('order_id', 'body', true),
  body('method').exists({ values: 'falsy' }).withMessage('method is required.').isIn(PAYMENT_METHODS).withMessage(`method must be one of: ${PAYMENT_METHODS.join(', ')}.`),
  money(body('amount_pence'), 'amount_pence', { min: 1 }),
  body('gateway').optional().isIn(PAYMENT_GATEWAYS).withMessage(`gateway must be one of: ${PAYMENT_GATEWAYS.join(', ')}.`),
  shortText('reference', 190),
  shortText('gateway_payment_id', 190),
  uuid('customer_id', 'body'),
  storeBodyRule,
  validate,
];

const listPaymentsRules = [
  ...paginationRules,
  query('status').optional().isIn(PAYMENT_STATUSES).withMessage(`status must be one of: ${PAYMENT_STATUSES.join(', ')}.`),
  query('method').optional().isIn(PAYMENT_METHODS).withMessage(`method must be one of: ${PAYMENT_METHODS.join(', ')}.`),
  uuid('order_id', 'query'),
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  storeQueryRule,
  validate,
];

const paymentSummaryRules = [
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  storeQueryRule,
  validate,
];

const capturePaymentRules = [
  uuid('id', 'param', true),
  shortText('reference', 190),
  shortText('gateway_payment_id', 190),
  storeBodyRule,
  validate,
];

const failPaymentRules = [
  uuid('id', 'param', true),
  shortText('failure_reason', 300),
  shortText('reason', 300),
  storeBodyRule,
  validate,
];

// ---------- Refunds ----------

const refundListRules = [
  ...paginationRules,
  query('status').optional().isIn(REFUND_STATUSES).withMessage(`status must be one of: ${REFUND_STATUSES.join(', ')}.`),
  uuid('order_id', 'query'),
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  storeQueryRule,
  validate,
];

const createRefundRules = [
  uuid('order_id', 'body', true),
  money(body('amount_pence'), 'amount_pence', { required: true, min: 1 }),
  body('reason').exists({ values: 'falsy' }).withMessage('reason is required.').isString().trim().isLength({ min: 2, max: 500 }),
  shortText('notes', 500),
  uuid('payment_id', 'body'),
  storeBodyRule,
  validate,
];

const refundActionRules = [
  uuid('id', 'param', true),
  shortText('notes', 500),
  shortText('reason', 500),
  storeBodyRule,
  validate,
];

const processRefundRules = [uuid('id', 'param', true), storeBodyRule, validate];

// ---------- Tips ----------

const createTipRules = [
  uuid('order_id', 'body', true),
  money(body('amount_pence'), 'amount_pence', { required: true, min: 1 }),
  body('method').exists({ values: 'falsy' }).withMessage('method is required.').isIn(TIP_METHODS).withMessage(`method must be one of: ${TIP_METHODS.join(', ')}.`),
  validate,
];

const tipListRules = [
  ...paginationRules,
  uuid('rider_id', 'query'),
  query('status').optional().isIn(TIP_STATUSES).withMessage(`status must be one of: ${TIP_STATUSES.join(', ')}.`),
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  storeQueryRule,
  validate,
];

const tipSummaryRules = [
  uuid('rider_id', 'query'),
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  storeQueryRule,
  validate,
];

const myTipListRules = [
  ...paginationRules,
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  validate,
];

const myTipSummaryRules = [DATE_QUERY_RULE(query('from')), DATE_QUERY_RULE(query('to')), validate];

// ---------- Wallets ----------

const walletListRules = [...paginationRules, storeQueryRule, validate];
const walletTransactionsRules = [...paginationRules, validate];

const walletCustomerRules = [
  uuid('customerId', 'param', true),
  ...paginationRules,
  storeQueryRule,
  validate,
];

const walletCreditRules = [
  uuid('customerId', 'param', true),
  money(body('amount_pence'), 'amount_pence', { required: true, min: 1 }),
  body('type').optional().isIn(['topup', 'refund', 'adjustment']).withMessage('type must be topup, refund or adjustment.'),
  shortText('note', 300),
  storeBodyRule,
  validate,
];

const walletDebitRules = [
  uuid('customerId', 'param', true),
  money(body('amount_pence'), 'amount_pence', { required: true, min: 1 }),
  body('type').optional().isIn(['payment', 'adjustment']).withMessage('type must be payment or adjustment.'),
  shortText('note', 300),
  storeBodyRule,
  validate,
];

// ---------- Cash handovers ----------

const submitHandoverRules = [
  money(body('amount_pence'), 'amount_pence', { required: true, min: 1 }),
  money(body('order_cash_pence'), 'order_cash_pence'),
  money(body('float_amount_pence'), 'float_amount_pence'),
  uuid('shift_id', 'body'),
  shortText('reference', 190),
  shortText('note', 500),
  validate,
];

const riderHandoverListRules = [
  ...paginationRules,
  query('status').optional().isIn(HANDOVER_STATUSES).withMessage(`status must be one of: ${HANDOVER_STATUSES.join(', ')}.`),
  validate,
];

const handoverListRules = [
  ...paginationRules,
  uuid('rider_id', 'query'),
  query('status').optional().isIn(HANDOVER_STATUSES).withMessage(`status must be one of: ${HANDOVER_STATUSES.join(', ')}.`),
  storeQueryRule,
  validate,
];

const handoverConfirmRules = [uuid('id', 'param', true), storeBodyRule, validate];

const handoverRejectRules = [
  uuid('id', 'param', true),
  body('reason').exists({ values: 'falsy' }).withMessage('reason is required.').isString().trim().isLength({ min: 2, max: 500 }),
  storeBodyRule,
  validate,
];

// ---------- Rider payouts ----------

const payoutListRules = [
  ...paginationRules,
  uuid('rider_id', 'query'),
  query('status').optional().isIn(PAYOUT_STATUSES).withMessage(`status must be one of: ${PAYOUT_STATUSES.join(', ')}.`),
  storeQueryRule,
  validate,
];

const createPayoutRules = [
  uuid('rider_id', 'body', true),
  DATE_DAY_RULE(body('period_start'), 'period_start', true),
  DATE_DAY_RULE(body('period_end'), 'period_end', true),
  money(body('bonus_pence'), 'bonus_pence'),
  money(body('deductions_pence'), 'deductions_pence'),
  shortText('note', 500),
  storeBodyRule,
  validate,
];

const payoutApproveRules = [uuid('id', 'param', true), shortText('note', 500), storeBodyRule, validate];

const payoutPayRules = [
  uuid('id', 'param', true),
  shortText('reference', 190),
  shortText('note', 500),
  storeBodyRule,
  validate,
];

const payoutCancelRules = [uuid('id', 'param', true), shortText('reason', 500), storeBodyRule, validate];

const myPayoutListRules = [
  ...paginationRules,
  query('status').optional().isIn(PAYOUT_STATUSES).withMessage(`status must be one of: ${PAYOUT_STATUSES.join(', ')}.`),
  validate,
];

const createIntentRules = [
  uuid('order_id', 'body', true),
  shortText('idempotency_key', 120),
  validate,
];

const adminListPaymentsRules = [
  ...paginationRules,
  storeQueryRule,
  query('status').optional().isIn(PAYMENT_STATUSES).withMessage(`status must be one of: ${PAYMENT_STATUSES.join(', ')}.`),
  query('method').optional().isIn(PAYMENT_METHODS).withMessage(`method must be one of: ${PAYMENT_METHODS.join(', ')}.`),
  query('gateway').optional().isIn(PAYMENT_GATEWAYS).withMessage(`gateway must be one of: ${PAYMENT_GATEWAYS.join(', ')}.`),
  query('stripe_fee_status').optional().isIn(STRIPE_FEE_STATUSES).withMessage(`stripe_fee_status must be one of: ${STRIPE_FEE_STATUSES.join(', ')}.`),
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  validate,
];

const adminReconciliationRules = [
  storeQueryRule,
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  validate,
];

const webhookEventsQueryRules = [
  ...paginationRules,
  query('event_type').optional().isString().trim().isLength({ max: 120 }),
  query('status').optional().isString().trim().isLength({ max: 40 }),
  query('environment').optional().isIn(['test', 'live']).withMessage('environment must be test or live.'),
  validate,
];

const reconcileFeesRules = [
  storeBodyRule,
  body('limit').optional().isInt({ min: 1, max: 200 }).toInt(),
  validate,
];

const adminRefundListRules = [
  ...paginationRules,
  storeQueryRule,
  query('status').optional().isIn(REFUND_STATUSES).withMessage(`status must be one of: ${REFUND_STATUSES.join(', ')}.`),
  DATE_QUERY_RULE(query('from')),
  DATE_QUERY_RULE(query('to')),
  validate,
];

const storeIdParamRules = [uuid('storeId', 'param', true), validate];

// Explicit null resets to global default; explicit 0 is a valid zero override.
const adminStoreFeesRules = [
  uuid('storeId', 'param', true),
  body('charges_enabled')
    .optional({ values: 'undefined' })
    .custom((val) => val === null || typeof val === 'boolean' || val === 'true' || val === 'false')
    .withMessage('charges_enabled must be true, false, or null.'),
  body('commission_bps')
    .optional({ values: 'undefined' })
    .custom((val) => {
      if (val === null || val === '') return true;
      const n = Number(val);
      return Number.isInteger(n) && n >= 0 && n <= 10000;
    })
    .withMessage('commission_bps must be null or an integer between 0 and 10000.'),
  body('fixed_fee_override_pence')
    .optional({ values: 'undefined' })
    .custom((val) => {
      if (val === null || val === '') return true;
      const n = Number(val);
      return Number.isInteger(n) && n >= 0 && n <= 10000000;
    })
    .withMessage('fixed_fee_override_pence must be null or an integer 0 or more.'),
  validate,
];

// ---------- Store settlements ----------

const settlementListRules = [
  ...paginationRules,
  query('status').optional().isIn(SETTLEMENT_STATUSES).withMessage(`status must be one of: ${SETTLEMENT_STATUSES.join(', ')}.`),
  storeQueryRule,
  validate,
];

const createSettlementRules = [
  uuid('store_id', 'body', true),
  DATE_DAY_RULE(body('period_start'), 'period_start', true),
  DATE_DAY_RULE(body('period_end'), 'period_end', true),
  body('adjustments_pence')
    .optional({ values: 'undefined' })
    .isInt({ min: -1000000000, max: 1000000000 })
    .withMessage('adjustments_pence must be a whole number (signed integer pence).')
    .toInt(),
  shortText('adjustment_note', 300),
  optionalBool('allow_pending_fees'),
  shortText('note', 500),
  validate,
];

const settlementStatusRules = [
  uuid('id', 'param', true),
  body('status').exists({ values: 'falsy' }).withMessage('status is required.').isIn(SETTLEMENT_STATUSES).withMessage(`status must be one of: ${SETTLEMENT_STATUSES.join(', ')}.`),
  shortText('reference', 190),
  shortText('note', 500),
  storeBodyRule,
  validate,
];

// ---------- Payment settings ----------

const settingsReadRules = [storeQueryRule, validate];

const updateSettingsRules = [
  body('currency').optional().isString().trim().isLength({ min: 3, max: 3 }).withMessage('currency must be a 3-letter code.').isAlpha().withMessage('currency must be letters only.'),
  optionalBool('cod_enabled'),
  optionalBool('card_enabled'),
  optionalBool('online_enabled'),
  optionalBool('wallet_enabled'),
  storeBodyRule,
  validate,
];

const riderPayReadRules = [storeQueryRule, validate];

const updateRiderPayRules = [
  money(body('pay_per_delivery_pence'), 'pay_per_delivery_pence'),
  optionalBool('tips_kept_by_rider'),
  storeBodyRule,
  validate,
];

module.exports = {
  PAYMENT_METHODS,
  REFUND_STATUSES,
  HANDOVER_STATUSES,
  PAYOUT_STATUSES,
  SETTLEMENT_STATUSES,
  validate,
  idParamRules,
  idWithStoreBodyRules,
  plainIdParamRules,
  createPaymentRules,
  listPaymentsRules,
  paymentSummaryRules,
  capturePaymentRules,
  failPaymentRules,
  refundListRules,
  createRefundRules,
  refundActionRules,
  processRefundRules,
  createTipRules,
  tipListRules,
  tipSummaryRules,
  myTipListRules,
  myTipSummaryRules,
  walletListRules,
  walletTransactionsRules,
  walletCustomerRules,
  walletCreditRules,
  walletDebitRules,
  submitHandoverRules,
  riderHandoverListRules,
  handoverListRules,
  handoverConfirmRules,
  handoverRejectRules,
  payoutListRules,
  createPayoutRules,
  payoutApproveRules,
  payoutPayRules,
  payoutCancelRules,
  myPayoutListRules,
  settlementListRules,
  createSettlementRules,
  settlementStatusRules,
  createIntentRules,
  adminListPaymentsRules,
  adminReconciliationRules,
  webhookEventsQueryRules,
  reconcileFeesRules,
  adminRefundListRules,
  storeIdParamRules,
  adminStoreFeesRules,
  settingsReadRules,
  updateSettingsRules,
  riderPayReadRules,
  updateRiderPayRules,
};
