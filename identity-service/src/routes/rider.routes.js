const express = require('express');
const ctrl = require('../controllers/rider.controller');
const v = require('../validators');
const { requireAuth, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

// ---------- Rider self service (rider app) ----------
router.get('/me', requireActor('rider'), ctrl.getMe);
router.patch('/me', requireActor('rider'), v.riderMeRules, ctrl.updateMe);
router.patch('/me/availability', requireActor('rider'), v.riderAvailabilityRules, ctrl.setAvailability);

// ---------- Store side (dashboard, POS) ----------
router.get('/', v.listRidersRules, ctrl.listRiders);
router.post('/', v.createRiderRules, ctrl.createRider);

// Rider self, same-store staff, platform admin or internal service call.
router.get('/:id', v.idParamRule, ctrl.getRider);
router.patch('/:id', v.idParamRule, v.updateRiderRules, ctrl.updateRider);
router.patch('/:id/status', v.idParamRule, v.userStatusRules, ctrl.setRiderStatus);
router.post('/:id/reset-password', v.idParamRule, v.resetPasswordRules, ctrl.resetPassword);
router.delete('/:id', v.idParamRule, ctrl.deleteRider);

module.exports = router;
