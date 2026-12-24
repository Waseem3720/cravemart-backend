const ticketService = require('../services/ticket.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listTickets = asyncHandler(async (req, res) => {
  return ok(res, await ticketService.listTickets(req.auth, req.query));
});

exports.createTicket = asyncHandler(async (req, res) => {
  return created(res, await ticketService.createTicket(req.auth, req.body));
});

exports.getTicket = asyncHandler(async (req, res) => {
  return ok(res, await ticketService.getTicket(req.auth, req.params.id));
});

exports.updateTicket = asyncHandler(async (req, res) => {
  return ok(res, await ticketService.updateTicket(req.auth, req.params.id, req.body));
});

exports.addMessage = asyncHandler(async (req, res) => {
  return created(res, await ticketService.addMessage(req.auth, req.params.id, req.body));
});

exports.closeTicket = asyncHandler(async (req, res) => {
  return ok(res, await ticketService.closeTicket(req.auth, req.params.id));
});
