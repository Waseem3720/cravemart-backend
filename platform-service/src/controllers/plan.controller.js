const planService = require('../services/plan.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listPlans = asyncHandler(async (req, res) => {
  return ok(res, await planService.listPlans(req.auth, req.query));
});

exports.getPlan = asyncHandler(async (req, res) => {
  return ok(res, await planService.getPlan(req.auth, req.params.id));
});

exports.createPlan = asyncHandler(async (req, res) => {
  return created(res, await planService.createPlan(req.auth, req.body));
});

exports.updatePlan = asyncHandler(async (req, res) => {
  return ok(res, await planService.updatePlan(req.auth, req.params.id, req.body));
});

exports.deletePlan = asyncHandler(async (req, res) => {
  return ok(res, await planService.deletePlan(req.auth, req.params.id));
});
