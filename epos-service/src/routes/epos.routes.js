const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const express = require('express');
const db = require('../config/db');
const config = require('../config/config');
const { requireAuth, resolveStoreId } = require('../middleware/auth.middleware');
const { HttpError, ok, created, asyncHandler } = require('../utils/http');

const router = express.Router();
router.use(requireAuth);

const WEAK_PINS = new Set(['0000', '1111', '2222', '3333', '4444', '5555', '6666', '7777', '8888', '9999', '1234', '4321']);

function needStore(req) {
  const storeId = resolveStoreId(req.auth, req.query.store_id || req.body?.store_id);
  if (!storeId) throw new HttpError(400, 'STORE_REQUIRED', 'store_id is required.');
  return storeId;
}

// ---------- Tills / Devices ----------
router.get('/tills', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const branchId = req.auth.branchId || req.query.branch_id || null;
  const { rows } = await db.query(
    `SELECT * FROM epos_tills WHERE store_id = $1 AND ($2::uuid IS NULL OR branch_id = $2) ORDER BY created_at ASC`,
    [storeId, branchId]
  );
  return ok(res, { items: rows });
}));

router.post('/tills', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  if (!req.body.name) throw new HttpError(400, 'VALIDATION', 'name is required.');
  const { rows } = await db.query(
    `INSERT INTO epos_tills (store_id, branch_id, name, device_code, status, settings)
     VALUES ($1,$2,$3,$4,COALESCE($5,'active'),COALESCE($6,'{}'::jsonb)) RETURNING *`,
    [storeId, req.body.branch_id || req.auth.branchId || null, req.body.name.trim(), req.body.device_code || null, req.body.status || null, JSON.stringify(req.body.settings || {})]
  );
  return created(res, rows[0]);
}));

router.patch('/tills/:id', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `UPDATE epos_tills
     SET name = COALESCE($3, name),
         device_code = COALESCE($4, device_code),
         branch_id = COALESCE($5, branch_id),
         status = COALESCE($6, status),
         settings = COALESCE($7::jsonb, settings)
     WHERE store_id = $1 AND id = $2 RETURNING *`,
    [storeId, req.params.id, req.body.name ?? null, req.body.device_code ?? null, req.body.branch_id ?? null, req.body.status ?? null, req.body.settings ? JSON.stringify(req.body.settings) : null]
  );
  if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Till not found.');
  return ok(res, rows[0]);
}));

router.delete('/tills/:id', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query('DELETE FROM epos_tills WHERE store_id = $1 AND id = $2 RETURNING id', [storeId, req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Till not found.');
  return ok(res, { deleted: true, id: rows[0].id });
}));

// ---------- Till Staff & PINs ----------
router.get('/staff', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `SELECT id, store_id, branch_id, till_id, full_name, role, can_approve, status, metadata, created_at, updated_at
     FROM till_staff WHERE store_id = $1 ORDER BY full_name ASC`,
    [storeId]
  );
  return ok(res, { items: rows });
}));

router.get('/approvers', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `SELECT id, full_name, role, can_approve, (role IN ('supervisor','manager') OR can_approve) AS z_eligible
     FROM till_staff WHERE store_id = $1 AND status = 'active' AND (can_approve = TRUE OR role IN ('supervisor','manager'))
     ORDER BY full_name ASC`,
    [storeId]
  );
  return ok(res, { items: rows });
}));

router.post('/staff', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const pin = String(req.body.pin || '').trim();
  if (!/^\d{4,8}$/.test(pin) || WEAK_PINS.has(pin)) {
    throw new HttpError(400, 'WEAK_PIN', 'PIN must be 4-8 digits and not a trivial sequence.');
  }
  const pinHash = await bcrypt.hash(pin, 10);
  const { rows } = await db.query(
    `INSERT INTO till_staff (store_id, branch_id, till_id, full_name, pin_hash, role, can_approve, status, metadata)
     VALUES ($1,$2,$3,$4,$5,COALESCE($6,'cashier'),COALESCE($7,FALSE),COALESCE($8,'active'),COALESCE($9,'{}'::jsonb))
     RETURNING id, store_id, branch_id, till_id, full_name, role, can_approve, status, metadata, created_at`,
    [storeId, req.body.branch_id || null, req.body.till_id || null, String(req.body.full_name || '').trim(), pinHash, req.body.role || null, Boolean(req.body.can_approve), req.body.status || null, JSON.stringify(req.body.metadata || {})]
  );
  return created(res, rows[0]);
}));

