const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function findById(id, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM stripe_webhook_events WHERE id = $1',
    [id]
  );
  return rows[0] || null;
}

// Atomically claims a webhook event ID. Returns true if newly inserted, false if duplicate.
async function claimEvent({ id, eventType, environment, objectId = null }, client) {
  const { rowCount } = await runner(client).query(
    `INSERT INTO stripe_webhook_events (id, event_type, environment, object_id, status)
     VALUES ($1, $2, $3, $4, 'processed')
     ON CONFLICT (id) DO NOTHING`,
    [id, eventType, environment, objectId]
  );
  return rowCount === 1;
}

async function updateStatus(id, status, errorMessage = null, client) {
  const { rows } = await runner(client).query(
    `UPDATE stripe_webhook_events
        SET status = $2, error_message = $3
      WHERE id = $1
      RETURNING *`,
    [id, status, errorMessage ? String(errorMessage).slice(0, 500) : null]
  );
  return rows[0] || null;
}

async function removeClaim(id, client) {
  await runner(client).query('DELETE FROM stripe_webhook_events WHERE id = $1', [id]);
}

module.exports = { findById, claimEvent, updateStatus, removeClaim };
