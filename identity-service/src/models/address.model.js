const db = require('../config/db');

const ADDRESS_COLUMNS = `
  id, store_id, customer_id, label, address_line1, address_line2, city, postcode,
  latitude, longitude, is_default, created_at, updated_at
`;

function runner(client) {
  return client || db;
}

async function findById(id, client) {
  const { rows } = await runner(client).query(`SELECT ${ADDRESS_COLUMNS} FROM customer_addresses WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function findForCustomer(id, storeId, customerId) {
  const { rows } = await db.query(
    `SELECT ${ADDRESS_COLUMNS} FROM customer_addresses WHERE id = $1 AND store_id = $2 AND customer_id = $3`,
    [id, storeId, customerId]
  );
  return rows[0] || null;
}

async function listByCustomer(storeId, customerId) {
  const { rows } = await db.query(
    `SELECT ${ADDRESS_COLUMNS} FROM customer_addresses
      WHERE store_id = $1 AND customer_id = $2
      ORDER BY is_default DESC, created_at ASC`,
    [storeId, customerId]
  );
  return rows;
}

async function countForCustomer(storeId, customerId, client) {
  const { rows } = await runner(client).query(
    'SELECT COUNT(*)::int AS total FROM customer_addresses WHERE store_id = $1 AND customer_id = $2',
    [storeId, customerId]
  );
  return rows[0].total;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO customer_addresses
       (store_id, customer_id, label, address_line1, address_line2, city, postcode, latitude, longitude, is_default)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10, FALSE))
     RETURNING ${ADDRESS_COLUMNS}`,
    [
      data.store_id,
      data.customer_id,
      data.label ?? 'home',
      data.address_line1,
      data.address_line2 ?? null,
      data.city ?? null,
      data.postcode,
      data.latitude ?? null,
      data.longitude ?? null,
      data.is_default ?? false,
    ]
  );
  return rows[0];
}

async function update(id, storeId, customerId, patch, client) {
  const fields = ['label', 'address_line1', 'address_line2', 'city', 'postcode', 'latitude', 'longitude'];
  const sets = [];
  const params = [];
  for (const key of fields) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findForCustomer(id, storeId, customerId);
  params.push(id, storeId, customerId);
  const { rows } = await runner(client).query(
    `UPDATE customer_addresses SET ${sets.join(', ')}
      WHERE id = $${params.length - 2} AND store_id = $${params.length - 1} AND customer_id = $${params.length}
      RETURNING ${ADDRESS_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function remove(id, storeId, customerId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM customer_addresses WHERE id = $1 AND store_id = $2 AND customer_id = $3',
    [id, storeId, customerId]
  );
  return rowCount > 0;
}

async function clearDefault(storeId, customerId, exceptId = null, client) {
  await runner(client).query(
    `UPDATE customer_addresses SET is_default = FALSE
      WHERE store_id = $1 AND customer_id = $2 AND is_default = TRUE AND ($3::uuid IS NULL OR id <> $3)`,
    [storeId, customerId, exceptId]
  );
}

async function markDefault(id, storeId, customerId, client) {
  const { rows } = await runner(client).query(
    `UPDATE customer_addresses SET is_default = TRUE
      WHERE id = $1 AND store_id = $2 AND customer_id = $3
      RETURNING ${ADDRESS_COLUMNS}`,
    [id, storeId, customerId]
  );
  return rows[0] || null;
}

async function setDefaultFlag(id, storeId, customerId, value, client) {
  const { rows } = await runner(client).query(
    `UPDATE customer_addresses SET is_default = $4
      WHERE id = $1 AND store_id = $2 AND customer_id = $3
      RETURNING ${ADDRESS_COLUMNS}`,
    [id, storeId, customerId, value === true]
  );
  return rows[0] || null;
}

async function removeAllForCustomer(storeId, customerId, client) {
  await runner(client).query('DELETE FROM customer_addresses WHERE store_id = $1 AND customer_id = $2', [storeId, customerId]);
}

module.exports = {
  findById,
  findForCustomer,
  listByCustomer,
  countForCustomer,
  create,
  update,
  remove,
  clearDefault,
  markDefault,
  setDefaultFlag,
  removeAllForCustomer,
};
