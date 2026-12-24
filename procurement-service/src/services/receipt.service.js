const crypto = require('crypto');
const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const purchaseModel = require('../models/purchase.model');
const receiptModel = require('../models/receipt.model');
const inventoryClient = require('./inventory.client');

async function listReceipts(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await receiptModel.list({
    storeId,
    purchaseOrderId: query.purchase_order_id || null,
    supplierId: query.supplier_id || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getReceipt(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const receipt = await receiptModel.findById(id, storeId);
  if (!receipt) throw HttpError.notFound('Purchase receipt not found.');
  const items = await receiptModel.listItems(storeId, id);
  return { ...receipt, items };
}

// Books goods into the store. The lines update the purchase order, the receipt is saved,
// and inventory adds the stock. If inventory fails, the whole change rolls back.
async function createReceipt(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(payload.purchase_order_id)) {
    throw HttpError.badRequest('purchase_order_id must be a valid id.');
  }
  const rawItems = payload.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw HttpError.badRequest('items must have at least one entry.');
  }

  const receiptId = crypto.randomUUID();
  const receivedBy = auth.id || cleanText(payload.received_by, 80);
  const note = cleanText(payload.note, 500);
  const receivedAt = payload.received_at ? new Date(payload.received_at) : new Date();
  if (Number.isNaN(receivedAt.getTime())) {
    throw HttpError.badRequest('received_at must be an ISO date.');
  }

  return db.withTransaction(async (client) => {
    const order = await purchaseModel.findById(payload.purchase_order_id, storeId, client, {
      forUpdate: true,
    });
    if (!order) throw HttpError.notFound('Purchase order not found.');
    if (order.status === 'draft') {
      throw new HttpError(
        409,
        'PO_NOT_ORDERED',
        'Send the purchase order to the supplier before you receive goods.'
      );
    }
    if (!['ordered', 'partially_received'].includes(order.status)) {
      throw new HttpError(
        409,
        'INVALID_STATUS',
        `Purchase order in status "${order.status}" cannot receive goods.`
      );
    }

    const orderItems = await purchaseModel.listItemsForUpdate(storeId, order.id, client);
    const byId = new Map(orderItems.map((item) => [item.id, item]));
    const byProduct = new Map(orderItems.map((item) => [item.product_id, item]));
    const seen = new Set();
    const receivedNow = new Map();
    const lines = [];

    for (const item of rawItems) {
      const orderItem =
        (item.purchase_order_item_id && byId.get(String(item.purchase_order_item_id))) ||
        (item.product_id && byProduct.get(String(item.product_id)));
      if (!orderItem) {
        throw new HttpError(
          400,
          'ORDER_ITEM_NOT_FOUND',
          'A receipt item does not match an item on this purchase order.'
        );
      }
      if (seen.has(orderItem.id)) {
        throw HttpError.validation('Validation failed.', [
          {
            field: 'items',
            message: `Product ${orderItem.product_id} appears more than once. Each product can appear only once.`,
          },
        ]);
      }
      seen.add(orderItem.id);

      const quantity = intOr(item.quantity, 0);
      if (quantity < 1) throw HttpError.badRequest('items.quantity must be 1 or more.');

      const remaining = orderItem.quantity_ordered - orderItem.quantity_received;
      if (quantity > remaining) {
        throw new HttpError(
          400,
          'QUANTITY_EXCEEDS_ORDER',
          `Cannot receive ${quantity} of "${orderItem.product_name}". Only ${remaining} remain on the order.`,
          [
            {
              purchase_order_item_id: orderItem.id,
              product_id: orderItem.product_id,
              ordered: orderItem.quantity_ordered,
              received: orderItem.quantity_received,
              remaining,
            },
          ]
        );
      }

      const newReceived = orderItem.quantity_received + quantity;
      receivedNow.set(orderItem.id, newReceived);
      lines.push({
        purchase_order_item_id: orderItem.id,
        product_id: orderItem.product_id,
        product_name: orderItem.product_name,
        quantity,
        unit_cost_pence: orderItem.unit_cost_pence,
      });
    }

    const allReceived = orderItems.every(
      (item) => (receivedNow.has(item.id) ? receivedNow.get(item.id) : item.quantity_received) >= item.quantity_ordered
    );

    for (const line of lines) {
      await purchaseModel.setItemReceived(
        line.purchase_order_item_id,
        storeId,
        receivedNow.get(line.purchase_order_item_id),
        client
      );
    }

    const receipt = await receiptModel.createReceipt(
      {
        id: receiptId,
        store_id: storeId,
        purchase_order_id: order.id,
        received_by: receivedBy || null,
        received_at: receivedAt,
        note,
      },
      client
    );
    const receiptItems = await receiptModel.insertReceiptItems(storeId, receiptId, lines, client);

    const patch = { status: allReceived ? 'received' : 'partially_received' };
    if (allReceived) patch.received_at = new Date();
    await purchaseModel.update(order.id, storeId, patch, client);

    // Add the goods to stock. A failed call rolls the whole receipt back.
    await inventoryClient.postPurchaseReceipt(
      storeId,
      receiptId,
      lines.map((line) => ({ product_id: line.product_id, quantity: line.quantity })),
      { note, receivedBy: receivedBy || null }
    );

    return {
      ...receipt,
      po_number: order.po_number,
      supplier_id: order.supplier_id,
      supplier_name: order.supplier_name,
      purchase_order_status: patch.status,
      items: receiptItems,
    };
  });
}

module.exports = { listReceipts, getReceipt, createReceipt };
