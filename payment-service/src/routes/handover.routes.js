const express = require('express');
const ctrl = require('../controllers/handover.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const riderOnly = [requireActor('rider'), requireStore];
const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

// ---------- Rider ----------
router.post('/', riderOnly, v.submitHandoverRules, ctrl.submitHandover);
router.get('/me/summary', riderOnly, ctrl.mySummary);
router.get('/me', riderOnly, v.riderHandoverListRules, ctrl.listMyHandovers);

// ---------- Staff ----------
router.get('/', staffRead, v.handoverListRules, ctrl.listHandovers);
router.get('/:id', staffRead, v.idParamRules, ctrl.getHandover);
router.post('/:id/confirm', ownerManager, v.handoverConfirmRules, ctrl.confirmHandover);
router.post('/:id/reject', ownerManager, v.handoverRejectRules, ctrl.rejectHandover);

module.exports = router;
