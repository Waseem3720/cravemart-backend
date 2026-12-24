const express = require('express');
const ctrl = require('../controllers/inventory.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Public storefront: in stock or out of stock for products.
router.get('/public/availability', v.availabilityRules, ctrl.publicAvailability);

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/levels', staffRead, v.levelListRules, ctrl.listLevels);
router.get('/low-stock', staffRead, v.lowStockListRules, ctrl.lowStock);
router.get('/summary', staffRead, v.lowStockListRules, ctrl.summary);
router.post('/levels', ownerManager, v.createLevelRules, ctrl.createLevel);
router.get('/levels/:productId', staffRead, v.levelParamRules, ctrl.getLevel);
router.patch('/levels/:productId', ownerManager, v.updateLevelRules, ctrl.updateLevel);
router.post('/adjustments', ownerManager, v.adjustRules, ctrl.adjustStock);
router.post('/wastage', ownerManager, v.wastageRules, ctrl.recordWastage);
router.post('/stock-take', ownerManager, v.stockTakeRules, ctrl.stockTake);
router.post('/purchase-receipts', ownerManager, v.receiptRules, ctrl.receivePurchaseReceipt);

module.exports = router;
