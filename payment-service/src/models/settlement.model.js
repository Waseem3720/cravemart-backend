const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO store_settlements
       (store_id, period_start, period_end,
        gross_pence, commission_pence, fixed_fees_pence, stripe_fees_pence,
        refunds_pence, commission_reversals_pence, fixed_fee_reversals_pence,
        disputes_pence, adjustments_pence, net_pence,
        status, payout_method, settlement_source, created_by, note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending',$14,$15,$16,$17)
     RETURNING *`,
    [
      data.store_id,
      data.period_start,
      data.period_end,
      data.gross_pence ?? 0,
      data.commission_pence ?? 0,
      data.fixed_fees_pence ?? 0,
      data.stripe_fees_pence ?? 0,
      data.refunds_pence ?? 0,
      data.commission_reversals_pence ?? 0,
      data.fixed_fee_reversals_pence ?? 0,
      data.disputes_pence ?? 0,
      data.adjustments_pence ?? 0,
      data.net_pence ?? 0,
      data.payout_method || 'manual_recorded',
      data.settlement_source || 'stripe_centralized',
      data.created_by ?? null,
      data.note ?? null,
    ]
  );
  return rows[0];
}

async function findByIdAny(id, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM store_settlements WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [id]
  );
  return rows[0] || null;
}

async function findById(id, storeId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM store_settlements WHERE id = $1 AND store_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, storeId]
  );
  return rows[0] || null;
}

async function list({ storeId, status, limit, offset }) {
  const where = ['store_id = $1'];
  const params = [storeId];
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  const whereSql = where.join(' AND ');
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM store_settlements WHERE ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM store_settlements
      WHERE ${whereSql}
      ORDER BY period_end DESC, created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findByPeriod(storeId, periodStart, periodEnd, client) {
  const { rows } = await runner(client).query(
    `SELECT id FROM store_settlements
      WHERE store_id = $1 AND period_start = $2::date AND period_end = $3::date AND status <> 'failed'
      LIMIT 1`,
    [storeId, periodStart, periodEnd]
  );
  return rows[0] || null;
}

async function listAdmin({ storeId, status, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) { params.push(storeId); where.push(`store_id = $${params.length}`); }
  if (status) { params.push(status); where.push(`status = $${params.length}`); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM store_settlements ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM store_settlements ${whereSql} ORDER BY period_end DESC, created_at DESC, id DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findOverlappingPeriod(storeId, periodStart, periodEnd, client) {
  const { rows } = await runner(client).query(
    `SELECT id, period_start, period_end FROM store_settlements
      WHERE store_id = $1
        AND status <> 'failed'
        AND period_start <= $3::date
        AND period_end >= $2::date
      LIMIT 1`,
    [storeId, periodStart, periodEnd]
  );
  return rows[0] || null;
}

async function insertLineItem(item, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO settlement_line_items
       (settlement_id, store_id, item_type, payment_id, refund_id, order_id,
        gross_pence, commission_pence, fixed_fee_pence, stripe_fee_pence,
        refund_pence, commission_reversal_pence, fixed_fee_reversal_pence,
        dispute_pence, adjustment_pence, net_impact_pence, description)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     RETURNING *`,
    [
      item.settlement_id,
      item.store_id,
      item.item_type,
      item.payment_id ?? null,
      item.refund_id ?? null,
      item.order_id ?? null,
      item.gross_pence ?? 0,
      item.commission_pence ?? 0,
      item.fixed_fee_pence ?? 0,
      item.stripe_fee_pence ?? 0,
      item.refund_pence ?? 0,
      item.commission_reversal_pence ?? 0,
      item.fixed_fee_reversal_pence ?? 0,
      item.dispute_pence ?? 0,
      item.adjustment_pence ?? 0,
      item.net_impact_pence ?? 0,
      item.description ?? null,
    ]
  );
  return rows[0];
}

async function listLineItems(settlementId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM settlement_line_items
      WHERE settlement_id = $1
      ORDER BY created_at ASC, id ASC`,
    [settlementId]
  );
  return rows;
}

async function update(id, storeId, patch, client) {
  const sets = [];
  const params = [];
  for (const key of ['status', 'paid_at', 'approved_by', 'approved_at', 'reference', 'note', 'payout_method']) {
    if (patch[key] !== undefined) {
      params.push(patch[key]);
      sets.push(`${key} = $${params.length}`);
    }
  }
  if (sets.length === 0) return findById(id, storeId, client);
  params.push(id, storeId);
  const { rows } = await runner(client).query(
    `UPDATE store_settlements SET ${sets.join(', ')}
      WHERE id = $${params.length - 1} AND store_id = $${params.length}
      RETURNING *`,
    params
  );
  return rows[0] || null;
}

module.exports = {
  create,
  findById,
  findByIdAny,
  list,
  listAdmin,
  findByPeriod,
  findOverlappingPeriod,
  insertLineItem,
  listLineItems,
  update,
};
