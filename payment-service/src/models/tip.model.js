const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO tips
       (store_id, order_id, delivery_id, rider_id, customer_id, amount_pence, method, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [
      data.store_id,
      data.order_id,
      data.delivery_id ?? null,
      data.rider_id ?? null,
      data.customer_id ?? null,
      data.amount_pence,
      data.method,
      data.status || 'confirmed',
    ]
  );
  return rows[0];
}

async function findById(id, storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM tips WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rows[0] || null;
}

async function findByOrder(storeId, orderId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM tips WHERE store_id = $1 AND order_id = $2',
    [storeId, orderId]
  );
  return rows[0] || null;
}

async function list({ storeId, riderId, status, from, to, limit, offset }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (riderId) {
    params.push(riderId);
    where.push(`rider_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`created_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`created_at <= $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM tips WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM tips
      WHERE ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function summary(storeId, { riderId = null, from = null, to = null } = {}, client) {
  const where = ["store_id = $1", "status = 'confirmed'"];
  const params = [storeId];
  if (riderId) {
    params.push(riderId);
    where.push(`rider_id = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`created_at::date >= $${params.length}::date`);
  }
  if (to) {
    params.push(to);
    where.push(`created_at::date <= $${params.length}::date`);
  }
  const { rows: [totals] } = await runner(client).query(
    `SELECT COUNT(*)::int AS count,
            COALESCE(SUM(amount_pence), 0)::bigint AS total_pence,
            COALESCE(SUM(amount_pence) FILTER (WHERE method = 'cash'), 0)::bigint AS cash_pence,
            COALESCE(SUM(amount_pence) FILTER (WHERE method = 'online'), 0)::bigint AS online_pence
       FROM tips
      WHERE ${where.join(' AND ')}`,
    params
  );
  const { rows: byRider } = await runner(client).query(
    `SELECT rider_id, COUNT(*)::int AS count,
            COALESCE(SUM(amount_pence), 0)::bigint AS total_pence
       FROM tips
      WHERE ${where.join(' AND ')} AND rider_id IS NOT NULL
      GROUP BY rider_id
      ORDER BY total_pence DESC`,
    params
  );
  return {
    count: totals.count,
    total_pence: Number(totals.total_pence),
    cash_pence: Number(totals.cash_pence),
    online_pence: Number(totals.online_pence),
    by_rider: byRider.map((row) => ({
      rider_id: row.rider_id,
      count: row.count,
      total_pence: Number(row.total_pence),
    })),
  };
}

async function sumForRiderInPeriod(storeId, riderId, from, to, client) {
  const { rows } = await runner(client).query(
    `SELECT COALESCE(SUM(amount_pence), 0)::bigint AS total
       FROM tips
      WHERE store_id = $1 AND rider_id = $2 AND status = 'confirmed'
        AND created_at::date BETWEEN $3::date AND $4::date`,
    [storeId, riderId, from, to]
  );
  return Number(rows[0].total);
}

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of ['status']) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE tips SET ${sets.join(', ')} WHERE id = $${params.length - 1} AND store_id = $${params.length} RETURNING *`,
    params
  );
  return rows[0] || null;
}

module.exports = { create, findById, findByOrder, list, summary, sumForRiderInPeriod, update };
