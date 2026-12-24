const express = require('express');
const ctrl = require('../controllers/settings.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];
const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

// Platform Admin per-store commission & fixed fee overrides (NULL=inherit global, 0=explicit zero).
router.get('/admin/fees', platformAdmin, ctrl.listAdminStoreFees);
router.get('/admin/:storeId/fees', platformAdmin, v.storeIdParamRules, ctrl.getAdminStoreFees);
router.patch('/admin/:storeId/fees', platformAdmin, v.adminStoreFeesRules, ctrl.updateAdminStoreFees);

// Checkout needs the enabled payment methods. Staff need the full settings + read-only effective fees.
router.get('/', requireActor('user', 'customer'), requireStore, v.settingsReadRules, ctrl.getSettings);
router.patch('/', ownerManager, v.updateSettingsRules, ctrl.updateSettings);

// Rider pay policy is visible to the rider and set by the store.
router.get('/rider-pay', requireActor('user', 'rider'), requireStore, v.riderPayReadRules, ctrl.getRiderPay);
router.patch('/rider-pay', ownerManager, v.updateRiderPayRules, ctrl.updateRiderPay);

module.exports = router;
