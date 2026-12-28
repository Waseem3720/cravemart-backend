const crypto = require('crypto');
const net = require('net');
const config = require('../config/config');
const tokenModel = require('../models/token.model');
const userModel = require('../models/user.model');
const customerModel = require('../models/customer.model');
const riderModel = require('../models/rider.model');
const storeModel = require('../models/store.model');
const { signAccessToken, expiresInSeconds } = require('../utils/jwt');
const { storeSummary, actorView } = require('../utils/views');
const HttpError = require('../utils/http-error');

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function newRefreshToken() {
  return crypto.randomBytes(48).toString('hex');
}

function assertStoreUsable(store) {
  if (!store) throw new HttpError(401, 'STORE_NOT_FOUND', 'Store not found.');
  if (store.status === 'suspended' || store.status === 'closed') {
    throw new HttpError(403, 'STORE_UNAVAILABLE', 'This store is not available.');
  }
}

// Loads the actor and checks it can still sign in. Used on refresh and session calls.
async function resolveActor(actorType, actorId) {
  let actor;
  let store = null;

  if (actorType === 'user') {
    actor = await userModel.findById(actorId);
    if (!actor) throw new HttpError(401, 'ACTOR_NOT_FOUND', 'Account not found.');
    if (actor.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is not active.');
    }
    if (actor.store_id) {
      store = await storeModel.findById(actor.store_id);
      assertStoreUsable(store);
    }
    return { actor, store };
  }

  if (actorType === 'customer') {
    actor = await customerModel.findById(actorId);
    if (!actor) throw new HttpError(401, 'ACTOR_NOT_FOUND', 'Account not found.');
    if (actor.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_BLOCKED', 'This account is blocked.');
    }
    store = await storeModel.findById(actor.store_id);
    assertStoreUsable(store);
    return { actor, store };
  }

  if (actorType === 'rider') {
    actor = await riderModel.findById(actorId);
    if (!actor) throw new HttpError(401, 'ACTOR_NOT_FOUND', 'Account not found.');
    if (actor.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is not active.');
    }
    store = await storeModel.findById(actor.store_id);
    assertStoreUsable(store);
    return { actor, store };
  }

  throw new HttpError(401, 'INVALID_ACTOR', 'Unknown account type.');
}

async function issueTokens(actorType, actor, store, meta = {}) {
  const refreshToken = newRefreshToken();
  const expiresAt = new Date(Date.now() + config.jwt.refreshExpiresInDays * 24 * 60 * 60 * 1000);

  await tokenModel.createRefreshToken({
    actor_type: actorType,
    actor_id: actor.id,
          token_hash: hashToken(refreshToken),
      ip_address: meta.ip && net.isIP(String(meta.ip)) ? String(meta.ip) : null,
    user_agent: meta.userAgent || null,
    expires_at: expiresAt,
  });

  const claims = {
    sub: actor.id,
    actor_type: actorType,
    store_id: actor.store_id || null,
    email: actor.email || null,
    full_name: actor.full_name || null,
  };
  if (actorType === 'user') {
    claims.role = actor.role;
    claims.branch_id = actor.branch_id || null;
    claims.tv = actor.token_version ?? 0;
    if (actor.role === 'platform_admin') {
      claims.admin_role = actor.admin_role || 'owner';
      claims.permissions = actor.permissions ?? 'ALL';
    }
  }

  return {
    access_token: signAccessToken(claims),
    refresh_token: refreshToken,
    token_type: 'Bearer',
    expires_in: expiresInSeconds(),
    actor_type: actorType,
    user: actorView(actor),
    store: storeSummary(store),
  };
}

// One-time use refresh: the old token is revoked and a new pair is returned.
async function rotateRefreshToken(rawToken, meta = {}) {
  if (!rawToken || typeof rawToken !== 'string') {
    throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is not valid or has expired.');
  }
  const hash = hashToken(rawToken);
  const existing = await tokenModel.findTokenByHash(hash);
  if (
    !existing ||
    existing.revoked_at ||
    new Date(existing.expires_at).getTime() <= Date.now()
  ) {
    throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is not valid or has expired.');
  }

  const revoked = await tokenModel.revokeTokenById(existing.id);
  if (!revoked) {
    throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is not valid or has expired.');
  }

  const { actor, store } = await resolveActor(existing.actor_type, existing.actor_id);
  return issueTokens(existing.actor_type, actor, store, meta);
}

async function revokeRefreshToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return false;
  const revoked = await tokenModel.revokeTokenByHash(hashToken(rawToken));
  return Boolean(revoked);
}

async function revokeAllForActor(actorType, actorId) {
  await tokenModel.revokeAllForActor(actorType, actorId);
}

module.exports = {
  hashToken,
  assertStoreUsable,
  resolveActor,
  issueTokens,
  rotateRefreshToken,
  revokeRefreshToken,
  revokeAllForActor,
};
