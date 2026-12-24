const db = require('../config/db');

function runner(client) {
  return client || db;
}

function toView(row) {
  if (!row) return null;
  const nullOrNumber = (value) =>
    value === null || value === undefined ? null : Number(value);
  return {
    ...row,
    postcode_prefixes: Array.isArray(row.postcode_prefixes) ? row.postcode_prefixes : [],
    delivery_fee_pence: Number(row.delivery_fee_pence || 0),
    free_delivery_threshold_pence: nullOrNumber(row.free_delivery_threshold_pence),
    minimum_order_pence: Number(row.minimum_order_pence || 0),
    estimated_minutes: nullOrNumber(row.estimated_minutes),
    is_active: Boolean(row.is_active),
  };
}

async function findById(id, storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM delivery_zones WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return toView(rows[0] || null);
}

async function findByName(storeId, name, excludeId = null, client) {
  const { rows } = await runner(client).query(
    `SELECT 1 FROM delivery_zones
      WHERE store_id = $1 AND LOWER(name) = LOWER($2)
        AND ($3::uuid IS NULL OR id <> $3)
      LIMIT 1`,
    [storeId, name, excludeId]
  );
  return rows.length > 0;
}

async function list({ storeId, isActive, limit, offset }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (isActive !== undefined && isActive !== null) {
    params.push(isActive);
    where.push(`is_active = $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM delivery_zones WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM delivery_zones
      WHERE ${whereSql}
      ORDER BY name ASC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows: rows.map(toView), total: totalResult.rows[0].total };
}

async function findActiveZones(storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM delivery_zones WHERE store_id = $1 AND is_active = TRUE ORDER BY name ASC',
    [storeId]
  );
  return rows.map(toView);
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO delivery_zones
       (store_id, name, postcode_prefixes, delivery_fee_pence, free_delivery_threshold_pence,
        minimum_order_pence, estimated_minutes, is_active)
     VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8)
     RETURNING *`,
    [
      data.store_id,
      data.name,
      JSON.stringify(data.postcode_prefixes || []),
      data.delivery_fee_pence,
      data.free_delivery_threshold_pence ?? null,
      data.minimum_order_pence,
      data.estimated_minutes ?? null,
      data.is_active,
    ]
  );
  return toView(rows[0]);
}

const UPDATABLE = [
  'name',
  'postcode_prefixes',
  'delivery_fee_pence',
  'free_delivery_threshold_pence',
  'minimum_order_pence',
  'estimated_minutes',
  'is_active',
];

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(key === 'postcode_prefixes' ? JSON.stringify(patch[key]) : patch[key]);
      sets.push(`${key} = $${params.length}${key === 'postcode_prefixes' ? '::jsonb' : ''}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE delivery_zones SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return toView(rows[0] || null);
}

async function remove(id, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM delivery_zones WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rowCount > 0;
}

module.exports = { findById, findByName, list, findActiveZones, create, update, remove };
