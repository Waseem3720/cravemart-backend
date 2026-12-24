const refundService = require('../services/refund.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listRefunds = asyncHandler(async (req, res) => {
  return ok(res, await refundService.listRefunds(req.auth, req.query));
});

exports.listAdminRefunds = asyncHandler(async (req, res) => {
  return ok(res, await refundService.listAdminRefunds(req.query));
});

exports.getRefund = asyncHandler(async (req, res) => {
  return ok(res, await refundService.getRefund(req.auth, req.params.id, req.query));
});

exports.createRefund = asyncHandler(async (req, res) => {
  return created(res, await refundService.createRefund(req.auth, req.body));
});

exports.approveRefund = asyncHandler(async (req, res) => {
  return ok(res, await refundService.approveRefund(req.auth, req.params.id, req.body));
});

exports.rejectRefund = asyncHandler(async (req, res) => {
  return ok(res, await refundService.rejectRefund(req.auth, req.params.id, req.body));
});

exports.processRefund = asyncHandler(async (req, res) => {
  return ok(res, await refundService.processRefund(req.auth, req.params.id, req.body));
});
