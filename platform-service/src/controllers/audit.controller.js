const auditService = require('../services/audit.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listAuditLogs = asyncHandler(async (req, res) => {
  return ok(res, await auditService.listAuditLogs(req.auth, req.query));
});

exports.createAuditLog = asyncHandler(async (req, res) => {
  return created(res, await auditService.createAudit(req.auth, req.body, req));
});
