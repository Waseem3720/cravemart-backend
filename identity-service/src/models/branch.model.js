const db = require('../config/db');

const BRANCH_COLUMNS = `
  id, store_id, name, code, branch_type, email, phone,
  address_line1, address_line2, city, postcode,
  is_default, status, services, dash_widgets, settings,
  created_at, updated_at
`;

const UPDATABLE = [
  'name', 'code', 'branch_type', 'email', 'phone',
  'address_line1', 'address_line2', 'city', 'postcode',
  'status', 'services', 'dash_widgets', 'settings',
];
const JSONB_FIELDS = new Set(['services', 'dash_widgets', 'settings']);

function runner(client) {
  return client || db;
}

async function listByStore(storeId, client) {
  const { rows } = await runner(client).query(
    `SELECT ${BRANCH_COLUMNS} FROM branches WHERE store_id = $1 ORDER BY is_default DESC, created_at ASC`,
    [storeId]
  );
  return rows;
}

async function countByStore(storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT COUNT(*)::int AS count FROM branches WHERE store_id = $1',
    [storeId]
  );
  return rows[0].count;
}

async function findById(storeId, id, client) {
  const { rows } = await runner(client).query(
    `SELECT ${BRANCH_COLUMNS} FROM branches WHERE store_id = $1 AND id = $2`,
    [storeId, id]
  );
  return rows[0] || null;
}

async function findByIdGlobal(id, client) {
  const { rows } = await runner(client).query(
    `SELECT ${BRANCH_COLUMNS} FROM branches WHERE id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO branches
       (store_id, name, code, branch_type, email, phone, address_line1, address_line2,
        city, postcode, is_default, status, services, dash_widgets, settings)
     VALUES ($1,$2,$3,COALESCE($4,'store'),$5,$6,$7,$8,$9,$10,COALESCE($11,FALSE),COALESCE($12,'active'),
             $13::jsonb,$14::jsonb,COALESCE($15,'{}'::jsonb))
     RETURNING ${BRANCH_COLUMNS}`,
    [
      data.store_id,
      data.name,
      data.code ?? null,
      data.branch_type ?? null,
      data.email ?? null,
      data.phone ?? null,
      data.address_line1 ?? null,
      data.address_line2 ?? null,
      data.city ?? null,
      data.postcode ?? null,
      data.is_default ?? false,
      data.status ?? null,
      data.services !== undefined && data.services !== null ? JSON.stringify(data.services) : null,
      data.dash_widgets !== undefined && data.dash_widgets !== null ? JSON.stringify(data.dash_widgets) : null,
      data.settings ? JSON.stringify(data.settings) : null,
    ]
  );
  return rows[0];
}

async function update(storeId, id, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      const isJson = JSONB_FIELDS.has(key);
      params.push(isJson && patch[key] !== null ? JSON.stringify(patch[key]) : patch[key]);
      const cast = isJson && patch[key] !== null ? '::jsonb' : '';
      sets.push(`${key} = $${params.length}${cast}`);
    }
  }
  if (sets.length === 0) return findById(storeId, id, client);
  params.push(storeId, id);
  const { rows } = await runner(client).query(
    `UPDATE branches SET ${sets.join(', ')} WHERE store_id = $${params.length - 1} AND id = $${params.length} RETURNING ${BRANCH_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function deleteById(storeId, id, client) {
  const { rows } = await runner(client).query(
    'DELETE FROM branches WHERE store_id = $1 AND id = $2 RETURNING id, name',
    [storeId, id]
  );
  return rows[0] || null;
}

module.exports = {
  BRANCH_COLUMNS,
  listByStore,
  countByStore,
  findById,
  findByIdGlobal,
  create,
  update,
  deleteById,
};
