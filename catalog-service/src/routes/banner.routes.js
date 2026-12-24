const express = require('express');
const ctrl = require('../controllers/banner.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Public storefront: active banners inside their date window.
router.get('/public', v.publicBannersRules, ctrl.publicBanners);

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/', staffRead, v.bannerListRules, ctrl.listBanners);
router.post('/', ownerManager, v.createBannerRules, ctrl.createBanner);
router.get('/:id', staffRead, v.idParamRule, ctrl.getBanner);
router.patch('/:id', ownerManager, v.idParamRule, v.updateBannerRules, ctrl.updateBanner);
router.delete('/:id', ownerManager, v.idParamRule, ctrl.deleteBanner);

module.exports = router;
