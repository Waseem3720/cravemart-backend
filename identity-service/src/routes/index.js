const express = require('express');

const authRoutes = require('./auth.routes');
const storeRoutes = require('./store.routes');
const userRoutes = require('./user.routes');
const customerRoutes = require('./customer.routes');
const riderRoutes = require('./rider.routes');

const router = express.Router();

router.use('/auth', authRoutes);
router.use('/stores', storeRoutes);
router.use('/users', userRoutes);
router.use('/customers', customerRoutes);
router.use('/riders', riderRoutes);

module.exports = router;
