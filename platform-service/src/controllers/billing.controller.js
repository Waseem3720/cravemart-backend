const stripeConfigService = require('../services/stripe-config.service');
const billingService = require('../services/billing.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.getBillingConfig = asyncHandler(async (req, res) => {
  return ok(res, await stripeConfigService.getPublicBillingConfig());
});

exports.createCheckoutSession = asyncHandler(async (req, res) => {
  return created(res, await billingService.createCheckoutSession(req.auth, req.body, req));
});

exports.cancelMySubscription = asyncHandler(async (req, res) => {
  return ok(res, await billingService.cancelMySubscription(req.auth, req.body, req));
});

exports.reconcileSubscription = asyncHandler(async (req, res) => {
  return ok(res, await billingService.reconcileSubscription(req.auth, req.params.id, req));
});
