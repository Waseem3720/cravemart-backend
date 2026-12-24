const db = require('../config/db');

const PRODUCT_SELECT = `
  p.id, p.store_id, p.category_id, p.brand_id, p.name, p.slug, p.sku, p.barcode,
  p.description, p.short_description, p.unit, p.price_pence, p.compare_at_price_pence,
  p.cost_price_pence, p.tax_rate, p.is_active, p.is_featured, p.age_restricted,
  p.image_url, p.attributes, p.created_at, p.updated_at,
  c.name AS category_name, b.name AS brand_name,
  rv.rating_average, COALESCE(rv.rating_count, 0) AS rating_count
`;

const PRODUCT_FROM = `
  FROM products p
  LEFT JOIN categories c ON c.id = p.category_id AND c.store_id = p.store_id
  LEFT JOIN brands b ON b.id = p.brand_id AND b.store_id = p.store_id
  LEFT JOIN LATERAL (
    SELECT ROUND(AVG(r.rating)::numeric, 2) AS rating_average, COUNT(*)::int AS rating_count
      FROM product_reviews r
     WHERE r.product_id = p.id AND r.store_id = p.store_id AND r.is_visible = TRUE
  ) rv ON TRUE
`;

const SORT_SQL = {
  name: 'p.name ASC',
  newest: 'p.created_at DESC',
  price_asc: 'p.price_pence ASC, p.name ASC',
  price_desc: 'p.price_pence DESC, p.name ASC',
};

const UPDATABLE = [
  'category_id',
  'brand_id',
  'name',
  'slug',
  'sku',
  'barcode',
  'description',
  'short_description',
  'unit',
  'price_pence',
  'compare_at_price_pence',
  'cost_price_pence',
  'tax_rate',
  'is_active',
  'is_featured',
  'age_restricted',
  'image_url',
  'attributes',
];

function runner(client) {
  return client || db;
}

function toView(row) {
  if (!row) return null;
  return {
    ...row,
    tax_rate: Number(row.tax_rate || 0),
    rating_average: row.rating_average === null || row.rating_average === undefined ? null : Number(row.rating_average),
    rating_count: Number(row.rating_count || 0),
  };
}

async function findById(id, storeId, { client, activeOnly = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT ${PRODUCT_SELECT} ${PRODUCT_FROM}
      WHERE p.id = $1 AND p.store_id = $2 ${activeOnly ? 'AND p.is_active = TRUE' : ''}`,
    [id, storeId]
  );
  return toView(rows[0] || null);
}

function buildFilters({ storeId, search, categoryIds, brandId, isActive, isFeatured }) {
  const where = ['p.store_id = $1'];
  const params = [storeId];
  if (search) {
    params.push(`%${search}%`);
    where.push(
      `(p.name ILIKE $${params.length} OR p.sku ILIKE $${params.length} OR p.barcode ILIKE $${params.length})`
    );
  }
  if (categoryIds && categoryIds.length > 0) {
    params.push(categoryIds);
    where.push(`p.category_id = ANY($${params.length}::uuid[])`);
  }
  if (brandId) {
    params.push(brandId);
    where.push(`p.brand_id = $${params.length}`);
  }
  if (isActive !== undefined && isActive !== null) {
    params.push(isActive);
    where.push(`p.is_active = $${params.length}`);
  }
  if (isFeatured !== undefined && isFeatured !== null) {
    params.push(isFeatured);
    where.push(`p.is_featured = $${params.length}`);
  }
  return { whereSql: where.join(' AND '), params };
}

async function list(filters) {
  const { limit, offset, sort } = filters;
  const { whereSql, params } = buildFilters(filters);
  const orderSql = SORT_SQL[sort] || SORT_SQL.name;

  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM products p WHERE ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${PRODUCT_SELECT} ${PRODUCT_FROM}
      WHERE ${whereSql}
      ORDER BY ${orderSql}
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows: rows.map(toView), total: totalResult.rows[0].total };
}

async function slugExists(storeId, slug, excludeId = null, client) {
  const { rows } = await runner(client).query(
    'SELECT 1 FROM products WHERE store_id = $1 AND slug = $2 AND ($3::uuid IS NULL OR id <> $3) LIMIT 1',
    [storeId, slug, excludeId]
  );
  return rows.length > 0;
}

async function skuExists(storeId, sku, excludeId = null, client) {
  if (!sku) return false;
  const { rows } = await runner(client).query(
    'SELECT 1 FROM products WHERE store_id = $1 AND sku = $2 AND ($3::uuid IS NULL OR id <> $3) LIMIT 1',
    [storeId, sku, excludeId]
  );
  return rows.length > 0;
}

async function barcodeExists(storeId, barcode, excludeId = null, client) {
  if (!barcode) return false;
  const { rows } = await runner(client).query(
    'SELECT 1 FROM products WHERE store_id = $1 AND barcode = $2 AND ($3::uuid IS NULL OR id <> $3) LIMIT 1',
    [storeId, barcode, excludeId]
  );
  return rows.length > 0;
}

function cleanForDb(patch) {
  const clean = { ...patch };
  if (clean.attributes !== undefined) clean.attributes = JSON.stringify(clean.attributes);
  return clean;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO products
       (store_id, category_id, brand_id, name, slug, sku, barcode, description, short_description,
        unit, price_pence, compare_at_price_pence, cost_price_pence, tax_rate, is_active,
        is_featured, age_restricted, image_url, attributes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10,'each'),$11,$12,$13,COALESCE($14,0),
             COALESCE($15,TRUE),COALESCE($16,FALSE),COALESCE($17,FALSE),$18,COALESCE($19,'{}'::jsonb))
     RETURNING id`,
    [
      data.store_id,
      data.category_id ?? null,
      data.brand_id ?? null,
      data.name,
      data.slug,
      data.sku ?? null,
      data.barcode ?? null,
      data.description ?? null,
      data.short_description ?? null,
      data.unit ?? null,
      data.price_pence,
      data.compare_at_price_pence ?? null,
      data.cost_price_pence ?? null,
      data.tax_rate ?? null,
      data.is_active ?? null,
      data.is_featured ?? null,
      data.age_restricted ?? null,
      data.image_url ?? null,
      data.attributes ? JSON.stringify(data.attributes) : null,
    ]
  );
  return findById(rows[0].id, data.store_id, { client });
}

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(key === 'attributes' ? JSON.stringify(patch[key]) : patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, { client });
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE products SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING id`,
    params
  );
  if (!rows[0]) return null;
  return findById(rows[0].id, storeId, { client });
}

// Soft delete: products stay in the database for past orders and stock history.
async function deactivate(id, storeId, client) {
  const { rows } = await runner(client).query(
    `UPDATE products SET is_active = FALSE
      WHERE id = $1 AND store_id = $2
      RETURNING id`,
    [id, storeId]
  );
  if (!rows[0]) return null;
  return findById(rows[0].id, storeId, { client });
}

module.exports = {
  PRODUCT_SELECT,
  PRODUCT_FROM,
  findById,
  list,
  slugExists,
  skuExists,
  barcodeExists,
  create,
  update,
  deactivate,
};
