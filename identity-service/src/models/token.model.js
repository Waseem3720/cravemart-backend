const db = require('../config/db');

// ---------- Refresh / session tokens ----------

async function createRefreshToken(data, client) {
  const { rows } = await (client || db).query(
    `INSERT INTO auth_tokens (actor_type, actor_id, token_hash, ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, actor_type, actor_id, expires_at, created_at`,
    [
      data.actor_type,
      data.actor_id,
      data.token_hash,
      data.ip_address || null,
      data.user_agent ? String(data.user_agent).slice(0, 500) : null,
      data.expires_at,
    ]
  );
  return rows[0];
}

async function findTokenByHash(tokenHash) {
  const { rows } = await db.query(
    `SELECT id, actor_type, actor_id, token_hash, expires_at, revoked_at, created_at
       FROM auth_tokens WHERE token_hash = $1 LIMIT 1`,
    [tokenHash]
  );
  return rows[0] || null;
}

async function revokeTokenById(id) {
  const { rows } = await db.query(
    'UPDATE auth_tokens SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL RETURNING id',
    [id]
  );
  return rows[0] || null;
}

async function revokeTokenByHash(tokenHash) {
  const { rows } = await db.query(
    'UPDATE auth_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id',
    [tokenHash]
  );
  return rows[0] || null;
}

async function revokeAllForActor(actorType, actorId) {
  await db.query(
    'UPDATE auth_tokens SET revoked_at = NOW() WHERE actor_type = $1 AND actor_id = $2 AND revoked_at IS NULL',
    [actorType, actorId]
  );
}

// ---------- OTP codes ----------

async function createOtp(data) {
  const { rows } = await db.query(
    `INSERT INTO otp_codes (target, purpose, code_hash, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, target, purpose, expires_at, created_at`,
    [data.target, data.purpose, data.code_hash, data.expires_at]
  );
  return rows[0];
}

async function invalidateActiveOtps(target, purpose) {
  await db.query(
    'UPDATE otp_codes SET used_at = NOW() WHERE target = $1 AND purpose = $2 AND used_at IS NULL',
    [target, purpose]
  );
}

async function findLatestOtp(target, purpose) {
  const { rows } = await db.query(
    `SELECT id, target, purpose, code_hash, expires_at, used_at
       FROM otp_codes
      WHERE target = $1 AND purpose = $2 AND used_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [target, purpose]
  );
  return rows[0] || null;
}

async function markOtpUsed(id) {
  await db.query('UPDATE otp_codes SET used_at = NOW() WHERE id = $1', [id]);
}

module.exports = {
  createRefreshToken,
  findTokenByHash,
  revokeTokenById,
  revokeTokenByHash,
  revokeAllForActor,
  createOtp,
  invalidateActiveOtps,
  findLatestOtp,
  markOtpUsed,
};
