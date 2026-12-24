const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO rider_payouts
       (store_id, rider_id, period_start, period_end, deliveries_count, delivery_pay_pence,
        tips_pence, bonus_pence, deductions_pence, total_pence, status, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending',$11)
     RETURNING *`,
    [
      data.store_id,
      data.rider_id,
      data.period_start,
      data.period_end,
      data.deliveries_count,
      data.delivery_pay_pence,
      data.tips_pence,
      data.bonus_pence,
      data.deductions_pence,
      data.total_pence,
      data.note ?? null,
    ]
  );
  return rows[0];
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM rider_payouts WHERE id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, storeId]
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
    `SELECT COUNT(*)::int AS total FROM rider_payouts WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM rider_payouts
      WHERE ${whereSql}
      ORDER BY period_end DESC, created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findOverlapping(storeId, riderId, periodStart, periodEnd, client) {
  const { rows } = await runner(client).query(
    `SELECT id, period_start, period_end, status FROM rider_payouts
      WHERE store_id = $1 AND rider_id = $2 AND status <> 'cancelled'
        AND period_start <= $4::date AND period_end >= $3::date
      LIMIT 1`,
    [storeId, riderId, periodStart, periodEnd]
  );
  return rows[0] || null;
}

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of ['status', 'paid_at', 'paid_by', 'reference', 'note']) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE rider_payouts SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function summaryForRider(storeId, riderId, client) {
  const { rows: [row] } = await runner(client).query(
    `SELECT
       COALESCE(SUM(total_pence) FILTER (WHERE status IN ('pending', 'approved')), 0)::bigint AS outstanding_pence,
       COALESCE(SUM(total_pence) FILTER (WHERE status = 'paid'), 0)::bigint AS paid_pence,
       COUNT(*) FILTER (WHERE status IN ('pending', 'approved'))::int AS outstanding_count,
       COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_count
     FROM rider_payouts
     WHERE store_id = $1 AND rider_id = $2`,
    [storeId, riderId]
  );
  return {
    outstanding_pence: Number(row.outstanding_pence),
    paid_pence: Number(row.paid_pence),
    outstanding_count: row.outstanding_count,
    paid_count: row.paid_count,
  };
}

module.exports = { create, findById, list, findOverlapping, update, summaryForRider };
