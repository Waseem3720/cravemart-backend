const db = require('../config/db');

async function listByStore(storeId) {
  const { rows } = await db.query(
    'SELECT id, store_id, provider, is_enabled, config, updated_at FROM store_integrations WHERE store_id = $1 ORDER BY provider ASC',
    [storeId]
  );
  return rows;
}

async function findByProvider(storeId, provider) {
  const { rows } = await db.query(
    'SELECT id, store_id, provider, is_enabled, config, updated_at FROM store_integrations WHERE store_id = $1 AND provider = $2',
    [storeId, provider]
  );
  return rows[0] || null;
}

async function upsert(storeId, provider, { is_enabled, config }) {
  const { rows } = await db.query(
    `INSERT INTO store_integrations (store_id, provider, is_enabled, config)
     VALUES ($1, $2, COALESCE($3, FALSE), COALESCE($4, '{}'::jsonb))
     ON CONFLICT (store_id, provider) DO UPDATE
       SET is_enabled = COALESCE(EXCLUDED.is_enabled, store_integrations.is_enabled),
           config = EXCLUDED.config,
           updated_at = NOW()
     RETURNING id, store_id, provider, is_enabled, config, updated_at`,
    [storeId, provider, is_enabled ?? null, JSON.stringify(config || {})]
  );
  return rows[0];
}

module.exports = { listByStore, findByProvider, upsert };
