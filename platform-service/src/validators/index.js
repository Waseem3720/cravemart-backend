const { body, param, query, validationResult } = require('express-validator');
const HttpError = require('../utils/http-error');

const PLAN_FEATURE_MAX = 120;
const AUDIENCES = ['stores', 'customers', 'riders', 'all'];
const SUB_STATUSES = ['trialing', 'active', 'past_due', 'cancelled'];
const BILLING_CYCLES = ['monthly', 'yearly'];
const INVOICE_STATUSES = ['draft', 'open', 'paid', 'overdue', 'void'];
const TICKET_STATUSES = ['open', 'pending', 'resolved', 'closed'];
const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const ACTOR_TYPES = ['user', 'customer', 'rider', 'platform_admin', 'system'];

function validate(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  const details = errors.array().map((e) => ({ field: e.path || e.param, message: e.msg }));
  return next(HttpError.validation('Validation failed.', details));
}

const paginationRules = (max = 200) => [
  query('page').optional().isInt({ min: 1 }).withMessage('page must be 1 or more.'),
  query('limit').optional().isInt({ min: 1, max }).withMessage(`limit must be between 1 and ${max}.`),
];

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

const optionalDate = (chain, field) =>
  chain.optional({ nullable: true }).isISO8601().withMessage(`${field} must be an ISO date.`);

const optionalMoney = (chain, field) =>
  chain.optional().isInt({ min: 0, max: 1000000000 }).withMessage(`${field} must be a whole number, 0 or more.`);

const optionalText = (field, max) =>
  body(field).optional({ nullable: true }).isString().trim().isLength({ max }).withMessage(`${field} must be ${max} characters or less.`);

// ---------- Plans ----------

const planListRules = [
  ...paginationRules(100),
  query('is_active').optional().isIn(['true', 'false']).withMessage('is_active must be true or false.'),
  query('search').optional().isString().trim().isLength({ max: 120 }),
  validate,
];

const planCreateRules = [
  body('name').exists({ values: 'falsy' }).withMessage('name is required.').isString().trim().isLength({ min: 1, max: 120 }).withMessage('name must be 1 to 120 characters.'),
  optionalText('code', 60),
  optionalText('description', 500),
  optionalMoney(body('monthly_price_pence'), 'monthly_price_pence'),
  optionalMoney(body('yearly_price_pence'), 'yearly_price_pence'),
  body('max_products').optional({ nullable: true }).isInt({ min: 0 }).withMessage('max_products must be 0 or more.'),
  body('max_users').optional({ nullable: true }).isInt({ min: 0 }).withMessage('max_users must be 0 or more.'),
  body('max_riders').optional({ nullable: true }).isInt({ min: 0 }).withMessage('max_riders must be 0 or more.'),
  body('features').optional().isArray().withMessage('features must be an array.'),
  body('features.*').optional().isString().trim().isLength({ max: PLAN_FEATURE_MAX }).withMessage(`Each feature must be ${PLAN_FEATURE_MAX} characters or less.`),
  optionalBool('is_active'),
  body('sort_order').optional().isInt({ min: -100000, max: 100000 }).withMessage('sort_order must be a whole number.'),
  validate,
];

const planUpdateRules = [
  uuid('id', 'param', true),
  optionalText('name', 120),
  optionalText('code', 60),
  optionalText('description', 500),
  optionalMoney(body('monthly_price_pence'), 'monthly_price_pence'),
  optionalMoney(body('yearly_price_pence'), 'yearly_price_pence'),
  body('max_products').optional({ nullable: true }).isInt({ min: 0 }).withMessage('max_products must be 0 or more.'),
  body('max_users').optional({ nullable: true }).isInt({ min: 0 }).withMessage('max_users must be 0 or more.'),
  body('max_riders').optional({ nullable: true }).isInt({ min: 0 }).withMessage('max_riders must be 0 or more.'),
  body('features').optional().isArray().withMessage('features must be an array.'),
  body('features.*').optional().isString().trim().isLength({ max: PLAN_FEATURE_MAX }).withMessage(`Each feature must be ${PLAN_FEATURE_MAX} characters or less.`),
  optionalBool('is_active'),
  body('sort_order').optional().isInt({ min: -100000, max: 100000 }).withMessage('sort_order must be a whole number.'),
  validate,
];

// ---------- Subscriptions ----------

const subscriptionListRules = [
  ...paginationRules(200),
  uuid('store_id', 'query'),
  uuid('plan_id', 'query'),
  query('status').optional().isIn(SUB_STATUSES).withMessage(`status must be one of: ${SUB_STATUSES.join(', ')}.`),
  validate,
];

