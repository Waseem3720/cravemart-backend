const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr, boolOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const supplierModel = require('../models/supplier.model');
const catalogClient = require('./catalog.client');

const SUPPLIER_STATUSES = ['active', 'inactive'];

function supplierData(payload, { required = false } = {}) {
  const data = {};
  if (required || payload.name !== undefined) {
    data.name = cleanText(payload.name, 150);
    if (!data.name) throw HttpError.badRequest('name is required.');
  }
  if (payload.contact_person !== undefined) data.contact_person = cleanText(payload.contact_person, 150);
  if (payload.email !== undefined) data.email = cleanText(payload.email, 190);
  if (payload.phone !== undefined) data.phone = cleanText(payload.phone, 30);
  if (payload.address_line1 !== undefined) data.address_line1 = cleanText(payload.address_line1, 250);
  if (payload.city !== undefined) data.city = cleanText(payload.city, 100);
  if (payload.postcode !== undefined) data.postcode = cleanText(payload.postcode, 20);
  if (payload.payment_terms !== undefined) data.payment_terms = cleanText(payload.payment_terms, 120);
  if (payload.lead_time_days !== undefined) {
    data.lead_time_days =
      payload.lead_time_days === null || payload.lead_time_days === ''
        ? null
        : intOr(payload.lead_time_days, 0);
  }
  if (payload.notes !== undefined) data.notes = cleanText(payload.notes, 1000);
  if (payload.status !== undefined && payload.status !== null) {
    if (!SUPPLIER_STATUSES.includes(payload.status)) {
      throw HttpError.badRequest('status must be active or inactive.');
    }
    data.status = payload.status;
  }
  return data;
}