router.patch('/staff/:id', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  let pinHash = null;
  if (req.body.pin) {
    const pin = String(req.body.pin).trim();
    if (!/^\d{4,8}$/.test(pin) || WEAK_PINS.has(pin)) {
      throw new HttpError(400, 'WEAK_PIN', 'PIN must be 4-8 digits and not a trivial sequence.');
    }
    pinHash = await bcrypt.hash(pin, 10);
  }
  const { rows } = await db.query(
    `UPDATE till_staff
     SET full_name = COALESCE($3, full_name),
         role = COALESCE($4, role),
         can_approve = COALESCE($5, can_approve),
         status = COALESCE($6, status),
         branch_id = COALESCE($7, branch_id),
         till_id = COALESCE($8, till_id),
         pin_hash = COALESCE($9, pin_hash)
     WHERE store_id = $1 AND id = $2
     RETURNING id, store_id, branch_id, till_id, full_name, role, can_approve, status, metadata, updated_at`,
    [storeId, req.params.id, req.body.full_name ?? null, req.body.role ?? null, req.body.can_approve ?? null, req.body.status ?? null, req.body.branch_id ?? null, req.body.till_id ?? null, pinHash]
  );
  if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Till staff not found.');
  return ok(res, rows[0]);
}));

router.delete('/staff/:id', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query('DELETE FROM till_staff WHERE store_id = $1 AND id = $2 RETURNING id', [storeId, req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Till staff not found.');
  return ok(res, { deleted: true, id: rows[0].id });
}));

// ---------- PIN verify (with DB lockout + single-use Z/drawer tokens) ----------
router.post('/pin/verify', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const pin = String(req.body.pin || '');
  const throttleKey = `${storeId}:${req.body.till_id || req.ip}`;
  const th = await db.query('SELECT fails, locked_until FROM pin_throttle WHERE key = $1', [throttleKey]);
  if (th.rows[0]?.locked_until && new Date(th.rows[0].locked_until) > new Date()) {
    throw new HttpError(429, 'PIN_LOCKED', 'Too many failed PIN attempts. Try again shortly.');
  }

  const staffRes = await db.query(
    `SELECT * FROM till_staff WHERE store_id = $1 AND status = 'active'`,
    [storeId]
  );
  let matched = null;
  for (const s of staffRes.rows) {
    if (await bcrypt.compare(pin, s.pin_hash)) {
      matched = s;
      break;
    }
  }
  if (!matched) {
    await db.query(
      `INSERT INTO pin_throttle (key, fails, locked_until)
       VALUES ($1, 1, NULL)
       ON CONFLICT (key) DO UPDATE
         SET fails = pin_throttle.fails + 1,
             locked_until = CASE WHEN pin_throttle.fails + 1 >= 5 THEN NOW() + INTERVAL '5 minutes' ELSE NULL END,
             updated_at = NOW()`,
      [throttleKey]
    );
    throw new HttpError(401, 'INVALID_PIN', 'PIN is not valid.');
  }
  await db.query('DELETE FROM pin_throttle WHERE key = $1', [throttleKey]);

  if (req.body.action === 'z_report' || req.body.action === 'drawer_no_sale') {
    if (!matched.can_approve && !['supervisor', 'manager'].includes(matched.role)) {
      throw new HttpError(403, 'NOT_APPROVER', 'This staff member cannot approve this action.');
    }
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    await db.query(
      `INSERT INTO z_approvals (store_id, till_id, action, token_hash, approver_staff_id, approver_role, requested_by, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NOW() + INTERVAL '5 minutes')`,
      [storeId, req.body.till_id || null, req.body.action, tokenHash, matched.id, matched.role, req.auth.email || req.auth.id]
    );
    return ok(res, {
      verified: true,
      approval_token: rawToken,
      staff: { id: matched.id, full_name: matched.full_name, role: matched.role },
    });
  }

  const staffToken = jwt.sign(
    { typ: 'epos_staff', sub: matched.id, store_id: storeId, branch_id: matched.branch_id, role: matched.role, full_name: matched.full_name },
    config.jwtSecret,
    { expiresIn: '12h' }
  );
  return ok(res, {
    verified: true,
    staff_token: staffToken,
    staff: { id: matched.id, full_name: matched.full_name, role: matched.role, can_approve: matched.can_approve },
  });
}));

