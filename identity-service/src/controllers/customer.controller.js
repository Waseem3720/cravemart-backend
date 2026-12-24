const customerService = require('../services/customer.service');
const addressService = require('../services/address.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

// ---------- Store side ----------

exports.listCustomers = asyncHandler(async (req, res) => {
  const data = await customerService.listCustomers(req.auth, req.query);
  return ok(res, data);
});

exports.getCustomer = asyncHandler(async (req, res) => {
  const customer = await customerService.getCustomer(req.auth, req.params.id);
  return ok(res, customer);
});

exports.setCustomerStatus = asyncHandler(async (req, res) => {
  const customer = await customerService.setCustomerStatus(req.auth, req.params.id, req.body.status);
  return ok(res, customer);
});

// ---------- Customer self service ----------

exports.getMe = asyncHandler(async (req, res) => {
  const data = await customerService.getMe(req.auth);
  return ok(res, data);
});

exports.updateMe = asyncHandler(async (req, res) => {
  const data = await customerService.updateMe(req.auth, req.body);
  return ok(res, data);
});

exports.deleteMe = asyncHandler(async (req, res) => {
  const data = await customerService.deleteMe(req.auth);
  return ok(res, data);
});

exports.listAddresses = asyncHandler(async (req, res) => {
  const addresses = await addressService.listAddresses(req.auth);
  return ok(res, addresses);
});

exports.createAddress = asyncHandler(async (req, res) => {
  const address = await addressService.createAddress(req.auth, req.body);
  return created(res, address);
});

exports.updateAddress = asyncHandler(async (req, res) => {
  const address = await addressService.updateAddress(req.auth, req.params.id, req.body);
  return ok(res, address);
});

exports.setDefaultAddress = asyncHandler(async (req, res) => {
  const address = await addressService.setDefaultAddress(req.auth, req.params.id);
  return ok(res, address);
});

exports.deleteAddress = asyncHandler(async (req, res) => {
  const data = await addressService.deleteAddress(req.auth, req.params.id);
  return ok(res, data);
});
