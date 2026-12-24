const subscriptionService = require('../services/subscription.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listSubscriptions = asyncHandler(async (req, res) => {
  return ok(res, await subscriptionService.listSubscriptions(req.auth, req.query));
});

exports.currentSubscription = asyncHandler(async (req, res) => {
  return ok(res, await subscriptionService.currentSubscription(req.auth));
});

exports.getSubscription = asyncHandler(async (req, res) => {
  return ok(res, await subscriptionService.getSubscription(req.auth, req.params.id));
});

exports.createSubscription = asyncHandler(async (req, res) => {
  return created(res, await subscriptionService.createSubscription(req.auth, req.body));
});

exports.updateSubscription = asyncHandler(async (req, res) => {
  return ok(res, await subscriptionService.updateSubscription(req.auth, req.params.id, req.body));
});

exports.cancelSubscription = asyncHandler(async (req, res) => {
  return ok(res, await subscriptionService.cancelSubscription(req.auth, req.params.id));
});
