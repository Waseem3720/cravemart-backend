const invoiceService = require('../services/invoice.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listInvoices = asyncHandler(async (req, res) => {
  return ok(res, await invoiceService.listInvoices(req.auth, req.query));
});

exports.getInvoice = asyncHandler(async (req, res) => {
  return ok(res, await invoiceService.getInvoice(req.auth, req.params.id));
});

exports.createInvoice = asyncHandler(async (req, res) => {
  return created(res, await invoiceService.createInvoice(req.auth, req.body));
});

exports.updateInvoice = asyncHandler(async (req, res) => {
  return ok(res, await invoiceService.updateInvoice(req.auth, req.params.id, req.body));
});

exports.setInvoiceStatus = asyncHandler(async (req, res) => {
  return ok(res, await invoiceService.setInvoiceStatus(req.auth, req.params.id, req.body));
});
