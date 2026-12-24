const express = require('express');
const ctrl = require('../controllers/supplier.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/', staffRead, v.supplierListRules, ctrl.listSuppliers);
router.post('/', ownerManager, v.createSupplierRules, ctrl.createSupplier);
router.get('/:id', staffRead, v.idParamRules, ctrl.getSupplier);
router.patch('/:id', ownerManager, v.updateSupplierRules, ctrl.updateSupplier);
router.delete('/:id', ownerManager, v.idParamRules, ctrl.deleteSupplier);

router.get('/:id/products', staffRead, v.supplierProductListRules, ctrl.listSupplierProducts);
router.post('/:id/products', ownerManager, v.addSupplierProductRules, ctrl.addSupplierProduct);
router.patch('/:id/products/:productId', ownerManager, v.updateSupplierProductRules, ctrl.updateSupplierProduct);
router.delete('/:id/products/:productId', ownerManager, v.supplierProductParamRules, ctrl.deleteSupplierProduct);

module.exports = router;
