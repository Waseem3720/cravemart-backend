const express = require('express');
const ctrl = require('../controllers/integration.controller');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

router.get('/', requireAuth, requireRole('platform_admin', 'store_owner', 'store_manager'), ctrl.listIntegrations);
router.put('/:provider', requireAuth, requireRole('platform_admin', 'store_owner', 'store_manager'), ctrl.upsertIntegration);

module.exports = router;
