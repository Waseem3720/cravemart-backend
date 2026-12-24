const express = require('express');
const ctrl = require('../controllers/brand.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Public storefront: active brands.
router.get('/public', v.publicListRules, ctrl.publicBrands);

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/', staffRead, v.brandListRules, ctrl.listBrands);
router.post('/', ownerManager, v.createBrandRules, ctrl.createBrand);
router.get('/:id', staffRead, v.idParamRule, ctrl.getBrand);
router.patch('/:id', ownerManager, v.idParamRule, v.updateBrandRules, ctrl.updateBrand);
router.delete('/:id', ownerManager, v.idParamRule, ctrl.deleteBrand);

module.exports = router;
