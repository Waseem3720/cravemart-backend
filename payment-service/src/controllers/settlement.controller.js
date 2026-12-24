const settlementService = require('../services/settlement.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listSettlements = asyncHandler(async (req, res) => {
  return ok(res, await settlementService.listSettlements(req.auth, req.query));
});

exports.getSettlement = asyncHandler(async (req, res) => {
  return ok(res, await settlementService.getSettlement(req.auth, req.params.id, req.query));
});

exports.createSettlement = asyncHandler(async (req, res) => {
  return created(res, await settlementService.createSettlement(req.auth, req.body));
});

exports.setStatus = asyncHandler(async (req, res) => {
  return ok(res, await settlementService.setSettlementStatus(req.auth, req.params.id, req.body));
});
