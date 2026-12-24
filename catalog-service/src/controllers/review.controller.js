const reviewService = require('../services/review.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.publicReviews = asyncHandler(async (req, res) => {
  const data = await reviewService.publicReviews(req.query);
  return ok(res, data);
});

exports.listReviewsStaff = asyncHandler(async (req, res) => {
  const data = await reviewService.listReviewsStaff(req.auth, req.query);
  return ok(res, data);
});

exports.listMyReviews = asyncHandler(async (req, res) => {
  const data = await reviewService.listMyReviews(req.auth, req.query);
  return ok(res, data);
});

exports.createReview = asyncHandler(async (req, res) => {
  const data = await reviewService.createReview(req.auth, req.body);
  return created(res, data);
});

exports.updateMyReview = asyncHandler(async (req, res) => {
  const data = await reviewService.updateMyReview(req.auth, req.params.id, req.body);
  return ok(res, data);
});

exports.setReviewVisibility = asyncHandler(async (req, res) => {
  const data = await reviewService.setReviewVisibility(req.auth, req.params.id, req.body.is_visible, req.query);
  return ok(res, data);
});

exports.deleteReview = asyncHandler(async (req, res) => {
  const data = await reviewService.deleteReview(req.auth, req.params.id, req.query);
  return ok(res, data);
});