const subscriptionCreateRules = [
  uuid('store_id', 'body', true),
  uuid('plan_id', 'body', true),
  body('status').optional().isIn(['trialing', 'active']).withMessage('status must be trialing or active.'),
  body('billing_cycle').optional().isIn(BILLING_CYCLES).withMessage(`billing_cycle must be one of: ${BILLING_CYCLES.join(', ')}.`),
  optionalBool('auto_renew'),
  optionalDate(body('trial_ends_at'), 'trial_ends_at'),
  optionalDate(body('current_period_start'), 'current_period_start'),
  optionalDate(body('current_period_end'), 'current_period_end'),
  validate,
];

const subscriptionUpdateRules = [
  uuid('id', 'param', true),
  uuid('plan_id', 'body'),
  body('status').optional().isIn(SUB_STATUSES).withMessage(`status must be one of: ${SUB_STATUSES.join(', ')}.`),
  body('billing_cycle').optional().isIn(BILLING_CYCLES).withMessage(`billing_cycle must be one of: ${BILLING_CYCLES.join(', ')}.`),
  optionalBool('auto_renew'),
  optionalDate(body('trial_ends_at'), 'trial_ends_at'),
  optionalDate(body('current_period_start'), 'current_period_start'),
  optionalDate(body('current_period_end'), 'current_period_end'),
  validate,
];

// ---------- Invoices ----------

const invoiceListRules = [
  ...paginationRules(200),
  uuid('store_id', 'query'),
  query('status').optional().isIn(INVOICE_STATUSES).withMessage(`status must be one of: ${INVOICE_STATUSES.join(', ')}.`),
  optionalDate(query('from'), 'from'),
  optionalDate(query('to'), 'to'),
  validate,
];

const invoiceCreateRules = [
  uuid('store_id', 'body', true),
  uuid('subscription_id', 'body'),
  optionalMoney(body('amount_pence'), 'amount_pence'),
  optionalMoney(body('tax_pence'), 'tax_pence'),
  body('status').optional().isIn(['draft', 'open']).withMessage('status must be draft or open.'),
  optionalDate(body('issued_at'), 'issued_at'),
  optionalDate(body('due_at'), 'due_at'),
  optionalText('pdf_url', 500),
  validate,
];

const invoiceUpdateRules = [
  uuid('id', 'param', true),
  optionalMoney(body('amount_pence'), 'amount_pence'),
  optionalMoney(body('tax_pence'), 'tax_pence'),
  optionalDate(body('due_at'), 'due_at'),
  optionalText('pdf_url', 500),
  validate,
];

const invoiceStatusRules = [
  uuid('id', 'param', true),
  body('status').exists({ values: 'falsy' }).withMessage('status is required.').isIn(INVOICE_STATUSES).withMessage(`status must be one of: ${INVOICE_STATUSES.join(', ')}.`),
  validate,
];

// ---------- Platform settings ----------

const settingKeyRules = [
  param('key').isString().trim().isLength({ min: 1, max: 80 }).withMessage('key must be 1 to 80 characters.'),
  validate,
];

const settingPutRules = [
  param('key').isString().trim().isLength({ min: 1, max: 80 }).withMessage('key must be 1 to 80 characters.'),
  body('value').exists({ values: 'null' }).withMessage('value is required.'),
  validate,
];

// ---------- Email integration ----------

const EMAIL_PROVIDERS = ['smtp', 'ethereal'];

const emailConfigPutRules = [
  body('provider').optional().isIn(EMAIL_PROVIDERS).withMessage(`provider must be one of: ${EMAIL_PROVIDERS.join(', ')}.`),
  body('host').exists({ values: 'falsy' }).withMessage('host is required.').isString().trim().isLength({ min: 1, max: 255 }).withMessage('host must be 1 to 255 characters.'),
  body('port').exists({ values: 'null' }).withMessage('port is required.').isInt({ min: 1, max: 65535 }).withMessage('port must be between 1 and 65535.').toInt(),
  optionalBool('secure'),
  optionalText('username', 255),
  optionalText('password', 500),
  optionalBool('clear_username'),
  optionalBool('clear_password'),
  body('from_name').optional({ nullable: true }).isString().trim().isLength({ max: 120 }).withMessage('from_name must be 120 characters or less.'),
  body('from_email').exists({ values: 'falsy' }).withMessage('from_email is required.').isString().trim().isEmail().withMessage('from_email must be a valid email address.').isLength({ max: 190 }),
  body('reply_to').optional({ nullable: true, checkFalsy: true }).isString().trim().isEmail().withMessage('reply_to must be a valid email address.').isLength({ max: 190 }),
  optionalBool('enabled'),
  validate,
];

const emailEnabledRules = [
  body('enabled').exists({ values: 'null' }).withMessage('enabled is required.').isIn(['true', 'false', true, false]).withMessage('enabled must be true or false.'),
  validate,
];

