const db = require('../config/db');

const RESERVATION_FIELDS =
  'id, store_id, product_id, order_id, quantity, status, created_at, updated_at';

function runner(client) {
  return client || db;
}

async function findById(id, storeId) {
  const { rows } = await db.query(
    `SELECT ${RESERVATION_FIELDS} FROM stock_reservations WHERE id = $1 AND store_id = $2`,
    [id, storeId]
  );
  return rows[0] || null;
}

// Locks the open reservations of one order for a stock change inside a transaction.
async function lockReservedByOrder(storeId, orderId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${RESERVATION_FIELDS}
       FROM stock_reservations
      WHERE store_id = $1 AND order_id = $2 AND status = 'reserved'
      ORDER BY product_id
      FOR UPDATE`,
    [storeId, orderId]
  );
  return rows;
}

async function listByOrder(storeId, orderId, status, client) {
  const params = [storeId, orderId];
  let sql = `SELECT ${RESERVATION_FIELDS} FROM stock_reservations WHERE store_id = $1 AND order_id = $2`;
  if (status) {
    params.push(status);
    sql += ` AND status = $${params.length}`;
  }
  sql += ' ORDER BY created_at ASC';
  const { rows } = await runner(client).query(sql, params);
  return rows;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO stock_reservations (store_id, product_id, order_id, quantity)
     VALUES ($1,$2,$3,$4)
     RETURNING ${RESERVATION_FIELDS}`,
    [data.storeId, data.productId, data.orderId, data.quantity]
  );
  return rows[0];
}

async function updateQuantity(id, quantity, client) {
  const { rows } = await runner(client).query(
    `UPDATE stock_reservations SET quantity = $2
      WHERE id = $1 AND status = 'reserved'
      RETURNING ${RESERVATION_FIELDS}`,
    [id, quantity]
  );
  return rows[0] || null;
}

async function setStatus(id, status, client) {
  const { rows } = await runner(client).query(
    `UPDATE stock_reservations SET status = $2
      WHERE id = $1
      RETURNING ${RESERVATION_FIELDS}`,
    [id, status]
  );
  return rows[0] || null;
}

async function list({ storeId, orderId, productId, status, limit, offset }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (orderId) {
    params.push(orderId);
    where.push(`order_id = $${params.length}`);
  }
  if (productId) {
    params.push(productId);
    where.push(`product_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM stock_reservations WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${RESERVATION_FIELDS}
       FROM stock_reservations
      WHERE ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

module.exports = {
  findById,
  lockReservedByOrder,
  listByOrder,
  create,
  updateQuantity,
  setStatus,
  list,
};
