const db = require('../config/db');

const BRAND_COLUMNS = 'id, store_id, name, slug, logo_url, is_active, created_at, updated_at';

function runner(client) {
  return client || db;
}

async function findById(id, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${BRAND_COLUMNS} FROM brands WHERE id = $1 AND store_id = $2`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function slugExists(storeId, slug, excludeId = null, client) {
  const { rows } = await runner(client).query(
    `SELECT 1 FROM brands WHERE store_id = $1 AND slug = $2 AND ($3::uuid IS NULL OR id <> $3) LIMIT 1`,
    [storeId, slug, excludeId]
  );
  return rows.length > 0;
}

async function list({ storeId, search, isActive, limit, offset }) {
  const where = ['b.store_id = $1'];
  const params = [storeId];
  if (search) {
    params.push(`%${search}%`);
    where.push(`b.name ILIKE $${params.length}`);
  }
  if (isActive !== undefined && isActive !== null) {
    params.push(isActive);
    where.push(`b.is_active = $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM brands b WHERE ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${BRAND_COLUMNS.split(',').map((col) => `b.${col.trim()}`).join(', ')},
            (SELECT COUNT(*)::int FROM products p WHERE p.brand_id = b.id AND p.store_id = b.store_id) AS product_count
       FROM brands b
      WHERE ${whereSql}
      ORDER BY b.name ASC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO brands (store_id, name, slug, logo_url, is_active)
     VALUES ($1,$2,$3,$4,COALESCE($5, TRUE))
     RETURNING ${BRAND_COLUMNS}`,
    [data.store_id, data.name, data.slug, data.logo_url ?? null, data.is_active ?? null]
  );
  return rows[0];
}

async function update(id, storeId, patch, client) {
  const fields = ['name', 'slug', 'logo_url', 'is_active'];
  const sets = [];
  const params = [];
  for (const key of fields) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE brands SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING ${BRAND_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function remove(id, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM brands WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rowCount > 0;
}

module.exports = { BRAND_COLUMNS, findById, slugExists, list, create, update, remove };
