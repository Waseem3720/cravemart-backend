const express = require('express');
const ctrl = require('../controllers/store.controller');
const branchCtrl = require('../controllers/branch.controller');
const v = require('../validators');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

// Public: storefront and app config for one store.
router.get('/public/:slug', ctrl.getPublicStore);

// Internal service verification of a store API key.
router.post('/verify-api-key', requireAuth, requireRole('platform_admin'), ctrl.verifyApiKey);

// Platform admin: list and create stores (auto-creates API key + default Main Branch).
router.get('/', requireAuth, requireRole('platform_admin'), v.listStoresRules, ctrl.listStores);
router.post('/', requireAuth, requireRole('platform_admin'), v.createStoreRules, ctrl.createStore);

// Platform admin, own store staff, or internal service call.
router.get('/:id', requireAuth, v.idParamRule, ctrl.getStore);
router.patch('/:id', requireAuth, v.idParamRule, v.updateStoreRules, ctrl.updateStore);

// Platform admin only: status, access/modules, API keys, hard delete.
router.patch('/:id/status', requireAuth, requireRole('platform_admin'), v.idParamRule, v.storeStatusRules, ctrl.updateStoreStatus);
router.patch('/:id/access', requireAuth, requireRole('platform_admin'), v.idParamRule, v.storeAccessRules, ctrl.updateStoreAccess);
router.get('/:id/api-key', requireAuth, requireRole('platform_admin'), v.idParamRule, ctrl.getStoreApiKey);
router.post('/:id/api-key/regenerate', requireAuth, requireRole('platform_admin'), v.idParamRule, ctrl.regenerateStoreApiKey);
router.patch('/:id/api-key/status', requireAuth, requireRole('platform_admin'), v.idParamRule, v.apiKeyStatusRules, ctrl.updateStoreApiKeyStatus);
router.delete('/:id', requireAuth, requireRole('platform_admin'), v.idParamRule, ctrl.deleteStore);

// Nested branches under a store.
router.get('/:storeId/branches', requireAuth, branchCtrl.listBranches);
router.post('/:storeId/branches', requireAuth, branchCtrl.createBranch);
router.get('/:storeId/branches/:branchId', requireAuth, branchCtrl.getBranch);
router.patch('/:storeId/branches/:branchId', requireAuth, branchCtrl.updateBranch);
router.patch('/:storeId/branches/:branchId/services', requireAuth, branchCtrl.updateBranchServices);
router.delete('/:storeId/branches/:branchId', requireAuth, branchCtrl.deleteBranch);

module.exports = router;
