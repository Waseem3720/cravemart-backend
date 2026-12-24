const express = require('express');
const ctrl = require('../controllers/shift.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const riderOnly = [requireActor('rider')];
const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];

// ---------- Rider ----------
router.get('/me/current', riderOnly, ctrl.currentShift);
router.post('/me/start', riderOnly, v.startShiftRules, ctrl.startShift);
router.post('/me/end', riderOnly, v.endShiftRules, ctrl.endShift);
router.get('/me/x-report', riderOnly, ctrl.xReport);
router.get('/me', riderOnly, v.myShiftsRules, ctrl.listMyShifts);
router.get('/me/:id', riderOnly, v.plainIdParamRules, ctrl.getMyShift);

// ---------- Staff (and service calls) ----------
router.get('/', staffRead, v.listShiftsRules, ctrl.listShifts);
router.get('/:id', staffRead, v.idParamRules, ctrl.getShift);

module.exports = router;
