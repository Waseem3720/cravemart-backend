const express = require('express');
const ctrl = require('../controllers/payout.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const riderOnly = [requireActor('rider'), requireStore];
const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

// ---------- Rider ----------
router.get('/me/summary', riderOnly, ctrl.mySummary);
router.get('/me', riderOnly, v.myPayoutListRules, ctrl.listMyPayouts);

// ---------- Staff ----------
router.get('/', staffRead, v.payoutListRules, ctrl.listPayouts);
router.post('/', ownerManager, v.createPayoutRules, ctrl.createPayout);
router.get('/:id', staffRead, v.idParamRules, ctrl.getPayout);
router.post('/:id/approve', ownerManager, v.payoutApproveRules, ctrl.approvePayout);
router.post('/:id/pay', ownerManager, v.payoutPayRules, ctrl.payPayout);
router.post('/:id/cancel', ownerManager, v.payoutCancelRules, ctrl.cancelPayout);

module.exports = router;
