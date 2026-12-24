const couponService = require('../services/coupon.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.publicCoupons = asyncHandler(async (req, res) => {
  return ok(res, await couponService.publicCoupons(req.query));
});

exports.validateCoupon = asyncHandler(async (req, res) => {
  return ok(res, await couponService.validateCoupon(req.auth, req.body));
});

exports.listCoupons = asyncHandler(async (req, res) => {
  return ok(res, await couponService.listCoupons(req.auth, req.query));
});

exports.getCoupon = asyncHandler(async (req, res) => {
  return ok(res, await couponService.getCoupon(req.auth, req.params.id, req.query));
});

exports.createCoupon = asyncHandler(async (req, res) => {
  return created(res, await couponService.createCoupon(req.auth, req.body));
});

exports.updateCoupon = asyncHandler(async (req, res) => {
  return ok(res, await couponService.updateCoupon(req.auth, req.params.id, req.body));
});

exports.deleteCoupon = asyncHandler(async (req, res) => {
  return ok(res, await couponService.deleteCoupon(req.auth, req.params.id, req.query));
});
