const purchaseService = require('../services/purchase.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listPurchaseOrders = asyncHandler(async (req, res) => {
  return ok(res, await purchaseService.listPurchaseOrders(req.auth, req.query));
});

exports.summary = asyncHandler(async (req, res) => {
  return ok(res, await purchaseService.summary(req.auth, req.query));
});

exports.getPurchaseOrder = asyncHandler(async (req, res) => {
  return ok(res, await purchaseService.getPurchaseOrder(req.auth, req.params.id, req.query));
});

exports.createPurchaseOrder = asyncHandler(async (req, res) => {
  return created(res, await purchaseService.createPurchaseOrder(req.auth, req.body));
});

exports.updatePurchaseOrder = asyncHandler(async (req, res) => {
  return ok(res, await purchaseService.updatePurchaseOrder(req.auth, req.params.id, req.body));
});

exports.markOrdered = asyncHandler(async (req, res) => {
  return ok(res, await purchaseService.markOrdered(req.auth, req.params.id, req.body));
});

exports.cancelPurchaseOrder = asyncHandler(async (req, res) => {
  return ok(res, await purchaseService.cancelPurchaseOrder(req.auth, req.params.id, req.body));
});

exports.deletePurchaseOrder = asyncHandler(async (req, res) => {
  return ok(res, await purchaseService.deletePurchaseOrder(req.auth, req.params.id, req.query));
});
