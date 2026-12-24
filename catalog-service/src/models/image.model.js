const db = require('../config/db');

const IMAGE_COLUMNS = 'id, store_id, product_id, url, alt_text, sort_order, is_primary, created_at';

function runner(client) {
  return client || db;
}

async function listByProduct(productId, storeId) {
  const { rows } = await db.query(
    `SELECT ${IMAGE_COLUMNS} FROM product_images
      WHERE product_id = $1 AND store_id = $2
      ORDER BY is_primary DESC, sort_order ASC, created_at ASC`,
    [productId, storeId]
  );
  return rows;
}

async function findById(id, productId, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${IMAGE_COLUMNS} FROM product_images WHERE id = $1 AND product_id = $2 AND store_id = $3`,
    [id, productId, storeId]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO product_images (store_id, product_id, url, alt_text, sort_order, is_primary)
     VALUES ($1,$2,$3,$4,COALESCE($5, 0),COALESCE($6, FALSE))
     RETURNING ${IMAGE_COLUMNS}`,
    [
      data.store_id,
      data.product_id,
      data.url,
      data.alt_text ?? null,
      data.sort_order ?? null,
      data.is_primary ?? null,
    ]
  );
  return rows[0];
}

async function update(id, productId, storeId, patch, client) {
  const fields = ['url', 'alt_text', 'sort_order', 'is_primary'];
  const sets = [];
  const params = [];
  for (const key of fields) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, productId, storeId, client);
  params.push(id, productId, storeId);
  const { rows } = await runner(client).query(
    `UPDATE product_images SET ${sets.join(', ')}
      WHERE id = $${params.length - 2} AND product_id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING ${IMAGE_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function remove(id, productId, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM product_images WHERE id = $1 AND product_id = $2 AND store_id = $3',
    [id, productId, storeId]
  );
  return rowCount > 0;
}

// Only one image can be primary for a product (unique index).
async function clearPrimary(productId, exceptId = null, client) {
  await runner(client).query(
    `UPDATE product_images SET is_primary = FALSE
      WHERE product_id = $1 AND is_primary = TRUE AND ($2::uuid IS NULL OR id <> $2)`,
    [productId, exceptId]
  );
}

module.exports = { IMAGE_COLUMNS, listByProduct, findById, create, update, remove, clearPrimary };
