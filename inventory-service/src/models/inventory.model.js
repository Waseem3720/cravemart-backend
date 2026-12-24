const db = require('../config/db');

function runner(client) {
  return client || db;
}

function toView(row) {
  if (!row) return null;
  const onHand = Number(row.quantity_on_hand || 0);
  const reserved = Number(row.quantity_reserved || 0);
  const reorder = Number(row.reorder_level || 0);
  const available = onHand - reserved;
  return {
    store_id: row.store_id,
    product_id: row.product_id,
    quantity_on_hand: onHand,
    quantity_reserved: reserved,
    quantity_available: available < 0 ? 0 : available,
    reorder_level: reorder,
    reorder_quantity: Number(row.reorder_quantity || 0),
    track_stock: Boolean(row.track_stock),
    is_low_stock: Boolean(row.track_stock) && onHand <= reorder,
    is_out_of_stock: Boolean(row.track_stock) && available <= 0,
    updated_at: row.updated_at,
  };
}

async function findLevel(productId, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM inventory_levels WHERE product_id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [productId, storeId]
  );
  return toView(rows[0] || null);
}

// Creates an empty level row if the product has none. Used when stock arrives for a new product.
async function ensureLevel(storeId, productId, client) {
  await runner(client).query(
    `INSERT INTO inventory_levels (store_id, product_id)
     VALUES ($1, $2)
     ON CONFLICT (store_id, product_id) DO NOTHING`,
    [storeId, productId]
  );
}

async function createLevel(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO inventory_levels
       (store_id, product_id, quantity_on_hand, quantity_reserved, reorder_level, reorder_quantity, track_stock)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [
      data.store_id,
      data.product_id,
      data.quantity_on_hand,
      0,
      data.reorder_level,
      data.reorder_quantity,
      data.track_stock,
    ]
  );
  return toView(rows[0]);
}

async function updateSettings(productId, storeId, patch, client) {
  const fields = ['reorder_level', 'reorder_quantity', 'track_stock'];
  const sets = [];
  const params = [];
  for (const key of fields) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findLevel(productId, storeId, client);
  params.push(productId, storeId);
  const { rows } = await runner(client).query(
    `UPDATE inventory_levels SET ${sets.join(', ')}
      WHERE product_id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return toView(rows[0] || null);
}

// Sets stock quantities. Callers already hold the row lock and checked the limits.
async function setLevelQty(productId, storeId, patch, client) {
  const sets = [];
  const params = [];
  if (patch.quantity_on_hand !== undefined) {
    params.push(patch.quantity_on_hand);
    sets.push(`quantity_on_hand = $${params.length}`);
  }
  if (patch.quantity_reserved !== undefined) {
    params.push(patch.quantity_reserved);
    sets.push(`quantity_reserved = $${params.length}`);
  }
  if (sets.length === 0) return findLevel(productId, storeId, client);
  params.push(productId, storeId);
  const { rows } = await runner(client).query(
    `UPDATE inventory_levels SET ${sets.join(', ')}
      WHERE product_id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return toView(rows[0] || null);
}

function levelFilters({ storeId, lowStock, trackStock }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (trackStock !== undefined) {
    params.push(trackStock);
    where.push(`track_stock = $${params.length}`);
  }
  if (lowStock !== undefined) {
    if (lowStock) {
      where.push('track_stock = TRUE AND quantity_on_hand <= reorder_level');
    } else {
      where.push('(track_stock = FALSE OR quantity_on_hand > reorder_level)');
    }
  }
  return { whereSql: where.join(' AND '), params };
}

async function listLevels({ storeId, lowStock, trackStock, limit, offset }) {
  const { whereSql, params } = levelFilters({ storeId, lowStock, trackStock });
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM inventory_levels WHERE ${whereSql}`,
    params
  );
  const orderSql = lowStock ? 'quantity_on_hand ASC, reorder_level ASC' : 'updated_at DESC, product_id ASC';
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM inventory_levels
      WHERE ${whereSql}
      ORDER BY ${orderSql}
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows: rows.map(toView), total: totalResult.rows[0].total };
}

async function summary(storeId) {
  const { rows } = await db.query(
    `SELECT
       COUNT(*)::int AS total_products,
       COUNT(*) FILTER (WHERE track_stock)::int AS tracked_products,
       COUNT(*) FILTER (WHERE track_stock AND quantity_on_hand <= reorder_level)::int AS low_stock_count,
       COUNT(*) FILTER (WHERE track_stock AND quantity_on_hand - quantity_reserved <= 0)::int AS out_of_stock_count,
       COALESCE(SUM(quantity_on_hand), 0)::int AS total_on_hand,
       COALESCE(SUM(quantity_reserved), 0)::int AS total_reserved,
       COALESCE(SUM(GREATEST(quantity_on_hand - quantity_reserved, 0)), 0)::int AS total_available
     FROM inventory_levels
     WHERE store_id = $1`,
    [storeId]
  );
  return rows[0];
}

async function findLevelsByProducts(storeId, productIds) {
  const { rows } = await db.query(
    'SELECT * FROM inventory_levels WHERE store_id = $1 AND product_id = ANY($2::uuid[])',
    [storeId, productIds]
  );
  return rows.map(toView);
}

module.exports = {
  findLevel,
  ensureLevel,
  createLevel,
  updateSettings,
  setLevelQty,
  listLevels,
  summary,
  findLevelsByProducts,
  toView,
};
