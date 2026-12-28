const express = require('express');
const db = require('../config/db');
const { requireAuth, resolveStoreId } = require('../middleware/auth.middleware');
const { HttpError, ok, asyncHandler } = require('../utils/http');

const router = express.Router();
router.use(requireAuth);

// POST /api/sync/push — idempotent offline outbox processor
router.post('/push', asyncHandler(async (req, res) => {
  const storeId = resolveStoreId(req.auth, req.body?.store_id);
  if (!storeId) throw new HttpError(400, 'STORE_REQUIRED', 'store_id is required.');
  const ops = Array.isArray(req.body.ops) ? req.body.ops : [];
  const results = [];

  for (const op of ops) {
    const key = op.idempotency_key || op.key;
    if (!key) {
      results.push({ status: 'rejected', reason: 'missing_idempotency_key' });
      continue;
    }
    const existing = await db.query(
      'SELECT result FROM sync_idempotency WHERE store_id = $1 AND idempotency_key = $2',
      [storeId, key]
    );
    if (existing.rows[0]) {
      results.push({ idempotency_key: key, duplicate: true, ...existing.rows[0].result });
      continue;
    }

    let outcome = { status: 'rejected', reason: 'unknown_op' };
    if (op.op === 'held/upsert') {
      const h = await db.query(
        'INSERT INTO held_orders (store_id, till_id, label, payload) VALUES ($1,$2,$3,$4::jsonb) RETURNING id',
        [storeId, op.payload?.till_id || null, op.payload?.label || null, JSON.stringify(op.payload || {})]
      );
      outcome = { status: 'applied', server_id: h.rows[0].id };
    } else if (op.op === 'held/delete' && op.payload?.id) {
      await db.query('DELETE FROM held_orders WHERE store_id = $1 AND id = $2', [storeId, op.payload.id]);
      outcome = { status: 'applied' };
    } else if (op.op === 'print/job') {
      const p = await db.query(
        'INSERT INTO print_jobs (store_id, printer_id, job_type, payload) VALUES ($1,$2,$3,$4::jsonb) RETURNING id',
        [storeId, op.payload?.printer_id || null, op.payload?.job_type || 'receipt', JSON.stringify(op.payload || {})]
      );
      outcome = { status: 'queued', server_id: p.rows[0].id };
    } else if (op.op === 'till/count' && op.payload?.kind === 'x') {
      await db.query(
        `INSERT INTO report_counters (store_id, x_counter, state) VALUES ($1, 1, jsonb_build_object('lastX', NOW()))
         ON CONFLICT (store_id) DO UPDATE SET x_counter = report_counters.x_counter + 1, updated_at = NOW()`,
        [storeId]
      );
      outcome = { status: 'applied' };
    } else if (op.op === 'till/count' && op.payload?.kind === 'z') {
      outcome = { status: 'held', reason: 'approval_required' };
    }

    await db.query(
      'INSERT INTO sync_idempotency (store_id, idempotency_key, entity, op, server_id, result) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
      [storeId, key, op.entity || null, op.op || null, outcome.server_id || null, JSON.stringify(outcome)]
    );
    results.push({ idempotency_key: key, ...outcome });
  }

  return ok(res, { results });
}));

// GET /api/sync/pull?since=&store_id=&branch_id= — delta snapshot for offline EPOS terminals
router.get('/pull', asyncHandler(async (req, res) => {
  const storeId = resolveStoreId(req.auth, req.query.store_id);
  if (!storeId) throw new HttpError(400, 'STORE_REQUIRED', 'store_id is required.');
  const since = req.query.since ? new Date(req.query.since) : new Date(0);
  const branchId = req.auth.branchId || req.query.branch_id || null;

  const [tills, staff, held, printers, counters] = await Promise.all([
    db.query(
      'SELECT * FROM epos_tills WHERE store_id = $1 AND ($2::uuid IS NULL OR branch_id = $2) AND updated_at >= $3',
      [storeId, branchId, since]
    ),
    db.query(
      `SELECT id, store_id, branch_id, till_id, full_name, role, can_approve, status, metadata, updated_at
       FROM till_staff WHERE store_id = $1 AND ($2::uuid IS NULL OR branch_id = $2) AND updated_at >= $3`,
      [storeId, branchId, since]
    ),
    db.query(
      'SELECT * FROM held_orders WHERE store_id = $1 AND ($2::uuid IS NULL OR branch_id = $2) AND updated_at >= $3',
      [storeId, branchId, since]
    ),
    db.query(
      'SELECT * FROM printers WHERE store_id = $1 AND ($2::uuid IS NULL OR branch_id = $2) AND updated_at >= $3',
      [storeId, branchId, since]
    ),
    db.query('SELECT * FROM report_counters WHERE store_id = $1', [storeId]),
  ]);

  return ok(res, {
    server_time: new Date().toISOString(),
    tills: tills.rows,
    till_staff: staff.rows,
    held_orders: held.rows,
    printers: printers.rows,
    counters: counters.rows[0] || { x_counter: 0, z_counter: 0, opening_float_pence: 0 },
  });
}));

module.exports = router;
