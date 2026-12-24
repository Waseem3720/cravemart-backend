const express = require('express');

const inventoryRoutes = require('./inventory.routes');
const stockRoutes = require('./stock.routes');
const reservationRoutes = require('./reservation.routes');

const router = express.Router();

router.use('/inventory', inventoryRoutes);
router.use('/stock', stockRoutes);
router.use('/reservations', reservationRoutes);

module.exports = router;
