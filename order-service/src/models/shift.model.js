const db = require('../config/db');

function runner(client) {
  return client || db;
}

function toView(row) {
  if (!row) return null;
  return {
    ...row,
    opening_float_pence: Number(row.opening_float_pence || 0),
    orders_delivered: Number(row.orders_delivered || 0),
    cash_collected_pence: Number(row.cash_collected_pence || 0),
    expected_closing_pence: Number(row.expected_closing_pence || 0),
    actual_closing_pence: Number(row.actual_closing_pence || 0),
    variance_pence: Number(row.variance_pence || 0),
  };
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM rider_shifts WHERE id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, storeId]
  );
  return toView(rows[0] || null);
}

async function findOpenByRider(storeId, riderId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM rider_shifts
      WHERE store_id = $1 AND rider_id = $2 AND status = 'open'${forUpdate ? ' FOR UPDATE' : ''}`,
    [storeId, riderId]
  );
  return toView(rows[0] || null);
}

async function list({ storeId, riderId, status, date, limit, offset }) {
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
  if (date) {
    params.push(date);
    where.push(`started_at::date = $${params.length}::date`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM rider_shifts WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM rider_shifts
      WHERE ${whereSql}
      ORDER BY started_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows: rows.map(toView), total: totalResult.rows[0].total };
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO rider_shifts (store_id, rider_id, opening_float_pence, float_owner)
     VALUES ($1,$2,$3,$4)
     RETURNING *`,
    [data.store_id, data.rider_id, data.opening_float_pence, data.float_owner]
  );
  return toView(rows[0]);
}

async function closeShift(id, data, client) {
  const { rows } = await runner(client).query(
    `UPDATE rider_shifts
        SET status = 'closed', ended_at = $2, orders_delivered = $3, cash_collected_pence = $4,
            expected_closing_pence = $5, actual_closing_pence = $6, variance_pence = $7,
            z_number = $8, closing_note = $9
      WHERE id = $1 AND status = 'open'
      RETURNING *`,
    [
      id,
      data.ended_at,
      data.orders_delivered,
      data.cash_collected_pence,
      data.expected_closing_pence,
      data.actual_closing_pence,
      data.variance_pence,
      data.z_number,
      data.closing_note ?? null,
    ]
  );
  return toView(rows[0] || null);
}

module.exports = { findById, findOpenByRider, list, create, closeShift };