const emailTestRules = [
  body('to').exists({ values: 'falsy' }).withMessage('to is required.').isString().trim().isEmail().withMessage('to must be a valid email address.').isLength({ max: 190 }),
  validate,
];

const internalSendOtpRules = [
  body('to').exists({ values: 'falsy' }).withMessage('to is required.').isString().trim().isEmail().withMessage('to must be a valid email address.').isLength({ max: 190 }),
  optionalText('recipient_name', 120),
  body('code').exists({ values: 'falsy' }).withMessage('code is required.').isString().trim().matches(/^\d{6}$/).withMessage('code must be 6 digits.'),
  body('expires_in_minutes').optional().isInt({ min: 1, max: 60 }).toInt(),
  validate,
];

// ---------- Stripe integration & SaaS billing ----------

const STRIPE_ENVS = ['test', 'live'];

const stripeConfigPutRules = [
  body('environment').optional().isIn(STRIPE_ENVS).withMessage('environment must be test or live.'),
  body('target_environment').optional().isIn(STRIPE_ENVS).withMessage('target_environment must be test or live.'),
  optionalText('publishable_key', 255),
  optionalText('secret_key', 500),
  optionalText('webhook_secret', 500),
  optionalBool('clear_secret_key'),
  optionalBool('clear_webhook_secret'),
  optionalBool('enabled'),
  validate,
];

const stripeEnabledRules = [
  body('enabled').exists({ values: 'null' }).withMessage('enabled is required.').isIn(['true', 'false', true, false]).withMessage('enabled must be true or false.'),
  validate,
];

const stripeVerifyRules = [
  body('environment').optional({ nullable: true }).isIn(STRIPE_ENVS).withMessage('environment must be test or live.'),
  query('environment').optional().isIn(STRIPE_ENVS).withMessage('environment must be test or live.'),
  validate,
];

const stripeEnvQueryRules = [
  query('environment').optional().isIn(STRIPE_ENVS).withMessage('environment must be test or live.'),
  validate,
];

const groceryStripePutRules = [
  body('environment').optional().isIn(STRIPE_ENVS).withMessage('environment must be test or live.'),
  body('target_environment').optional().isIn(STRIPE_ENVS).withMessage('target_environment must be test or live.'),
  optionalText('publishable_key', 255),
  optionalText('secret_key', 500),
  optionalText('grocery_webhook_secret', 500),
  optionalBool('clear_secret_key'),
  optionalBool('clear_grocery_webhook_secret'),
  optionalBool('enabled'),
  optionalBool('commission_enabled'),
  body('default_commission_bps').optional().isInt({ min: 0, max: 10000 }).withMessage('default_commission_bps must be between 0 and 10000.').toInt(),
  optionalBool('fixed_fee_enabled'),
  body('default_fixed_fee_pence').optional().isInt({ min: 0, max: 1000000 }).withMessage('default_fixed_fee_pence must be 0 or more.').toInt(),
  optionalBool('refund_commission_on_refund'),
  optionalBool('refund_fixed_fee_on_full_refund'),
  validate,
];

const billingCheckoutRules = [
  uuid('plan_id', 'body', true),
  body('billing_cycle').optional().isIn(BILLING_CYCLES).withMessage(`billing_cycle must be one of: ${BILLING_CYCLES.join(', ')}.`),
  body('success_url').exists({ values: 'falsy' }).withMessage('success_url is required.').isString().trim().isLength({ max: 1000 }),
  body('cancel_url').exists({ values: 'falsy' }).withMessage('cancel_url is required.').isString().trim().isLength({ max: 1000 }),
  uuid('store_id', 'body'),
  validate,
];

const billingCancelRules = [
  optionalBool('immediate'),
  validate,
];

// ---------- Support tickets ----------

const ticketListRules = [
  ...paginationRules(200),
  uuid('store_id', 'query'),
  uuid('assigned_to', 'query'),
  query('status').optional().isIn(TICKET_STATUSES).withMessage(`status must be one of: ${TICKET_STATUSES.join(', ')}.`),
  query('priority').optional().isIn(TICKET_PRIORITIES).withMessage(`priority must be one of: ${TICKET_PRIORITIES.join(', ')}.`),
  query('search').optional().isString().trim().isLength({ max: 120 }),
  validate,
];

const ticketCreateRules = [
  body('subject').exists({ values: 'falsy' }).withMessage('subject is required.').isString().trim().isLength({ min: 1, max: 200 }).withMessage('subject must be 1 to 200 characters.'),
  body('body').exists({ values: 'falsy' }).withMessage('body is required.').isString().trim().isLength({ min: 1, max: 5000 }).withMessage('body must be 1 to 5000 characters.'),
  optionalText('category', 80),
  body('priority').optional().isIn(TICKET_PRIORITIES).withMessage(`priority must be one of: ${TICKET_PRIORITIES.join(', ')}.`),
  uuid('store_id', 'body'),
  uuid('assigned_to', 'body'),
  validate,
];

