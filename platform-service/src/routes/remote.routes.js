const express = require('express');
const db = require('../config/db');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

// GET /api/platform/remote — list all active remote states (platform_admin only)
router.get(
  '/',
  requireAuth,
  requireRole('platform_admin'),
  asyncHandler(async (req, res) => {
    const { rows } = await db.query(
      'SELECT store_id, sessions, commands, screens, updated_at FROM remote_access_states ORDER BY updated_at DESC'
    );
    return ok(res, { items: rows });
  })
);

// GET /api/platform/remote/:storeId
router.get(
  '/:storeId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { storeId } = req.params;
    if (!isUuid(storeId)) throw HttpError.badRequest('storeId must be a valid id.');
    if (!req.auth.isService && req.auth.role !== 'platform_admin' && req.auth.storeId !== storeId) {
      throw HttpError.forbidden('You do not have access to this store remote state.');
    }
    const { rows } = await db.query(
      'SELECT store_id, sessions, commands, screens, updated_at FROM remote_access_states WHERE store_id = $1',
      [storeId]
    );
    return ok(
      res,
      rows[0] || { store_id: storeId, sessions: [], commands: [], screens: {}, updated_at: null }
    );
  })
);

// PUT /api/platform/remote/:storeId
router.put(
  '/:storeId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { storeId } = req.params;
    if (!isUuid(storeId)) throw HttpError.badRequest('storeId must be a valid id.');
    const isAdmin = req.auth.isService || req.auth.role === 'platform_admin';
    if (!isAdmin && req.auth.storeId !== storeId) {
      throw HttpError.forbidden('You do not have access to update this store remote state.');
    }
    const existingRes = await db.query(
      'SELECT sessions, commands, screens FROM remote_access_states WHERE store_id = $1',
      [storeId]
    );
    const cur = existingRes.rows[0] || { sessions: [], commands: [], screens: {} };
    const nextSessions = isAdmin && Array.isArray(req.body.sessions) ? req.body.sessions : cur.sessions;
    const nextCommands = isAdmin && Array.isArray(req.body.commands) ? req.body.commands : cur.commands;
    const nextScreens = req.body.screens && typeof req.body.screens === 'object'
      ? { ...(cur.screens || {}), ...req.body.screens }
      : cur.screens;

    const { rows } = await db.query(
      `INSERT INTO remote_access_states (store_id, sessions, commands, screens)
       VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb)
       ON CONFLICT (store_id) DO UPDATE
         SET sessions = EXCLUDED.sessions,
             commands = EXCLUDED.commands,
             screens = EXCLUDED.screens,
             updated_at = NOW()
       RETURNING store_id, sessions, commands, screens, updated_at`,
      [storeId, JSON.stringify(nextSessions), JSON.stringify(nextCommands), JSON.stringify(nextScreens)]
    );
    return ok(res, rows[0]);
  })
);

module.exports = router;
