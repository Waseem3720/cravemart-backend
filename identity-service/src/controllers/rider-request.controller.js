const reqService = require('../services/rider-request.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listRequests = asyncHandler(async (req, res) => {
  const data = await reqService.listRequests(req.auth, req.query);
  return ok(res, data);
});

exports.createRequest = asyncHandler(async (req, res) => {
  const data = await reqService.createRequest(req.auth, req.body);
  return created(res, data);
});

exports.approveRequest = asyncHandler(async (req, res) => {
  const data = await reqService.approveRequest(req.auth, req.params.id, req.body);
  return ok(res, data);
});

exports.rejectRequest = asyncHandler(async (req, res) => {
  const data = await reqService.rejectRequest(req.auth, req.params.id, req.body);
  return ok(res, data);
});
