const db = require('../config/db');

const REVIEW_SELECT = `
  r.id, r.store_id, r.product_id, r.customer_id, r.order_id, r.rating, r.comment,
  r.is_visible, r.created_at, p.name AS product_name, p.slug AS product_slug
`;

function runner(client) {
  return client || db;
}

async function findById(id, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${REVIEW_SELECT}
       FROM product_reviews r
       JOIN products p ON p.id = r.product_id AND p.store_id = r.store_id
      WHERE r.id = $1 AND r.store_id = $2`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function findByCustomerProduct(storeId, productId, customerId, orderId = null, client) {
  const { rows } = await runner(client).query(
    `SELECT id FROM product_reviews
      WHERE store_id = $1 AND product_id = $2 AND customer_id = $3
        AND COALESCE(order_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($4::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
      LIMIT 1`,
    [storeId, productId, customerId, orderId]
  );
  return rows[0] || null;
}

async function list({ storeId, productId, customerId, rating, isVisible, limit, offset }) {
  const where = ['r.store_id = $1'];
  const params = [storeId];
  if (productId) {
    params.push(productId);
    where.push(`r.product_id = $${params.length}`);
  }
  if (customerId) {
    params.push(customerId);
    where.push(`r.customer_id = $${params.length}`);
  }
  if (rating) {
    params.push(rating);
    where.push(`r.rating = $${params.length}`);
  }
  if (isVisible !== undefined && isVisible !== null) {
    params.push(isVisible);
    where.push(`r.is_visible = $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM product_reviews r WHERE ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${REVIEW_SELECT}
       FROM product_reviews r
       JOIN products p ON p.id = r.product_id AND p.store_id = r.store_id
      WHERE ${whereSql}
      ORDER BY r.created_at DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function summary(storeId, productId) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS total_reviews,
            COALESCE(ROUND(AVG(rating)::numeric, 2), 0) AS average_rating
       FROM product_reviews
      WHERE store_id = $1 AND product_id = $2 AND is_visible = TRUE`,
    [storeId, productId]
  );
  const row = rows[0];
  return {
    total_reviews: row.total_reviews,
    average_rating: row.total_reviews > 0 ? Number(row.average_rating) : null,
  };
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO product_reviews (store_id, product_id, customer_id, order_id, rating, comment, is_visible)
     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, TRUE))
     RETURNING id`,
    [
      data.store_id,
      data.product_id,
      data.customer_id,
      data.order_id ?? null,
      data.rating,
      data.comment ?? null,
      data.is_visible ?? null,
    ]
  );
  return findById(rows[0].id, data.store_id, client);
}

async function update(id, storeId, patch, client) {
  const fields = ['rating', 'comment', 'is_visible'];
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
    `UPDATE product_reviews SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING id`,
    params
  );
  if (!rows[0]) return null;
  return findById(rows[0].id, storeId, client);
}

async function remove(id, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM product_reviews WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rowCount > 0;
}

module.exports = { findById, findByCustomerProduct, list, summary, create, update, remove };
