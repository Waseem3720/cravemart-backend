const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO audit_logs
       (store_id, actor_type, actor_id, action, entity_type, entity_id, metadata, ip_address)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
     RETURNING *`,
    [
      data.store_id ?? null,
      data.actor_type ?? null,
      data.actor_id ?? null,
      data.action,
      data.entity_type ?? null,
      data.entity_id ?? null,
      JSON.stringify(data.metadata || {}),
      data.ip_address ?? null,
    ]
  );
  return rows[0];
}

async function list({ storeId, actorType, actorId, action, entityType, from, to, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) {
    params.push(storeId);
    where.push(`store_id = $${params.length}`);
  }
  if (actorType) {
    params.push(actorType);
    where.push(`actor_type = $${params.length}`);
  }
  if (actorId) {
    params.push(actorId);
    where.push(`actor_id = $${params.length}`);
  }
  if (action) {
    const escaped = String(action).trim().replace(/[\\%_]/g, '\\$&');
    params.push(`%${escaped}%`);
    where.push(`action ILIKE $${params.length} ESCAPE '\\'`);
  }
  if (entityType) {
    params.push(entityType);
    where.push(`entity_type = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`created_at >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`created_at <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM audit_logs ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM audit_logs
      ${whereSql}
      ORDER BY created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

module.exports = { create, list };
