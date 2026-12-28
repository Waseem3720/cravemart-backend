const express = require('express');
const db = require('../config/db');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');
const HttpError = require('../utils/http-error');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

const ALLOWED_META_KEYS = new Set(['terms', 'languages', 'menu_presentation', 'system_setup', 'remote', 'settings']);
const PUBLIC_READ_KEYS = new Set(['terms', 'languages', 'menu_presentation']);

// GET /api/platform/meta/:key
router.get(
  '/:key',
  requireAuth,
  asyncHandler(async (req, res) => {
    const key = String(req.params.key || '').trim().toLowerCase();
    if (!ALLOWED_META_KEYS.has(key)) throw HttpError.badRequest(`Unsupported meta key: ${key}`);
    const isAdmin = req.auth.isService || req.auth.role === 'platform_admin';
    if (!isAdmin && !PUBLIC_READ_KEYS.has(key) && key !== 'remote') {
      throw HttpError.forbidden('Platform admin access required.');
    }
    const { rows } = await db.query(
      'SELECT key, value, updated_by, updated_at FROM platform_settings WHERE key = $1',
      [`meta_${key}`]
    );
    return ok(res, rows[0] ? { key, value: rows[0].value, updated_at: rows[0].updated_at } : { key, value: {}, updated_at: null });
  })
);

// PUT /api/platform/meta/:key
router.put(
  '/:key',
  requireAuth,
  requireRole('platform_admin'),
  asyncHandler(async (req, res) => {
    const key = String(req.params.key || '').trim().toLowerCase();
    if (!ALLOWED_META_KEYS.has(key)) throw HttpError.badRequest(`Unsupported meta key: ${key}`);
    const value = req.body.value !== undefined ? req.body.value : req.body;
    const { rows } = await db.query(
      `INSERT INTO platform_settings (key, value, updated_by)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
       RETURNING key, value, updated_at`,
      [`meta_${key}`, JSON.stringify(value ?? {}), req.auth.id || null]
    );
    return ok(res, { key, value: rows[0].value, updated_at: rows[0].updated_at });
  })
);

module.exports = router;
