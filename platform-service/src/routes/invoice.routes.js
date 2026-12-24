const express = require('express');
const ctrl = require('../controllers/invoice.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const platformAdmin = [requireActor('user'), requireRole('platform_admin')];
const invoiceRead = [
  requireActor('user'),
  requireRole('platform_admin', 'store_owner', 'store_manager', 'cashier', 'staff'),
];

router.get('/', invoiceRead, v.invoiceListRules, ctrl.listInvoices);
router.post('/', platformAdmin, v.invoiceCreateRules, ctrl.createInvoice);
router.get('/:id', invoiceRead, v.idParamRules, ctrl.getInvoice);
router.patch('/:id', platformAdmin, v.invoiceUpdateRules, ctrl.updateInvoice);
router.post('/:id/status', platformAdmin, v.invoiceStatusRules, ctrl.setInvoiceStatus);

module.exports = router;
