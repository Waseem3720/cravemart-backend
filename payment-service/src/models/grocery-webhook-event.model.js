const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function claimEvent({ id, eventType, environment = 'test', objectId = null, paymentId = null }, client) {
  const { rowCount } = await runner(client).query(
    `INSERT INTO stripe_grocery_webhook_events
       (id, event_type, environment, object_id, payment_id, status)
     VALUES ($1, $2, $3, $4, $5, 'processed')
     ON CONFLICT (id) DO NOTHING`,
    [id, eventType, environment, objectId, paymentId]
  );
  return rowCount === 1;
}

async function updateEvent(id, { status, errorMessage = null, paymentId = undefined }, client) {
  const sets = ['status = $2', 'error_message = $3'];
  const params = [id, status, errorMessage ? String(errorMessage).slice(0, 500) : null];
  if (paymentId !== undefined) {
    params.push(paymentId);
    sets.push(`payment_id = $${params.length}`);
  }
  const { rows } = await runner(client).query(
    `UPDATE stripe_grocery_webhook_events SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function runIdempotentEvent(meta, fn) {
  return db.withTransaction(async (client) => {
    const claimed = await claimEvent(meta, client);
    if (!claimed) {
      return { received: true, handled: false, duplicate: true, event_id: meta.id };
    }
    const result = await fn(client);
    if (result && result.handled === false && result.reason) {
      await updateEvent(meta.id, { status: 'ignored', errorMessage: result.reason, paymentId: result.payment_id }, client);
    } else if (result && result.payment_id) {
      await updateEvent(meta.id, { status: 'processed', paymentId: result.payment_id }, client);
    }
    return result;
  });
}

async function list({ eventType, status, environment, limit, offset }) {
  const where = [];
  const params = [];
  if (eventType) {
    params.push(eventType);
    where.push(`event_type = $${params.length}`);
  }
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (environment) {
    params.push(environment);
    where.push(`environment = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(
    `SELECT COUNT(*)::int AS total FROM stripe_grocery_webhook_events ${whereSql}`,
    params
  );
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT * FROM stripe_grocery_webhook_events
      ${whereSql}
      ORDER BY processed_at DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

module.exports = { claimEvent, updateEvent, runIdempotentEvent, list };
