const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor, parseBool } = require('../utils/store-scope');
const { isUuid } = require('../utils/normalize');
const { uniqueByProduct } = require('../utils/items');
const { insufficientStock } = require('../utils/stock');
const { parsePagination, paginated } = require('../utils/pagination');
const inventoryModel = require('../models/inventory.model');
const movementModel = require('../models/movement.model');
const identityClient = require('./identity.client');
const catalogClient = require('./catalog.client');
const { enrichProducts, enrichProduct } = require('./enrich');

function boolValue(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return fallback;
}

function numberValue(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function defaultReason(type) {
  if (type === 'wastage') return 'Wastage';
  if (type === 'return') return 'Stock return';
  return 'Stock adjustment';
}

// ---------- Levels ----------

async function listLevels(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await inventoryModel.listLevels({
    storeId,
    lowStock: parseBool(query.low_stock),
    trackStock: parseBool(query.track_stock),
    limit,
    offset,
  });
  return paginated(await enrichProducts(storeId, rows), total, page, limit);
}

async function lowStock(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await inventoryModel.listLevels({ storeId, lowStock: true, limit, offset });
  return paginated(await enrichProducts(storeId, rows), total, page, limit);
}

async function summary(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  return inventoryModel.summary(storeId);
}

async function getLevel(auth, productId, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(productId)) throw HttpError.badRequest('productId must be a valid id.');
  const level = await inventoryModel.findLevel(productId, storeId);
  if (!level) throw HttpError.notFound('Stock record not found for this product.');
  return enrichProduct(storeId, level);
}

async function createLevel(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  // The product must exist in the store catalog.
  await catalogClient.getProduct(storeId, payload.product_id);

  const data = {
    store_id: storeId,
    product_id: payload.product_id,
    quantity_on_hand: numberValue(payload.quantity_on_hand, 0),
    reorder_level: numberValue(payload.reorder_level, 0),
    reorder_quantity: numberValue(payload.reorder_quantity, 0),
    track_stock: boolValue(payload.track_stock, true),
  };

  return db.withTransaction(async (client) => {
    const existing = await inventoryModel.findLevel(data.product_id, storeId, client, { forUpdate: true });
    if (existing) {
      throw new HttpError(409, 'STOCK_LEVEL_EXISTS', 'A stock record already exists for this product.');
    }
    const level = await inventoryModel.createLevel(data, client);
    if (data.quantity_on_hand > 0) {
      await movementModel.create(
        {
          store_id: storeId,
          product_id: data.product_id,
          movement_type: 'opening',
          quantity_change: data.quantity_on_hand,
          balance_after: data.quantity_on_hand,
          reference_type: 'manual',
          reason: 'Opening stock',
          created_by: auth.id || null,
        },
        client
      );
    }
    return level;
  });
}

async function updateLevel(auth, productId, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(productId)) throw HttpError.badRequest('productId must be a valid id.');

  const patch = {};
  if (payload.reorder_level !== undefined) patch.reorder_level = numberValue(payload.reorder_level);
  if (payload.reorder_quantity !== undefined) {
    patch.reorder_quantity = numberValue(payload.reorder_quantity);
  }
  if (payload.track_stock !== undefined) patch.track_stock = boolValue(payload.track_stock, true);

  if (Object.keys(patch).length === 0) {
    throw HttpError.badRequest('Provide at least one of reorder_level, reorder_quantity, track_stock.');
  }

  const level = await inventoryModel.updateSettings(productId, storeId, patch);
  if (!level) throw HttpError.notFound('Stock record not found for this product.');
  return level;
}

// ---------- Manual stock changes ----------

async function adjustStock(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const movementType = payload.movement_type;
  const change = numberValue(payload.quantity_change, 0);

  if (change === 0) throw HttpError.badRequest('quantity_change must not be 0.');
  if (movementType === 'wastage' && change > 0) {
    throw HttpError.badRequest('Wastage quantity_change must be negative.');
  }
  if (movementType === 'return' && change < 0) {
    throw HttpError.badRequest('Return quantity_change must be positive.');
  }

  return db.withTransaction(async (client) => {
    const level = await inventoryModel.findLevel(payload.product_id, storeId, client, { forUpdate: true });
    if (!level) {
      throw HttpError.notFound('Stock record not found for this product. Create the stock record first.');
    }

    // Reserved units stay for open orders. Only free units can leave the shelf.
    const free = level.quantity_on_hand - level.quantity_reserved;
    if (change < 0 && free + change < 0) {
      throw insufficientStock(payload.product_id, Math.abs(change), free);
    }

    const newOnHand = level.quantity_on_hand + change;
    const updated = await inventoryModel.setLevelQty(
      payload.product_id,
      storeId,
      { quantity_on_hand: newOnHand },
      client
    );
    const movement = await movementModel.create(
      {
        store_id: storeId,
        product_id: payload.product_id,
        movement_type: movementType,
        quantity_change: change,
        balance_after: newOnHand,
        reference_type: payload.reference_type || 'manual',
        reference_id: payload.reference_id || null,
        reason: payload.reason || defaultReason(movementType),
        note: payload.note || null,
        created_by: auth.id || null,
      },
      client
    );
    return { level: updated, movement };
  });
}

async function recordWastage(auth, payload = {}) {
  const quantity = Math.abs(numberValue(payload.quantity, 0));
  if (quantity === 0) throw HttpError.badRequest('quantity must be 1 or more.');
  return adjustStock(auth, {
    store_id: payload.store_id,
    product_id: payload.product_id,
    movement_type: 'wastage',
    quantity_change: -quantity,
    reason: payload.reason || 'Wastage',
    note: payload.note,
  });
}

