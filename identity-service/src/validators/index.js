const { body, param, query, validationResult } = require('express-validator');
const HttpError = require('../utils/http-error');

const ROLES = ['platform_admin', 'store_owner', 'store_manager', 'cashier', 'staff'];
const USER_STATUSES = ['active', 'inactive', 'suspended'];
const STORE_STATUSES = ['pending', 'active', 'suspended', 'closed'];
const CUSTOMER_STATUSES = ['active', 'blocked'];
const ADDRESS_LABELS = ['home', 'work', 'other'];

function validate(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  const details = errors.array().map((e) => ({ field: e.path || e.param, message: e.msg }));
  return next(HttpError.validation('Validation failed.', details));
}

const uuid = (field, location = 'param') => {
  const chain = location === 'query' ? query(field) : location === 'body' ? body(field) : param(field);
  return chain.optional({ nullable: true }).isUUID().withMessage(`${field} must be a valid id.`);
};

const storeRefRules = [
  body('store_slug').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  body('store_id').optional({ nullable: true }).isString().trim(),
];

const emailRule = (field = 'email', required = true) => {
  let chain = body(field);
  chain = required ? chain.exists({ values: 'falsy' }).withMessage(`${field} is required.`) : chain.optional({ nullable: true });
  return chain.trim().isEmail().withMessage('Enter a valid email address.').isLength({ max: 190 });
};

const passwordRule = (field = 'password', required = true) => {
  let chain = body(field);
  chain = required ? chain.exists({ values: 'falsy' }).withMessage(`${field} is required.`) : chain.optional({ nullable: true });
  return chain.isString().withMessage(`${field} must be text.`).isLength({ min: 8, max: 128 }).withMessage(`${field} must be 8 to 128 characters.`);
};

const phoneRule = (field = 'phone', required = false) => {
  let chain = body(field);
  chain = required ? chain.exists({ values: 'falsy' }).withMessage(`${field} is required.`) : chain.optional({ nullable: true });
  return chain.isString().withMessage(`${field} must be text.`).trim().isLength({ max: 30 });
};

const nameRule = (field = 'full_name', required = true) => {
  let chain = body(field);
  chain = required ? chain.exists({ values: 'falsy' }).withMessage(`${field} is required.`) : chain.optional({ nullable: true });
  return chain.isString().withMessage(`${field} must be text.`).trim().isLength({ min: 2, max: 120 }).withMessage(`${field} must be 2 to 120 characters.`);
};

// ---------- Auth ----------

const registerStoreRules = [
  body('store_name').exists({ values: 'falsy' }).withMessage('store_name is required.').trim().isLength({ min: 2, max: 120 }).withMessage('store_name must be 2 to 120 characters.'),
  body('slug').optional({ nullable: true }).trim().isLength({ max: 60 }).matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).withMessage('slug must use lowercase letters, numbers and single hyphens.'),
  nameRule('full_name'),
  emailRule('email'),
  passwordRule('password'),
  phoneRule('phone'),
  validate,
];

const loginRules = [
  emailRule('email'),
  body('password').exists({ values: 'falsy' }).withMessage('password is required.').isString(),
  body('scope').optional({ nullable: true }).isIn(['store', 'branch']).withMessage('scope must be store or branch.'),
  validate,
];

const refreshRules = [
  body('refresh_token').exists({ values: 'falsy' }).withMessage('refresh_token is required.').isString().isLength({ min: 20, max: 500 }),
  validate,
];

const updateMeRules = [
  body('full_name').optional().isString().trim().isLength({ min: 2, max: 120 }).withMessage('full_name must be 2 to 120 characters.'),
  body('phone').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('current_password').optional({ nullable: true }).isString().isLength({ max: 128 }),
  body('new_password').optional({ nullable: true }).isString().isLength({ min: 8, max: 128 }).withMessage('new_password must be 8 to 128 characters.'),
  validate,
];

const customerRegisterRules = [
  ...storeRefRules,
  nameRule('full_name'),
  emailRule('email'),
  phoneRule('phone'),
  passwordRule('password'),
  body('marketing_opt_in').optional().isBoolean().withMessage('marketing_opt_in must be true or false.'),
  validate,
];

const customerLoginRules = [
  ...storeRefRules,
  emailRule('email'),
  body('password').exists({ values: 'falsy' }).withMessage('password is required.').isString(),
  validate,
];

const otpRequestRules = [
  ...storeRefRules,
  phoneRule('phone', true),
  validate,
];

const otpVerifyRules = [
  ...storeRefRules,
  phoneRule('phone', true),
  body('code').exists({ values: 'falsy' }).withMessage('code is required.').isString().trim().matches(/^\d{6}$/).withMessage('code must be 6 digits.'),
  body('full_name').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  validate,
];

