const express = require('express');
const ctrl = require('../controllers/customer.controller');
const v = require('../validators');
const { requireAuth, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

// ---------- Customer self service (user app and site 1) ----------
router.get('/me', requireActor('customer'), ctrl.getMe);
router.patch('/me', requireActor('customer'), v.updateCustomerMeRules, ctrl.updateMe);
router.delete('/me', requireActor('customer'), ctrl.deleteMe);

router.get('/me/addresses', requireActor('customer'), ctrl.listAddresses);
router.post('/me/addresses', requireActor('customer'), v.addressRules, ctrl.createAddress);
router.patch('/me/addresses/:id', requireActor('customer'), v.idParamRule, v.updateAddressRules, ctrl.updateAddress);
router.post('/me/addresses/:id/default', requireActor('customer'), v.idParamRule, ctrl.setDefaultAddress);
router.delete('/me/addresses/:id', requireActor('customer'), v.idParamRule, ctrl.deleteAddress);

// ---------- Store side (dashboard and POS) ----------
router.get('/', v.listCustomersRules, ctrl.listCustomers);
router.get('/:id', v.idParamRule, ctrl.getCustomer);
router.patch('/:id/status', v.idParamRule, v.customerStatusRules, ctrl.setCustomerStatus);

module.exports = router;
