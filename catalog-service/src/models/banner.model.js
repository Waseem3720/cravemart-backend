const db = require('../config/db');

const BANNER_COLUMNS = `
  id, store_id, title, subtitle, image_url, link_url, sort_order,
  is_active, starts_at, ends_at, created_at, updated_at
`;

function runner(client) {
  return client || db;
}

async function findById(id, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${BANNER_COLUMNS} FROM banners WHERE id = $1 AND store_id = $2`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function list({ storeId, isActive, limit, offset }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (isActive !== undefined && isActive !== null) {
    params.push(isActive);
    where.push(`is_active = $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM banners WHERE ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${BANNER_COLUMNS} FROM banners
      WHERE ${whereSql}
      ORDER BY sort_order ASC, created_at DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

// Banners that are switched on and inside their date window.
async function listActive(storeId) {
  const { rows } = await db.query(
    `SELECT ${BANNER_COLUMNS} FROM banners
      WHERE store_id = $1
        AND is_active = TRUE
        AND (starts_at IS NULL OR starts_at <= NOW())
        AND (ends_at IS NULL OR ends_at >= NOW())
      ORDER BY sort_order ASC, created_at DESC`,
    [storeId]
  );
  return rows;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO banners
       (store_id, title, subtitle, image_url, link_url, sort_order, is_active, starts_at, ends_at)
     VALUES ($1,$2,$3,$4,$5,COALESCE($6, 0),COALESCE($7, TRUE),$8,$9)
     RETURNING ${BANNER_COLUMNS}`,
    [
      data.store_id,
      data.title,
      data.subtitle ?? null,
      data.image_url ?? null,
      data.link_url ?? null,
      data.sort_order ?? null,
      data.is_active ?? null,
      data.starts_at ?? null,
      data.ends_at ?? null,
    ]
  );
  return rows[0];
}

async function update(id, storeId, patch, client) {
  const fields = ['title', 'subtitle', 'image_url', 'link_url', 'sort_order', 'is_active', 'starts_at', 'ends_at'];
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
    `UPDATE banners SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING ${BANNER_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function remove(id, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM banners WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rowCount > 0;
}

module.exports = { findById, list, listActive, create, update, remove };
