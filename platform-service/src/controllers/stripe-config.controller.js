const stripeConfigService = require('../services/stripe-config.service');
const stripeFactory = require('../services/stripe-client.factory');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.getConfig = asyncHandler(async (req, res) => {
  return ok(res, await stripeConfigService.getConfig());
});

exports.saveConfig = asyncHandler(async (req, res) => {
  return ok(res, await stripeConfigService.saveConfig(req.auth, req.body, req));
});

exports.setEnabled = asyncHandler(async (req, res) => {
  return ok(res, await stripeConfigService.setEnabled(req.auth, req.body, req));
});

exports.verifyConnection = asyncHandler(async (req, res) => {
  const env = (req.body && req.body.environment) || (req.query && req.query.environment) || null;
  return ok(res, await stripeFactory.verifyConnection(req.auth, env, req));
});
