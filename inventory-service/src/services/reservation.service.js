const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { uniqueByProduct } = require('../utils/items');
const { insufficientStock } = require('../utils/stock');
const { parsePagination, paginated } = require('../utils/pagination');
const inventoryModel = require('../models/inventory.model');
const movementModel = require('../models/movement.model');
const reservationModel = require('../models/reservation.model');

function numberValue(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

async function listReservations(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await reservationModel.list({
    storeId,
    orderId: query.order_id || null,
    productId: query.product_id || null,
    status: query.status || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getReservation(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  const reservation = await reservationModel.findById(id, storeId);
  if (!reservation) throw HttpError.notFound('Stock reservation not found.');
  return reservation;
}

async function reservationsByOrder(auth, orderId, query = {}) {
  const storeId = storeIdFor(auth, query);
  const items = await reservationModel.listByOrder(storeId, orderId, query.status || null);
  return { order_id: orderId, items };
}

/**
 * Holds stock for an order. The items list is the full set of order lines, so a
 * change to the cart updates the hold: new lines are held, changed lines grow or
 * shrink, and removed lines are released. Products with no stock record, or with
 * track_stock = false, are not held and stay on sale.
 */
async function reserveForOrder(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const orderId = payload.order_id;
  const items = uniqueByProduct(payload.items || [], 'items');
  if (items.length === 0) throw HttpError.badRequest('items must have at least one entry.');

  const desiredByProduct = new Map();
  for (const item of items) {
    const quantity = numberValue(item.quantity, 0);
    if (quantity < 1) throw HttpError.badRequest('items.quantity must be 1 or more.');
    desiredByProduct.set(item.product_id, quantity);
  }

  return db.withTransaction(async (client) => {
    // Lock this order's open holds first, then level rows in product order. All stock
    // changes use this same lock order, so two changes cannot deadlock.
    const existingRows = await reservationModel.lockReservedByOrder(storeId, orderId, client);
    const existingByProduct = new Map(existingRows.map((row) => [row.product_id, row]));
    const productIds = [...new Set([...existingByProduct.keys(), ...desiredByProduct.keys()])].sort();

    const released = [];
    const untracked = [];

    for (const productId of productIds) {
      const existing = existingByProduct.get(productId) || null;
      const desiredQty = desiredByProduct.has(productId) ? desiredByProduct.get(productId) : 0;
      const level = await inventoryModel.findLevel(productId, storeId, client, { forUpdate: true });
      const tracked = Boolean(level && level.track_stock);

      if (!tracked) {
        // No hold for untracked stock. Release any older hold for this order.
        if (existing) {
          if (level) {
            const newReserved = Math.max(0, level.quantity_reserved - existing.quantity);
            await inventoryModel.setLevelQty(productId, storeId, { quantity_reserved: newReserved }, client);
          }
          await reservationModel.setStatus(existing.id, 'released', client);
          released.push({ reservation_id: existing.id, product_id: productId, quantity: existing.quantity });
        }
        if (desiredQty > 0) untracked.push(productId);
        continue;
      }

      const free = level.quantity_on_hand - level.quantity_reserved;

      if (desiredQty === 0) {
        // The line was removed from the order: drop its hold.
        const newReserved = Math.max(0, level.quantity_reserved - existing.quantity);
        await inventoryModel.setLevelQty(productId, storeId, { quantity_reserved: newReserved }, client);
        await reservationModel.setStatus(existing.id, 'released', client);
        released.push({ reservation_id: existing.id, product_id: productId, quantity: existing.quantity });
        continue;
      }

      if (existing) {
        const delta = desiredQty - existing.quantity;
        if (delta === 0) continue;
        if (delta > 0 && free < delta) {
          throw insufficientStock(productId, desiredQty, existing.quantity + free);
        }
        const newReserved = level.quantity_reserved + delta;
        await inventoryModel.setLevelQty(productId, storeId, { quantity_reserved: newReserved }, client);
        await reservationModel.updateQuantity(existing.id, desiredQty, client);
        continue;
      }

      if (free < desiredQty) {
        throw insufficientStock(productId, desiredQty, free);
      }
      const newReserved = level.quantity_reserved + desiredQty;
      await inventoryModel.setLevelQty(productId, storeId, { quantity_reserved: newReserved }, client);
      await reservationModel.create({ storeId, productId, orderId, quantity: desiredQty }, client);
    }

    const active = await reservationModel.listByOrder(storeId, orderId, 'reserved', client);
    return { order_id: orderId, reservations: active, released, untracked };
  });
}

/**
 * Turns the reserved stock of an order into a sale: on_hand and reserved go down
 * together and one 'sale' movement is written per product. A repeat call finds no
 * open holds and does nothing, so the stock is never taken twice.
 */
async function consumeForOrder(auth, orderId, payload = {}) {
  const storeId = storeIdFor(auth, payload);

  return db.withTransaction(async (client) => {
    const rows = await reservationModel.lockReservedByOrder(storeId, orderId, client);
    const consumed = [];

    for (const row of rows) {
      const level = await inventoryModel.findLevel(row.product_id, storeId, client, { forUpdate: true });
      if (!level) {
        await reservationModel.setStatus(row.id, 'released', client);
        continue;
      }

      const newOnHand = level.quantity_on_hand - row.quantity;
      const newReserved = level.quantity_reserved - row.quantity;
      if (newOnHand < 0 || newReserved < 0) {
        throw new HttpError(
          409,
          'INSUFFICIENT_STOCK',
          `Stock for product ${row.product_id} is lower than the reserved quantity.`,
          [{ product_id: row.product_id, reserved: row.quantity, on_hand: level.quantity_on_hand }]
        );
      }

      await inventoryModel.setLevelQty(
        row.product_id,
        storeId,
        { quantity_on_hand: newOnHand, quantity_reserved: newReserved },
        client
      );
      const movement = await movementModel.create(
        {
          store_id: storeId,
          product_id: row.product_id,
          movement_type: 'sale',
          quantity_change: -row.quantity,
          balance_after: newOnHand,
          reference_type: 'order',
          reference_id: orderId,
          reason: 'Order sale',
          created_by: auth.id || null,
        },
        client
      );
      await reservationModel.setStatus(row.id, 'consumed', client);
      consumed.push({
        reservation_id: row.id,
        product_id: row.product_id,
        quantity: row.quantity,
        balance_after: newOnHand,
        movement_id: movement.id,
      });
    }

    return {
      order_id: orderId,
      consumed,
      total_units: consumed.reduce((sum, item) => sum + item.quantity, 0),
    };
  });
}

/**
 * Drops the open holds of an order (for example a cancelled order). On-hand stock
 * does not change. A repeat call finds no open holds and does nothing.
 */
async function releaseForOrder(auth, orderId, payload = {}) {
  const storeId = storeIdFor(auth, payload);

  return db.withTransaction(async (client) => {
    const rows = await reservationModel.lockReservedByOrder(storeId, orderId, client);
    const released = [];

    for (const row of rows) {
      const level = await inventoryModel.findLevel(row.product_id, storeId, client, { forUpdate: true });
      if (level) {
        const newReserved = Math.max(0, level.quantity_reserved - row.quantity);
        await inventoryModel.setLevelQty(row.product_id, storeId, { quantity_reserved: newReserved }, client);
      }
      await reservationModel.setStatus(row.id, 'released', client);
      released.push({ reservation_id: row.id, product_id: row.product_id, quantity: row.quantity });
    }

    return { order_id: orderId, released };
  });
}

module.exports = {
  listReservations,
  getReservation,
  reservationsByOrder,
  reserveForOrder,
  consumeForOrder,
  releaseForOrder,
};
