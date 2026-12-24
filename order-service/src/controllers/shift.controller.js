const shiftService = require('../services/shift.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.currentShift = asyncHandler(async (req, res) => {
  return ok(res, await shiftService.currentShift(req.auth));
});

exports.startShift = asyncHandler(async (req, res) => {
  return created(res, await shiftService.startShift(req.auth, req.body));
});

exports.endShift = asyncHandler(async (req, res) => {
  return ok(res, await shiftService.endShift(req.auth, req.body));
});

exports.xReport = asyncHandler(async (req, res) => {
  return ok(res, await shiftService.xReport(req.auth));
});

exports.listMyShifts = asyncHandler(async (req, res) => {
  return ok(res, await shiftService.listMyShifts(req.auth, req.query));
});

exports.getMyShift = asyncHandler(async (req, res) => {
  return ok(res, await shiftService.getMyShift(req.auth, req.params.id));
});

exports.listShifts = asyncHandler(async (req, res) => {
  return ok(res, await shiftService.listShifts(req.auth, req.query));
});

exports.getShift = asyncHandler(async (req, res) => {
  return ok(res, await shiftService.getShift(req.auth, req.params.id, req.query));
});
