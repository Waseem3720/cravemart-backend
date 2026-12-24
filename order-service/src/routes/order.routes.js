const express = require('express');
const ctrl = require('../controllers/order.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const customerOnly = [requireActor('customer')];
const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const posStaff = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

// ---------- Customer ----------
router.post('/', customerOnly, v.placeOrderRules, ctrl.placeOrder);
router.get('/my', customerOnly, v.myOrdersRules, ctrl.listMyOrders);
router.get('/my/:id', customerOnly, v.plainIdParamRules, ctrl.getMyOrder);
router.post('/my/:id/cancel', customerOnly, v.plainIdParamRules, ctrl.cancelMyOrder);

// ---------- Staff (and service calls) ----------
router.get('/', staffRead, v.listOrdersRules, ctrl.listOrders);
router.post('/:id/status', posStaff, v.orderStatusRules, ctrl.updateStatus);
router.post('/:id/cancel', posStaff, v.orderCancelRules, ctrl.cancelOrder);
router.post('/:id/payment', ownerManager, v.orderPaymentRules, ctrl.setPaymentStatus);
router.get('/:id', staffRead, v.idParamRules, ctrl.getOrder);

module.exports = router;
