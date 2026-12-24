const inventoryService = require('../services/inventory.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listMovements = asyncHandler(async (req, res) => {
  const data = await inventoryService.listMovements(req.auth, req.query);
  return ok(res, data);
});

exports.getMovement = asyncHandler(async (req, res) => {
  const data = await inventoryService.getMovement(req.auth, req.params.id, req.query);
  return ok(res, data);
});
