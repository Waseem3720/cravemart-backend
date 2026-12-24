const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function findActiveByCustomer(storeId, customerId, client) {
  const { rows } = await runner(client).query(
    "SELECT * FROM carts WHERE store_id = $1 AND customer_id = $2 AND status = 'active' LIMIT 1",
    [storeId, customerId]
  );
  return rows[0] || null;
}

// Finds the active cart, or makes one. A conflict does nothing, so the caller can read the active cart again.
async function getOrCreateActive(storeId, customerId, orderType, client) {
  const existing = await findActiveByCustomer(storeId, customerId, client);
  if (existing) return existing;
  const inserted = await runner(client).query(
    `INSERT INTO carts (store_id, customer_id, order_type)
     VALUES ($1,$2,COALESCE($3::text,'delivery'))
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [storeId, customerId, orderType || null]
  );
  if (inserted.rows[0]) return inserted.rows[0];
  const raced = await findActiveByCustomer(storeId, customerId, client);
  if (raced) return raced;
  throw new Error('Could not create the cart.');
}

const CART_UPDATABLE = ['order_type', 'coupon_code', 'status'];

async function updateCart(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of CART_UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) {
    const { rows } = await runner(client).query(
      'SELECT * FROM carts WHERE id = $1 AND store_id = $2',
      [id, storeId]
    );
    return rows[0] || null;
  }
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE carts SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function listItems(cartId, storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM cart_items WHERE cart_id = $1 AND store_id = $2 ORDER BY created_at ASC, id ASC',
    [cartId, storeId]
  );
  return rows;
}

async function findItem(cartId, storeId, productId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM cart_items WHERE cart_id = $1 AND store_id = $2 AND product_id = $3',
    [cartId, storeId, productId]
  );
  return rows[0] || null;
}

async function addItem(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO cart_items (store_id, cart_id, product_id, quantity, notes)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (cart_id, product_id) DO UPDATE
       SET quantity = cart_items.quantity + EXCLUDED.quantity,
           notes = COALESCE(EXCLUDED.notes, cart_items.notes)
     RETURNING *`,
    [data.storeId, data.cartId, data.productId, data.quantity, data.notes ?? null]
  );
  return rows[0];
}

async function updateItem(cartId, storeId, productId, patch, client) {
  const sets = [];
  const params = [];
  if (patch.quantity !== undefined) {
    params.push(patch.quantity);
    sets.push(`quantity = $${params.length}`);
  }
  if (patch.notes !== undefined) {
    params.push(patch.notes);
    sets.push(`notes = $${params.length}`);
  }
  if (sets.length === 0) return findItem(cartId, storeId, productId, client);
  params.push(cartId, storeId, productId);
  const { rows } = await runner(client).query(
    `UPDATE cart_items SET ${sets.join(', ')}
      WHERE cart_id = $${params.length - 2} AND store_id = $${params.length - 1} AND product_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function removeItem(cartId, storeId, productId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM cart_items WHERE cart_id = $1 AND store_id = $2 AND product_id = $3',
    [cartId, storeId, productId]
  );
  return rowCount > 0;
}

module.exports = {
  findActiveByCustomer,
  getOrCreateActive,
  updateCart,
  listItems,
  findItem,
  addItem,
  updateItem,
  removeItem,
};
