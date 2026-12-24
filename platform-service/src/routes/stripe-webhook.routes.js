const express = require('express');
const ctrl = require('../controllers/stripe-webhook.controller');

const router = express.Router();

// Public webhook endpoint. Security is enforced via Stripe-Signature HMAC verification
// on req.rawBody using the encrypted webhook signing secret from platform_settings.
router.post('/stripe', ctrl.handleStripeWebhook);

module.exports = router;
