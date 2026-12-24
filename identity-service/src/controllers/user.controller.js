const userService = require('../services/user.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listUsers = asyncHandler(async (req, res) => {
  const data = await userService.listUsers(req.auth, req.query);
  return ok(res, data);
});

exports.createUser = asyncHandler(async (req, res) => {
  const user = await userService.createUser(req.auth, req.body);
  return created(res, user);
});

exports.getUser = asyncHandler(async (req, res) => {
  const user = await userService.getUser(req.auth, req.params.id);
  return ok(res, user);
});

exports.updateUser = asyncHandler(async (req, res) => {
  const user = await userService.updateUser(req.auth, req.params.id, req.body);
  return ok(res, user);
});

exports.setUserStatus = asyncHandler(async (req, res) => {
  const user = await userService.setUserStatus(req.auth, req.params.id, req.body.status);
  return ok(res, user);
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const user = await userService.resetUserPassword(req.auth, req.params.id, req.body.password);
  return ok(res, user);
});

exports.deleteUser = asyncHandler(async (req, res) => {
  const data = await userService.deleteUser(req.auth, req.params.id);
  return ok(res, data);
});
