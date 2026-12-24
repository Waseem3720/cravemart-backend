const db = require('../config/db');

const DELIVERY_FIELDS = `d.id, d.store_id, d.order_id, d.rider_id, d.status, d.assigned_by,
  d.assigned_at, d.accepted_at, d.picked_up_at, d.out_for_delivery_at, d.delivered_at, d.failed_at,
  d.failure_reason, d.delivery_note, d.delivery_photo, d.customer_rating, d.customer_rating_note,
  d.created_at, d.updated_at,
  o.order_number, o.status AS order_status, o.order_type, o.customer_name, o.customer_phone,
  o.payment_method, o.payment_status, o.total_pence AS order_total_pence`;

const DELIVERY_FROM = 'FROM deliveries d JOIN orders o ON o.id = d.order_id AND o.store_id = d.store_id';

const ACTIVE_STATUSES = ['assigned', 'accepted', 'picked_up', 'out_for_delivery'];

function runner(client) {
  return client || db;
}

async function findById(id, storeId, client, { forUpdate = false, riderId = null } = {}) {
  const params = [id, storeId];
  let sql = `SELECT ${DELIVERY_FIELDS} ${DELIVERY_FROM} WHERE d.id = $1 AND d.store_id = $2`;
  if (riderId) {
    params.push(riderId);
    sql += ` AND d.rider_id = $${params.length}`;
  }
  if (forUpdate) sql += ' FOR UPDATE OF d';
  const { rows } = await runner(client).query(sql, params);
  return rows[0] || null;
}

async function findActiveByOrder(orderId, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${DELIVERY_FIELDS} ${DELIVERY_FROM}
      WHERE d.order_id = $1 AND d.store_id = $2 AND d.status = ANY($3::text[])
      ORDER BY d.created_at DESC
      LIMIT 1
      FOR UPDATE OF d`,
    [orderId, storeId, ACTIVE_STATUSES]
  );
  return rows[0] || null;
}

async function findLatestByOrder(orderId, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${DELIVERY_FIELDS} ${DELIVERY_FROM}
      WHERE d.order_id = $1 AND d.store_id = $2
      ORDER BY d.created_at DESC
      LIMIT 1`,
    [orderId, storeId]
  );
  return rows[0] || null;
}

async function list({ storeId, riderId, orderId, statuses, from, to, limit, offset }) {
  const where = ['d.store_id = $1'];
  const params = [storeId];
  if (riderId) {
    params.push(riderId);
    where.push(`d.rider_id = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`d.delivered_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`d.delivered_at <= $${params.length}`);
  }
  if (orderId) {
    params.push(orderId);
    where.push(`d.order_id = $${params.length}`);
  }
  if (Array.isArray(statuses) && statuses.length > 0) {
    params.push(statuses);
    where.push(`d.status = ANY($${params.length}::text[])`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM deliveries d WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${DELIVERY_FIELDS} ${DELIVERY_FROM}
      WHERE ${whereSql}
      ORDER BY d.created_at DESC, d.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO deliveries (store_id, order_id, rider_id, status, assigned_by)
     VALUES ($1,$2,$3,'assigned',$4)
     RETURNING id`,
    [data.store_id, data.order_id, data.rider_id, data.assigned_by ?? null]
  );
  return findById(rows[0].id, data.store_id, client);
}

const UPDATABLE = [
  'status',
  'accepted_at',
  'picked_up_at',
  'out_for_delivery_at',
  'delivered_at',
  'failed_at',
  'failure_reason',
  'delivery_note',
  'delivery_photo',
  'customer_rating',
  'customer_rating_note',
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
    `UPDATE deliveries SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING id`,
    params
  );
  if (!rows[0]) return null;
  return findById(rows[0].id, storeId, client);
}

async function addEvent(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO delivery_events (store_id, delivery_id, status, note, created_by_type, created_by_id)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [
      data.store_id,
      data.delivery_id,
      data.status,
      data.note ?? null,
      data.created_by_type ?? null,
      data.created_by_id ?? null,
    ]
  );
  return rows[0];
}

async function listEvents(storeId, deliveryId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM delivery_events
      WHERE store_id = $1 AND delivery_id = $2
      ORDER BY created_at ASC, id ASC`,
    [storeId, deliveryId]
  );
  return rows;
}

async function riderCounts(storeId, riderId, client) {
  const { rows } = await runner(client).query(
    `SELECT
       COUNT(*) FILTER (WHERE d.status = ANY($3::text[]))::int AS active_count,
       COUNT(*) FILTER (WHERE d.status = 'delivered' AND d.delivered_at::date = CURRENT_DATE)::int AS delivered_today_count
     FROM deliveries d
     WHERE d.store_id = $1 AND d.rider_id = $2`,
    [storeId, riderId, ACTIVE_STATUSES]
  );
  return rows[0];
}

async function countInProgress(storeId, riderId, client) {
  const { rows } = await runner(client).query(
    `SELECT COUNT(*)::int AS total FROM deliveries
      WHERE store_id = $1 AND rider_id = $2 AND status IN ('picked_up', 'out_for_delivery')`,
    [storeId, riderId]
  );
  return rows[0].total;
}

// Delivered orders and cash taken by one rider between two times. Used for shift totals.
async function shiftStats(storeId, riderId, startedAt, endedAt = null, client) {
  const { rows } = await runner(client).query(
    `SELECT COUNT(*)::int AS orders_delivered,
            COALESCE(SUM(o.total_pence) FILTER (WHERE o.payment_method = 'cash'), 0)::int AS cash_collected_pence
       FROM deliveries d
       JOIN orders o ON o.id = d.order_id AND o.store_id = d.store_id
      WHERE d.store_id = $1 AND d.rider_id = $2 AND d.status = 'delivered'
        AND d.delivered_at >= $3
        AND d.delivered_at <= COALESCE($4::timestamptz, NOW())`,
    [storeId, riderId, startedAt, endedAt]
  );
  return rows[0];
}

module.exports = {
  ACTIVE_STATUSES,
  findById,
  findActiveByOrder,
  findLatestByOrder,
  list,
  create,
  update,
  addEvent,
  listEvents,
  riderCounts,
  countInProgress,
  shiftStats,
};
