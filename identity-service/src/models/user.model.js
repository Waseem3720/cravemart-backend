const db = require('../config/db');

const USER_COLUMNS = `
  id, store_id, branch_id, full_name, email, phone, role, admin_role, permissions,
  status, token_version, mfa_enabled, last_login_at, created_at, updated_at
`;

const UPDATABLE = ['full_name', 'phone', 'role', 'admin_role', 'permissions', 'status', 'store_id', 'branch_id'];

function runner(client) {
  return client || db;
}

async function findById(id, client) {
  const { rows } = await runner(client).query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function findByIdWithPassword(id, client) {
  const { rows } = await runner(client).query(
    `SELECT ${USER_COLUMNS}, password_hash, mfa_secret, mfa_backup_codes FROM users WHERE id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function findByEmailWithPassword(email, client) {
  const { rows } = await runner(client).query(
    `SELECT ${USER_COLUMNS}, password_hash, mfa_secret, mfa_backup_codes FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
    [String(email || '').trim()]
  );
  return rows[0] || null;
}

async function emailInUse(email, excludeId = null, client) {
  const { rows } = await runner(client).query(
    'SELECT 1 FROM users WHERE LOWER(email) = LOWER($1) AND ($2::uuid IS NULL OR id <> $2) LIMIT 1',
    [String(email || '').trim(), excludeId]
  );
  return rows.length > 0;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO users (store_id, branch_id, full_name, email, phone, password_hash, role, admin_role, permissions, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, COALESCE($10, 'active'))
     RETURNING ${USER_COLUMNS}`,
    [
      data.store_id ?? null,
      data.branch_id ?? null,
      data.full_name,
      String(data.email).trim().toLowerCase(),
      data.phone ?? null,
      data.password_hash,
      data.role,
      data.admin_role ?? null,
      data.permissions !== undefined && data.permissions !== null ? JSON.stringify(data.permissions) : null,
      data.status ?? null,
    ]
  );
  return rows[0];
}

async function update(id, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      if (key === 'permissions') {
        params.push(patch[key] === null ? null : JSON.stringify(patch[key]));
        sets.push(`permissions = $${params.length}::jsonb`);
      } else {
        params.push(patch[key]);
        sets.push(`${key} = $${params.length}`);
      }
    }
  }
  if (sets.length === 0) return findById(id, client);
  params.push(id);
  const { rows } = await runner(client).query(
    `UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${USER_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function updatePassword(id, passwordHash, client) {
  const { rows } = await runner(client).query(
    `UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1 RETURNING ${USER_COLUMNS}`,
    [id, passwordHash]
  );
  return rows[0] || null;
}

async function bumpTokenVersion(id, client) {
  await runner(client).query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [id]);
}

async function updateLastLogin(id, client) {
  await runner(client).query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [id]);
}

async function list({ storeId, branchId, search, role, status, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) {
    params.push(storeId);
    where.push(`store_id = $${params.length}`);
  }
  if (branchId) {
    params.push(branchId);
    where.push(`branch_id = $${params.length}`);
  }
  if (role) {
    params.push(role);
    where.push(`role = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(full_name ILIKE $${params.length} OR email ILIKE $${params.length} OR phone ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM users ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${USER_COLUMNS} FROM users ${whereSql} ORDER BY created_at DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

module.exports = {
  USER_COLUMNS,
  findById,
  findByIdWithPassword,
  findByEmailWithPassword,
  emailInUse,
  create,
  update,
  updatePassword,
  bumpTokenVersion,
  updateLastLogin,
  list,
};
