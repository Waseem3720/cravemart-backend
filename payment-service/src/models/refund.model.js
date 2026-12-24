const db = require('../config/db');

function runner(client) {
  return client || db;
}

const REFUND_FIELDS = `id, store_id, order_id, payment_id, amount_pence, reason, status, notes,
  stripe_refund_id, stripe_refund_status, commission_reversal_pence, fixed_fee_reversal_pence,
  stripe_fee_adjustment_pence, failure_reason, settled_in_id,
  requested_by, approved_by, processed_by, processed_at, created_at, updated_at`;

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO refunds
       (id, store_id, order_id, payment_id, amount_pence, reason, status, notes, requested_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      data.id,
      data.store_id,
      data.order_id,
      data.payment_id ?? null,
      data.amount_pence,
      data.reason,
      data.status || 'requested',
      data.notes ?? null,
      data.requested_by ?? null,
    ]
  );
  return rows[0];
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM refunds WHERE id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function list({ storeId, status, orderId, from, to, limit, offset }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (orderId) {
    params.push(orderId);
    where.push(`order_id = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`created_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`created_at <= $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM refunds WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${REFUND_FIELDS} FROM refunds
      WHERE ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

const UPDATABLE = [
  'status',
  'notes',
  'approved_by',
  'processed_by',
  'processed_at',
  'payment_id',
  'stripe_refund_id',
  'stripe_refund_status',
  'commission_reversal_pence',
  'fixed_fee_reversal_pence',
  'stripe_fee_adjustment_pence',
  'failure_reason',
  'settled_in_id',
];

async function findByStripeRefundId(stripeRefundId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${REFUND_FIELDS} FROM refunds WHERE stripe_refund_id = $1 LIMIT 1`,
    [stripeRefundId]
  );
  return rows[0] || null;
}

async function sumReversalsForPayment(storeId, paymentId, client) {
  const { rows: [row] } = await runner(client).query(
    `SELECT
       COALESCE(SUM(amount_pence), 0)::bigint AS refunded_pence,
       COALESCE(SUM(commission_reversal_pence), 0)::bigint AS commission_reversed_pence,
       COALESCE(SUM(fixed_fee_reversal_pence), 0)::bigint AS fixed_fee_reversed_pence
     FROM refunds
     WHERE store_id = $1 AND payment_id = $2 AND status = 'processed'`,
    [storeId, paymentId]
  );
  return {
    refunded_pence: Number(row.refunded_pence),
    commission_reversed_pence: Number(row.commission_reversed_pence),
    fixed_fee_reversed_pence: Number(row.fixed_fee_reversed_pence),
  };
}

// Only processed refunds linked to centralized Stripe payments enter store settlements.
async function listUnsettledStripeInPeriod(storeId, periodStart, periodEnd, client) {
  const { rows } = await runner(client).query(
    `SELECT r.* FROM refunds r
       JOIN payments p ON p.id = r.payment_id AND p.store_id = r.store_id
      WHERE r.store_id = $1
        AND p.gateway = 'stripe'
        AND r.status = 'processed'
        AND r.settled_in_id IS NULL
        AND r.processed_at IS NOT NULL
        AND r.processed_at::date BETWEEN $2::date AND $3::date
      ORDER BY r.processed_at ASC, r.id ASC
      FOR UPDATE OF r`,
    [storeId, periodStart, periodEnd]
  );
  return rows;
}

async function listAdmin({ storeId, status, from, to, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) { params.push(storeId); where.push(`store_id = $${params.length}`); }
  if (status) { params.push(status); where.push(`status = $${params.length}`); }
  if (from) { params.push(from); where.push(`created_at >= $${params.length}`); }
  if (to) { params.push(to); where.push(`created_at <= $${params.length}`); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM refunds ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${REFUND_FIELDS} FROM refunds ${whereSql} ORDER BY created_at DESC, id DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE refunds SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function sumForOrder(storeId, orderId, statuses, client) {
  const { rows } = await runner(client).query(
    `SELECT COALESCE(SUM(amount_pence), 0)::bigint AS total
       FROM refunds
      WHERE store_id = $1 AND order_id = $2 AND status = ANY($3::text[])`,
    [storeId, orderId, statuses]
  );
  return Number(rows[0].total);
}

async function sumProcessedInPeriod(storeId, periodStart, periodEnd, client) {
  const { rows } = await runner(client).query(
    `SELECT COALESCE(SUM(r.amount_pence), 0)::bigint AS total
       FROM refunds r
       JOIN payments p ON p.id = r.payment_id AND p.store_id = r.store_id
      WHERE r.store_id = $1
        AND p.gateway = 'stripe'
        AND r.status = 'processed'
        AND r.processed_at::date BETWEEN $2::date AND $3::date`,
    [storeId, periodStart, periodEnd]
  );
  return Number(rows[0].total);
}

async function findByOrder(storeId, orderId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${REFUND_FIELDS} FROM refunds
      WHERE store_id = $1 AND order_id = $2
      ORDER BY created_at DESC, id DESC`,
    [storeId, orderId]
  );
  return rows;
}

module.exports = {
  create,
  findById,
  findByStripeRefundId,
  list,
  listAdmin,
  listUnsettledStripeInPeriod,
  sumReversalsForPayment,
  update,
  sumForOrder,
  sumProcessedInPeriod,
  findByOrder,
};
