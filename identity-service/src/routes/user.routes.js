const express = require('express');
const ctrl = require('../controllers/user.controller');
const v = require('../validators');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const staffManagers = requireRole('platform_admin', 'store_owner', 'store_manager');

// Platform admin (all stores or one store), or owner/manager (own store).
router.get('/', staffManagers, v.listUsersRules, ctrl.listUsers);
router.post('/', staffManagers, v.createUserRules, ctrl.createUser);

// Self, same-store owner/manager, platform admin or internal service call.
router.get('/:id', v.idParamRule, ctrl.getUser);
router.patch('/:id', v.idParamRule, v.updateUserRules, ctrl.updateUser);
router.patch('/:id/status', v.idParamRule, v.userStatusRules, ctrl.setUserStatus);
router.post('/:id/reset-password', v.idParamRule, v.resetPasswordRules, ctrl.resetPassword);
router.delete('/:id', v.idParamRule, ctrl.deleteUser);

module.exports = router;
