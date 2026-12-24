const supplierService = require('../services/supplier.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listSuppliers = asyncHandler(async (req, res) => {
  return ok(res, await supplierService.listSuppliers(req.auth, req.query));
});

exports.getSupplier = asyncHandler(async (req, res) => {
  return ok(res, await supplierService.getSupplier(req.auth, req.params.id, req.query));
});

exports.createSupplier = asyncHandler(async (req, res) => {
  return created(res, await supplierService.createSupplier(req.auth, req.body));
});

exports.updateSupplier = asyncHandler(async (req, res) => {
  return ok(res, await supplierService.updateSupplier(req.auth, req.params.id, req.body));
});

exports.deleteSupplier = asyncHandler(async (req, res) => {
  return ok(res, await supplierService.deleteSupplier(req.auth, req.params.id, req.query));
});

exports.listSupplierProducts = asyncHandler(async (req, res) => {
  return ok(
    res,
    await supplierService.listSupplierProducts(req.auth, req.params.id, req.query)
  );
});

exports.addSupplierProduct = asyncHandler(async (req, res) => {
  return created(
    res,
    await supplierService.addSupplierProduct(req.auth, req.params.id, req.body)
  );
});

exports.updateSupplierProduct = asyncHandler(async (req, res) => {
  return ok(
    res,
    await supplierService.updateSupplierProduct(
      req.auth,
      req.params.id,
      req.params.productId,
      req.body
    )
  );
});

exports.deleteSupplierProduct = asyncHandler(async (req, res) => {
  return ok(
    res,
    await supplierService.deleteSupplierProduct(
      req.auth,
      req.params.id,
      req.params.productId,
      req.query
    )
  );
});
