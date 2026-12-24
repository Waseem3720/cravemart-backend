const db = require('../config/db');

const MOVEMENT_FIELDS =
  'id, store_id, product_id, movement_type, quantity_change, balance_after, reference_type, reference_id, reason, note, created_by, created_at';

function runner(client) {
  return client || db;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO stock_movements
       (store_id, product_id, movement_type, quantity_change, balance_after, reference_type, reference_id, reason, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING ${MOVEMENT_FIELDS}`,
    [
      data.store_id,
      data.product_id,
      data.movement_type,
      data.quantity_change,
      data.balance_after,
      data.reference_type ?? null,
      data.reference_id ?? null,
      data.reason ?? null,
      data.note ?? null,
      data.created_by ?? null,
    ]
  );
  return rows[0];
}

// True when a movement already exists for this reference. Used to stop a double receipt post.
async function existsForReference(storeId, referenceType, referenceId, client) {
  const { rows } = await runner(client).query(
    `SELECT 1 FROM stock_movements
      WHERE store_id = $1 AND reference_type = $2 AND reference_id = $3
      LIMIT 1`,
    [storeId, referenceType, referenceId]
  );
  return rows.length > 0;
}

async function findById(id, storeId) {
  const { rows } = await db.query(
    `SELECT ${MOVEMENT_FIELDS} FROM stock_movements WHERE id = $1 AND store_id = $2`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function list({
  storeId,
  productId,
  movementType,
  referenceType,
  referenceId,
  from,
  to,
  limit,
  offset,
}) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (productId) {
    params.push(productId);
    where.push(`product_id = $${params.length}`);
  }
  if (movementType) {
    params.push(movementType);
    where.push(`movement_type = $${params.length}`);
  }
  if (referenceType) {
    params.push(referenceType);
    where.push(`reference_type = $${params.length}`);
  }
  if (referenceId) {
    params.push(referenceId);
    where.push(`reference_id = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`created_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`created_at <= $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM stock_movements WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${MOVEMENT_FIELDS}
       FROM stock_movements
      WHERE ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

module.exports = { create, existsForReference, findById, list };
