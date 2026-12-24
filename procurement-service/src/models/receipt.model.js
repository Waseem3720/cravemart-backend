const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function createReceipt(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO purchase_receipts (id, store_id, purchase_order_id, received_by, received_at, note)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [
      data.id,
      data.store_id,
      data.purchase_order_id,
      data.received_by ?? null,
      data.received_at ?? new Date(),
      data.note ?? null,
    ]
  );
  return rows[0];
}

async function insertReceiptItems(storeId, receiptId, items, client) {
  const out = [];
  for (const item of items) {
    const { rows } = await runner(client).query(
      `INSERT INTO purchase_receipt_items
         (store_id, purchase_receipt_id, purchase_order_item_id, product_id, quantity, unit_cost_pence)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING *`,
      [
        storeId,
        receiptId,
        item.purchase_order_item_id,
        item.product_id,
        item.quantity,
        item.unit_cost_pence,
      ]
    );
    out.push(rows[0]);
  }
  return out;
}

async function list({ storeId, purchaseOrderId, supplierId, from, to, limit, offset }) {
  const where = ['r.store_id = $1'];
  const params = [storeId];
  if (purchaseOrderId) {
    params.push(purchaseOrderId);
    where.push(`r.purchase_order_id = $${params.length}`);
  }
  if (supplierId) {
    params.push(supplierId);
    where.push(`po.supplier_id = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`r.received_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`r.received_at <= $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total
       FROM purchase_receipts r
       JOIN purchase_orders po ON po.id = r.purchase_order_id AND po.store_id = r.store_id
      WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT r.id, r.store_id, r.purchase_order_id, r.received_by, r.received_at, r.note, r.created_at,
            po.po_number, po.supplier_id, s.name AS supplier_name,
            (SELECT COALESCE(SUM(k.quantity * k.unit_cost_pence), 0)::bigint
               FROM purchase_receipt_items k
              WHERE k.purchase_receipt_id = r.id AND k.store_id = r.store_id) AS total_value_pence,
            (SELECT COUNT(*) FROM purchase_receipt_items k
              WHERE k.purchase_receipt_id = r.id AND k.store_id = r.store_id)::int AS item_count
       FROM purchase_receipts r
       JOIN purchase_orders po ON po.id = r.purchase_order_id AND po.store_id = r.store_id
       JOIN suppliers s ON s.id = po.supplier_id AND s.store_id = po.store_id
      WHERE ${whereSql}
      ORDER BY r.received_at DESC, r.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return {
    rows: rows.map((row) => ({ ...row, total_value_pence: Number(row.total_value_pence) })),
    total: totalResult.rows[0].total,
  };
}

async function findById(id, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT r.*, po.po_number, po.supplier_id, s.name AS supplier_name
       FROM purchase_receipts r
       JOIN purchase_orders po ON po.id = r.purchase_order_id AND po.store_id = r.store_id
       JOIN suppliers s ON s.id = po.supplier_id AND s.store_id = po.store_id
      WHERE r.id = $1 AND r.store_id = $2`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function listItems(storeId, receiptId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM purchase_receipt_items
      WHERE store_id = $1 AND purchase_receipt_id = $2
      ORDER BY product_id ASC, id ASC`,
    [storeId, receiptId]
  );
  return rows;
}

async function listByPurchaseOrder(storeId, poId, client) {
  const { rows } = await runner(client).query(
    `SELECT r.id, r.store_id, r.purchase_order_id, r.received_by, r.received_at, r.note, r.created_at
       FROM purchase_receipts r
      WHERE r.store_id = $1 AND r.purchase_order_id = $2
      ORDER BY r.received_at ASC, r.id ASC`,
    [storeId, poId]
  );
  return rows;
}

module.exports = {
  createReceipt,
  insertReceiptItems,
  list,
  findById,
  listItems,
  listByPurchaseOrder,
};
