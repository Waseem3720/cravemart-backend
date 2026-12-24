const express = require('express');
const ctrl = require('../controllers/wallet.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const customerOnly = [requireActor('customer')];
const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

// ---------- Customer ----------
router.get('/me/transactions', customerOnly, v.walletTransactionsRules, ctrl.myTransactions);
router.get('/me', customerOnly, ctrl.getMyWallet);

// ---------- Staff ----------
router.get('/', staffRead, v.walletListRules, ctrl.listWallets);
router.get('/:customerId', staffRead, v.walletCustomerRules, ctrl.getWallet);
router.post('/:customerId/credit', ownerManager, v.walletCreditRules, ctrl.creditWallet);
router.post('/:customerId/debit', ownerManager, v.walletDebitRules, ctrl.debitWallet);

module.exports = router;
