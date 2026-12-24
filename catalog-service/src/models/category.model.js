const db = require('../config/db');

const CATEGORY_COLUMNS = `
  id, store_id, parent_id, name, slug, description, image_url, color,
  sort_order, is_active, created_at, updated_at
`;

function runner(client) {
  return client || db;
}

async function findById(id, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${CATEGORY_COLUMNS} FROM categories WHERE id = $1 AND store_id = $2`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function slugExists(storeId, slug, excludeId = null, client) {
  const { rows } = await runner(client).query(
    `SELECT 1 FROM categories WHERE store_id = $1 AND slug = $2 AND ($3::uuid IS NULL OR id <> $3) LIMIT 1`,
    [storeId, slug, excludeId]
  );
  return rows.length > 0;
}

async function list({ storeId, search, parentId, isActive }) {
  const where = ['c.store_id = $1'];
  const params = [storeId];
  if (search) {
    params.push(`%${search}%`);
    where.push(`(c.name ILIKE $${params.length} OR c.description ILIKE $${params.length})`);
  }
  if (parentId) {
    params.push(parentId);
    where.push(`c.parent_id = $${params.length}`);
  }
  if (isActive !== undefined && isActive !== null) {
    params.push(isActive);
    where.push(`c.is_active = $${params.length}`);
  }
  const { rows } = await db.query(
    `SELECT ${CATEGORY_COLUMNS.split(',').map((col) => `c.${col.trim()}`).join(', ')},
            (SELECT COUNT(*)::int FROM products p WHERE p.category_id = c.id AND p.store_id = c.store_id) AS product_count
       FROM categories c
      WHERE ${where.join(' AND ')}
      ORDER BY c.sort_order ASC, c.name ASC`,
    params
  );
  return rows;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO categories
       (store_id, parent_id, name, slug, description, image_url, color, sort_order, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8, 0),COALESCE($9, TRUE))
     RETURNING ${CATEGORY_COLUMNS}`,
    [
      data.store_id,
      data.parent_id ?? null,
      data.name,
      data.slug,
      data.description ?? null,
      data.image_url ?? null,
      data.color ?? null,
      data.sort_order ?? null,
      data.is_active ?? null,
    ]
  );
  return rows[0];
}

async function update(id, storeId, patch, client) {
  const fields = ['parent_id', 'name', 'slug', 'description', 'image_url', 'color', 'sort_order', 'is_active'];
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
    `UPDATE categories SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING ${CATEGORY_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function remove(id, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM categories WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rowCount > 0;
}

// The category id plus all categories under it.
async function descendantIds(storeId, categoryId) {
  const { rows } = await db.query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM categories WHERE id = $1 AND store_id = $2
       UNION ALL
       SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id WHERE c.store_id = $2
     )
     SELECT id FROM tree`,
    [categoryId, storeId]
  );
  return rows.map((row) => row.id);
}

// True when candidateId is the category itself or sits under it.
async function isSelfOrDescendant(storeId, categoryId, candidateId) {
  const ids = await descendantIds(storeId, categoryId);
  return ids.includes(candidateId);
}

module.exports = {
  CATEGORY_COLUMNS,
  findById,
  slugExists,
  list,
  create,
  update,
  remove,
  descendantIds,
  isSelfOrDescendant,
};
