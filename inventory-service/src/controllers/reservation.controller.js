const reservationService = require('../services/reservation.service');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listReservations = asyncHandler(async (req, res) => {
  const data = await reservationService.listReservations(req.auth, req.query);
  return ok(res, data);
});

exports.getReservation = asyncHandler(async (req, res) => {
  const data = await reservationService.getReservation(req.auth, req.params.id, req.query);
  return ok(res, data);
});

exports.reservationsByOrder = asyncHandler(async (req, res) => {
  const data = await reservationService.reservationsByOrder(req.auth, req.params.orderId, req.query);
  return ok(res, data);
});

exports.reserve = asyncHandler(async (req, res) => {
  const data = await reservationService.reserveForOrder(req.auth, req.body);
  return ok(res, data);
});

exports.consume = asyncHandler(async (req, res) => {
  const data = await reservationService.consumeForOrder(req.auth, req.params.orderId, req.body);
  return ok(res, data);
});

exports.release = asyncHandler(async (req, res) => {
  const data = await reservationService.releaseForOrder(req.auth, req.params.orderId, req.body);
  return ok(res, data);
});
