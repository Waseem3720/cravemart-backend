const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function list({ activeOnly, search, limit, offset }) {
  const where = [];
  const params = [];
  if (activeOnly) where.push('is_active = TRUE');
  if (search) {
    params.push(`%${search}%`);
    where.push(`(name ILIKE $${params.length} OR code ILIKE $${params.length} OR description ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM plans ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM plans
      ${whereSql}
      ORDER BY sort_order ASC, monthly_price_pence ASC, name ASC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findById(id, client) {
  const { rows } = await runner(client).query('SELECT * FROM plans WHERE id = $1', [id]);
  return rows[0] || null;
}

async function findByCode(code, client) {
  const { rows } = await runner(client).query(
    'SELECT id FROM plans WHERE LOWER(code) = LOWER($1)',
    [code]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO plans
       (code, name, plan_type, description, monthly_price_pence, yearly_price_pence,
        trial_days, is_popular, commission_bps,
        max_products, max_users, max_riders, max_branches, max_terminals,
        features, is_active, sort_order)
     VALUES ($1,$2,COALESCE($3,'store'),$4,$5,$6,COALESCE($7,14),COALESCE($8,FALSE),COALESCE($9,0),
             $10,$11,$12,COALESCE($13,1),COALESCE($14,1),$15::jsonb,$16,$17)
     RETURNING *`,
    [
      data.code,
      data.name,
      data.plan_type ?? null,
      data.description ?? null,
      data.monthly_price_pence,
      data.yearly_price_pence,
      data.trial_days ?? 14,
      Boolean(data.is_popular),
      data.commission_bps ?? 0,
      data.max_products ?? null,
      data.max_users ?? null,
      data.max_riders ?? null,
      data.max_branches ?? 1,
      data.max_terminals ?? 1,
      JSON.stringify(data.features || []),
      data.is_active !== false,
      data.sort_order ?? 0,
    ]
  );
  return rows[0];
}

const UPDATABLE = [
  'code',
  'name',
  'plan_type',
  'description',
  'monthly_price_pence',
  'yearly_price_pence',
  'trial_days',
  'is_popular',
  'commission_bps',
  'max_products',
  'max_users',
  'max_riders',
  'max_branches',
  'max_terminals',
  'is_active',
  'sort_order',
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
  if (patch.features !== undefined) {
    params.push(JSON.stringify(patch.features));
    sets.push(`features = $${params.length}::jsonb`);
  }
  if (sets.length === 0) return findById(id, client);
  params.push(id);
  const { rows } = await runner(client).query(
    `UPDATE plans SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function remove(id, client) {
  const { rowCount } = await runner(client).query('DELETE FROM plans WHERE id = $1', [id]);
  return rowCount > 0;
}

async function countSubscriptions(planId, client) {
  const { rows } = await runner(client).query(
    'SELECT COUNT(*)::int AS total FROM subscriptions WHERE plan_id = $1',
    [planId]
  );
  return rows[0].total;
}

module.exports = { list, findById, findByCode, create, update, remove, countSubscriptions };