router.post('/pin/forgot', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  await db.query(
    `INSERT INTO approval_requests (store_id, branch_id, app, till_id, action, status, payload)
     VALUES ($1,$2,'epos',$3,'pin_reset','pending',$4::jsonb)`,
    [storeId, req.auth.branchId || null, req.body.till_id || null, JSON.stringify({ note: req.body.note || '', requested_name: req.body.name || '' })]
  );
  return ok(res, { queued: true, message: 'If matched, a manager will review this PIN reset request.' });
}));

// ---------- Check-ins / Cash Register ----------
router.get('/check-ins', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `SELECT c.*, t.name AS till_name, s.full_name AS staff_name
     FROM till_checkins c
     LEFT JOIN epos_tills t ON t.id = c.till_id
     LEFT JOIN till_staff s ON s.id = c.staff_id
     WHERE c.store_id = $1
       AND ($2::uuid IS NULL OR c.till_id = $2)
       AND ($3::boolean = FALSE OR c.checked_out_at IS NULL)
     ORDER BY c.checked_in_at DESC LIMIT 100`,
    [storeId, req.query.till_id || null, req.query.open_only === 'true']
  );
  return ok(res, { items: rows });
}));

router.post('/check-in', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  try {
    const { rows } = await db.query(
      `INSERT INTO till_checkins (store_id, branch_id, till_id, staff_id, opening_float_pence)
       VALUES ($1,$2,$3,$4,COALESCE($5,0)) RETURNING *`,
      [storeId, req.auth.branchId || req.body.branch_id || null, req.body.till_id, req.body.staff_id || null, Number(req.body.opening_float_pence) || 0]
    );
    return created(res, rows[0]);
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'TILL_ALREADY_OPEN', 'This till already has an open check-in.');
    throw err;
  }
}));

router.post('/check-out', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `UPDATE till_checkins
     SET checked_out_at = NOW(), closing_counts = COALESCE($3::jsonb, closing_counts)
     WHERE store_id = $1 AND till_id = $2 AND checked_out_at IS NULL
     RETURNING *`,
    [storeId, req.body.till_id, req.body.closing_counts ? JSON.stringify(req.body.closing_counts) : null]
  );
  if (!rows[0]) throw new HttpError(404, 'NOT_OPEN', 'No open check-in found for this till.');
  return ok(res, rows[0]);
}));

// ---------- Held Orders ----------
router.get('/held-orders', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `SELECT * FROM held_orders WHERE store_id = $1 AND ($2::uuid IS NULL OR till_id = $2) ORDER BY updated_at DESC`,
    [storeId, req.query.till_id || null]
  );
  return ok(res, { items: rows });
}));

router.post('/held-orders', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `INSERT INTO held_orders (store_id, branch_id, till_id, label, payload)
     VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING *`,
    [storeId, req.auth.branchId || null, req.body.till_id || null, req.body.label || null, JSON.stringify(req.body.payload || {})]
  );
  return created(res, rows[0]);
}));

router.delete('/held-orders/:id', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  await db.query('DELETE FROM held_orders WHERE store_id = $1 AND id = $2', [storeId, req.params.id]);
  return ok(res, { deleted: true });
}));

// ---------- X / Z Counters & Reports ----------
router.get('/counts', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query('SELECT * FROM report_counters WHERE store_id = $1', [storeId]);
  return ok(res, rows[0] || { store_id: storeId, x_counter: 0, z_counter: 0, opening_float_pence: 0, state: {} });
}));

router.post('/counts/x', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `INSERT INTO report_counters (store_id, x_counter, state)
     VALUES ($1, 1, jsonb_build_object('lastX', NOW()))
     ON CONFLICT (store_id) DO UPDATE
       SET x_counter = report_counters.x_counter + 1,
           state = COALESCE(report_counters.state, '{}'::jsonb) || jsonb_build_object('lastX', NOW()),
           updated_at = NOW()
     RETURNING *`,
    [storeId]
  );
  return ok(res, rows[0]);
}));

