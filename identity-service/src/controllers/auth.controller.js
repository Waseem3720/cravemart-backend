const authService = require('../services/auth.service');
const riderService = require('../services/rider.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

const meta = authService.requestMeta;

exports.registerStore = asyncHandler(async (req, res) => {
  const data = await authService.registerStore(req.body, meta(req));
  return created(res, data);
});

exports.login = asyncHandler(async (req, res) => {
  const data = await authService.loginUser(req.body, meta(req));
  return ok(res, data);
});

exports.refresh = asyncHandler(async (req, res) => {
  const data = await authService.refresh(req.body.refresh_token, meta(req));
  return ok(res, data);
});

exports.logout = asyncHandler(async (req, res) => {
  const data = await authService.logout(req.body && req.body.refresh_token);
  return ok(res, data);
});

exports.me = asyncHandler(async (req, res) => {
  const data = await authService.getSession(req.auth);
  return ok(res, data);
});

exports.updateMe = asyncHandler(async (req, res) => {
  const data = await authService.updateMe(req.auth, req.body);
  return ok(res, data);
});

exports.userForgotPassword = asyncHandler(async (req, res) => {
  const data = await authService.forgotUserPassword(req.body);
  return ok(res, data);
});

exports.userResetPassword = asyncHandler(async (req, res) => {
  const data = await authService.resetUserPassword(req.body);
  return ok(res, data);
});

// ---------- Customer auth ----------

exports.registerCustomer = asyncHandler(async (req, res) => {
  const data = await authService.registerCustomer(req.body, meta(req));
  return created(res, data);
});

exports.loginCustomer = asyncHandler(async (req, res) => {
  const data = await authService.loginCustomer(req.body, meta(req));
  return ok(res, data);
});

exports.requestOtp = asyncHandler(async (req, res) => {
  const data = await authService.requestCustomerOtp(req.body);
  return ok(res, data);
});

exports.verifyOtp = asyncHandler(async (req, res) => {
  const data = await authService.verifyCustomerOtp(req.body, meta(req));
  return ok(res, data);
});

exports.forgotPassword = asyncHandler(async (req, res) => {
  const data = await authService.forgotCustomerPassword(req.body);
  return ok(res, data);
});

exports.resetPassword = asyncHandler(async (req, res) => {
  const data = await authService.resetCustomerPassword(req.body);
  return ok(res, data);
});

// ---------- Rider auth ----------

exports.loginRider = asyncHandler(async (req, res) => {
  const data = await riderService.loginRider(req.body, meta(req));
  return ok(res, data);
});

// ---------- Impersonation & Security Audit ----------

exports.impersonateStore = asyncHandler(async (req, res) => {
  const data = await authService.impersonateStore(req.auth, req.body.store_id, meta(req));
  return ok(res, data);
});

exports.endImpersonation = asyncHandler(async (req, res) => {
  const restoreToken = req.body?.restore_token || req.headers['x-restore-token'];
  const data = await authService.endImpersonation(req.auth, restoreToken, meta(req));
  return ok(res, data);
});

exports.listSecurityAudit = asyncHandler(async (req, res) => {
  const data = await authService.listSecurityAudit(req.auth, req.query);
  return ok(res, data);
});
