const emailService = require('../services/email.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.getConfig = asyncHandler(async (req, res) => {
  return ok(res, await emailService.getConfig());
});

exports.saveConfig = asyncHandler(async (req, res) => {
  return ok(res, await emailService.saveConfig(req.auth, req.body, req));
});

exports.setEnabled = asyncHandler(async (req, res) => {
  return ok(res, await emailService.setEnabled(req.auth, req.body, req));
});

exports.verifyConnection = asyncHandler(async (req, res) => {
  return ok(res, await emailService.verifyConnection());
});

exports.sendTestEmail = asyncHandler(async (req, res) => {
  return ok(res, await emailService.sendTestEmail(req.auth, req.body, req));
});

exports.internalSendOtp = asyncHandler(async (req, res) => {
  return ok(res, await emailService.sendPasswordResetOtp(req.body));
});
