const express = require('express');
const ctrl = require('../controllers/auth.controller');
const mfaRoutes = require('./mfa.routes');
const v = require('../validators');
const { requireAuth, requireActor, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

// ---------- Staff and platform admin ----------

// Public: create a store and its owner account.
router.post('/register-store', v.registerStoreRules, ctrl.registerStore);

// Public: staff login (dashboard, POS).
router.post('/login', v.loginRules, ctrl.login);

// Public: rotate a refresh token.
router.post('/refresh', v.refreshRules, ctrl.refresh);

// Public: end a session (needs the refresh token in the body).
router.post('/logout', ctrl.logout);

// Any signed-in account: own session data.
router.get('/me', requireAuth, ctrl.me);

// Public: staff / platform admin self-service password reset.
router.post('/forgot-password', v.userForgotPasswordRules, ctrl.userForgotPassword);
router.post('/reset-password', v.userResetPasswordRules, ctrl.userResetPassword);

// Signed-in staff or platform admin: edit own profile or password.
router.patch('/me', requireAuth, requireActor('user'), v.updateMeRules, ctrl.updateMe);

// ---------- Customer auth (site 1 and user app) ----------

router.post('/customer/register', v.customerRegisterRules, ctrl.registerCustomer);
router.post('/customer/login', v.customerLoginRules, ctrl.loginCustomer);
router.post('/customer/otp/request', v.otpRequestRules, ctrl.requestOtp);
router.post('/customer/otp/verify', v.otpVerifyRules, ctrl.verifyOtp);
router.post('/customer/forgot-password', v.forgotPasswordRules, ctrl.forgotPassword);
router.post('/customer/reset-password', v.authResetPasswordRules, ctrl.resetPassword);

// ---------- Rider auth (rider app) ----------

router.post('/rider/login', v.riderLoginRules, ctrl.loginRider);

// ---------- Impersonation & Security Audit ----------

router.post('/impersonate', requireAuth, requireRole('platform_admin'), ctrl.impersonateStore);
router.post('/end-impersonate', requireAuth, ctrl.endImpersonation);
router.get('/security-audit', requireAuth, ctrl.listSecurityAudit);
router.use('/mfa', mfaRoutes);

module.exports = router;
