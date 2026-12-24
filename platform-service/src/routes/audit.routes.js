const express = require('express');
const ctrl = require('../controllers/audit.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const auditRead = [
  requireActor('user'),
  requireRole('platform_admin', 'store_owner', 'store_manager'),
];
const auditWrite = [
  requireActor('user'),
  requireRole('platform_admin', 'store_owner', 'store_manager', 'cashier', 'staff'),
];

router.get('/', auditRead, v.auditListRules, ctrl.listAuditLogs);
router.post('/', auditWrite, v.auditCreateRules, ctrl.createAuditLog);

module.exports = router;
