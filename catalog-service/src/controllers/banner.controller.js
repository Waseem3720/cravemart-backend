const bannerService = require('../services/banner.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.publicBanners = asyncHandler(async (req, res) => {
  const data = await bannerService.publicBanners(req.query);
  return ok(res, data);
});

exports.listBanners = asyncHandler(async (req, res) => {
  const data = await bannerService.listBanners(req.auth, req.query);
  return ok(res, data);
});

exports.getBanner = asyncHandler(async (req, res) => {
  const data = await bannerService.getBanner(req.auth, req.params.id);
  return ok(res, data);
});

exports.createBanner = asyncHandler(async (req, res) => {
  const data = await bannerService.createBanner(req.auth, req.body);
  return created(res, data);
});

exports.updateBanner = asyncHandler(async (req, res) => {
  const data = await bannerService.updateBanner(req.auth, req.params.id, req.body);
  return ok(res, data);
});

exports.deleteBanner = asyncHandler(async (req, res) => {
  const data = await bannerService.deleteBanner(req.auth, req.params.id);
  return ok(res, data);
});
