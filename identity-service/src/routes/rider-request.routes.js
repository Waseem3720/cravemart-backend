const express = require('express');
const ctrl = require('../controllers/rider-request.controller');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

router.get('/', requireAuth, requireRole('platform_admin', 'store_owner', 'store_manager'), ctrl.listRequests);
router.post('/', requireAuth, requireRole('platform_admin', 'store_owner', 'store_manager'), ctrl.createRequest);
router.post('/:id/approve', requireAuth, requireRole('platform_admin', 'store_owner', 'store_manager'), ctrl.approveRequest);
router.post('/:id/reject', requireAuth, requireRole('platform_admin', 'store_owner', 'store_manager'), ctrl.rejectRequest);

module.exports = router;
