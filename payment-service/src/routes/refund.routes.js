const express = require('express');
const ctrl = require('../controllers/refund.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const requireStoreUnlessAdmin = (req, res, next) => {
  if (req.auth && (req.auth.isService || req.auth.role === 'platform_admin')) return next();
  return requireStore(req, res, next);
};

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];
const ownerManagerOrAdmin = [requireActor('user'), requireRole('store_owner', 'store_manager', 'platform_admin'), requireStoreUnlessAdmin];
const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

// Platform Admin cross-store refund management.
router.get('/admin/list', platformAdmin, v.adminRefundListRules, ctrl.listAdminRefunds);

router.get('/', staffRead, v.refundListRules, ctrl.listRefunds);
router.post('/', ownerManager, v.createRefundRules, ctrl.createRefund);
router.get('/:id', staffRead, v.idParamRules, ctrl.getRefund);
router.post('/:id/approve', ownerManagerOrAdmin, v.refundActionRules, ctrl.approveRefund);
router.post('/:id/reject', ownerManagerOrAdmin, v.refundActionRules, ctrl.rejectRefund);
router.post('/:id/process', ownerManagerOrAdmin, v.processRefundRules, ctrl.processRefund);

module.exports = router;
