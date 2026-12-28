const net = require('net');
const db = require('../config/db');

async function log({ storeId = null, actorId = null, actorRole = null, actorEmail = null, event, subject = null, detail = {}, ip = null }, client) {
  const safeIp = ip && net.isIP(String(ip)) ? String(ip) : null;
  await (client || db).query(
    `INSERT INTO security_audit_logs (store_id, actor_id, actor_role, actor_email, event, subject, detail, ip_address)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [storeId, actorId, actorRole, actorEmail, event, subject, JSON.stringify(detail || {}), safeIp]
  );
}

async function list({ storeId, event, limit = 100, offset = 0 }) {
  const where = [];
  const params = [];
  if (storeId) {
    params.push(storeId);
    where.push(`store_id = $${params.length}`);
  }
  if (event) {
    params.push(event);
    where.push(`event = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalRes = await db.query(`SELECT COUNT(*)::int AS total FROM security_audit_logs ${whereSql}`, params);
  const { rows } = await db.query(
    `SELECT id, store_id, actor_id, actor_role, actor_email, event, subject, detail, ip_address, created_at
     FROM security_audit_logs ${whereSql}
     ORDER BY created_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  return { rows, total: totalRes.rows[0].total };
}

module.exports = { log, list };