const ticketUpdateRules = [
  uuid('id', 'param', true),
  optionalText('subject', 200),
  optionalText('category', 80),
  body('priority').optional().isIn(TICKET_PRIORITIES).withMessage(`priority must be one of: ${TICKET_PRIORITIES.join(', ')}.`),
  body('status').optional().isIn(TICKET_STATUSES).withMessage(`status must be one of: ${TICKET_STATUSES.join(', ')}.`),
  uuid('assigned_to', 'body'),
  validate,
];

const ticketMessageRules = [
  uuid('id', 'param', true),
  body('body').exists({ values: 'falsy' }).withMessage('body is required.').isString().trim().isLength({ min: 1, max: 5000 }).withMessage('body must be 1 to 5000 characters.'),
  validate,
];

// ---------- Announcements ----------

const announcementListRules = [
  ...paginationRules(100),
  query('audience').optional().isIn(AUDIENCES).withMessage(`audience must be one of: ${AUDIENCES.join(', ')}.`),
  query('is_active').optional().isIn(['true', 'false']).withMessage('is_active must be true or false.'),
  validate,
];

const activeAnnouncementsRules = [
  query('audience').optional().isIn(AUDIENCES).withMessage(`audience must be one of: ${AUDIENCES.join(', ')}.`),
  validate,
];

const announcementCreateRules = [
  body('title').exists({ values: 'falsy' }).withMessage('title is required.').isString().trim().isLength({ min: 1, max: 200 }).withMessage('title must be 1 to 200 characters.'),
  body('body').exists({ values: 'falsy' }).withMessage('body is required.').isString().trim().isLength({ min: 1, max: 5000 }).withMessage('body must be 1 to 5000 characters.'),
  body('audience').optional().isIn(AUDIENCES).withMessage(`audience must be one of: ${AUDIENCES.join(', ')}.`),
  optionalBool('is_active'),
  optionalDate(body('starts_at'), 'starts_at'),
  optionalDate(body('ends_at'), 'ends_at'),
  validate,
];

const announcementUpdateRules = [
  uuid('id', 'param', true),
  optionalText('title', 200),
  optionalText('body', 5000),
  body('audience').optional().isIn(AUDIENCES).withMessage(`audience must be one of: ${AUDIENCES.join(', ')}.`),
  optionalBool('is_active'),
  optionalDate(body('starts_at'), 'starts_at'),
  optionalDate(body('ends_at'), 'ends_at'),
  validate,
];

// ---------- Audit logs ----------

const auditListRules = [
  ...paginationRules(200),
  uuid('store_id', 'query'),
  uuid('actor_id', 'query'),
  query('actor_type').optional().isIn(ACTOR_TYPES).withMessage(`actor_type must be one of: ${ACTOR_TYPES.join(', ')}.`),
  query('action').optional().isString().trim().isLength({ max: 120 }),
  query('entity_type').optional().isString().trim().isLength({ max: 80 }),
  optionalDate(query('from'), 'from'),
  optionalDate(query('to'), 'to'),
  validate,
];

const auditCreateRules = [
  body('action').exists({ values: 'falsy' }).withMessage('action is required.').isString().trim().isLength({ min: 1, max: 120 }).withMessage('action must be 1 to 120 characters.'),
  optionalText('entity_type', 80),
  optionalText('entity_id', 120),
  body('metadata').optional({ nullable: true }).isObject().withMessage('metadata must be a JSON object.'),
  uuid('store_id', 'body'),
  validate,
];

const idParamRules = [uuid('id', 'param', true), validate];

module.exports = {
  AUDIENCES,
  SUB_STATUSES,
  INVOICE_STATUSES,
  TICKET_STATUSES,
  TICKET_PRIORITIES,
  validate,
  idParamRules,
  planListRules,
  planCreateRules,
  planUpdateRules,
  subscriptionListRules,
  subscriptionCreateRules,
  subscriptionUpdateRules,
  invoiceListRules,
  invoiceCreateRules,
  invoiceUpdateRules,
  invoiceStatusRules,
  settingKeyRules,
  settingPutRules,
  emailConfigPutRules,
  emailEnabledRules,
  emailTestRules,
  internalSendOtpRules,
  stripeConfigPutRules,
  stripeEnabledRules,
  stripeVerifyRules,
  stripeEnvQueryRules,
  groceryStripePutRules,
  billingCheckoutRules,
  billingCancelRules,
  ticketListRules,
  ticketCreateRules,
  ticketUpdateRules,
  ticketMessageRules,
  announcementListRules,
  activeAnnouncementsRules,
  announcementCreateRules,
  announcementUpdateRules,
  auditListRules,
  auditCreateRules,
};
