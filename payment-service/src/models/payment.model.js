const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO payments
       (id, store_id, order_id, customer_id, method, gateway, status, amount_pence, currency,
        reference, gateway_payment_id, gateway_response, failure_reason, captured_at,
        stripe_environment, commission_bps_snapshot, fixed_fee_pence_snapshot,
        commission_pence, fixed_fee_pence, application_fee_pence,
        stripe_fee_pence, stripe_fee_status, stripe_charge_id, stripe_balance_tx_id,
        net_amount_pence, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
     RETURNING *`,
    [
      data.id,
      data.store_id,
      data.order_id,
      data.customer_id ?? null,
      data.method,
      data.gateway,
      data.status,
      data.amount_pence,
      data.currency || 'GBP',
      data.reference ?? null,
      data.gateway_payment_id ?? null,
      data.gateway_response ?? null,
      data.failure_reason ?? null,
      data.captured_at ?? null,
      data.stripe_environment ?? null,
      data.commission_bps_snapshot ?? null,
      data.fixed_fee_pence_snapshot ?? null,
      data.commission_pence ?? 0,
      data.fixed_fee_pence ?? 0,
      data.application_fee_pence ?? 0,
      data.stripe_fee_pence ?? null,
      data.stripe_fee_status || 'not_applicable',
      data.stripe_charge_id ?? null,
      data.stripe_balance_tx_id ?? null,
      data.net_amount_pence ?? null,
      data.idempotency_key ?? null,
    ]
  );
  return rows[0];
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM payments WHERE id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, storeId]
  );
  return rows[0] || null;
}

// Webhook lookup by payment id, before the store is known.
async function findByIdAny(id, client) {
  const { rows } = await runner(client).query('SELECT * FROM payments WHERE id = $1', [id]);
  return rows[0] || null;
}

async function findByOrder(storeId, orderId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM payments
      WHERE store_id = $1 AND order_id = $2
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [storeId, orderId]
  );
  return rows[0] || null;
}

async function findOpenByOrder(storeId, orderId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM payments
      WHERE store_id = $1 AND order_id = $2
        AND status IN ('pending', 'processing', 'authorized', 'captured')
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [storeId, orderId]
  );
  return rows[0] || null;
}

async function findByIdForCustomer(id, storeId, customerId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM payments WHERE id = $1 AND store_id = $2 AND customer_id = $3',
    [id, storeId, customerId]
  );
  return rows[0] || null;
}

async function findByChargeId(chargeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM payments WHERE stripe_charge_id = $1 LIMIT 1',
    [chargeId]
  );
  return rows[0] || null;
}

async function findByIdempotencyKey(storeId, key, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM payments WHERE store_id = $1 AND idempotency_key = $2 LIMIT 1',
    [storeId, key]
  );
  return rows[0] || null;
}

async function findByGatewayId(gateway, gatewayPaymentId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM payments WHERE gateway = $1 AND gateway_payment_id = $2 LIMIT 1',
    [gateway, gatewayPaymentId]
  );
  return rows[0] || null;
}

async function list({ storeId, status, method, orderId, from, to, limit, offset }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (method) {
    params.push(method);
    where.push(`method = $${params.length}`);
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
    `SELECT COUNT(*)::int AS total FROM payments WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM payments
      WHERE ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

const UPDATABLE = [
  'status',
  'gateway',
  'gateway_payment_id',
  'gateway_response',
  'failure_reason',
  'captured_at',
  'reference',
  'stripe_environment',
  'stripe_fee_pence',
  'stripe_fee_status',
  'stripe_charge_id',
  'stripe_balance_tx_id',
  'disputed_pence',
  'dispute_status',
  'net_amount_pence',
  'settled_in_id',
];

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
    `UPDATE payments SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function addTransaction(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO payment_transactions
       (store_id, payment_id, type, status, amount_pence, reference, metadata)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [
      data.store_id,
      data.payment_id,
      data.type,
      data.status || 'succeeded',
      data.amount_pence,
      data.reference ?? null,
      data.metadata ? JSON.stringify(data.metadata) : '{}',
    ]
  );
  return rows[0];
}

async function listTransactions(storeId, paymentId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM payment_transactions
      WHERE store_id = $1 AND payment_id = $2
      ORDER BY created_at ASC, id ASC`,
    [storeId, paymentId]
  );
  return rows;
}

