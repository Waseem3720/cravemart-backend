const express = require('express');
const ctrl = require('../controllers/store.controller');
const v = require('../validators');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

// Public: storefront and app config for one store.
router.get('/public/:slug', ctrl.getPublicStore);

// Platform admin: list all stores.
router.get('/', requireAuth, requireRole('platform_admin'), v.listStoresRules, ctrl.listStores);

// Platform admin: create a store, with an optional owner login.
router.post('/', requireAuth, requireRole('platform_admin'), v.createStoreRules, ctrl.createStore);

// Platform admin, own store staff, or internal service call.
router.get('/:id', requireAuth, v.idParamRule, ctrl.getStore);
router.patch('/:id', requireAuth, v.idParamRule, v.updateStoreRules, ctrl.updateStore);

// Platform admin only: pending / active / suspended / closed.
router.patch('/:id/status', requireAuth, requireRole('platform_admin'), v.idParamRule, v.storeStatusRules, ctrl.updateStoreStatus);

module.exports = router;
