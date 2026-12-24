const productService = require('../services/product.service');
const imageService = require('../services/image.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

// ---------- Public storefront ----------

exports.publicProducts = asyncHandler(async (req, res) => {
  const data = await productService.publicProducts(req.query);
  return ok(res, data);
});

exports.publicProduct = asyncHandler(async (req, res) => {
  const data = await productService.publicProduct(req.params.id, req.query);
  return ok(res, data);
});

// ---------- Store side ----------

exports.listProducts = asyncHandler(async (req, res) => {
  const data = await productService.listProducts(req.auth, req.query);
  return ok(res, data);
});

exports.getProduct = asyncHandler(async (req, res) => {
  const data = await productService.getProduct(req.auth, req.params.id, req.query);
  return ok(res, data);
});

exports.createProduct = asyncHandler(async (req, res) => {
  const data = await productService.createProduct(req.auth, req.body);
  return created(res, data);
});

exports.updateProduct = asyncHandler(async (req, res) => {
  const data = await productService.updateProduct(req.auth, req.params.id, req.body);
  return ok(res, data);
});

exports.deleteProduct = asyncHandler(async (req, res) => {
  const data = await productService.deleteProduct(req.auth, req.params.id);
  return ok(res, data);
});

exports.bulkUpsert = asyncHandler(async (req, res) => {
  const data = await productService.bulkUpsertProducts(req.auth, req.body);
  return ok(res, data);
});

// ---------- Product images ----------

exports.listImages = asyncHandler(async (req, res) => {
  const data = await imageService.listImages(req.auth, req.params.id);
  return ok(res, data);
});

exports.addImage = asyncHandler(async (req, res) => {
  const data = await imageService.addImage(req.auth, req.params.id, req.body);
  return created(res, data);
});

exports.updateImage = asyncHandler(async (req, res) => {
  const data = await imageService.updateImage(req.auth, req.params.id, req.params.imageId, req.body);
  return ok(res, data);
});

exports.deleteImage = asyncHandler(async (req, res) => {
  const data = await imageService.deleteImage(req.auth, req.params.id, req.params.imageId);
  return ok(res, data);
});
