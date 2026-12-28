const crypto = require('crypto');
const express = require('express');
const db = require('../config/db');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

// GET /api/platform/dunning — past-due subscriptions queue
router.get(
  '/',
  requireAuth,
  requireRole('platform_admin'),
  asyncHandler(async (req, res) => {
    const { rows } = await db.query(
      `SELECT s.id, s.store_id, s.plan_id, s.status, s.billing_cycle, s.auto_renew,
              s.payment_method, s.dunning_attempts, s.last_payment_error, s.last_attempt_at,
              s.current_period_start, s.current_period_end,
              p.name AS plan_name, p.code AS plan_code,
              p.monthly_price_pence, p.yearly_price_pence
       FROM subscriptions s
       JOIN plans p ON p.id = s.plan_id
       WHERE s.status = 'past_due'
       ORDER BY s.current_period_end ASC`
    );
    return ok(res, { items: rows });
  })
);

// POST /api/platform/dunning/:id/record-payment
// Records a manual payment/collection, marks subscription active, extends period, creates paid invoice.
router.post(
  '/:id/record-payment',
  requireAuth,
  requireRole('platform_admin'),
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');

    const result = await db.withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT s.*, p.name AS plan_name, p.monthly_price_pence, p.yearly_price_pence
         FROM subscriptions s
         JOIN plans p ON p.id = s.plan_id
         WHERE s.id = $1
         FOR UPDATE`,
        [id]
      );
      const sub = rows[0];
      if (!sub) throw HttpError.notFound('Subscription not found.');

      const defaultAmount = sub.billing_cycle === 'yearly'
        ? Number(sub.yearly_price_pence || 0)
        : Number(sub.monthly_price_pence || 0);
      const amountPence = req.body.amount_pence !== undefined ? Math.max(0, Number(req.body.amount_pence)) : defaultAmount;
      const days = sub.billing_cycle === 'yearly' ? 365 : 30;
      const now = new Date();
      const nextEnd = new Date(now.getTime() + days * 86_400_000);

      const updatedSub = await client.query(
        `UPDATE subscriptions
         SET status = 'active',
             dunning_attempts = 0,
             last_payment_error = NULL,
             last_attempt_at = NOW(),
             current_period_start = $2,
             current_period_end = $3
         WHERE id = $1
         RETURNING *`,
        [id, now, nextEnd]
      );

      const invNo = `INV-DUN-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const invRes = await client.query(
        `INSERT INTO invoices
           (store_id, subscription_id, invoice_number, amount_pence, tax_pence, total_pence, status, issued_at, due_at, paid_at)
         VALUES ($1,$2,$3,$4,0,$4,'paid',$5,$5,$5)
         RETURNING *`,
        [sub.store_id, sub.id, invNo, amountPence, now]
      );

      return { subscription: updatedSub.rows[0], invoice: invRes.rows[0] };
    });

    return ok(res, result);
  })
);

module.exports = router;
