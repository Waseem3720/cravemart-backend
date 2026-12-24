const riderService = require('../services/rider.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listRiders = asyncHandler(async (req, res) => {
  const data = await riderService.listRiders(req.auth, req.query);
  return ok(res, data);
});

exports.createRider = asyncHandler(async (req, res) => {
  const rider = await riderService.createRider(req.auth, req.body);
  return created(res, rider);
});

exports.getMe = asyncHandler(async (req, res) => {
  const data = await riderService.getMe(req.auth);
  return ok(res, data);
});

exports.updateMe = asyncHandler(async (req, res) => {
  const data = await riderService.updateMe(req.auth, req.body);
  return ok(res, data);
});

exports.setAvailability = asyncHandler(async (req, res) => {
  const rider = await riderService.setAvailability(req.auth, req.body.is_available);
  return ok(res, rider);
});

exports.getRider = asyncHandler(async (req, res) => {
  const rider = await riderService.getRider(req.auth, req.params.id);
  return ok(res, rider);
});

exports.updateRider = asyncHandler(async (req, res) => {
  const rider = await riderService.updateRider(req.auth, req.params.id, req.body);
  return ok(res, rider);
});

exports.setRiderStatus = asyncHandler(async (req, res) => {
  const rider = await riderService.setRiderStatus(req.auth, req.params.id, req.body.status);
  return ok(res, rider);
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const rider = await riderService.resetRiderPassword(req.auth, req.params.id, req.body.password);
  return ok(res, rider);
});

exports.deleteRider = asyncHandler(async (req, res) => {
  const data = await riderService.deleteRider(req.auth, req.params.id);
  return ok(res, data);
});