const userForgotPasswordRules = [
  emailRule('email'),
  validate,
];

const userResetPasswordRules = [
  emailRule('email'),
  body('code').exists({ values: 'falsy' }).withMessage('code is required.').isString().trim().matches(/^\d{6}$/).withMessage('code must be 6 digits.'),
  passwordRule('new_password'),
  validate,
];

const forgotPasswordRules = [
  ...storeRefRules,
  emailRule('email'),
  validate,
];

const authResetPasswordRules = [
  ...storeRefRules,
  emailRule('email'),
  body('code').exists({ values: 'falsy' }).withMessage('code is required.').isString().trim().matches(/^\d{6}$/).withMessage('code must be 6 digits.'),
  passwordRule('new_password'),
  validate,
];

const riderLoginRules = [
  ...storeRefRules,
  emailRule('email'),
  body('password').exists({ values: 'falsy' }).withMessage('password is required.').isString(),
  validate,
];

// ---------- Stores ----------

const createStoreRules = [
  body('name').exists({ values: 'falsy' }).withMessage('name is required.').trim().isLength({ min: 2, max: 120 }),
  body('slug').optional({ nullable: true }).trim().isLength({ max: 60 }).matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).withMessage('slug must use lowercase letters, numbers and single hyphens.'),
  emailRule('email'),
  phoneRule('phone'),
  body('legal_name').optional({ nullable: true }).isString().trim().isLength({ max: 160 }),
  body('address_line1').optional({ nullable: true }).isString().trim().isLength({ max: 160 }),
  body('address_line2').optional({ nullable: true }).isString().trim().isLength({ max: 160 }),
  body('city').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  body('postcode').optional({ nullable: true }).isString().trim().isLength({ max: 20 }),
  body('country').optional({ nullable: true }).isString().trim().isLength({ min: 2, max: 2 }),
  body('currency').optional({ nullable: true }).isString().trim().isLength({ min: 3, max: 3 }),
  body('timezone').optional({ nullable: true }).isString().trim().isLength({ max: 60 }),
  body('logo_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('status').optional().isIn(STORE_STATUSES).withMessage(`status must be one of: ${STORE_STATUSES.join(', ')}.`),
  body('settings').optional().isObject().withMessage('settings must be an object.'),
  body('owner_full_name').optional({ nullable: true }).isString().trim().isLength({ max: 120 }),
  body('owner_email').optional({ nullable: true }).trim().isEmail().withMessage('owner_email must be a valid email.'),
  body('owner_password').optional({ nullable: true }).isString().isLength({ min: 8, max: 128 }).withMessage('owner_password must be 8 to 128 characters.'),
  validate,
];

const updateStoreRules = [
  body('name').optional().isString().trim().isLength({ min: 2, max: 120 }),
  body('slug').optional().isString().trim().isLength({ max: 60 }).matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).withMessage('slug must use lowercase letters, numbers and single hyphens.'),
  body('legal_name').optional({ nullable: true }).isString().trim().isLength({ max: 160 }),
  body('email').optional().trim().isEmail().withMessage('Enter a valid email address.'),
  body('phone').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('address_line1').optional({ nullable: true }).isString().trim().isLength({ max: 160 }),
  body('address_line2').optional({ nullable: true }).isString().trim().isLength({ max: 160 }),
  body('city').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  body('postcode').optional({ nullable: true }).isString().trim().isLength({ max: 20 }),
  body('country').optional({ nullable: true }).isString().trim().isLength({ min: 2, max: 2 }),
  body('currency').optional().isString().trim().isLength({ min: 3, max: 3 }),
  body('timezone').optional().isString().trim().isLength({ max: 60 }),
  body('logo_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('settings').optional().isObject().withMessage('settings must be an object.'),
  validate,
];

const listStoresRules = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('status').optional().isIn(STORE_STATUSES).withMessage(`status must be one of: ${STORE_STATUSES.join(', ')}.`),
  validate,
];

const listCustomersRules = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('status').optional().isIn(CUSTOMER_STATUSES).withMessage(`status must be one of: ${CUSTOMER_STATUSES.join(', ')}.`),
  uuid('store_id', 'query'),
  validate,
];

const storeStatusRules = [
  body('status').exists({ values: 'falsy' }).withMessage('status is required.').isIn(STORE_STATUSES).withMessage(`status must be one of: ${STORE_STATUSES.join(', ')}.`),
  validate,
];

// ---------- Users ----------

const listUsersRules = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('role').optional().isIn(ROLES).withMessage(`role must be one of: ${ROLES.join(', ')}.`),
  query('status').optional().isIn(USER_STATUSES).withMessage(`status must be one of: ${USER_STATUSES.join(', ')}.`),
  uuid('store_id', 'query'),
  validate,
];

