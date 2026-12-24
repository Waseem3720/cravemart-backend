const express = require('express');
const ctrl = require('../controllers/purchase.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/', staffRead, v.poListRules, ctrl.listPurchaseOrders);
router.get('/summary', staffRead, v.poSummaryRules, ctrl.summary);
router.post('/', ownerManager, v.createPurchaseOrderRules, ctrl.createPurchaseOrder);
router.get('/:id', staffRead, v.idParamRules, ctrl.getPurchaseOrder);
router.patch('/:id', ownerManager, v.updatePurchaseOrderRules, ctrl.updatePurchaseOrder);
router.delete('/:id', ownerManager, v.idParamRules, ctrl.deletePurchaseOrder);
router.post('/:id/order', ownerManager, v.markOrderedRules, ctrl.markOrdered);
router.post('/:id/cancel', ownerManager, v.cancelPurchaseOrderRules, ctrl.cancelPurchaseOrder);

module.exports = router;
