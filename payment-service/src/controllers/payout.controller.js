const payoutService = require('../services/payout.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listPayouts = asyncHandler(async (req, res) => {
  return ok(res, await payoutService.listPayouts(req.auth, req.query));
});

exports.getPayout = asyncHandler(async (req, res) => {
  return ok(res, await payoutService.getPayout(req.auth, req.params.id, req.query));
});

exports.createPayout = asyncHandler(async (req, res) => {
  return created(res, await payoutService.createPayout(req.auth, req.body));
});

exports.approvePayout = asyncHandler(async (req, res) => {
  return ok(res, await payoutService.approvePayout(req.auth, req.params.id, req.body));
});

exports.payPayout = asyncHandler(async (req, res) => {
  return ok(res, await payoutService.payPayout(req.auth, req.params.id, req.body));
});

exports.cancelPayout = asyncHandler(async (req, res) => {
  return ok(res, await payoutService.cancelPayout(req.auth, req.params.id, req.body));
});

exports.listMyPayouts = asyncHandler(async (req, res) => {
  return ok(res, await payoutService.listMyPayouts(req.auth, req.query));
});

exports.mySummary = asyncHandler(async (req, res) => {
  return ok(res, await payoutService.myPayoutSummary(req.auth));
});
