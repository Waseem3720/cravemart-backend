const receiptService = require('../services/receipt.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listReceipts = asyncHandler(async (req, res) => {
  return ok(res, await receiptService.listReceipts(req.auth, req.query));
});

exports.getReceipt = asyncHandler(async (req, res) => {
  return ok(res, await receiptService.getReceipt(req.auth, req.params.id, req.query));
});

exports.createReceipt = asyncHandler(async (req, res) => {
  return created(res, await receiptService.createReceipt(req.auth, req.body));
});
