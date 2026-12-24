const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function list({ storeId, status, from, to, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) {
    params.push(storeId);
    where.push(`store_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`issued_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`issued_at <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM invoices ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM invoices
      ${whereSql}
      ORDER BY issued_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findById(id, client) {
  const { rows } = await runner(client).query('SELECT * FROM invoices WHERE id = $1', [id]);
  return rows[0] || null;
}

async function findByNumber(invoiceNumber, client) {
  const { rows } = await runner(client).query(
    'SELECT id FROM invoices WHERE invoice_number = $1',
    [invoiceNumber]
  );
  return rows[0] || null;
}

async function findByStripeInvoiceId(stripeInvoiceId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM invoices WHERE stripe_invoice_id = $1 LIMIT 1',
    [stripeInvoiceId]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO invoices
       (store_id, subscription_id, invoice_number, amount_pence, tax_pence, total_pence,
        status, issued_at, due_at, paid_at, pdf_url,
        stripe_invoice_id, stripe_payment_intent_id, stripe_hosted_invoice_url, stripe_environment, failure_reason)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     RETURNING *`,
    [
      data.store_id,
      data.subscription_id ?? null,
      data.invoice_number,
      data.amount_pence,
      data.tax_pence,
      data.total_pence,
      data.status,
      data.issued_at,
      data.due_at ?? null,
      data.paid_at ?? null,
      data.pdf_url ?? null,
      data.stripe_invoice_id ?? null,
      data.stripe_payment_intent_id ?? null,
      data.stripe_hosted_invoice_url ?? null,
      data.stripe_environment ?? null,
      data.failure_reason ?? null,
    ]
  );
  return rows[0];
}

const UPDATABLE = [
  'amount_pence',
  'tax_pence',
  'total_pence',
  'status',
  'due_at',
  'paid_at',
  'pdf_url',
  'subscription_id',
  'stripe_invoice_id',
  'stripe_payment_intent_id',
  'stripe_hosted_invoice_url',
  'stripe_environment',
  'failure_reason',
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
    `UPDATE invoices SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function summary(client) {
  const { rows: [row] } = await runner(client).query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'open')::int AS open_count,
       COALESCE(SUM(total_pence) FILTER (WHERE status = 'open'), 0)::bigint AS open_total_pence,
       COUNT(*) FILTER (WHERE status = 'overdue')::int AS overdue_count,
       COALESCE(SUM(total_pence) FILTER (WHERE status = 'overdue'), 0)::bigint AS overdue_total_pence,
       COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_count,
       COALESCE(SUM(total_pence) FILTER (WHERE status = 'paid' AND paid_at >= date_trunc('month', NOW())), 0)::bigint AS paid_this_month_pence
     FROM invoices`
  );
  return {
    open_count: row.open_count,
    open_total_pence: Number(row.open_total_pence),
    overdue_count: row.overdue_count,
    overdue_total_pence: Number(row.overdue_total_pence),
    paid_count: row.paid_count,
    paid_this_month_pence: Number(row.paid_this_month_pence),
  };
}

module.exports = {
  list,
  findById,
  findByNumber,
  findByStripeInvoiceId,
  create,
  update,
  summary,
};
