const express = require('express');
const ctrl = require('../controllers/reservation.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const posStaff = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier'), requireStore];

router.get('/', staffRead, v.reservationListRules, ctrl.listReservations);
router.post('/', posStaff, v.reserveRules, ctrl.reserve);
router.get('/order/:orderId', staffRead, v.orderReservationRules, ctrl.reservationsByOrder);
router.post('/order/:orderId/consume', posStaff, v.orderIdActionRules, ctrl.consume);
router.post('/order/:orderId/release', posStaff, v.orderIdActionRules, ctrl.release);
router.get('/:id', staffRead, v.reservationIdParamRules, ctrl.getReservation);

module.exports = router;
