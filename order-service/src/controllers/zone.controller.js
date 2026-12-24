const zoneService = require('../services/zone.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.publicCheck = asyncHandler(async (req, res) => {
  return ok(res, await zoneService.publicCheck(req.query));
});

exports.listZones = asyncHandler(async (req, res) => {
  return ok(res, await zoneService.listZones(req.auth, req.query));
});

exports.getZone = asyncHandler(async (req, res) => {
  return ok(res, await zoneService.getZone(req.auth, req.params.id, req.query));
});

exports.createZone = asyncHandler(async (req, res) => {
  return created(res, await zoneService.createZone(req.auth, req.body));
});

exports.updateZone = asyncHandler(async (req, res) => {
  return ok(res, await zoneService.updateZone(req.auth, req.params.id, req.body));
});

exports.deleteZone = asyncHandler(async (req, res) => {
  return ok(res, await zoneService.deleteZone(req.auth, req.params.id, req.query));
});
