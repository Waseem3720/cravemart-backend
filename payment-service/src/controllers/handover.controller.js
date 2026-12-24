const handoverService = require('../services/handover.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.submitHandover = asyncHandler(async (req, res) => {
  return created(res, await handoverService.submitHandover(req.auth, req.body));
});

exports.listMyHandovers = asyncHandler(async (req, res) => {
  return ok(res, await handoverService.listMyHandovers(req.auth, req.query));
});

exports.mySummary = asyncHandler(async (req, res) => {
  return ok(res, await handoverService.myHandoverSummary(req.auth));
});

exports.listHandovers = asyncHandler(async (req, res) => {
  return ok(res, await handoverService.listHandovers(req.auth, req.query));
});

exports.getHandover = asyncHandler(async (req, res) => {
  return ok(res, await handoverService.getHandover(req.auth, req.params.id, req.query));
});

exports.confirmHandover = asyncHandler(async (req, res) => {
  return ok(res, await handoverService.confirmHandover(req.auth, req.params.id, req.body));
});

exports.rejectHandover = asyncHandler(async (req, res) => {
  return ok(res, await handoverService.rejectHandover(req.auth, req.params.id, req.body));
});
