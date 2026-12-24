const tipService = require('../services/tip.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.createTip = asyncHandler(async (req, res) => {
  return created(res, await tipService.createTip(req.auth, req.body));
});

exports.listTips = asyncHandler(async (req, res) => {
  return ok(res, await tipService.listTips(req.auth, req.query));
});

exports.summary = asyncHandler(async (req, res) => {
  return ok(res, await tipService.tipsSummary(req.auth, req.query));
});

exports.getTip = asyncHandler(async (req, res) => {
  return ok(res, await tipService.getTip(req.auth, req.params.id, req.query));
});

exports.listMyTips = asyncHandler(async (req, res) => {
  return ok(res, await tipService.listMyTips(req.auth, req.query));
});

exports.mySummary = asyncHandler(async (req, res) => {
  return ok(res, await tipService.myTipSummary(req.auth, req.query));
});
