const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function list({ storeId, search, status, limit, offset }) {
  const where = ['s.store_id = $1'];
  const params = [storeId];
  if (status) {
    params.push(status);
    where.push(`s.status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(
      `(s.name ILIKE $${params.length} OR s.contact_person ILIKE $${params.length} OR s.email ILIKE $${params.length} OR s.phone ILIKE $${params.length})`
    );
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM suppliers s WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT s.id, s.store_id, s.name, s.contact_person, s.email, s.phone, s.address_line1, s.city,
            s.postcode, s.payment_terms, s.lead_time_days, s.notes, s.status, s.created_at, s.updated_at,
            (SELECT COUNT(*) FROM supplier_products sp WHERE sp.supplier_id = s.id AND sp.store_id = s.store_id)::int AS product_count
       FROM suppliers s
      WHERE ${whereSql}
      ORDER BY s.name ASC, s.id ASC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM suppliers WHERE id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function findByName(name, storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT id FROM suppliers WHERE store_id = $1 AND LOWER(name) = LOWER($2)',
    [storeId, name]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO suppliers
       (store_id, name, contact_person, email, phone, address_line1, city, postcode, payment_terms, lead_time_days, notes, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      data.store_id,
      data.name,
      data.contact_person ?? null,
      data.email ?? null,
      data.phone ?? null,
      data.address_line1 ?? null,
      data.city ?? null,
      data.postcode ?? null,
      data.payment_terms ?? null,
      data.lead_time_days ?? null,
      data.notes ?? null,
      data.status || 'active',
    ]
  );
  return rows[0];
}

const UPDATABLE = [
  'name',
  'contact_person',
  'email',
  'phone',
  'address_line1',
  'city',
  'postcode',
  'payment_terms',
  'lead_time_days',
  'notes',
  'status',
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
    `UPDATE suppliers SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function remove(id, storeId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM suppliers WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rowCount > 0;
}

async function countPurchaseOrders(supplierId, storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT COUNT(*)::int AS total FROM purchase_orders WHERE supplier_id = $1 AND store_id = $2',
    [supplierId, storeId]
  );
  return rows[0].total;
}

// ---------- Supplier products ----------

async function listProducts(supplierId, storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM supplier_products
      WHERE supplier_id = $1 AND store_id = $2
      ORDER BY is_preferred DESC, product_id ASC`,
    [supplierId, storeId]
  );
  return rows;
}

async function findProduct(supplierId, storeId, productId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM supplier_products
      WHERE supplier_id = $1 AND store_id = $2 AND product_id = $3${forUpdate ? ' FOR UPDATE' : ''}`,
    [supplierId, storeId, productId]
  );
  return rows[0] || null;
}

async function findProductById(id, storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM supplier_products WHERE id = $1 AND store_id = $2',
    [id, storeId]
  );
  return rows[0] || null;
}

async function createProduct(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO supplier_products
       (store_id, supplier_id, product_id, supplier_sku, purchase_price_pence, pack_size, min_order_quantity, is_preferred)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [
      data.store_id,
      data.supplier_id,
      data.product_id,
      data.supplier_sku ?? null,
      data.purchase_price_pence,
      data.pack_size ?? 1,
      data.min_order_quantity ?? 1,
      data.is_preferred === true,
    ]
  );
  return rows[0];
}

const PRODUCT_UPDATABLE = [
  'supplier_sku',
  'purchase_price_pence',
  'pack_size',
  'min_order_quantity',
  'is_preferred',
];

async function updateProduct(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of PRODUCT_UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findProductById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE supplier_products SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function deleteProduct(supplierId, storeId, productId, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM supplier_products WHERE supplier_id = $1 AND store_id = $2 AND product_id = $3',
    [supplierId, storeId, productId]
  );
  return rowCount > 0;
}

// Only one preferred supplier per product.
async function clearPreferred(storeId, productId, exceptId, client) {
  await runner(client).query(
    `UPDATE supplier_products SET is_preferred = FALSE
      WHERE store_id = $1 AND product_id = $2 AND id <> $3 AND is_preferred = TRUE`,
    [storeId, productId, exceptId]
  );
}

async function preferredProduct(storeId, productId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM supplier_products
      WHERE store_id = $1 AND product_id = $2 AND is_preferred = TRUE
      ORDER BY updated_at DESC
      LIMIT 1`,
    [storeId, productId]
  );
  return rows[0] || null;
}

module.exports = {
  list,
  findById,
  findByName,
  create,
  update,
  remove,
  countPurchaseOrders,
  listProducts,
  findProduct,
  findProductById,
  createProduct,
  updateProduct,
  deleteProduct,
  clearPreferred,
  preferredProduct,
};
