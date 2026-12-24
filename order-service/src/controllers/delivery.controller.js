const deliveryService = require('../services/delivery.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

// ---------- Staff ----------

exports.assignDelivery = asyncHandler(async (req, res) => {
  return created(res, await deliveryService.assignDelivery(req.auth, req.body));
});

exports.listDeliveries = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.listDeliveries(req.auth, req.query));
});

exports.getDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.getDelivery(req.auth, req.params.id, req.query));
});

exports.cancelDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.cancelDelivery(req.auth, req.params.id, req.body));
});

exports.reassignDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.reassignDelivery(req.auth, req.params.id, req.body));
});

// ---------- Rider ----------

exports.listMyDeliveries = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.listMyDeliveries(req.auth, req.query));
});

exports.getMyDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.getMyDelivery(req.auth, req.params.id));
});

exports.acceptDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.acceptDelivery(req.auth, req.params.id));
});

exports.pickupDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.pickupDelivery(req.auth, req.params.id));
});

exports.startDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.startDelivery(req.auth, req.params.id));
});

exports.completeDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.completeDelivery(req.auth, req.params.id, req.body));
});

exports.failDelivery = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.failDelivery(req.auth, req.params.id, req.body));
});

exports.riderDashboard = asyncHandler(async (req, res) => {
  return ok(res, await deliveryService.riderDashboard(req.auth));
});
