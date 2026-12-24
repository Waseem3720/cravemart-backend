const db = require('../config/db');

function runner(client) {
  return client || db;
}

const PO_FIELDS = `po.id, po.store_id, po.po_number, po.supplier_id, po.status, po.expected_at,
  po.subtotal_pence, po.tax_pence, po.total_pence, po.notes, po.created_by, po.approved_by,
  po.ordered_at, po.received_at, po.created_at, po.updated_at`;

function toView(row) {
  if (!row) return null;
  return {
    ...row,
    item_count: row.item_count !== undefined && row.item_count !== null ? Number(row.item_count) : undefined,
  };
}

async function list({ storeId, status, supplierId, search, from, to, limit, offset }) {
  const where = ['po.store_id = $1'];
  const params = [storeId];
  if (status) {
    params.push(status);
    where.push(`po.status = $${params.length}`);
  }
  if (supplierId) {
    params.push(supplierId);
    where.push(`po.supplier_id = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(po.po_number ILIKE $${params.length} OR s.name ILIKE $${params.length})`);
  }
  if (from) {
    params.push(from);
    where.push(`po.created_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`po.created_at <= $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id AND s.store_id = po.store_id
      WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${PO_FIELDS}, s.name AS supplier_name,
            (SELECT COUNT(*) FROM purchase_order_items i WHERE i.purchase_order_id = po.id AND i.store_id = po.store_id)::int AS item_count
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id AND s.store_id = po.store_id
      WHERE ${whereSql}
      ORDER BY po.created_at DESC, po.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows: rows.map(toView), total: totalResult.rows[0].total };
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT po.*, s.name AS supplier_name
       FROM purchase_orders po
       LEFT JOIN suppliers s ON s.id = po.supplier_id AND s.store_id = po.store_id
      WHERE po.id = $1 AND po.store_id = $2${forUpdate ? ' FOR UPDATE OF po' : ''}`,
    [id, storeId]
  );
  return toView(rows[0] || null);
}

async function createOrder(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO purchase_orders
       (id, store_id, po_number, supplier_id, status, expected_at, subtotal_pence, tax_pence, total_pence, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      data.id,
      data.store_id,
      data.po_number,
      data.supplier_id,
      data.status || 'draft',
      data.expected_at ?? null,
      data.subtotal_pence,
      data.tax_pence,
      data.total_pence,
      data.notes ?? null,
      data.created_by ?? null,
    ]
  );
  return rows[0];
}

async function insertItems(storeId, poId, items, client) {
  const out = [];
  for (const item of items) {
    const { rows } = await runner(client).query(
      `INSERT INTO purchase_order_items
         (store_id, purchase_order_id, product_id, product_name, quantity_ordered, unit_cost_pence, line_total_pence)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING *`,
      [
        storeId,
        poId,
        item.product_id,
        item.product_name,
        item.quantity_ordered,
        item.unit_cost_pence,
        item.line_total_pence,
      ]
    );
    out.push(rows[0]);
  }
  return out;
}

async function listItems(storeId, poId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM purchase_order_items
      WHERE store_id = $1 AND purchase_order_id = $2
      ORDER BY product_name ASC, id ASC`,
    [storeId, poId]
  );
  return rows;
}

async function listItemsForUpdate(storeId, poId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM purchase_order_items
      WHERE store_id = $1 AND purchase_order_id = $2
      ORDER BY product_id ASC
      FOR UPDATE`,
    [storeId, poId]
  );
  return rows;
}

async function deleteItems(storeId, poId, client) {
  await runner(client).query(
    'DELETE FROM purchase_order_items WHERE store_id = $1 AND purchase_order_id = $2',
    [storeId, poId]
  );
}

async function setItemReceived(itemId, storeId, quantityReceived, client) {
  const { rows } = await runner(client).query(
    `UPDATE purchase_order_items
        SET quantity_received = $1
      WHERE id = $2 AND store_id = $3
      RETURNING *`,
    [quantityReceived, itemId, storeId]
  );
  return rows[0] || null;
}

const UPDATABLE = [
  'supplier_id',
  'status',
  'expected_at',
  'subtotal_pence',
  'tax_pence',
  'total_pence',
  'notes',
  'approved_by',
  'ordered_at',
  'received_at',
];

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE purchase_orders SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function remove(id, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM purchase_orders WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rowCount > 0;
}

async function summary(storeId) {
  const { rows: statusRows } = await db.query(
    `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(total_pence), 0)::bigint AS total_pence
       FROM purchase_orders
      WHERE store_id = $1
      GROUP BY status`,
    [storeId]
  );

  const byStatus = {};
  for (const row of statusRows) {
    byStatus[row.status] = { count: row.count, total_pence: Number(row.total_pence) };
  }

  const { rows: [received] } = await db.query(
    `SELECT COALESCE(SUM(total_pence), 0)::bigint AS total_pence, COUNT(*)::int AS count
       FROM purchase_orders
      WHERE store_id = $1 AND status = 'received'`,
    [storeId]
  );
  const { rows: [month] } = await db.query(
    `SELECT COALESCE(SUM(k.quantity * k.unit_cost_pence), 0)::bigint AS total_pence
       FROM purchase_receipts r
       JOIN purchase_receipt_items k ON k.purchase_receipt_id = r.id AND k.store_id = r.store_id
      WHERE r.store_id = $1 AND r.received_at >= date_trunc('month', NOW())`,
    [storeId]
  );
  const { rows: supplierRows } = await db.query(
    `SELECT po.supplier_id, s.name AS supplier_name,
            COUNT(*)::int AS order_count,
            COALESCE(SUM(po.total_pence), 0)::bigint AS total_pence
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id AND s.store_id = po.store_id
      WHERE po.store_id = $1 AND po.status NOT IN ('draft', 'cancelled')
      GROUP BY po.supplier_id, s.name
      ORDER BY total_pence DESC`,
    [storeId]
  );

  const sum = (statuses, field) =>
    statuses.reduce((acc, s) => acc + (byStatus[s] ? byStatus[s][field] : 0), 0);

  return {
    orders_total: statusRows.reduce((acc, row) => acc + row.count, 0),
    by_status: byStatus,
    open_orders: sum(['draft', 'ordered', 'partially_received'], 'count'),
    open_value_pence: sum(['draft', 'ordered', 'partially_received'], 'total_pence'),
    received_orders: received.count,
    received_value_pence: Number(received.total_pence),
    received_this_month_pence: Number(month.total_pence),
    by_supplier: supplierRows.map((row) => ({
      supplier_id: row.supplier_id,
      supplier_name: row.supplier_name,
      order_count: row.order_count,
      total_pence: Number(row.total_pence),
    })),
  };
}

module.exports = {
  list,
  findById,
  createOrder,
  insertItems,
  listItems,
  listItemsForUpdate,
  deleteItems,
  setItemReceived,
  update,
  remove,
  summary,
};
