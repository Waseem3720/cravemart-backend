const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function list({ storeId, createdByType, createdById, status, priority, assignedTo, search, limit, offset }) {
  const where = [];
  const params = [];
  if (storeId) {
    params.push(storeId);
    where.push(`store_id = $${params.length}`);
  }
  if (createdByType) {
    params.push(createdByType);
    where.push(`created_by_type = $${params.length}`);
  }
  if (createdById) {
    params.push(createdById);
    where.push(`created_by_id = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (priority) {
    params.push(priority);
    where.push(`priority = $${params.length}`);
  }
  if (assignedTo) {
    params.push(assignedTo);
    where.push(`assigned_to = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(subject ILIKE $${params.length} OR category ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM support_tickets ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM support_tickets
      ${whereSql}
      ORDER BY updated_at DESC, created_at DESC, id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

async function findById(id, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM support_tickets WHERE id = $1',
    [id]
  );
  return rows[0] || null;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO support_tickets
       (store_id, subject, category, priority, status, created_by_type, created_by_id, assigned_to)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [
      data.store_id ?? null,
      data.subject,
      data.category ?? null,
      data.priority || 'normal',
      data.status || 'open',
      data.created_by_type,
      data.created_by_id ?? null,
      data.assigned_to ?? null,
    ]
  );
  return rows[0];
}

const UPDATABLE = ['subject', 'category', 'priority', 'status', 'assigned_to'];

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
    `UPDATE support_tickets SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function addMessage(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO support_ticket_messages (ticket_id, sender_type, sender_id, body)
     VALUES ($1,$2,$3,$4)
     RETURNING *`,
    [data.ticket_id, data.sender_type, data.sender_id ?? null, data.body]
  );
  return rows[0];
}

async function listMessages(ticketId, client) {
  const { rows } = await runner(client).query(
    `SELECT * FROM support_ticket_messages
      WHERE ticket_id = $1
      ORDER BY created_at ASC, id ASC`,
    [ticketId]
  );
  return rows;
}

async function touch(ticketId, client) {
  await runner(client).query(
    'UPDATE support_tickets SET updated_at = NOW() WHERE id = $1',
    [ticketId]
  );
}

async function summary(client) {
  const { rows: [row] } = await runner(client).query(
    `SELECT
       COUNT(*) FILTER (WHERE status = 'open')::int AS open_count,
       COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_count,
       COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved_count,
       COUNT(*) FILTER (WHERE status = 'closed')::int AS closed_count,
       COUNT(*) FILTER (WHERE status IN ('open', 'pending'))::int AS active_count
     FROM support_tickets`
  );
  return row;
}

module.exports = {
  list,
  findById,
  create,
  update,
  addMessage,
  listMessages,
  touch,
  summary,
};