async function listSuppliers(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await supplierModel.list({
    storeId,
    status: query.status || null,
    search: query.search ? String(query.search).trim() : null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getSupplier(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const supplier = await supplierModel.findById(id, storeId);
  if (!supplier) throw HttpError.notFound('Supplier not found.');
  const products = await supplierModel.listProducts(id, storeId);
  return { ...supplier, products };
}

async function createSupplier(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const data = supplierData(payload, { required: true });
  const existing = await supplierModel.findByName(data.name, storeId);
  if (existing) {
    throw new HttpError(409, 'SUPPLIER_NAME_TAKEN', 'A supplier with this name already exists.');
  }
  return supplierModel.create({ ...data, store_id: storeId, status: data.status || 'active' });
}

async function updateSupplier(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const supplier = await supplierModel.findById(id, storeId);
  if (!supplier) throw HttpError.notFound('Supplier not found.');

  const data = supplierData(payload);
  if (Object.keys(data).length === 0) {
    throw HttpError.badRequest('Provide at least one field to change.');
  }
  if (data.name && data.name.toLowerCase() !== supplier.name.toLowerCase()) {
    const clash = await supplierModel.findByName(data.name, storeId);
    if (clash && clash.id !== supplier.id) {
      throw new HttpError(409, 'SUPPLIER_NAME_TAKEN', 'A supplier with this name already exists.');
    }
  }
  return supplierModel.update(id, storeId, data);
}

async function deleteSupplier(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const supplier = await supplierModel.findById(id, storeId);
  if (!supplier) throw HttpError.notFound('Supplier not found.');
  const orders = await supplierModel.countPurchaseOrders(id, storeId);
  if (orders > 0) {
    throw new HttpError(
      409,
      'SUPPLIER_IN_USE',
      'This supplier has purchase orders. Set the supplier to inactive instead.'
    );
  }
  await supplierModel.remove(id, storeId);
  return { id, deleted: true };
}

// ---------- Supplier products ----------

async function getSupplierRecord(id, storeId) {
  if (!isUuid(id)) throw HttpError.badRequest('supplierId must be a valid id.');
  const supplier = await supplierModel.findById(id, storeId);
  if (!supplier) throw HttpError.notFound('Supplier not found.');
  return supplier;
}

async function listSupplierProducts(auth, supplierId, query = {}) {
  const storeId = storeIdFor(auth, query);
  await getSupplierRecord(supplierId, storeId);
  return supplierModel.listProducts(supplierId, storeId);
}

async function addSupplierProduct(auth, supplierId, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  await getSupplierRecord(supplierId, storeId);
  if (!isUuid(payload.product_id)) throw HttpError.badRequest('product_id must be a valid id.');

  const existing = await supplierModel.findProduct(supplierId, storeId, payload.product_id);
  if (existing) {
    throw new HttpError(
      409,
      'SUPPLIER_PRODUCT_EXISTS',
      'This supplier already sells this product. Change the existing line instead.'
    );
  }

  let product;
  try {
    product = await catalogClient.getProduct(storeId, payload.product_id);
  } catch (err) {
    if (err.status === 404) {
      throw new HttpError(400, 'PRODUCT_NOT_FOUND', 'Product was not found in the store catalog.');
    }
    throw err;
  }

  const data = {
    store_id: storeId,
    supplier_id: supplierId,
    product_id: product.id,
    supplier_sku: cleanText(payload.supplier_sku, 80),
    purchase_price_pence: intOr(payload.purchase_price_pence, -1),
    pack_size: payload.pack_size === undefined ? 1 : intOr(payload.pack_size, 0),
    min_order_quantity:
      payload.min_order_quantity === undefined ? 1 : intOr(payload.min_order_quantity, 0),
    is_preferred: boolOr(payload.is_preferred, false),
  };
  if (data.purchase_price_pence < 0) {
    throw HttpError.badRequest('purchase_price_pence must be 0 or more.');
  }
  if (data.pack_size < 1) throw HttpError.badRequest('pack_size must be 1 or more.');
  if (data.min_order_quantity < 1) throw HttpError.badRequest('min_order_quantity must be 1 or more.');

  return db.withTransaction(async (client) => {
    const row = await supplierModel.createProduct(data, client);
    if (data.is_preferred) {
      await supplierModel.clearPreferred(storeId, product.id, row.id, client);
    }
    return { ...row, product_name: product.name };
  });
}

async function updateSupplierProduct(auth, supplierId, productId, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  await getSupplierRecord(supplierId, storeId);
  if (!isUuid(productId)) throw HttpError.badRequest('productId must be a valid id.');
  const line = await supplierModel.findProduct(supplierId, storeId, productId);
  if (!line) throw HttpError.notFound('This supplier does not sell this product.');

  const patch = {};
  if (payload.supplier_sku !== undefined) patch.supplier_sku = cleanText(payload.supplier_sku, 80);
  if (payload.purchase_price_pence !== undefined) {
    patch.purchase_price_pence = intOr(payload.purchase_price_pence, -1);
    if (patch.purchase_price_pence < 0) {
      throw HttpError.badRequest('purchase_price_pence must be 0 or more.');
    }
  }
  if (payload.pack_size !== undefined) {
    patch.pack_size = intOr(payload.pack_size, 0);
    if (patch.pack_size < 1) throw HttpError.badRequest('pack_size must be 1 or more.');
  }
  if (payload.min_order_quantity !== undefined) {
    patch.min_order_quantity = intOr(payload.min_order_quantity, 0);
    if (patch.min_order_quantity < 1) throw HttpError.badRequest('min_order_quantity must be 1 or more.');
  }
  if (payload.is_preferred !== undefined) patch.is_preferred = boolOr(payload.is_preferred, false);

  if (Object.keys(patch).length === 0) {
    throw HttpError.badRequest(
      'Provide at least one of supplier_sku, purchase_price_pence, pack_size, min_order_quantity, is_preferred.'
    );
  }

  return db.withTransaction(async (client) => {
    const row = await supplierModel.updateProduct(line.id, storeId, patch, client);
    if (patch.is_preferred === true) {
      await supplierModel.clearPreferred(storeId, line.product_id, line.id, client);
    }
    return row;
  });
}

async function deleteSupplierProduct(auth, supplierId, productId, query = {}) {
  const storeId = storeIdFor(auth, query);
  await getSupplierRecord(supplierId, storeId);
  if (!isUuid(productId)) throw HttpError.badRequest('productId must be a valid id.');
  const removed = await supplierModel.deleteProduct(supplierId, storeId, productId);
  if (!removed) throw HttpError.notFound('This supplier does not sell this product.');
  return { supplier_id: supplierId, product_id: productId, deleted: true };
}

module.exports = {
  listSuppliers,
  getSupplier,
  createSupplier,
  updateSupplier,
  deleteSupplier,
  listSupplierProducts,
  addSupplierProduct,
  updateSupplierProduct,
  deleteSupplierProduct,
};
