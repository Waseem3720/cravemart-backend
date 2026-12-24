const db = require('../config/db');

const RIDER_COLUMNS = `
  id, store_id, full_name, email, phone, vehicle_type, vehicle_registration,
  capacity, is_available, status, last_login_at, created_at, updated_at
`;

const UPDATABLE = ['full_name', 'phone', 'vehicle_type', 'vehicle_registration', 'capacity', 'is_available', 'status'];

function runner(client) {
  return client || db;
}

async function findById(id, client) {
  const { rows } = await runner(client).query(`SELECT ${RIDER_COLUMNS} FROM riders WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function findByIdWithPassword(id, client) {
  const { rows } = await runner(client).query(`SELECT ${RIDER_COLUMNS}, password_hash FROM riders WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function findByStoreAndEmail(storeId, email, client) {
  const { rows } = await runner(client).query(
    `SELECT ${RIDER_COLUMNS}, password_hash FROM riders
      WHERE store_id = $1 AND LOWER(email) = LOWER($2) LIMIT 1`,
    [storeId, String(email || '').trim()]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO riders
       (store_id, full_name, email, phone, password_hash, vehicle_type, vehicle_registration, capacity, is_available, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8, 0),COALESCE($9, TRUE),COALESCE($10, 'active'))
     RETURNING ${RIDER_COLUMNS}`,
    [
      data.store_id,
      data.full_name,
      String(data.email).trim().toLowerCase(),
      data.phone ?? null,
      data.password_hash,
      data.vehicle_type ?? null,
      data.vehicle_registration ?? null,
      data.capacity ?? null,
      data.is_available ?? null,
      data.status ?? null,
    ]
  );
  return rows[0];
}

async function update(id, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, client);
  params.push(id);
  const { rows } = await runner(client).query(
    `UPDATE riders SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${RIDER_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function updatePassword(id, passwordHash, client) {
  const { rows } = await runner(client).query(
    `UPDATE riders SET password_hash = $2 WHERE id = $1 RETURNING ${RIDER_COLUMNS}`,
    [id, passwordHash]
  );
  return rows[0] || null;
}

async function updateLastLogin(id, client) {
  await runner(client).query('UPDATE riders SET last_login_at = NOW() WHERE id = $1', [id]);
}

async function list({ storeId, search, status, isAvailable, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) {
    params.push(storeId);
    where.push(`store_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (isAvailable !== undefined && isAvailable !== null) {
    params.push(isAvailable);
    where.push(`is_available = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(full_name ILIKE $${params.length} OR email ILIKE $${params.length} OR phone ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM riders ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${RIDER_COLUMNS} FROM riders ${whereSql} ORDER BY created_at DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

module.exports = {
  RIDER_COLUMNS,
  findById,
  findByIdWithPassword,
  findByStoreAndEmail,
  create,
  update,
  updatePassword,
  updateLastLogin,
  list,
};
