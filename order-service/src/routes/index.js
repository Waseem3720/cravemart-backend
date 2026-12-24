const express = require('express');

const zoneRoutes = require('./zone.routes');
const couponRoutes = require('./coupon.routes');
const cartRoutes = require('./cart.routes');
const orderRoutes = require('./order.routes');
const deliveryRoutes = require('./delivery.routes');
const shiftRoutes = require('./shift.routes');

const router = express.Router();

router.use('/zones', zoneRoutes);
router.use('/coupons', couponRoutes);
router.use('/cart', cartRoutes);
router.use('/orders', orderRoutes);
router.use('/deliveries', deliveryRoutes);
router.use('/shifts', shiftRoutes);

module.exports = router;
