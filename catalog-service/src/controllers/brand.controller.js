const brandService = require('../services/brand.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.publicBrands = asyncHandler(async (req, res) => {
  const data = await brandService.publicBrands(req.query);
  return ok(res, data);
});

exports.listBrands = asyncHandler(async (req, res) => {
  const data = await brandService.listBrands(req.auth, req.query);
  return ok(res, data);
});

exports.getBrand = asyncHandler(async (req, res) => {
  const data = await brandService.getBrand(req.auth, req.params.id);
  return ok(res, data);
});

exports.createBrand = asyncHandler(async (req, res) => {
  const data = await brandService.createBrand(req.auth, req.body);
  return created(res, data);
});

exports.updateBrand = asyncHandler(async (req, res) => {
  const data = await brandService.updateBrand(req.auth, req.params.id, req.body);
  return ok(res, data);
});

exports.deleteBrand = asyncHandler(async (req, res) => {
  const data = await brandService.deleteBrand(req.auth, req.params.id);
  return ok(res, data);
});
