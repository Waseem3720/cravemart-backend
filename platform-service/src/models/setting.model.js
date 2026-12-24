const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function listAll(client) {
  const { rows } = await runner(client).query(
    'SELECT key, value, updated_by, updated_at FROM platform_settings ORDER BY key ASC'
  );
  return rows;
}

async function get(key, client) {
  const { rows } = await runner(client).query(
    'SELECT key, value, updated_by, updated_at FROM platform_settings WHERE key = $1',
    [key]
  );
  return rows[0] || null;
}

async function upsert(key, value, updatedBy, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO platform_settings (key, value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING key, value, updated_by, updated_at`,
    [key, JSON.stringify(value), updatedBy ?? null]
  );
  return rows[0];
}

async function remove(key, client) {
  const { rowCount } = await runner(client).query(
    'DELETE FROM platform_settings WHERE key = $1',
    [key]
  );
  return rowCount > 0;
}

module.exports = { listAll, get, upsert, remove };
