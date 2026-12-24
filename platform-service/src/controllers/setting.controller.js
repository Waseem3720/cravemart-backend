const settingService = require('../services/setting.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listSettings = asyncHandler(async (req, res) => {
  return ok(res, await settingService.listSettings(req.auth));
});

exports.getSetting = asyncHandler(async (req, res) => {
  return ok(res, await settingService.getSetting(req.auth, req.params.key));
});

exports.putSetting = asyncHandler(async (req, res) => {
  return ok(res, await settingService.putSetting(req.auth, req.params.key, req.body));
});

exports.deleteSetting = asyncHandler(async (req, res) => {
  return ok(res, await settingService.deleteSetting(req.auth, req.params.key));
});
