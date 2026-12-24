const walletService = require('../services/wallet.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.getMyWallet = asyncHandler(async (req, res) => {
  return ok(res, await walletService.getMyWallet(req.auth));
});

exports.myTransactions = asyncHandler(async (req, res) => {
  return ok(res, await walletService.myTransactions(req.auth, req.query));
});

exports.listWallets = asyncHandler(async (req, res) => {
  return ok(res, await walletService.listWallets(req.auth, req.query));
});

exports.getWallet = asyncHandler(async (req, res) => {
  return ok(res, await walletService.getWallet(req.auth, req.params.customerId, req.query));
});

exports.creditWallet = asyncHandler(async (req, res) => {
  return created(res, await walletService.creditWallet(req.auth, req.params.customerId, req.body));
});

exports.debitWallet = asyncHandler(async (req, res) => {
  return created(res, await walletService.debitWallet(req.auth, req.params.customerId, req.body));
});
