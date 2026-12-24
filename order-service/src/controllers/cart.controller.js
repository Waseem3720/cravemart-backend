const cartService = require('../services/cart.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.getCart = asyncHandler(async (req, res) => {
  return ok(res, await cartService.getCart(req.auth, req.query));
});

exports.updateCart = asyncHandler(async (req, res) => {
  return ok(res, await cartService.updateCart(req.auth, req.body, req.query));
});

exports.abandonCart = asyncHandler(async (req, res) => {
  return ok(res, await cartService.abandonCart(req.auth));
});

exports.addItem = asyncHandler(async (req, res) => {
  return ok(res, await cartService.addItem(req.auth, req.body, req.query));
});

exports.updateItem = asyncHandler(async (req, res) => {
  return ok(res, await cartService.updateItem(req.auth, req.params.productId, req.body, req.query));
});

exports.removeItem = asyncHandler(async (req, res) => {
  return ok(res, await cartService.removeItem(req.auth, req.params.productId, req.query));
});
