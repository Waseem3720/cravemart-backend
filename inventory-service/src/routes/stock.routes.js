const express = require('express');
const ctrl = require('../controllers/stock.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];

router.get('/movements', staffRead, v.movementListRules, ctrl.listMovements);
router.get('/movements/:id', staffRead, v.movementIdParamRules, ctrl.getMovement);

module.exports = router;
