const crypto = require('crypto');
const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { isUuid } = require('../utils/normalize');
const { uniqueByProduct } = require('../utils/items');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const purchaseModel = require('../models/purchase.model');
const receiptModel = require('../models/receipt.model');
const supplierModel = require('../models/supplier.model');
const catalogClient = require('./catalog.client');

const PO_STATUSES = ['draft', 'ordered', 'partially_received', 'received', 'cancelled'];

function generatePoNumber() {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  return `PO-${date}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

// Turns request items into priced lines. The product name comes from the catalog.
// A missing unit cost is filled from the supplier price list.
async function resolveItems(storeId, supplierId, rawItems, client) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw HttpError.badRequest('items must have at least one entry.');
  }
  const unique = uniqueByProduct(rawItems, 'items').sort((a, b) =>
    a.product_id.localeCompare(b.product_id)
  );
  const resolved = [];

  for (const item of unique) {
    const quantity = intOr(item.quantity_ordered ?? item.quantity, 0);
    if (quantity < 1 || quantity > 1000000) {
      throw HttpError.badRequest('items.quantity_ordered must be 1 to 1000000.');
    }

    let product;
    try {
      product = await catalogClient.getProduct(storeId, item.product_id);
    } catch (err) {
      if (err.status === 404) {
        throw new HttpError(
          400,
          'PRODUCT_NOT_FOUND',
          `Product ${item.product_id} was not found in the store catalog.`
        );
      }
      throw err;
    }

    let unitCost = null;
    if (item.unit_cost_pence !== undefined && item.unit_cost_pence !== null && item.unit_cost_pence !== '') {
      unitCost = intOr(item.unit_cost_pence, -1);
    } else {
      const price = await supplierModel.findProduct(supplierId, storeId, product.id, client);
      if (price) unitCost = price.purchase_price_pence;
    }
    if (unitCost === null || unitCost < 0) {
      throw new HttpError(
        400,
        'UNIT_COST_REQUIRED',
        `A unit cost is required for product "${product.name}". Add the product to the supplier price list or send unit_cost_pence.`
      );
    }

    resolved.push({
      product_id: product.id,
      product_name: product.name,
      quantity_ordered: quantity,
      unit_cost_pence: unitCost,
      line_total_pence: unitCost * quantity,
    });
  }
  return resolved;
}

async function loadPurchaseOrder(id, storeId, client) {
  const order = await purchaseModel.findById(id, storeId, client);
  if (!order) throw HttpError.notFound('Purchase order not found.');
  const items = await purchaseModel.listItems(storeId, id, client);
  const receipts = await receiptModel.listByPurchaseOrder(storeId, id, client);
  return { ...order, items, receipts };
}

async function activeSupplier(supplierId, storeId) {
  if (!isUuid(supplierId)) throw HttpError.badRequest('supplier_id must be a valid id.');
  const supplier = await supplierModel.findById(supplierId, storeId);
  if (!supplier) throw HttpError.notFound('Supplier not found.');
  return supplier;
}

async function listPurchaseOrders(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await purchaseModel.list({
    storeId,
    status: query.status || null,
    supplierId: query.supplier_id || null,
    search: query.search ? String(query.search).trim() : null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function summary(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  return purchaseModel.summary(storeId);
}

async function getPurchaseOrder(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return loadPurchaseOrder(id, storeId);
}

async function createPurchaseOrder(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const supplier = await activeSupplier(payload.supplier_id, storeId);
  if (supplier.status === 'inactive') {
    throw new HttpError(400, 'SUPPLIER_INACTIVE', 'This supplier is inactive. Set it to active first.');
  }

  const lines = await resolveItems(storeId, supplier.id, payload.items);
  const subtotalPence = lines.reduce((sum, line) => sum + line.line_total_pence, 0);
  const taxPence = payload.tax_pence === undefined ? 0 : intOr(payload.tax_pence, -1);
  if (taxPence < 0) throw HttpError.badRequest('tax_pence must be 0 or more.');
  const totalPence = subtotalPence + taxPence;

  const poId = crypto.randomUUID();
  return db.withTransaction(async (client) => {
    const order = await purchaseModel.createOrder(
      {
        id: poId,
        store_id: storeId,
        po_number: generatePoNumber(),
        supplier_id: supplier.id,
        status: 'draft',
        expected_at: payload.expected_at || null,
        subtotal_pence: subtotalPence,
        tax_pence: taxPence,
        total_pence: totalPence,
        notes: cleanText(payload.notes, 1000),
        created_by: auth.id || null,
      },
      client
    );
    const items = await purchaseModel.insertItems(storeId, poId, lines, client);
    return { ...order, supplier_name: supplier.name, items, receipts: [] };
  });
}

async function updatePurchaseOrder(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await purchaseModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Purchase order not found.');
  if (existing.status !== 'draft') {
    throw new HttpError(409, 'INVALID_STATUS', 'Only a draft purchase order can be changed.');
  }

  const supplier = await activeSupplier(payload.supplier_id || existing.supplier_id, storeId);
  if (payload.supplier_id && supplier.status === 'inactive') {
    throw new HttpError(400, 'SUPPLIER_INACTIVE', 'This supplier is inactive. Set it to active first.');
  }

  const rawItems = payload.items !== undefined ? payload.items : null;
  const existingItems = rawItems ? [] : await purchaseModel.listItems(storeId, id);
  if (!rawItems && existingItems.length === 0) {
    throw HttpError.badRequest('items must have at least one entry.');
  }

  const lines = rawItems ? await resolveItems(storeId, supplier.id, rawItems) : null;
  const sourceItems = lines || existingItems;
  const subtotalPence = sourceItems.reduce(
    (sum, line) => sum + intOr(line.line_total_pence, line.unit_cost_pence * line.quantity_ordered),
    0
  );
  const taxPence = payload.tax_pence === undefined ? existing.tax_pence : intOr(payload.tax_pence, -1);
  if (taxPence < 0) throw HttpError.badRequest('tax_pence must be 0 or more.');

  const patch = {
    supplier_id: supplier.id,
    subtotal_pence: subtotalPence,
    tax_pence: taxPence,
    total_pence: subtotalPence + taxPence,
  };
  if (payload.expected_at !== undefined) patch.expected_at = payload.expected_at || null;
  if (payload.notes !== undefined) patch.notes = cleanText(payload.notes, 1000);

  return db.withTransaction(async (client) => {
    const locked = await purchaseModel.findById(id, storeId, client, { forUpdate: true });
    if (!locked) throw HttpError.notFound('Purchase order not found.');
    if (locked.status !== 'draft') {
      throw new HttpError(409, 'INVALID_STATUS', 'Only a draft purchase order can be changed.');
    }
    if (lines) {
      await purchaseModel.deleteItems(storeId, id, client);
      await purchaseModel.insertItems(storeId, id, lines, client);
    }
    await purchaseModel.update(id, storeId, patch, client);
    return loadPurchaseOrder(id, storeId, client);
  });
}

async function markOrdered(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return db.withTransaction(async (client) => {
    const order = await purchaseModel.findById(id, storeId, client, { forUpdate: true });
    if (!order) throw HttpError.notFound('Purchase order not found.');
    if (order.status !== 'draft') {
      throw new HttpError(409, 'INVALID_STATUS', `Purchase order in status "${order.status}" cannot be sent to the supplier.`);
    }
    const items = await purchaseModel.listItems(storeId, id, client);
    if (items.length === 0) {
      throw new HttpError(400, 'NO_ITEMS', 'Add at least one item before you send the order.');
    }
    const patch = {
      status: 'ordered',
      ordered_at: new Date(),
      approved_by: auth.id || null,
    };
    if (payload.expected_at !== undefined) patch.expected_at = payload.expected_at || null;
    if (payload.notes !== undefined) patch.notes = cleanText(payload.notes, 1000);
    await purchaseModel.update(id, storeId, patch, client);
    return loadPurchaseOrder(id, storeId, client);
  });
}

async function cancelPurchaseOrder(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  return db.withTransaction(async (client) => {
    const order = await purchaseModel.findById(id, storeId, client, { forUpdate: true });
    if (!order) throw HttpError.notFound('Purchase order not found.');
    if (!['draft', 'ordered'].includes(order.status)) {
      throw new HttpError(
        409,
        'INVALID_STATUS',
        `Purchase order in status "${order.status}" cannot be cancelled.`
      );
    }
    const reason = cleanText(payload.reason, 500);
    const patch = { status: 'cancelled' };
    if (reason) {
      patch.notes = order.notes ? `${order.notes} | Cancelled: ${reason}`.slice(0, 1000) : `Cancelled: ${reason}`;
    }
    await purchaseModel.update(id, storeId, patch, client);
    return loadPurchaseOrder(id, storeId, client);
  });
}

async function deletePurchaseOrder(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const order = await purchaseModel.findById(id, storeId);
  if (!order) throw HttpError.notFound('Purchase order not found.');
  if (order.status !== 'draft') {
    throw new HttpError(409, 'INVALID_STATUS', 'Only a draft purchase order can be deleted.');
  }
  await purchaseModel.remove(id, storeId);
  return { id, deleted: true };
}

module.exports = {
  PO_STATUSES,
  listPurchaseOrders,
  summary,
  getPurchaseOrder,
  createPurchaseOrder,
  updatePurchaseOrder,
  markOrdered,
  cancelPurchaseOrder,
  deletePurchaseOrder,
};