async function findTransactionByReference(storeId, reference, client) {
  const { rows } = await runner(client).query(
    'SELECT id FROM payment_transactions WHERE store_id = $1 AND reference = $2 LIMIT 1',
    [storeId, reference]
  );
  return rows[0] || null;
}

// Only centralized Stripe captured payments are eligible for CraveMart store settlements.
// Cash, wallet, and store-terminal card payments are excluded.
async function listUnsettledStripeInPeriod(storeId, periodStart, periodEnd, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM payments
      WHERE store_id = $1
        AND gateway = 'stripe'
        AND settled_in_id IS NULL
        AND status IN ('captured', 'partially_refunded', 'refunded')
        AND captured_at IS NOT NULL
        AND captured_at::date BETWEEN $2::date AND $3::date
      ORDER BY captured_at ASC, id ASC
      FOR UPDATE`,
    [storeId, periodStart, periodEnd]
  );
  return rows;
}

async function listPendingFeePayments(storeId = null, limit = 50) {
  const params = [];
  let where = `gateway = 'stripe' AND stripe_fee_status = 'pending' AND status IN ('captured', 'partially_refunded', 'refunded')`;
  if (storeId) {
    params.push(storeId);
    where += ` AND store_id = $${params.length}`;
  }
  params.push(limit);
  const { rows } = await db.query(
    `SELECT * FROM payments WHERE ${where} ORDER BY captured_at ASC LIMIT $${params.length}`,
    params
  );
  return rows;
}

async function listAdmin({ storeId, status, method, gateway, feeStatus, from, to, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) { params.push(storeId); where.push(`store_id = $${params.length}`); }
  if (status) { params.push(status); where.push(`status = $${params.length}`); }
  if (method) { params.push(method); where.push(`method = $${params.length}`); }
  if (gateway) { params.push(gateway); where.push(`gateway = $${params.length}`); }
  if (feeStatus) { params.push(feeStatus); where.push(`stripe_fee_status = $${params.length}`); }
  if (from) { params.push(from); where.push(`created_at >= $${params.length}`); }
  if (to) { params.push(to); where.push(`created_at <= $${params.length}`); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM payments ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM payments ${whereSql} ORDER BY created_at DESC, id DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function reconciliationSummary({ storeId = null, from = null, to = null } = {}) {
  const where = [`gateway = 'stripe'`, `status IN ('captured', 'partially_refunded', 'refunded')`];
  const params = [];
  if (storeId) { params.push(storeId); where.push(`store_id = $${params.length}`); }
  if (from) { params.push(from); where.push(`captured_at >= $${params.length}`); }
  if (to) { params.push(to); where.push(`captured_at <= $${params.length}`); }
  const { rows: [row] } = await db.query(
    `SELECT
       COUNT(*)::int AS stripe_payments_count,
       COALESCE(SUM(amount_pence), 0)::bigint AS gross_pence,
       COALESCE(SUM(commission_pence), 0)::bigint AS commission_pence,
       COALESCE(SUM(fixed_fee_pence), 0)::bigint AS fixed_fees_pence,
       COALESCE(SUM(COALESCE(stripe_fee_pence, 0)), 0)::bigint AS stripe_fees_pence,
       COUNT(*) FILTER (WHERE stripe_fee_status = 'pending')::int AS fees_pending_count,
       COUNT(*) FILTER (WHERE stripe_fee_status = 'actual')::int AS fees_actual_count,
       COALESCE(SUM(disputed_pence), 0)::bigint AS disputed_pence,
       COUNT(*) FILTER (WHERE settled_in_id IS NULL)::int AS unsettled_count
     FROM payments
     WHERE ${where.join(' AND ')}`,
    params
  );
  return {
    stripe_payments_count: row.stripe_payments_count,
    gross_pence: Number(row.gross_pence),
    commission_pence: Number(row.commission_pence),
    fixed_fees_pence: Number(row.fixed_fees_pence),
    stripe_fees_pence: Number(row.stripe_fees_pence),
    fees_pending_count: row.fees_pending_count,
    fees_actual_count: row.fees_actual_count,
    disputed_pence: Number(row.disputed_pence),
    unsettled_count: row.unsettled_count,
  };
}

// Legacy helper: strictly centralized Stripe payments only.
async function sumCollectedInPeriod(storeId, periodStart, periodEnd, client) {
  const { rows } = await runner(client).query(
    `SELECT COALESCE(SUM(amount_pence), 0)::bigint AS total
       FROM payments
      WHERE store_id = $1
        AND gateway = 'stripe'
        AND status IN ('captured', 'partially_refunded', 'refunded')
        AND captured_at IS NOT NULL
        AND captured_at::date BETWEEN $2::date AND $3::date`,
    [storeId, periodStart, periodEnd]
  );
  return Number(rows[0].total);
}

async function summary(storeId, { from = null, to = null } = {}) {
  const payWhere = ['store_id = $1'];
  const payParams = [storeId];
  if (from) {
    payParams.push(from);
    payWhere.push(`created_at >= $${payParams.length}`);
  }
  if (to) {
    payParams.push(to);
    payWhere.push(`created_at <= $${payParams.length}`);
  }
  const payWhereSql = payWhere.join(' AND ');

  const { rows: statusRows } = await db.query(
    `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(amount_pence), 0)::bigint AS total_pence
       FROM payments
      WHERE ${payWhereSql}
      GROUP BY status`,
    payParams
  );
  const byStatus = {};
  for (const row of statusRows) {
    byStatus[row.status] = { count: row.count, total_pence: Number(row.total_pence) };
  }

  const { rows: methodRows } = await db.query(
    `SELECT method, COUNT(*)::int AS count, COALESCE(SUM(amount_pence), 0)::bigint AS total_pence
       FROM payments
      WHERE ${payWhereSql} AND status IN ('captured', 'partially_refunded', 'refunded')
      GROUP BY method`,
    payParams
  );
  const byMethod = {};
  for (const method of ['cash', 'card', 'online', 'wallet']) {
    byMethod[method] = { count: 0, total_pence: 0 };
  }
  for (const row of methodRows) {
    byMethod[row.method] = { count: row.count, total_pence: Number(row.total_pence) };
  }

  const refWhere = ['store_id = $1'];
  const refParams = [storeId];
  if (from) {
    refParams.push(from);
    refWhere.push(`created_at >= $${refParams.length}`);
  }
  if (to) {
    refParams.push(to);
    refWhere.push(`created_at <= $${refParams.length}`);
  }
  const refWhereSql = refWhere.join(' AND ');

  const { rows: [refunds] } = await db.query(
    `SELECT COALESCE(SUM(amount_pence), 0)::bigint AS total_pence, COUNT(*)::int AS count
       FROM refunds
      WHERE ${refWhereSql} AND status = 'processed'`,
    refParams
  );
  const { rows: [openRefunds] } = await db.query(
    `SELECT COUNT(*)::int AS count
       FROM refunds
      WHERE ${refWhereSql} AND status IN ('requested', 'approved')`,
    refParams
  );

  const capturedTotal = ['captured', 'partially_refunded', 'refunded'].reduce(
    (sum, status) => sum + (byStatus[status] ? byStatus[status].total_pence : 0),
    0
  );

  return {
    payments_total: statusRows.reduce((sum, row) => sum + row.count, 0),
    by_status: byStatus,
    by_method: byMethod,
    captured_total_pence: capturedTotal,
    pending_count: (byStatus.pending ? byStatus.pending.count : 0) + (byStatus.authorized ? byStatus.authorized.count : 0),
    failed_count: byStatus.failed ? byStatus.failed.count : 0,
    refunds_processed_pence: Number(refunds.total_pence),
    refunds_processed_count: refunds.count,
    refunds_open_count: openRefunds.count,
  };
}

module.exports = {
  create,
  findById,
  findByIdAny,
  findByIdForCustomer,
  findByOrder,
  findOpenByOrder,
  findByGatewayId,
  findByChargeId,
  findByIdempotencyKey,
  list,
  listAdmin,
  listUnsettledStripeInPeriod,
  listPendingFeePayments,
  reconciliationSummary,
  update,
  addTransaction,
  listTransactions,
  findTransactionByReference,
  sumCollectedInPeriod,
  summary,
};
