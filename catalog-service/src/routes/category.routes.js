const express = require('express');
const ctrl = require('../controllers/category.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Public storefront: active categories as a tree.
router.get('/public', v.publicListRules, ctrl.publicCategories);

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/', staffRead, v.categoryListRules, ctrl.listCategories);
router.post('/', ownerManager, v.createCategoryRules, ctrl.createCategory);
router.get('/:id', staffRead, v.idParamRule, ctrl.getCategory);
router.patch('/:id', ownerManager, v.idParamRule, v.updateCategoryRules, ctrl.updateCategory);
router.delete('/:id', ownerManager, v.idParamRule, ctrl.deleteCategory);

module.exports = router;
