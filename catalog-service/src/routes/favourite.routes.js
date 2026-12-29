const express = require('express');
const db = require('../config/db');
const { requireAuth, requireActor, requireStore } = require('../middleware/auth.middleware');
const asyncHandler = require('../utils/async-handler');
const { ok, created } = require('../utils/response');
const { isUuid } = require('../utils/normalize');
const HttpError = require('../utils/http-error');

const router = express.Router();
router.use(requireAuth, requireActor('customer'), requireStore);

// GET /api/favourites — list customer's saved products for their store.
router.get('/', asyncHandler(async (req, res) => {
  const { rows } = await db.query(
    `SELECT p.id, p.store_id, p.category_id, p.brand_id, p.name, p.slug, p.unit,
            p.price_pence, p.compare_at_price_pence, p.is_active, p.is_featured,
            p.image_url, c.name AS category_name, b.name AS brand_name,
            f.created_at AS favourited_at
       FROM customer_favourites f
       JOIN products p ON p.id = f.product_id AND p.store_id = f.store_id
       LEFT JOIN categories c ON c.id = p.category_id AND c.store_id = p.store_id
       LEFT JOIN brands b ON b.id = p.brand_id AND b.store_id = p.store_id
      WHERE f.store_id = $1 AND f.customer_id = $2
      ORDER BY f.created_at DESC`,
    [req.auth.storeId, req.auth.id]
  );
  return ok(res, { items: rows });
}));

// POST /api/favourites/:productId — save product to customer's favourites.
router.post('/:productId', asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!isUuid(productId)) throw HttpError.badRequest('productId must be a valid id.');

  const { rows: prodRows } = await db.query(
    'SELECT id FROM products WHERE id = $1 AND store_id = $2 LIMIT 1',
    [productId, req.auth.storeId]
  );
  if (!prodRows[0]) throw HttpError.notFound('Product not found in this store.');

  await db.query(
    `INSERT INTO customer_favourites (store_id, customer_id, product_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (store_id, customer_id, product_id) DO NOTHING`,
    [req.auth.storeId, req.auth.id, productId]
  );
  return created(res, { product_id: productId, favourited: true });
}));

// DELETE /api/favourites/:productId — remove product from customer's favourites.
router.delete('/:productId', asyncHandler(async (req, res) => {
  const { productId } = req.params;
  if (!isUuid(productId)) throw HttpError.badRequest('productId must be a valid id.');

  await db.query(
    'DELETE FROM customer_favourites WHERE store_id = $1 AND customer_id = $2 AND product_id = $3',
    [req.auth.storeId, req.auth.id, productId]
  );
  return ok(res, { product_id: productId, favourited: false });
}));

module.exports = router;
