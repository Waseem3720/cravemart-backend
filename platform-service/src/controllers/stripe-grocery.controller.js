const stripeConfigService = require('../services/stripe-config.service');
const stripeGroceryService = require('../services/stripe-grocery.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

// Admin endpoints (platform_admin JWT only, masked secrets)
exports.getGroceryConfig = asyncHandler(async (req, res) => {
  return ok(res, await stripeConfigService.getGroceryConfig());
});

exports.saveGroceryConfig = asyncHandler(async (req, res) => {
  return ok(res, await stripeConfigService.saveGroceryConfig(req.auth, req.body, req));
});

exports.setGroceryEnabled = asyncHandler(async (req, res) => {
  return ok(res, await stripeConfigService.setGroceryEnabled(req.auth, req.body, req));
});

// Internal-only endpoints (x-internal-key only, secret keys stay inside platform-service)
exports.internalGetGroceryConfig = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const env = (req.query && req.query.environment) || null;
  return ok(res, await stripeConfigService.getInternalGroceryConfig(env));
});

exports.internalCreatePaymentIntent = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return created(res, await stripeGroceryService.createPaymentIntent(req.body));
});

exports.internalRetrievePaymentIntent = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return ok(res, await stripeGroceryService.retrievePaymentIntent(req.params.id, req.query.environment || null));
});

exports.internalCancelPaymentIntent = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return ok(res, await stripeGroceryService.cancelPaymentIntent(req.params.id, (req.body && req.body.environment) || null));
});

exports.internalGetChargeFee = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return ok(res, await stripeGroceryService.getChargeFee(req.params.id, req.query.environment || null));
});

exports.internalCreateRefund = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return created(res, await stripeGroceryService.createRefund(req.body));
});

exports.internalVerifyWebhook = asyncHandler(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return ok(res, await stripeGroceryService.verifyGroceryWebhook(req.body));
});
