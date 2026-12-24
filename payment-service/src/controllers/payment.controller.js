const paymentService = require('../services/payment.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.webhook = asyncHandler(async (req, res) => {
  return ok(res, await paymentService.handleWebhook(req.params.gateway, req, req.body || {}));
});

exports.createPayment = asyncHandler(async (req, res) => {
  return created(res, await paymentService.createPayment(req.auth, req.body));
});

exports.listPayments = asyncHandler(async (req, res) => {
  return ok(res, await paymentService.listPayments(req.auth, req.query));
});

exports.summary = asyncHandler(async (req, res) => {
  return ok(res, await paymentService.paymentSummary(req.auth, req.query));
});

exports.getPayment = asyncHandler(async (req, res) => {
  return ok(res, await paymentService.getPayment(req.auth, req.params.id, req.query));
});

exports.capturePayment = asyncHandler(async (req, res) => {
  return ok(res, await paymentService.capturePayment(req.auth, req.params.id, req.body));
});

exports.failPayment = asyncHandler(async (req, res) => {
  return ok(res, await paymentService.failPayment(req.auth, req.params.id, req.body));
});