router.post('/counts/z', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const rawToken = String(req.body.approval_token || '');
  if (!rawToken) throw new HttpError(403, 'APPROVAL_REQUIRED', 'Single-use manager approval_token is required for Z report.');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

  const result = await db.withTransaction(async (client) => {
    const appRes = await client.query(
      `UPDATE z_approvals
       SET status = 'consumed', consumed_at = NOW()
       WHERE store_id = $1 AND token_hash = $2 AND action = 'z_report' AND status = 'issued' AND expires_at > NOW()
       RETURNING *`,
      [storeId, tokenHash]
    );
    if (!appRes.rows[0]) throw new HttpError(403, 'INVALID_APPROVAL', 'Approval token is invalid, expired, or already used.');

    const cntRes = await client.query(
      `INSERT INTO report_counters (store_id, z_counter, period_start)
       VALUES ($1, 1, NOW())
       ON CONFLICT (store_id) DO UPDATE
         SET z_counter = report_counters.z_counter + 1, period_start = NOW(), updated_at = NOW()
       RETURNING *`,
      [storeId]
    );
    const zNo = cntRes.rows[0].z_counter;
    const zRes = await client.query(
      `INSERT INTO z_reports (store_id, branch_id, till_id, z_no, report, counted_cash_pence, variance_pence, generated_by)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8) RETURNING *`,
      [storeId, req.auth.branchId || null, req.body.till_id || null, zNo, JSON.stringify(req.body.report || {}), req.body.counted_cash_pence ?? null, req.body.variance_pence ?? null, req.auth.email || req.auth.id]
    );
    return { z_report: zRes.rows[0], counters: cntRes.rows[0] };
  });

  return created(res, result);
}));

router.get('/z-reports', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    'SELECT * FROM z_reports WHERE store_id = $1 ORDER BY generated_at DESC LIMIT 100',
    [storeId]
  );
  return ok(res, { items: rows });
}));

// ---------- Timeclock ----------
router.get('/timeclock', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `SELECT tc.*, s.full_name FROM staff_timeclock tc JOIN till_staff s ON s.id = tc.staff_id WHERE tc.store_id = $1`,
    [storeId]
  );
  return ok(res, { items: rows });
}));

router.post('/timeclock', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { staff_id: staffId, action } = req.body;
  if (!staffId || !['in', 'out', 'break', 'end_break'].includes(action)) {
    throw new HttpError(400, 'VALIDATION', 'staff_id and valid action (in|out|break|end_break) required.');
  }
  const nextStatus = action === 'end_break' ? 'in' : action;
  const { rows } = await db.withTransaction(async (client) => {
    await client.query(
      'INSERT INTO staff_timeclock_events (store_id, staff_id, branch_id, event) VALUES ($1,$2,$3,$4)',
      [storeId, staffId, req.auth.branchId || null, action]
    );
    return client.query(
      `INSERT INTO staff_timeclock (store_id, staff_id, branch_id, status, since, break_since)
       VALUES ($1,$2,$3,$4,NOW(),CASE WHEN $4='break' THEN NOW() ELSE NULL END)
       ON CONFLICT (store_id, staff_id) DO UPDATE
         SET status = EXCLUDED.status,
             since = CASE WHEN EXCLUDED.status IN ('in','out') THEN NOW() ELSE staff_timeclock.since END,
             break_since = CASE WHEN EXCLUDED.status = 'break' THEN NOW() ELSE NULL END
       RETURNING *`,
      [storeId, staffId, req.auth.branchId || null, nextStatus]
    );
  });
  return ok(res, rows[0]);
}));

// ---------- Printers & Print Queue ----------
router.get('/printers', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query('SELECT * FROM printers WHERE store_id = $1 ORDER BY name ASC', [storeId]);
  return ok(res, { items: rows });
}));