async function stockTake(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const counts = uniqueByProduct(payload.counts || [], 'counts').sort((a, b) =>
    a.product_id.localeCompare(b.product_id)
  );
  if (counts.length === 0) throw HttpError.badRequest('counts must have at least one entry.');

  return db.withTransaction(async (client) => {
    const moves = [];
    let unchanged = 0;

    for (const entry of counts) {
      const counted = numberValue(entry.counted_quantity, -1);
      if (counted < 0) throw HttpError.badRequest('counts.counted_quantity must be 0 or more.');

      const level = await inventoryModel.findLevel(entry.product_id, storeId, client, { forUpdate: true });
      if (!level) {
        throw new HttpError(404, 'STOCK_LEVEL_NOT_FOUND', `No stock record for product ${entry.product_id}.`);
      }

      const diff = counted - level.quantity_on_hand;
      if (diff === 0) {
        unchanged += 1;
        continue;
      }
      if (counted < level.quantity_reserved) {
        throw new HttpError(
          409,
          'RESERVED_STOCK',
          `Counted quantity ${counted} is below ${level.quantity_reserved} reserved units for product ${entry.product_id}.`,
          [{ product_id: entry.product_id, counted, reserved: level.quantity_reserved }]
        );
      }

      await inventoryModel.setLevelQty(entry.product_id, storeId, { quantity_on_hand: counted }, client);
      const movement = await movementModel.create(
        {
          store_id: storeId,
          product_id: entry.product_id,
          movement_type: 'adjustment',
          quantity_change: diff,
          balance_after: counted,
          reference_type: 'stock_take',
          reason: 'Stock take',
          note: payload.note || null,
          created_by: auth.id || null,
        },
        client
      );
      moves.push(movement);
    }

    return { updated: moves.length, unchanged, moves };
  });
}

// ---------- Goods received from procurement-service ----------

async function receivePurchaseReceipt(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const items = uniqueByProduct(payload.items || [], 'items').sort((a, b) =>
    a.product_id.localeCompare(b.product_id)
  );
  if (items.length === 0) throw HttpError.badRequest('items must have at least one entry.');

  const receiptId = payload.receipt_id;
  const createdBy = auth.id || payload.received_by || null;

  return db.withTransaction(async (client) => {
    // One receipt posts once, even when two calls arrive together.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `purchase_receipt:${storeId}:${receiptId}`,
    ]);
    const exists = await movementModel.existsForReference(storeId, 'purchase_receipt', receiptId, client);
    if (exists) {
      throw new HttpError(409, 'RECEIPT_ALREADY_POSTED', 'This purchase receipt is already posted to stock.');
    }

    const posted = [];
    for (const item of items) {
      const quantity = numberValue(item.quantity, 0);
      if (quantity < 1) throw HttpError.badRequest('items.quantity must be 1 or more.');

      await inventoryModel.ensureLevel(storeId, item.product_id, client);
      const level = await inventoryModel.findLevel(item.product_id, storeId, client, { forUpdate: true });
      const newOnHand = level.quantity_on_hand + quantity;
      await inventoryModel.setLevelQty(item.product_id, storeId, { quantity_on_hand: newOnHand }, client);
      const movement = await movementModel.create(
        {
          store_id: storeId,
          product_id: item.product_id,
          movement_type: 'purchase_receipt',
          quantity_change: quantity,
          balance_after: newOnHand,
          reference_type: 'purchase_receipt',
          reference_id: receiptId,
          reason: 'Purchase receipt',
          note: payload.note || null,
          created_by: createdBy,
        },
        client
      );
      posted.push({
        product_id: item.product_id,
        quantity,
        balance_after: newOnHand,
        movement_id: movement.id,
      });
    }

    return { receipt_id: receiptId, items: posted };
  });
}

// ---------- Public availability (site 1 and customer app) ----------

async function publicAvailability(query = {}) {
  const ids = [];
  if (query.product_ids) {
    for (const part of String(query.product_ids).split(',')) {
      const id = part.trim();
      if (id) ids.push(id);
    }
  }
  if (query.product_id) ids.push(String(query.product_id).trim());
  const productIds = [...new Set(ids)];

  if (productIds.length === 0) {
    throw HttpError.badRequest('product_id or product_ids is required.');
  }
  if (productIds.length > 100) {
    throw HttpError.badRequest('Ask for at most 100 products at a time.');
  }
  if (productIds.some((id) => !isUuid(id))) {
    throw HttpError.badRequest('product_ids must be a comma-separated list of valid ids.');
  }

  const store = await identityClient.resolvePublicStore(query);
  const levels = await inventoryModel.findLevelsByProducts(store.id, productIds);
  const byProduct = new Map(levels.map((level) => [level.product_id, level]));

  const items = productIds.map((productId) => {
    const level = byProduct.get(productId);
    if (!level || !level.track_stock) {
      // Stock is not tracked for this product, so it stays on sale.
      return { product_id: productId, track_stock: false, in_stock: true };
    }
    return { product_id: productId, track_stock: true, in_stock: level.quantity_available > 0 };
  });

  return { store_id: store.id, items };
}

// ---------- Stock movements ledger ----------

async function listMovements(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await movementModel.list({
    storeId,
    productId: query.product_id || null,
    movementType: query.movement_type || null,
    referenceType: query.reference_type || null,
    referenceId: query.reference_id || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(await enrichProducts(storeId, rows), total, page, limit);
}

async function getMovement(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const movement = await movementModel.findById(id, storeId);
  if (!movement) throw HttpError.notFound('Stock movement not found.');
  return enrichProduct(storeId, movement);
}

module.exports = {
  listLevels,
  lowStock,
  summary,
  getLevel,
  createLevel,
  updateLevel,
  adjustStock,
  recordWastage,
  stockTake,
  receivePurchaseReceipt,
  publicAvailability,
  listMovements,
  getMovement,
};
