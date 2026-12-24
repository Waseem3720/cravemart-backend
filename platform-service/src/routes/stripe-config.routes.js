const express = require('express');
const ctrl = require('../controllers/stripe-config.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');
const { adminGroceryRouter } = require('./stripe-grocery.routes');

function rejectServiceCall(req, res, next) {
  if (req.auth && req.auth.isService) {
    return res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Use platform_admin credentials for this endpoint.' },
    });
  }
  return next();
}

// Admin routes mounted under /api/platform/settings/stripe
const router = express.Router();
router.use(requireAuth, rejectServiceCall, requireActor('user'), requireRole('platform_admin'));

router.get('/', ctrl.getConfig);
router.put('/', v.stripeConfigPutRules, ctrl.saveConfig);
router.patch('/enabled', v.stripeEnabledRules, ctrl.setEnabled);
router.post('/verify', v.stripeVerifyRules, ctrl.verifyConnection);

// Centralized Grocery Payments & Global Fees config (platform_admin JWT only, masked secrets).
router.use('/grocery', adminGroceryRouter);

module.exports = router;
