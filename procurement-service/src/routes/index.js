const express = require('express');

const supplierRoutes = require('./supplier.routes');
const purchaseRoutes = require('./purchase.routes');
const receiptRoutes = require('./receipt.routes');

const router = express.Router();

router.use('/suppliers', supplierRoutes);
router.use('/purchase-orders', purchaseRoutes);
router.use('/purchase-receipts', receiptRoutes);

module.exports = router;
