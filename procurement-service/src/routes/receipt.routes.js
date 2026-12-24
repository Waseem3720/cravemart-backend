const express = require('express');
const ctrl = require('../controllers/receipt.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/', staffRead, v.receiptListRules, ctrl.listReceipts);
router.post('/', ownerManager, v.createReceiptRules, ctrl.createReceipt);
router.get('/:id', staffRead, v.idParamRules, ctrl.getReceipt);

module.exports = router;