const ADMIN_ROLES = ['owner', 'finance', 'support', 'custom'];
const ACCESS_LEVELS = ['full', 'restricted', 'suspended'];
const API_KEY_STATUSES = ['active', 'disabled'];

const createUserRules = [
  nameRule('full_name'),
  emailRule('email'),
  passwordRule('password'),
  phoneRule('phone'),
  body('role').exists({ values: 'falsy' }).withMessage('role is required.').isIn(ROLES).withMessage(`role must be one of: ${ROLES.join(', ')}.`),
  body('admin_role').optional({ nullable: true }).isIn(ADMIN_ROLES).withMessage(`admin_role must be one of: ${ADMIN_ROLES.join(', ')}.`),
  body('permissions').optional({ nullable: true }),
  uuid('store_id', 'body'),
  uuid('branch_id', 'body'),
  validate,
];

const updateUserRules = [
  body('full_name').optional().isString().trim().isLength({ min: 2, max: 120 }),
  body('phone').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('role').optional().isIn(ROLES).withMessage(`role must be one of: ${ROLES.join(', ')}.`),
  body('admin_role').optional({ nullable: true }).isIn(ADMIN_ROLES).withMessage(`admin_role must be one of: ${ADMIN_ROLES.join(', ')}.`),
  body('permissions').optional({ nullable: true }),
  body('status').optional().isIn(USER_STATUSES).withMessage(`status must be one of: ${USER_STATUSES.join(', ')}.`),
  uuid('branch_id', 'body'),
  validate,
];

const storeAccessRules = [
  body('access_level').optional().isIn(ACCESS_LEVELS).withMessage(`access_level must be one of: ${ACCESS_LEVELS.join(', ')}.`),
  body('modules').optional().isObject().withMessage('modules must be an object.'),
  body('services').optional().isArray().withMessage('services must be an array.'),
  body('dash_widgets').optional({ nullable: true }).isArray().withMessage('dash_widgets must be an array.'),
  body('max_branches').optional().isInt({ min: 1, max: 500 }).withMessage('max_branches must be between 1 and 500.'),
  body('status').optional().isIn(STORE_STATUSES).withMessage(`status must be one of: ${STORE_STATUSES.join(', ')}.`),
  validate,
];

const apiKeyStatusRules = [
  body('status').exists({ values: 'falsy' }).withMessage('status is required.').isIn(API_KEY_STATUSES).withMessage(`status must be one of: ${API_KEY_STATUSES.join(', ')}.`),
  validate,
];

const userStatusRules = [
  body('status').exists({ values: 'falsy' }).withMessage('status is required.').isIn(USER_STATUSES).withMessage(`status must be one of: ${USER_STATUSES.join(', ')}.`),
  validate,
];

const resetPasswordRules = [
  body('password').exists({ values: 'falsy' }).withMessage('password is required.').isString().isLength({ min: 8, max: 128 }).withMessage('password must be 8 to 128 characters.'),
  validate,
];

// ---------- Customers ----------

const customerStatusRules = [
  body('status').exists({ values: 'falsy' }).withMessage('status is required.').isIn(CUSTOMER_STATUSES).withMessage(`status must be one of: ${CUSTOMER_STATUSES.join(', ')}.`),
  validate,
];

