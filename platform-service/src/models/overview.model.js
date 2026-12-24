const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function subscriptionStats(client) {
  const { rows: byStatus } = await runner(client).query(
    `SELECT status, COUNT(*)::int AS count
       FROM subscriptions
      GROUP BY status`
  );
  const statusCounts = { trialing: 0, active: 0, past_due: 0, cancelled: 0 };
  for (const row of byStatus) {
    statusCounts[row.status] = row.count;
  }

  // Monthly recurring revenue from active subscriptions only.
  const { rows: [mrrRow] } = await runner(client).query(
    `SELECT COALESCE(SUM(
              CASE WHEN s.billing_cycle = 'yearly'
                   THEN ROUND(p.yearly_price_pence / 12.0)
                   ELSE p.monthly_price_pence
              END
            ), 0)::bigint AS mrr_pence
       FROM subscriptions s
       JOIN plans p ON p.id = s.plan_id
      WHERE s.status = 'active'`
  );
  return {
    ...statusCounts,
    total: Object.values(statusCounts).reduce((sum, n) => sum + n, 0),
    mrr_pence: Number(mrrRow.mrr_pence),
  };
}

async function planCounts(client) {
  const { rows: [row] } = await runner(client).query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active
       FROM plans`
  );
  return row;
}

module.exports = { subscriptionStats, planCounts };
