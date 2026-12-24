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
       (code, name, description, monthly_price_pence, yearly_price_pence,
        max_products, max_users, max_riders, features, is_active, sort_order)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)
     RETURNING *`,
    [
      data.code,
      data.name,
      data.description ?? null,
      data.monthly_price_pence,
      data.yearly_price_pence,
      data.max_products ?? null,
      data.max_users ?? null,
      data.max_riders ?? null,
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
  'description',
  'monthly_price_pence',
  'yearly_price_pence',
  'max_products',
  'max_users',
  'max_riders',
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
