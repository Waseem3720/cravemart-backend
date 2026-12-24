const express = require('express');
const ctrl = require('../controllers/ticket.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const anyActor = [requireActor('user', 'customer', 'rider')];
const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

router.get('/', anyActor, v.ticketListRules, ctrl.listTickets);
router.post('/', anyActor, v.ticketCreateRules, ctrl.createTicket);
router.get('/:id', anyActor, v.idParamRules, ctrl.getTicket);
router.patch('/:id', platformAdmin, v.ticketUpdateRules, ctrl.updateTicket);
router.post('/:id/messages', anyActor, v.ticketMessageRules, ctrl.addMessage);
router.post('/:id/close', anyActor, v.idParamRules, ctrl.closeTicket);

module.exports = router;
