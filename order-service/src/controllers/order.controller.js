const orderService = require('../services/order.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.placeOrder = asyncHandler(async (req, res) => {
  return created(res, await orderService.placeOrder(req.auth, req.body));
});

exports.listMyOrders = asyncHandler(async (req, res) => {
  return ok(res, await orderService.listMyOrders(req.auth, req.query));
});

exports.getMyOrder = asyncHandler(async (req, res) => {
  return ok(res, await orderService.getMyOrder(req.auth, req.params.id));
});

exports.cancelMyOrder = asyncHandler(async (req, res) => {
  return ok(res, await orderService.cancelMyOrder(req.auth, req.params.id));
});

exports.listOrders = asyncHandler(async (req, res) => {
  return ok(res, await orderService.listOrders(req.auth, req.query));
});

exports.getOrder = asyncHandler(async (req, res) => {
  return ok(res, await orderService.getOrder(req.auth, req.params.id, req.query));
});

exports.updateStatus = asyncHandler(async (req, res) => {
  return ok(res, await orderService.updateStatus(req.auth, req.params.id, req.body));
});

exports.cancelOrder = asyncHandler(async (req, res) => {
  return ok(res, await orderService.cancelOrder(req.auth, req.params.id, req.body));
});

exports.setPaymentStatus = asyncHandler(async (req, res) => {
  return ok(res, await orderService.setPaymentStatus(req.auth, req.params.id, req.body));
});
