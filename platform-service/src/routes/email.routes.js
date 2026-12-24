const express = require('express');
const ctrl = require('../controllers/email.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

function requireServiceOnly(req, res, next) {
  if (!req.auth || !req.auth.isService) {
    return res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'This endpoint is for internal service calls only.' },
    });
  }
  return next();
}

function rejectServiceCall(req, res, next) {
  if (req.auth && req.auth.isService) {
    return res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Use platform_admin credentials for this endpoint.' },
    });
  }
  return next();
}

// Mounted under /api/platform/settings/email (before /:key)
const adminEmailRouter = express.Router();
adminEmailRouter.use(requireAuth, rejectServiceCall, requireActor('user'), requireRole('platform_admin'));

adminEmailRouter.get('/', ctrl.getConfig);
adminEmailRouter.put('/', v.emailConfigPutRules, ctrl.saveConfig);
adminEmailRouter.patch('/enabled', v.emailEnabledRules, ctrl.setEnabled);
adminEmailRouter.post('/verify', ctrl.verifyConnection);
adminEmailRouter.post('/test', v.emailTestRules, ctrl.sendTestEmail);

// Mounted under /api/platform/internal/email (internal x-internal-key only)
const internalEmailRouter = express.Router();
internalEmailRouter.use(requireAuth, requireServiceOnly);

internalEmailRouter.post('/send-otp', v.internalSendOtpRules, ctrl.internalSendOtp);

module.exports = { adminEmailRouter, internalEmailRouter };
