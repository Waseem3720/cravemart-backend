const inventoryService = require('../services/inventory.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.publicAvailability = asyncHandler(async (req, res) => {
  const data = await inventoryService.publicAvailability(req.query);
  return ok(res, data);
});

exports.listLevels = asyncHandler(async (req, res) => {
  const data = await inventoryService.listLevels(req.auth, req.query);
  return ok(res, data);
});

exports.lowStock = asyncHandler(async (req, res) => {
  const data = await inventoryService.lowStock(req.auth, req.query);
  return ok(res, data);
});

exports.summary = asyncHandler(async (req, res) => {
  const data = await inventoryService.summary(req.auth, req.query);
  return ok(res, data);
});

exports.getLevel = asyncHandler(async (req, res) => {
  const data = await inventoryService.getLevel(req.auth, req.params.productId, req.query);
  return ok(res, data);
});

exports.createLevel = asyncHandler(async (req, res) => {
  const data = await inventoryService.createLevel(req.auth, req.body);
  return created(res, data);
});

exports.updateLevel = asyncHandler(async (req, res) => {
  const data = await inventoryService.updateLevel(req.auth, req.params.productId, req.body);
  return ok(res, data);
});

exports.adjustStock = asyncHandler(async (req, res) => {
  const data = await inventoryService.adjustStock(req.auth, req.body);
  return created(res, data);
});

exports.recordWastage = asyncHandler(async (req, res) => {
  const data = await inventoryService.recordWastage(req.auth, req.body);
  return created(res, data);
});

exports.stockTake = asyncHandler(async (req, res) => {
  const data = await inventoryService.stockTake(req.auth, req.body);
  return ok(res, data);
});

exports.receivePurchaseReceipt = asyncHandler(async (req, res) => {
  const data = await inventoryService.receivePurchaseReceipt(req.auth, req.body);
  return created(res, data);
});
