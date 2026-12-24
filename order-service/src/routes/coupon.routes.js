const express = require('express');
const ctrl = require('../controllers/coupon.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Public storefront: coupons that can be used now.
router.get('/public', v.publicCouponsRules, ctrl.publicCoupons);

router.use(requireAuth);

const customerOnly = [requireActor('customer')];
const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.post('/validate', customerOnly, v.validateCouponRules, ctrl.validateCoupon);

router.get('/', staffRead, v.couponListRules, ctrl.listCoupons);
router.post('/', ownerManager, v.createCouponRules, ctrl.createCoupon);
router.get('/:id', staffRead, v.idParamRules, ctrl.getCoupon);
router.patch('/:id', ownerManager, v.plainIdParamRules, v.updateCouponRules, ctrl.updateCoupon);
router.delete('/:id', ownerManager, v.idParamRules, ctrl.deleteCoupon);

module.exports = router;
