const express = require('express');
const ctrl = require('../controllers/settlement.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const requireStoreUnlessAdmin = (req, res, next) => {
  if (req.auth && (req.auth.isService || req.auth.role === 'platform_admin')) return next();
  return requireStore(req, res, next);
};

// Store roles have READ-ONLY access to their own store settlements.
// Only platform_admin may generate, approve, adjust, or mark settlements paid/failed.
const settlementRead = [
  requireActor('user'),
  requireRole('platform_admin', 'store_owner', 'store_manager', 'cashier', 'staff'),
  requireStoreUnlessAdmin,
];
const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

router.get('/', settlementRead, v.settlementListRules, ctrl.listSettlements);
router.post('/', platformAdmin, v.createSettlementRules, ctrl.createSettlement);
router.get('/:id', settlementRead, v.idParamRules, ctrl.getSettlement);
router.post('/:id/status', platformAdmin, v.settlementStatusRules, ctrl.setStatus);

module.exports = router;
