const express = require('express');
const db = require('../config/db');
const { ok } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');

const router = express.Router();

// GET /api/platform/revenue?months=12
// Real MRR, plan breakdown, active counts, and monthly paid invoice series.
router.get(
  '/',
  requireAuth,
  requireRole('platform_admin'),
  asyncHandler(async (req, res) => {
    const months = Math.min(24, Math.max(1, Number(req.query.months) || 12));

    const [subRes, planRes, invoiceSeriesRes] = await Promise.all([
      db.query(`
        SELECT s.status, s.billing_cycle, p.id AS plan_id, p.code AS plan_code, p.name AS plan_name,
               p.monthly_price_pence, p.yearly_price_pence
        FROM subscriptions s
        JOIN plans p ON p.id = s.plan_id
      `),
      db.query('SELECT id, code, name, monthly_price_pence, yearly_price_pence, is_active FROM plans ORDER BY sort_order ASC, name ASC'),
      db.query(
        `SELECT to_char(date_trunc('month', COALESCE(paid_at, issued_at)), 'YYYY-MM') AS month,
                COALESCE(SUM(total_pence), 0)::bigint AS subscription_pence,
                COUNT(*)::int AS paid_invoices
         FROM invoices
         WHERE status = 'paid'
           AND COALESCE(paid_at, issued_at) >= date_trunc('month', NOW()) - ($1::int - 1) * INTERVAL '1 month'
         GROUP BY 1
         ORDER BY 1 ASC`,
        [months]
      ),
    ]);

    const byPlan = {};
    let mrrPence = 0;
    let activeSubs = 0;
    let trialingSubs = 0;
    let pastDueSubs = 0;
    let cancelledSubs = 0;

    for (const s of subRes.rows) {
      if (s.status === 'active') activeSubs += 1;
      else if (s.status === 'trialing') trialingSubs += 1;
      else if (s.status === 'past_due') pastDueSubs += 1;
      else if (s.status === 'cancelled') cancelledSubs += 1;

      if (!byPlan[s.plan_id]) {
        byPlan[s.plan_id] = { plan_id: s.plan_id, code: s.plan_code, name: s.plan_name, active_count: 0, mrr_pence: 0 };
      }
      if (s.status === 'active') {
        const monthly = s.billing_cycle === 'yearly'
          ? Math.round(Number(s.yearly_price_pence || 0) / 12)
          : Number(s.monthly_price_pence || 0);
        byPlan[s.plan_id].active_count += 1;
        byPlan[s.plan_id].mrr_pence += monthly;
        mrrPence += monthly;
      }
    }

    const invoiceMap = Object.fromEntries(invoiceSeriesRes.rows.map((r) => [r.month, r]));
    const series = [];
    const now = new Date();
    for (let i = months - 1; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const hit = invoiceMap[key];
      series.push({
        month: key,
        subscription_pence: hit ? Number(hit.subscription_pence) : 0,
        paid_invoices: hit ? hit.paid_invoices : 0,
      });
    }

    const planBreakdown = planRes.rows.map((p) => ({
      plan_id: p.id,
      code: p.code,
      name: p.name,
      is_active: p.is_active,
      active_count: byPlan[p.id]?.active_count || 0,
      mrr_pence: byPlan[p.id]?.mrr_pence || 0,
    }));

    return ok(res, {
      months,
      mrr_pence: mrrPence,
      subscriptions: {
        active: activeSubs,
        trialing: trialingSubs,
        past_due: pastDueSubs,
        cancelled: cancelledSubs,
        total: subRes.rows.length,
      },
      plans: planBreakdown,
      series,
    });
  })
);

module.exports = router;