const updateCustomerMeRules = [
  body('full_name').optional().isString().trim().isLength({ min: 2, max: 120 }).withMessage('full_name must be 2 to 120 characters.'),
  body('phone').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('email').optional({ nullable: true }).isString().trim().isEmail().withMessage('Enter a valid email address.').isLength({ max: 190 }),
  body('avatar_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }).withMessage('avatar_url must be 500 characters or less.'),
  body('marketing_opt_in').optional().isBoolean().withMessage('marketing_opt_in must be true or false.'),
  body('current_password').optional({ nullable: true }).isString().isLength({ max: 128 }),
  body('new_password').optional({ nullable: true }).isString().isLength({ min: 8, max: 128 }).withMessage('new_password must be 8 to 128 characters.'),
  validate,
];

const addressRules = [
  body('label').optional({ nullable: true }).isIn(ADDRESS_LABELS).withMessage(`label must be one of: ${ADDRESS_LABELS.join(', ')}.`),
  body('address_line1').exists({ values: 'falsy' }).withMessage('address_line1 is required.').isString().trim().isLength({ min: 3, max: 200 }),
  body('address_line2').optional({ nullable: true }).isString().trim().isLength({ max: 200 }),
  body('city').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  body('postcode').exists({ values: 'falsy' }).withMessage('postcode is required.').isString().trim().isLength({ min: 2, max: 20 }),
  body('latitude').optional({ nullable: true }).isFloat({ min: -90, max: 90 }).withMessage('latitude must be between -90 and 90.'),
  body('longitude').optional({ nullable: true }).isFloat({ min: -180, max: 180 }).withMessage('longitude must be between -180 and 180.'),
  body('is_default').optional().isBoolean().withMessage('is_default must be true or false.'),
  validate,
];

const updateAddressRules = [
  body('label').optional({ nullable: true }).isIn(ADDRESS_LABELS).withMessage(`label must be one of: ${ADDRESS_LABELS.join(', ')}.`),
  body('address_line1').optional().isString().trim().isLength({ min: 3, max: 200 }).withMessage('address_line1 must be 3 to 200 characters.'),
  body('address_line2').optional({ nullable: true }).isString().trim().isLength({ max: 200 }),
  body('city').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  body('postcode').optional().isString().trim().isLength({ min: 2, max: 20 }).withMessage('postcode must be 2 to 20 characters.'),
  body('latitude').optional({ nullable: true }).isFloat({ min: -90, max: 90 }).withMessage('latitude must be between -90 and 90.'),
  body('longitude').optional({ nullable: true }).isFloat({ min: -180, max: 180 }).withMessage('longitude must be between -180 and 180.'),
  body('is_default').optional().isBoolean().withMessage('is_default must be true or false.'),
  validate,
];

// ---------- Riders ----------

const listRidersRules = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1, max: 100 }),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('status').optional().isIn(USER_STATUSES).withMessage(`status must be one of: ${USER_STATUSES.join(', ')}.`),
  query('is_available').optional().isIn(['true', 'false']),
  uuid('store_id', 'query'),
  validate,
];

const createRiderRules = [
  nameRule('full_name'),
  emailRule('email'),
  phoneRule('phone'),
  passwordRule('password'),
  body('vehicle_type').optional({ nullable: true }).isString().trim().isLength({ max: 60 }),
  body('vehicle_registration').optional({ nullable: true }).isString().trim().isLength({ max: 40 }),
  body('capacity').optional().isInt({ min: 0, max: 500 }).withMessage('capacity must be 0 to 500.'),
  body('is_available').optional().isBoolean().withMessage('is_available must be true or false.'),
  uuid('store_id', 'body'),
  validate,
];

const updateRiderRules = [
  body('full_name').optional().isString().trim().isLength({ min: 2, max: 120 }),
  body('phone').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('vehicle_type').optional({ nullable: true }).isString().trim().isLength({ max: 60 }),
  body('vehicle_registration').optional({ nullable: true }).isString().trim().isLength({ max: 40 }),
  body('capacity').optional().isInt({ min: 0, max: 500 }).withMessage('capacity must be 0 to 500.'),
  validate,
];

const riderMeRules = [
  body('full_name').optional().isString().trim().isLength({ min: 2, max: 120 }),
  body('phone').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('vehicle_type').optional({ nullable: true }).isString().trim().isLength({ max: 60 }),
  body('vehicle_registration').optional({ nullable: true }).isString().trim().isLength({ max: 40 }),
  body('capacity').optional().isInt({ min: 0, max: 500 }).withMessage('capacity must be 0 to 500.'),
  body('current_password').optional({ nullable: true }).isString().isLength({ max: 128 }),
  body('new_password').optional({ nullable: true }).isString().isLength({ min: 8, max: 128 }).withMessage('new_password must be 8 to 128 characters.'),
  validate,
];

const riderAvailabilityRules = [
  body('is_available').exists({ values: 'null' }).withMessage('is_available is required.').isBoolean().withMessage('is_available must be true or false.'),
  validate,
];

const idParamRule = [param('id').isUUID().withMessage('id must be a valid id.'), validate];

module.exports = {
  ROLES,
  USER_STATUSES,
  STORE_STATUSES,
  CUSTOMER_STATUSES,
  registerStoreRules,
  loginRules,
  refreshRules,
  updateMeRules,
  customerRegisterRules,
  customerLoginRules,
  otpRequestRules,
  otpVerifyRules,
  userForgotPasswordRules,
  userResetPasswordRules,
  forgotPasswordRules,
  authResetPasswordRules,
  riderLoginRules,
  listStoresRules,
  createStoreRules,
  updateStoreRules,
  storeStatusRules,
  storeAccessRules,
  apiKeyStatusRules,
  listUsersRules,
  createUserRules,
  updateUserRules,
  userStatusRules,
  resetPasswordRules,
  listCustomersRules,
  customerStatusRules,
  updateCustomerMeRules,
  addressRules,
  updateAddressRules,
  listRidersRules,
  createRiderRules,
  updateRiderRules,
  riderMeRules,
  riderAvailabilityRules,
  idParamRule,
  validate,
};
