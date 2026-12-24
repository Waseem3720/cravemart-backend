const express = require('express');
const ctrl = require('../controllers/subscription.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const platformAdmin = [requireActor('user'), requireRole('platform_admin')];
const storeRead = [
  requireActor('user'),
  requireRole('store_owner', 'store_manager', 'cashier', 'staff'),
  requireStore,
];

// Store side: own subscription.
router.get('/current', storeRead, ctrl.currentSubscription);

// Platform side.
router.get('/', platformAdmin, v.subscriptionListRules, ctrl.listSubscriptions);
router.post('/', platformAdmin, v.subscriptionCreateRules, ctrl.createSubscription);
router.get('/:id', platformAdmin, v.idParamRules, ctrl.getSubscription);
router.patch('/:id', platformAdmin, v.subscriptionUpdateRules, ctrl.updateSubscription);
router.post('/:id/cancel', platformAdmin, v.idParamRules, ctrl.cancelSubscription);

module.exports = router;
