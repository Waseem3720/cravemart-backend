const express = require('express');
const ctrl = require('../controllers/tip.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const customerOnly = [requireActor('customer')];
const riderOnly = [requireActor('rider'), requireStore];
const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];

// ---------- Customer ----------
router.post('/', customerOnly, v.createTipRules, ctrl.createTip);

// ---------- Rider ----------
router.get('/me/summary', riderOnly, v.myTipSummaryRules, ctrl.mySummary);
router.get('/me', riderOnly, v.myTipListRules, ctrl.listMyTips);

// ---------- Staff ----------
router.get('/summary', staffRead, v.tipSummaryRules, ctrl.summary);
router.get('/', staffRead, v.tipListRules, ctrl.listTips);
router.get('/:id', staffRead, v.idParamRules, ctrl.getTip);

module.exports = router;
