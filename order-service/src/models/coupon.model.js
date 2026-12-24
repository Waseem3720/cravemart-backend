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
    discount_value: Number(row.discount_value || 0),
    min_order_pence: Number(row.min_order_pence || 0),
    max_discount_pence: nullOrNumber(row.max_discount_pence),
    usage_limit: nullOrNumber(row.usage_limit),
    per_customer_limit: nullOrNumber(row.per_customer_limit),
    used_count: Number(row.used_count || 0),
    is_active: Boolean(row.is_active),
  };
}

async function findById(id, storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM coupons WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return toView(rows[0] || null);
}

async function findByCode(storeId, code, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM coupons WHERE store_id = $1 AND UPPER(code) = UPPER($2)${forUpdate ? ' FOR UPDATE' : ''}`,
    [storeId, code]
  );
  return toView(rows[0] || null);
}

async function list({ storeId, search, isActive, limit, offset }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (search) {
    params.push(`%${search}%`);
    where.push(`(code ILIKE $${params.length} OR description ILIKE $${params.length})`);
  }
  if (isActive !== undefined && isActive !== null) {
    params.push(isActive);
    where.push(`is_active = $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM coupons WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM coupons
      WHERE ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows: rows.map(toView), total: totalResult.rows[0].total };
}

// Coupons a storefront can show now.
async function listPublic(storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM coupons
      WHERE store_id = $1 AND is_active = TRUE
        AND (starts_at IS NULL OR starts_at <= NOW())
        AND (ends_at IS NULL OR ends_at >= NOW())
        AND (usage_limit IS NULL OR used_count < usage_limit)
      ORDER BY created_at DESC`,
    [storeId]
  );
  return rows.map(toView);
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO coupons
       (store_id, code, description, discount_type, discount_value, min_order_pence,
        max_discount_pence, usage_limit, per_customer_limit, starts_at, ends_at, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING id`,
    [
      data.store_id,
      data.code,
      data.description ?? null,
      data.discount_type,
      data.discount_value,
      data.min_order_pence,
      data.max_discount_pence ?? null,
      data.usage_limit ?? null,
      data.per_customer_limit ?? null,
      data.starts_at ?? null,
      data.ends_at ?? null,
      data.is_active,
    ]
  );
  return findById(rows[0].id, data.store_id, client);
}

const UPDATABLE = [
  'code',
  'description',
  'discount_type',
  'discount_value',
  'min_order_pence',
  'max_discount_pence',
  'usage_limit',
  'per_customer_limit',
  'starts_at',
  'ends_at',
  'is_active',
];

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE coupons SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING id`,
    params
  );
  if (!rows[0]) return null;
  return findById(rows[0].id, storeId, client);
}

async function remove(id, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM coupons WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rowCount > 0;
}

async function incrementUsed(id, client) {
  const { rows } = await runner(client).query(
    'UPDATE coupons SET used_count = used_count + 1 WHERE id = $1 RETURNING used_count',
    [id]
  );
  return rows[0] || null;
}

async function decrementUsed(id, client) {
  await runner(client).query(
    'UPDATE coupons SET used_count = GREATEST(used_count - 1, 0) WHERE id = $1',
    [id]
  );
}

async function countRedemptions(couponId, customerId, client) {
  const { rows } = await runner(client).query(
    'SELECT COUNT(*)::int AS total FROM coupon_redemptions WHERE coupon_id = $1 AND customer_id = $2',
    [couponId, customerId]
  );
  return rows[0].total;
}

async function countAllRedemptions(couponId, client) {
  const { rows } = await runner(client).query(
    'SELECT COUNT(*)::int AS total FROM coupon_redemptions WHERE coupon_id = $1',
    [couponId]
  );
  return rows[0].total;
}

async function createRedemption(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO coupon_redemptions (store_id, coupon_id, order_id, customer_id, discount_pence)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING *`,
    [data.storeId, data.couponId, data.orderId, data.customerId, data.discountPence]
  );
  return rows[0];
}

async function findRedemptionByOrder(storeId, orderId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM coupon_redemptions WHERE store_id = $1 AND order_id = $2 LIMIT 1',
    [storeId, orderId]
  );
  return rows[0] || null;
}

async function deleteRedemption(id, client) {
  await runner(client).query('DELETE FROM coupon_redemptions WHERE id = $1', [id]);
}

module.exports = {
  findById,
  findByCode,
  list,
  listPublic,
  create,
  update,
  remove,
  incrementUsed,
  decrementUsed,
  countRedemptions,
  countAllRedemptions,
  createRedemption,
  findRedemptionByOrder,
  deleteRedemption,
};
