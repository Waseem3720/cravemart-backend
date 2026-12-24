const categoryService = require('../services/category.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.publicCategories = asyncHandler(async (req, res) => {
  const data = await categoryService.publicCategories(req.query);
  return ok(res, data);
});

exports.listCategories = asyncHandler(async (req, res) => {
  const data = await categoryService.listCategories(req.auth, req.query);
  return ok(res, data);
});

exports.getCategory = asyncHandler(async (req, res) => {
  const data = await categoryService.getCategory(req.auth, req.params.id);
  return ok(res, data);
});

exports.createCategory = asyncHandler(async (req, res) => {
  const data = await categoryService.createCategory(req.auth, req.body);
  return created(res, data);
});

exports.updateCategory = asyncHandler(async (req, res) => {
  const data = await categoryService.updateCategory(req.auth, req.params.id, req.body);
  return ok(res, data);
});

exports.deleteCategory = asyncHandler(async (req, res) => {
  const data = await categoryService.deleteCategory(req.auth, req.params.id);
  return ok(res, data);
});
