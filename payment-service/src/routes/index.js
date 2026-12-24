const express = require('express');

const paymentRoutes = require('./payment.routes');
const refundRoutes = require('./refund.routes');
const tipRoutes = require('./tip.routes');
const walletRoutes = require('./wallet.routes');
const handoverRoutes = require('./handover.routes');
const payoutRoutes = require('./payout.routes');
const settlementRoutes = require('./settlement.routes');
const settingsRoutes = require('./settings.routes');

const router = express.Router();

router.use('/payments', paymentRoutes);
router.use('/refunds', refundRoutes);
router.use('/tips', tipRoutes);
router.use('/wallets', walletRoutes);
router.use('/cash-handovers', handoverRoutes);
router.use('/payouts', payoutRoutes);
router.use('/settlements', settlementRoutes);
router.use('/payment-settings', settingsRoutes);

module.exports = router;
