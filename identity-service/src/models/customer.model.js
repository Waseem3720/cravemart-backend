const db = require('../config/db');

const CUSTOMER_COLUMNS = `
  id, store_id, full_name, email, phone, avatar_url, status, marketing_opt_in,
  email_verified_at, last_login_at, created_at, updated_at
`;

const UPDATABLE = ['full_name', 'phone', 'email', 'avatar_url', 'marketing_opt_in', 'status'];

function runner(client) {
  return client || db;
}

async function findById(id, client) {
  const { rows } = await runner(client).query(`SELECT ${CUSTOMER_COLUMNS} FROM customers WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function findByIdWithPassword(id, client) {
  const { rows } = await runner(client).query(`SELECT ${CUSTOMER_COLUMNS}, password_hash FROM customers WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function findByStoreAndEmail(storeId, email, client) {
  const { rows } = await runner(client).query(
    `SELECT ${CUSTOMER_COLUMNS}, password_hash FROM customers
      WHERE store_id = $1 AND LOWER(email) = LOWER($2) LIMIT 1`,
    [storeId, String(email || '').trim()]
  );
  return rows[0] || null;
}

async function findByStoreAndPhone(storeId, phone, client) {
  const { rows } = await runner(client).query(
    `SELECT ${CUSTOMER_COLUMNS}, password_hash FROM customers
      WHERE store_id = $1 AND phone = $2 LIMIT 1`,
    [storeId, phone]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO customers (store_id, full_name, email, phone, password_hash, status, marketing_opt_in)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'active'), COALESCE($7, FALSE))
     RETURNING ${CUSTOMER_COLUMNS}`,
    [
      data.store_id,
      data.full_name,
      data.email ? String(data.email).trim().toLowerCase() : null,
      data.phone ?? null,
      data.password_hash ?? null,
      data.status ?? null,
      data.marketing_opt_in ?? false,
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
    `UPDATE customers SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${CUSTOMER_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function updatePassword(id, passwordHash, client) {
  const { rows } = await runner(client).query(
    `UPDATE customers SET password_hash = $2 WHERE id = $1 RETURNING ${CUSTOMER_COLUMNS}`,
    [id, passwordHash]
  );
  return rows[0] || null;
}

async function updateLastLogin(id, client) {
  await runner(client).query('UPDATE customers SET last_login_at = NOW() WHERE id = $1', [id]);
}

// Soft delete: block the account and remove personal details. Addresses are deleted by the caller.
async function anonymize(id, client) {
  const { rows } = await runner(client).query(
    `UPDATE customers
        SET status = 'blocked', full_name = 'Deleted customer', email = NULL, phone = NULL,
            avatar_url = NULL, password_hash = NULL, marketing_opt_in = FALSE
      WHERE id = $1
      RETURNING ${CUSTOMER_COLUMNS}`,
    [id]
  );
  return rows[0] || null;
}

async function list({ storeId, search, status, limit, offset }) {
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
  if (search) {
    params.push(`%${search}%`);
    where.push(`(full_name ILIKE $${params.length} OR email ILIKE $${params.length} OR phone ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM customers ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${CUSTOMER_COLUMNS} FROM customers ${whereSql} ORDER BY created_at DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

module.exports = {
  CUSTOMER_COLUMNS,
  findById,
  findByIdWithPassword,
  findByStoreAndEmail,
  findByStoreAndPhone,
  create,
  update,
  updatePassword,
  updateLastLogin,
  anonymize,
  list,
};
