const express = require('express');
const ctrl = require('../controllers/payment.controller');
const stripeGroceryCtrl = require('../controllers/stripe-grocery.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Payment provider callbacks. No token. The gateway opens /api/payments/webhooks.
// Centralized Stripe grocery webhook is mounted explicitly BEFORE :gateway.
router.post('/webhooks/stripe', stripeGroceryCtrl.webhook);
router.post('/webhooks/:gateway', ctrl.webhook);

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const posStaff = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier'), requireStore];
const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

// Centralized Stripe grocery checkout config & PaymentIntent lifecycle.
router.get('/stripe/config', requireActor('user', 'customer'), requireStore, stripeGroceryCtrl.getConfig);
router.post('/stripe/intent', requireActor('user', 'customer'), requireStore, v.createIntentRules, stripeGroceryCtrl.createIntent);

// Customer-scoped payment status lookup (strictly own store + own customer).
router.get('/my/:id', requireActor('customer'), requireStore, v.plainIdParamRules, stripeGroceryCtrl.getMyPayment);

// Platform Admin cross-store payment overview, fee reconciliation, and webhook logs.
router.get('/admin/list', platformAdmin, v.adminListPaymentsRules, stripeGroceryCtrl.listAdminPayments);
router.get('/admin/reconciliation', platformAdmin, v.adminReconciliationRules, stripeGroceryCtrl.reconciliationSummary);
router.get('/admin/webhook-events', platformAdmin, v.webhookEventsQueryRules, stripeGroceryCtrl.listWebhookEvents);
router.post('/admin/reconcile-fees', platformAdmin, v.reconcileFeesRules, stripeGroceryCtrl.reconcilePendingFees);
router.post('/admin/:id/reconcile-fee', platformAdmin, v.idWithStoreBodyRules, stripeGroceryCtrl.reconcileFee);

// Customers start card, online and wallet payments. Staff record till payments.
router.post('/', requireActor('user', 'customer'), requireStore, v.createPaymentRules, ctrl.createPayment);
router.get('/summary', staffRead, v.paymentSummaryRules, ctrl.summary);
router.get('/', staffRead, v.listPaymentsRules, ctrl.listPayments);
router.get('/:id', staffRead, v.idParamRules, ctrl.getPayment);
router.post('/:id/capture', posStaff, v.capturePaymentRules, ctrl.capturePayment);
router.post('/:id/fail', posStaff, v.failPaymentRules, ctrl.failPayment);

module.exports = router;
