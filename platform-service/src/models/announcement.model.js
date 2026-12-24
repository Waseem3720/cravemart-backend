const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function listAll({ audience, isActive, limit, offset }) {
  const where = [];
  const params = [];
  if (audience) {
    params.push(audience);
    where.push(`audience = $${params.length}`);
  }
  if (isActive !== undefined) {
    params.push(isActive);
    where.push(`is_active = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM announcements ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM announcements
      ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findById(id, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM announcements WHERE id = $1',
    [id]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO announcements
       (title, body, audience, is_active, starts_at, ends_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [
      data.title,
      data.body,
      data.audience || 'stores',
      data.is_active !== false,
      data.starts_at ?? null,
      data.ends_at ?? null,
      data.created_by ?? null,
    ]
  );
  return rows[0];
}

const UPDATABLE = ['title', 'body', 'audience', 'is_active', 'starts_at', 'ends_at'];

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
    `UPDATE announcements SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function remove(id, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM announcements WHERE id = $1',
    [id]
  );
  return rowCount > 0;
}

async function listActive(audience, client) {
  const where = [
    'is_active = TRUE',
    '(starts_at IS NULL OR starts_at <= NOW())',
    '(ends_at IS NULL OR ends_at >= NOW())',
  ];
  const params = [];
  if (audience) {
    params.push(audience);
    where.push(`(audience = $${params.length} OR audience = 'all')`);
  }
  const { rows } = await runner(client).query(
    `SELECT * FROM announcements
      WHERE ${where.join(' AND ')}
      ORDER BY created_at DESC, id DESC`,
    params
  );
  return rows;
}

module.exports = { listAll, findById, create, update, remove, listActive };
