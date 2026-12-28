const db = require('../config/db');

const ORDER_FIELDS = `o.id, o.store_id, o.branch_id, o.till_id, o.source, o.client_id, o.order_number,
  o.customer_id, o.customer_name, o.customer_email, o.customer_phone, o.order_type, o.status,
  o.payment_status, o.payment_method, o.subtotal_pence, o.discount_pence, o.delivery_fee_pence,
  o.tax_pence, o.tip_pence, o.total_pence, o.coupon_code, o.zone_id, o.address_line1,
  o.address_line2, o.city, o.postcode, o.latitude, o.longitude, o.customer_note, o.scheduled_at,
  o.cancel_reason, o.confirmed_at, o.ready_at, o.out_for_delivery_at, o.delivered_at,
  o.cancelled_at, o.created_at, o.updated_at`;

function runner(client) {
  return client || db;
}

function nullOrNumber(value) {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function toView(row) {
  if (!row) return null;
  const view = {
    ...row,
    latitude: nullOrNumber(row.latitude),
    longitude: nullOrNumber(row.longitude),
  };
  if (row.item_count !== undefined && row.item_count !== null) {
    view.item_count = Number(row.item_count);
  }
  return view;
}

function toViewItem(row) {
  if (!row) return null;
  return { ...row, tax_rate: Number(row.tax_rate || 0) };
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM orders WHERE id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, storeId]
  );
  return toView(rows[0] || null);
}

async function findByIdForCustomer(id, storeId, customerId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM orders WHERE id = $1 AND store_id = $2 AND customer_id = $3',
    [id, storeId, customerId]
  );
  return toView(rows[0] || null);
}

async function createOrder(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO orders (
       id, store_id, branch_id, till_id, source, client_id, order_number,
       customer_id, customer_name, customer_email, customer_phone,
       order_type, status, payment_status, payment_method,
       subtotal_pence, discount_pence, delivery_fee_pence, tax_pence, tip_pence, total_pence,
       coupon_code, zone_id, address_line1, address_line2, city, postcode, latitude, longitude,
       customer_note, scheduled_at
     ) VALUES ($1,$2,$3,$4,COALESCE($5,'online'),$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,COALESCE($20,0),$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31)
     RETURNING *`,
    [
      data.id,
      data.store_id,
      data.branch_id ?? null,
      data.till_id ?? null,
      data.source ?? 'online',
      data.client_id ?? null,
      data.order_number,
      data.customer_id ?? null,
      data.customer_name,
      data.customer_email ?? null,
      data.customer_phone ?? null,
      data.order_type,
      data.status,
      data.payment_status,
      data.payment_method ?? null,
      data.subtotal_pence,
      data.discount_pence,
      data.delivery_fee_pence,
      data.tax_pence,
      data.tip_pence ?? 0,
      data.total_pence,
      data.coupon_code ?? null,
      data.zone_id ?? null,
      data.address_line1 ?? null,
      data.address_line2 ?? null,
      data.city ?? null,
      data.postcode ?? null,
      data.latitude ?? null,
      data.longitude ?? null,
      data.customer_note ?? null,
      data.scheduled_at ?? null,
    ]
  );
  return toView(rows[0]);
}

async function insertItems(orderId, storeId, lines, client) {
  const out = [];
  for (const line of lines) {
    const { rows } = await runner(client).query(
      `INSERT INTO order_items
         (store_id, order_id, product_id, product_name, sku, unit, quantity, unit_price_pence, tax_rate, line_total_pence, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING *`,
      [
        storeId,
        orderId,
        line.product_id,
        line.product_name,
        line.sku ?? null,
        line.unit ?? null,
        line.quantity,
        line.unit_price_pence,
        line.tax_rate,
        line.line_total_pence,
        line.notes ?? null,
      ]
    );
    out.push(toViewItem(rows[0]));
  }
  return out;
}

async function listItems(storeId, orderId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM order_items WHERE store_id = $1 AND order_id = $2 ORDER BY created_at ASC, id ASC',
    [storeId, orderId]
  );
  return rows.map(toViewItem);
}

async function addHistory(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO order_status_history (store_id, order_id, status, note, changed_by_type, changed_by_id)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [
      data.storeId,
      data.orderId,
      data.status,
      data.note ?? null,
      data.changedByType ?? null,
      data.changedById ?? null,
    ]
  );
  return rows[0];
}

async function listHistory(storeId, orderId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM order_status_history
      WHERE store_id = $1 AND order_id = $2
      ORDER BY created_at ASC, id ASC`,
    [storeId, orderId]
  );
  return rows;
}

async function list({
  storeId,
  customerId,
  status,
  paymentStatus,
  orderType,
  search,
  from,
  to,
  limit,
  offset,
}) {
  const where = ['o.store_id = $1'];
  const params = [storeId];
  if (customerId) {
    params.push(customerId);
    where.push(`o.customer_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`o.status = $${params.length}`);
  }
  if (paymentStatus) {
    params.push(paymentStatus);
    where.push(`o.payment_status = $${params.length}`);
  }
  if (orderType) {
    params.push(orderType);
    where.push(`o.order_type = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(
      `(o.order_number ILIKE $${params.length} OR o.customer_name ILIKE $${params.length} OR o.customer_phone ILIKE $${params.length})`
    );
  }
  if (from) {
    params.push(from);
    where.push(`o.created_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`o.created_at <= $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM orders o WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${ORDER_FIELDS},
            (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id AND oi.store_id = o.store_id)::int AS item_count
       FROM orders o
      WHERE ${whereSql}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows: rows.map(toView), total: totalResult.rows[0].total };
}

const UPDATABLE = [
  'status',
  'payment_status',
  'payment_method',
  'cancel_reason',
  'confirmed_at',
  'ready_at',
  'out_for_delivery_at',
  'delivered_at',
  'cancelled_at',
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
    `UPDATE orders SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return toView(rows[0] || null);
}

module.exports = {
  findById,
  findByIdForCustomer,
  createOrder,
  insertItems,
  listItems,
  addHistory,
  listHistory,
  list,
  update,
};
