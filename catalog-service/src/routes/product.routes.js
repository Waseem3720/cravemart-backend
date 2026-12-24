const express = require('express');
const ctrl = require('../controllers/product.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Public storefront: active products only.
router.get('/public', v.publicProductListRules, ctrl.publicProducts);
router.get('/public/:id', v.publicProductDetailRules, ctrl.publicProduct);

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/', staffRead, v.productListRules, ctrl.listProducts);
router.post('/', ownerManager, v.createProductRules, ctrl.createProduct);
router.post('/bulk', ownerManager, v.bulkProductsRules, ctrl.bulkUpsert);

// Product images
router.get('/:id/images', staffRead, v.idParamRule, ctrl.listImages);
router.post('/:id/images', ownerManager, v.idParamRule, v.createImageRules, ctrl.addImage);
router.patch('/:id/images/:imageId', ownerManager, v.imageIdParamRule, v.updateImageRules, ctrl.updateImage);
router.delete('/:id/images/:imageId', ownerManager, v.imageIdParamRule, ctrl.deleteImage);

router.get('/:id', staffRead, v.idParamRule, ctrl.getProduct);
router.patch('/:id', ownerManager, v.idParamRule, v.updateProductRules, ctrl.updateProduct);
router.delete('/:id', ownerManager, v.idParamRule, ctrl.deleteProduct);

module.exports = router;
