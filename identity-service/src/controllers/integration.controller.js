const integrationService = require('../services/integration.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listIntegrations = asyncHandler(async (req, res) => {
  const items = await integrationService.listIntegrations(req.auth, req.query.store_id);
  return ok(res, { items });
});

exports.upsertIntegration = asyncHandler(async (req, res) => {
  const data = await integrationService.upsertIntegration(req.auth, req.params.provider, req.body);
  return ok(res, data);
});
