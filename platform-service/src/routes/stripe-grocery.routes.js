const crypto = require('crypto');
const express = require('express');
const config = require('../config/config');
const ctrl = require('../controllers/stripe-grocery.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

function rejectServiceCall(req, res, next) {
  if (req.auth && req.auth.isService) {
    return res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Use platform_admin credentials for this endpoint.' },
    });
  }
  return next();
}

function requireInternalKeyOnly(req, res, next) {
  const expectedRaw = String(config.internalApiKey || '');
  const providedRaw = String((req.headers && req.headers['x-internal-key']) || '');
  if (!expectedRaw) {
    return res.status(503).json({
      success: false,
      error: { code: 'INTERNAL_AUTH_UNAVAILABLE', message: 'Internal API key is not configured.' },
    });
  }
  if (!providedRaw) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Internal service key is required.' },
    });
  }
  const expected = Buffer.from(expectedRaw, 'utf8');
  const provided = Buffer.from(providedRaw, 'utf8');
  if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
    return res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Invalid internal service key.' },
    });
  }
  req.auth = { id: null, actorType: 'service', role: 'service', storeId: null, isService: true };
  return next();
}

// Mounted under /api/platform/settings/stripe/grocery
const adminGroceryRouter = express.Router();
adminGroceryRouter.use(requireAuth, rejectServiceCall, requireActor('user'), requireRole('platform_admin'));
adminGroceryRouter.get('/', ctrl.getGroceryConfig);
adminGroceryRouter.put('/', v.groceryStripePutRules, ctrl.saveGroceryConfig);
adminGroceryRouter.patch('/enabled', v.stripeEnabledRules, ctrl.setGroceryEnabled);

// Mounted under /api/platform/internal/stripe/grocery
const internalGroceryRouter = express.Router();
internalGroceryRouter.use(requireInternalKeyOnly);
internalGroceryRouter.get('/config', v.stripeEnvQueryRules, ctrl.internalGetGroceryConfig);
internalGroceryRouter.post('/payment-intents', ctrl.internalCreatePaymentIntent);
internalGroceryRouter.get('/payment-intents/:id', ctrl.internalRetrievePaymentIntent);
internalGroceryRouter.post('/payment-intents/:id/cancel', ctrl.internalCancelPaymentIntent);
internalGroceryRouter.get('/charges/:id/fee', ctrl.internalGetChargeFee);
internalGroceryRouter.post('/refunds', ctrl.internalCreateRefund);
internalGroceryRouter.post('/verify-webhook', ctrl.internalVerifyWebhook);

module.exports = { adminGroceryRouter, internalGroceryRouter };
