const express = require('express');
const ctrl = require('../controllers/billing.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const storeUser = [requireActor('user'), requireRole('platform_admin', 'store_owner', 'store_manager', 'cashier', 'staff')];
const checkoutUsers = [requireActor('user'), requireRole('platform_admin', 'store_owner')];
const storeOwner = [requireActor('user'), requireRole('store_owner'), requireStore];
const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

// Non-secret config: enabled, active environment, publishable key only.
router.get('/config', storeUser, ctrl.getBillingConfig);

// SaaS subscription Checkout Session (store owner or platform admin).
router.post('/checkout-session', checkoutUsers, v.billingCheckoutRules, ctrl.createCheckoutSession);

// Store owner self-service cancellation.
router.post('/subscription/cancel', storeOwner, v.billingCancelRules, ctrl.cancelMySubscription);

// Platform admin manual sync/reconcile from Stripe authoritative state.
router.post('/subscriptions/:id/reconcile', platformAdmin, v.idParamRules, ctrl.reconcileSubscription);

module.exports = router;
