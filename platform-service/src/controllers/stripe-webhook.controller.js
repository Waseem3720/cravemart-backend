const billingService = require('../services/billing.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.handleStripeWebhook = asyncHandler(async (req, res) => {
  return ok(res, await billingService.handleStripeWebhook(req));
});
