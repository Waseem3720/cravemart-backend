const express = require('express');

const authRoutes = require('./auth.routes');
const storeRoutes = require('./store.routes');
const branchRoutes = require('./branch.routes');
const userRoutes = require('./user.routes');
const customerRoutes = require('./customer.routes');
const riderRoutes = require('./rider.routes');
const riderRequestRoutes = require('./rider-request.routes');
const integrationRoutes = require('./integration.routes');

const router = express.Router();

router.use('/auth', authRoutes);
router.use('/stores', storeRoutes);
router.use('/branches', branchRoutes);
router.use('/users', userRoutes);
router.use('/customers', customerRoutes);
router.use('/riders', riderRoutes);
router.use('/rider-requests', riderRequestRoutes);
router.use('/integrations', integrationRoutes);

module.exports = router;
