const express = require('express');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const asyncHandler = require('../utils/async-handler');
const { ok } = require('../utils/response');
const HttpError = require('../utils/http-error');

const router = express.Router();

function resolveStore(req) {
  if (req.auth.isService || req.auth.role === 'platform_admin') {
    return req.query.store_id || req.body?.store_id || req.auth.storeId || null;
  }
  return req.auth.storeId || null;
}

// GET /api/products/branch-overrides?branch_id=
router.get('/branch-overrides', requireAuth, asyncHandler(async (req, res) => {
  const storeId = resolveStore(req);
  const branchId = req.query.branch_id;
  if (!storeId || !branchId) throw HttpError.badRequest('store_id and branch_id are required.');
  const { rows } = await db.query(
    `SELECT o.store_id, o.branch_id, o.product_id, o.price_pence, o.is_active, o.updated_at,
            p.name AS product_name, p.price_pence AS base_price_pence, p.is_active AS base_is_active
     FROM branch_product_overrides o
     JOIN products p ON p.id = o.product_id
     WHERE o.store_id = $1 AND o.branch_id = $2
     ORDER BY p.name ASC`,
    [storeId, branchId]
  );
  return ok(res, { items: rows });
}));

// PUT /api/products/branch-overrides
router.put('/branch-overrides', requireAuth, requireRole('platform_admin', 'store_owner', 'store_manager'), asyncHandler(async (req, res) => {
  const storeId = resolveStore(req);
  const { branch_id: branchId, product_id: productId, price_pence: pricePence, is_active: isActive } = req.body;
  if (!storeId || !branchId || !productId) throw HttpError.badRequest('branch_id and product_id are required.');
  const { rows } = await db.query(
    `INSERT INTO branch_product_overrides (store_id, branch_id, product_id, price_pence, is_active)
     VALUES ($1,$2,$3,$4,COALESCE($5,TRUE))
     ON CONFLICT (branch_id, product_id) DO UPDATE
       SET price_pence = EXCLUDED.price_pence,
           is_active = EXCLUDED.is_active,
           updated_at = NOW()
     RETURNING *`,
    [storeId, branchId, productId, pricePence ?? null, isActive ?? true]
  );
  return ok(res, rows[0]);
}));

module.exports = router;