router.post('/printers', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `INSERT INTO printers (store_id, branch_id, till_id, name, role, connection_type, host, port, is_active)
     VALUES ($1,$2,$3,$4,COALESCE($5,'receipt'),COALESCE($6,'network'),$7,COALESCE($8,9100),COALESCE($9,TRUE)) RETURNING *`,
    [storeId, req.body.branch_id || req.auth.branchId || null, req.body.till_id || null, req.body.name, req.body.role || null, req.body.connection_type || null, req.body.host || null, req.body.port || 9100, req.body.is_active ?? true]
  );
  return created(res, rows[0]);
}));

router.delete('/printers/:id', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  await db.query('DELETE FROM printers WHERE store_id = $1 AND id = $2', [storeId, req.params.id]);
  return ok(res, { deleted: true });
}));

router.post('/print/jobs', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `INSERT INTO print_jobs (store_id, branch_id, printer_id, job_type, payload, status)
     VALUES ($1,$2,$3,COALESCE($4,'receipt'),$5::jsonb,'queued') RETURNING *`,
    [storeId, req.auth.branchId || null, req.body.printer_id || null, req.body.job_type || 'receipt', JSON.stringify(req.body.payload || {})]
  );
  return created(res, rows[0]);
}));

router.get('/print/queue', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `WITH claimed AS (
       SELECT id FROM print_jobs
       WHERE store_id = $1 AND (status = 'queued' OR (status = 'leased' AND leased_until < NOW()))
       ORDER BY created_at ASC LIMIT 50
       FOR UPDATE SKIP LOCKED
     )
     UPDATE print_jobs pj SET status = 'leased', leased_until = NOW() + INTERVAL '2 minutes'
     FROM claimed WHERE pj.id = claimed.id
     RETURNING pj.*`,
    [storeId]
  );
  return ok(res, { items: rows });
}));

router.post('/print/queue/:id/ack', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  await db.query(
    `UPDATE print_jobs SET status = 'done', done_at = NOW() WHERE store_id = $1 AND id = $2`,
    [storeId, req.params.id]
  );
  return ok(res, { ack: true });
}));

// ---------- Approvals ----------
router.get('/approvals', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `SELECT * FROM approval_requests WHERE store_id = $1 AND ($2::text IS NULL OR status = $2) ORDER BY created_at DESC LIMIT 100`,
    [storeId, req.query.status || null]
  );
  return ok(res, { items: rows });
}));

router.patch('/approvals/:id/resolve', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  if (!['approved', 'rejected'].includes(req.body.status)) {
    throw new HttpError(400, 'VALIDATION', 'status must be approved or rejected.');
  }
  const { rows } = await db.query(
    `UPDATE approval_requests SET status = $3, resolved_at = NOW(), resolved_by = $4
     WHERE store_id = $1 AND id = $2 AND status = 'pending' RETURNING *`,
    [storeId, req.params.id, req.body.status, req.auth.id || null]
  );
  if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Pending approval not found.');
  return ok(res, rows[0]);
}));

// ---------- Remote State ----------
router.get('/remote', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query('SELECT * FROM remote_states WHERE store_id = $1', [storeId]);
  return ok(res, rows[0] || { store_id: storeId, sessions: [], commands: [], screens: {} });
}));

router.put('/remote', asyncHandler(async (req, res) => {
  const storeId = needStore(req);
  const { rows } = await db.query(
    `INSERT INTO remote_states (store_id, sessions, commands, screens)
     VALUES ($1, COALESCE($2::jsonb,'[]'::jsonb), COALESCE($3::jsonb,'[]'::jsonb), COALESCE($4::jsonb,'{}'::jsonb))
     ON CONFLICT (store_id) DO UPDATE
       SET sessions = COALESCE($2::jsonb, remote_states.sessions),
           commands = COALESCE($3::jsonb, remote_states.commands),
           screens = COALESCE($4::jsonb, remote_states.screens),
           updated_at = NOW()
     RETURNING *`,
    [
      storeId,
      Array.isArray(req.body.sessions) ? JSON.stringify(req.body.sessions) : null,
      Array.isArray(req.body.commands) ? JSON.stringify(req.body.commands) : null,
      req.body.screens && typeof req.body.screens === 'object' ? JSON.stringify(req.body.screens) : null,
    ]
  );
  return ok(res, rows[0]);
}));

module.exports = router;
