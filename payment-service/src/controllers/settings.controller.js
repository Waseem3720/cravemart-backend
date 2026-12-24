const settingsService = require('../services/settings.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.getSettings = asyncHandler(async (req, res) => {
  return ok(res, await settingsService.getSettings(req.auth, req.query));
});

exports.updateSettings = asyncHandler(async (req, res) => {
  return ok(res, await settingsService.updateSettings(req.auth, req.body));
});

exports.getRiderPay = asyncHandler(async (req, res) => {
  return ok(res, await settingsService.getRiderPay(req.auth, req.query));
});

exports.updateRiderPay = asyncHandler(async (req, res) => {
  return ok(res, await settingsService.updateRiderPay(req.auth, req.body));
});

exports.listAdminStoreFees = asyncHandler(async (req, res) => {
  return ok(res, await settingsService.listAdminStoreFees());
});

exports.getAdminStoreFees = asyncHandler(async (req, res) => {
  return ok(res, await settingsService.getAdminStoreFees(req.params.storeId));
});

exports.updateAdminStoreFees = asyncHandler(async (req, res) => {
  return ok(res, await settingsService.updateAdminStoreFees(req.params.storeId, req.body));
});
