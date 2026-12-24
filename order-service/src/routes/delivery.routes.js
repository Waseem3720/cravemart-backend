const express = require('express');
const ctrl = require('../controllers/delivery.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const riderOnly = [requireActor('rider')];
const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const posStaff = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier'), requireStore];

// ---------- Rider ----------
router.get('/me/dashboard', riderOnly, ctrl.riderDashboard);
router.get('/me', riderOnly, v.myDeliveriesRules, ctrl.listMyDeliveries);
router.get('/me/:id', riderOnly, v.plainIdParamRules, ctrl.getMyDelivery);
router.post('/me/:id/accept', riderOnly, v.plainIdParamRules, ctrl.acceptDelivery);
router.post('/me/:id/pickup', riderOnly, v.plainIdParamRules, ctrl.pickupDelivery);
router.post('/me/:id/start', riderOnly, v.plainIdParamRules, ctrl.startDelivery);
router.post('/me/:id/complete', riderOnly, v.completeDeliveryRules, ctrl.completeDelivery);
router.post('/me/:id/fail', riderOnly, v.failDeliveryRules, ctrl.failDelivery);

// ---------- Staff (and service calls) ----------
router.get('/', staffRead, v.deliveryListRules, ctrl.listDeliveries);
router.post('/', posStaff, v.assignDeliveryRules, ctrl.assignDelivery);
router.get('/:id', staffRead, v.idParamRules, ctrl.getDelivery);
router.post('/:id/cancel', posStaff, v.idWithStoreBodyRules, ctrl.cancelDelivery);
router.post('/:id/reassign', posStaff, v.reassignDeliveryRules, ctrl.reassignDelivery);

module.exports = router;
