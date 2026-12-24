const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO rider_cash_handovers
       (store_id, rider_id, shift_id, amount_pence, order_cash_pence, float_amount_pence,
        reference, status, submitted_at, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'submitted',$8,$9)
     RETURNING *`,
    [
      data.store_id,
      data.rider_id,
      data.shift_id ?? null,
      data.amount_pence,
      data.order_cash_pence ?? 0,
      data.float_amount_pence ?? 0,
      data.reference ?? null,
      data.submitted_at || new Date(),
      data.note ?? null,
    ]
  );
  return rows[0];
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM rider_cash_handovers WHERE id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function findSubmittedByRider(storeId, riderId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM rider_cash_handovers
      WHERE store_id = $1 AND rider_id = $2 AND status = 'submitted'
      LIMIT 1`,
    [storeId, riderId]
  );
  return rows[0] || null;
}

async function list({ storeId, riderId, status, limit, offset }) {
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
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM rider_cash_handovers WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM rider_cash_handovers
      WHERE ${whereSql}
      ORDER BY submitted_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of ['status', 'confirmed_at', 'confirmed_by', 'rejection_reason']) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE rider_cash_handovers SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function summaryForRider(storeId, riderId, client) {
  const { rows: [row] } = await runner(client).query(
    `SELECT
       COALESCE(SUM(amount_pence) FILTER (WHERE status = 'submitted'), 0)::bigint AS pending_pence,
       COALESCE(SUM(amount_pence) FILTER (WHERE status = 'confirmed'), 0)::bigint AS confirmed_pence,
       COUNT(*) FILTER (WHERE status = 'submitted')::int AS pending_count,
       COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed_count,
       COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected_count
     FROM rider_cash_handovers
     WHERE store_id = $1 AND rider_id = $2`,
    [storeId, riderId]
  );
  return {
    pending_pence: Number(row.pending_pence),
    confirmed_pence: Number(row.confirmed_pence),
    pending_count: row.pending_count,
    confirmed_count: row.confirmed_count,
    rejected_count: row.rejected_count,
  };
}

module.exports = {
  create,
  findById,
  findSubmittedByRider,
  list,
  update,
  summaryForRider,
};
