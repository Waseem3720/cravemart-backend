const db = require('../config/db');

const COLS = `
  id, store_id, branch_id, full_name, phone, email,
  vehicle_type, vehicle_registration, note, status,
  reject_reason, rider_id, created_by, decided_by, decided_at,
  created_at, updated_at
`;

async function list({ storeId, branchId, status, limit = 50, offset = 0 }) {
  const where = [];
  const params = [];
  if (storeId) {
    params.push(storeId);
    where.push(`store_id = $${params.length}`);
  }
  if (branchId) {
    params.push(branchId);
    where.push(`branch_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRes = await db.query(`SELECT COUNT(*)::int AS total FROM rider_join_requests ${whereSql}`, params);
  const { rows } = await db.query(
    `SELECT ${COLS} FROM rider_join_requests ${whereSql} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return { rows, total: totalRes.rows[0].total };
}

async function findById(id, client) {
  const { rows } = await (client || db).query(`SELECT ${COLS} FROM rider_join_requests WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await (client || db).query(
    `INSERT INTO rider_join_requests
       (store_id, branch_id, full_name, phone, email, vehicle_type, vehicle_registration, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING ${COLS}`,
    [
      data.store_id,
      data.branch_id ?? null,
      data.full_name,
      data.phone,
      data.email ?? null,
      data.vehicle_type ?? null,
      data.vehicle_registration ?? null,
      data.note ?? null,
      data.created_by ?? null,
    ]
  );
  return rows[0];
}

async function markApproved(id, { riderId, decidedBy }, client) {
  const { rows } = await (client || db).query(
    `UPDATE rider_join_requests
     SET status = 'approved', rider_id = $2, decided_by = $3, decided_at = NOW()
     WHERE id = $1 AND status = 'pending'
     RETURNING ${COLS}`,
    [id, riderId, decidedBy ?? null]
  );
  return rows[0] || null;
}

async function markRejected(id, { reason, decidedBy }, client) {
  const { rows } = await (client || db).query(
    `UPDATE rider_join_requests
     SET status = 'rejected', reject_reason = $2, decided_by = $3, decided_at = NOW()
     WHERE id = $1 AND status = 'pending'
     RETURNING ${COLS}`,
    [id, reason, decidedBy ?? null]
  );
  return rows[0] || null;
}

module.exports = { list, findById, create, markApproved, markRejected };
