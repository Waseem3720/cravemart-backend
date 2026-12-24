const overviewService = require('../services/overview.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.getOverview = asyncHandler(async (req, res) => {
  return ok(res, await overviewService.getOverview(req.auth));
});
