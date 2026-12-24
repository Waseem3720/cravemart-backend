const stripeGroceryService = require('../services/stripe-grocery.service');
const paymentService = require('../services/payment.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

// Public Stripe grocery payment webhook (raw body HMAC verified inside platform-service).
exports.webhook = asyncHandler(async (req, res) => {
  return ok(res, await stripeGroceryService.handleGroceryWebhook(req));
});

// Checkout configuration for customers and store staff (never exposes secrets).
exports.getConfig = asyncHandler(async (req, res) => {
  return ok(res, await stripeGroceryService.getCheckoutConfig(req.auth));
});

// Create or reuse a centralized PaymentIntent for an unpaid order.
exports.createIntent = asyncHandler(async (req, res) => {
  return created(res, await stripeGroceryService.createOrderPaymentIntent(req.auth, req.body));
});

// Customer-scoped payment status lookup (strictly own store + own customer).
exports.getMyPayment = asyncHandler(async (req, res) => {
  return ok(res, await stripeGroceryService.getMyPayment(req.auth, req.params.id));
});

// Platform Admin cross-store payment list.
exports.listAdminPayments = asyncHandler(async (req, res) => {
  return ok(res, await paymentService.listAdminPayments(req.query));
});

// Platform Admin reconciliation summary (Stripe centralized payments only).
exports.reconciliationSummary = asyncHandler(async (req, res) => {
  return ok(res, await paymentService.reconciliationSummary(req.query));
});

// Platform Admin reconcile actual Stripe processing fee for a single payment.
exports.reconcileFee = asyncHandler(async (req, res) => {
  return ok(res, await stripeGroceryService.reconcilePaymentFee(req.params.id, req.body && req.body.store_id ? req.body.store_id : null));
});

// Platform Admin batch reconcile pending Stripe processing fees.
exports.reconcilePendingFees = asyncHandler(async (req, res) => {
  return ok(res, await stripeGroceryService.reconcilePendingFees(req.body || req.query || {}));
});

// Platform Admin Stripe grocery webhook event log.
exports.listWebhookEvents = asyncHandler(async (req, res) => {
  return ok(res, await stripeGroceryService.listWebhookEvents(req.query));
});
