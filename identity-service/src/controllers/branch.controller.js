const branchService = require('../services/branch.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listBranches = asyncHandler(async (req, res) => {
  const storeId = req.params.storeId || req.query.store_id;
  const rows = await branchService.listBranches(req.auth, storeId);
  return ok(res, { items: rows });
});

exports.getBranch = asyncHandler(async (req, res) => {
  const storeId = req.params.storeId || req.query.store_id;
  const branch = await branchService.getBranch(req.auth, storeId, req.params.branchId);
  return ok(res, branch);
});

exports.createBranch = asyncHandler(async (req, res) => {
  const storeId = req.params.storeId || req.body.store_id;
  const branch = await branchService.createBranch(req.auth, storeId, req.body, req.ip);
  return created(res, branch);
});

exports.updateBranch = asyncHandler(async (req, res) => {
  const storeId = req.params.storeId || req.body.store_id || req.query.store_id;
  const branch = await branchService.updateBranch(req.auth, storeId, req.params.branchId, req.body);
  return ok(res, branch);
});

exports.updateBranchServices = asyncHandler(async (req, res) => {
  const storeId = req.params.storeId || req.body.store_id || req.query.store_id;
  const branch = await branchService.updateBranchServices(req.auth, storeId, req.params.branchId, req.body, req.ip);
  return ok(res, branch);
});

exports.deleteBranch = asyncHandler(async (req, res) => {
  const storeId = req.params.storeId || req.query.store_id;
  const data = await branchService.deleteBranch(req.auth, storeId, req.params.branchId, req.ip);
  return ok(res, data);
});
