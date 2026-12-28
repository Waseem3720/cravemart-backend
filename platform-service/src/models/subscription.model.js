const db = require('../config/db');

function runner(client) {
  return client || db;
}

const SUB_FIELDS = `s.id, s.store_id, s.plan_id, s.status, s.billing_cycle,
  s.auto_renew, s.payment_method, s.dunning_attempts, s.last_payment_error, s.last_attempt_at,
  s.trial_ends_at, s.current_period_start, s.current_period_end, s.cancelled_at,
  s.stripe_customer_id, s.stripe_subscription_id, s.stripe_checkout_session_id,
  s.stripe_environment, s.cancel_at_period_end,
  s.created_at, s.updated_at,
  p.code AS plan_code, p.name AS plan_name, p.monthly_price_pence, p.yearly_price_pence,
  p.trial_days, p.is_popular, p.commission_bps, p.max_branches, p.max_terminals`;

const SUB_FROM = 'FROM subscriptions s JOIN plans p ON p.id = s.plan_id';

async function list({ storeId, status, planId, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) {
    params.push(storeId);
    where.push(`s.store_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`s.status = $${params.length}`);
  }
  if (planId) {
    params.push(planId);
    where.push(`s.plan_id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total ${SUB_FROM} ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${SUB_FIELDS} ${SUB_FROM}
      ${whereSql}
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findById(id, client) {
  const { rows } = await runner(client).query(
    `SELECT ${SUB_FIELDS} ${SUB_FROM} WHERE s.id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function findActiveByStore(storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${SUB_FIELDS} ${SUB_FROM}
      WHERE s.store_id = $1 AND s.status IN ('trialing', 'active', 'past_due')
      ORDER BY s.created_at DESC
      LIMIT 1`,
    [storeId]
  );
  return rows[0] || null;
}

async function findLatestByStore(storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${SUB_FIELDS} ${SUB_FROM}
      WHERE s.store_id = $1
      ORDER BY s.created_at DESC
      LIMIT 1`,
    [storeId]
  );
  return rows[0] || null;
}

async function findByStripeSubscriptionId(stripeSubId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${SUB_FIELDS} ${SUB_FROM} WHERE s.stripe_subscription_id = $1 LIMIT 1`,
    [stripeSubId]
  );
  return rows[0] || null;
}

async function findLatestCustomerIdForStore(storeId, environment, client) {
  const { rows } = await runner(client).query(
    `SELECT stripe_customer_id FROM subscriptions
      WHERE store_id = $1
        AND stripe_customer_id IS NOT NULL
        AND ($2::text IS NULL OR stripe_environment = $2 OR stripe_environment IS NULL)
      ORDER BY created_at DESC
      LIMIT 1`,
    [storeId, environment || null]
  );
  return rows[0] ? rows[0].stripe_customer_id : null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO subscriptions
       (store_id, plan_id, status, billing_cycle, auto_renew, payment_method,
        dunning_attempts, last_payment_error, last_attempt_at,
        trial_ends_at, current_period_start, current_period_end,
        stripe_customer_id, stripe_subscription_id, stripe_checkout_session_id,
        stripe_environment, cancel_at_period_end)
     VALUES ($1,$2,$3,$4,COALESCE($5,TRUE),COALESCE($6,'stripe'),COALESCE($7,0),$8,$9,
             $10,$11,$12,$13,$14,$15,$16,$17)
     RETURNING *`,
    [
      data.store_id,
      data.plan_id,
      data.status,
      data.billing_cycle,
      data.auto_renew ?? true,
      data.payment_method ?? 'stripe',
      data.dunning_attempts ?? 0,
      data.last_payment_error ?? null,
      data.last_attempt_at ?? null,
      data.trial_ends_at ?? null,
      data.current_period_start,
      data.current_period_end,
      data.stripe_customer_id ?? null,
      data.stripe_subscription_id ?? null,
      data.stripe_checkout_session_id ?? null,
      data.stripe_environment ?? null,
      Boolean(data.cancel_at_period_end),
    ]
  );
  return rows[0];
}

const UPDATABLE = [
  'plan_id',
  'status',
  'billing_cycle',
  'auto_renew',
  'payment_method',
  'dunning_attempts',
  'last_payment_error',
  'last_attempt_at',
  'trial_ends_at',
  'current_period_start',
  'current_period_end',
  'cancelled_at',
  'stripe_customer_id',
  'stripe_subscription_id',
  'stripe_checkout_session_id',
  'stripe_environment',
  'cancel_at_period_end',
];

async function update(id, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, client);
  params.push(id);
  const { rows } = await runner(client).query(
    `UPDATE subscriptions SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params
  );
  return rows[0] || null;
}

module.exports = {
  list,
  findById,
  findActiveByStore,
  findLatestByStore,
  findByStripeSubscriptionId,
  findLatestCustomerIdForStore,
  create,
  update,
};
