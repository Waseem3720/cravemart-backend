const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const express = require('express');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth.middleware');
const asyncHandler = require('../utils/async-handler');
const { ok } = require('../utils/response');
const HttpError = require('../utils/http-error');
const { encryptSecret, decryptSecret } = require('../utils/crypto');

const router = express.Router();

const BASE32_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function toBase32(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHA[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHA[(value << (5 - bits)) & 31];
  return out;
}

function fromBase32(str) {
  const clean = String(str || '').toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHA.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpCode(secretBase32, offsetSteps = 0) {
  const key = fromBase32(secretBase32);
  const counter = Math.floor(Date.now() / 30000) + offsetSteps;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1000000);
  return String(code).padStart(6, '0');
}

function verifyTotp(secretBase32, code) {
  const input = String(code || '').trim();
  if (!/^\d{6}$/.test(input)) return false;
  return [-1, 0, 1].some((step) => {
    const expected = totpCode(secretBase32, step);
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(input));
  });
}

function generateBackupCodes(count = 8) {
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    codes.push(crypto.randomBytes(4).toString('hex').toUpperCase());
  }
  return codes;
}

const { verifyAccessToken } = require('../utils/jwt');
const userModel = require('../models/user.model');
const storeModel = require('../models/store.model');
const tokenService = require('../services/token.service');

// Public: complete login MFA challenge with TOTP or backup code.
router.post('/verify', asyncHandler(async (req, res) => {
  const mfaToken = String(req.body.mfa_token || '').trim();
  const code = String(req.body.code || '').trim();
  if (!mfaToken || !code) {
    throw HttpError.badRequest('mfa_token and code are required.');
  }

  let claims;
  try {
    claims = verifyAccessToken(mfaToken);
  } catch {
    throw HttpError.unauthorized('MFA session expired. Please sign in again.');
  }
  if (claims.purpose !== 'mfa_challenge' || claims.actor_type !== 'user' || !claims.sub) {
    throw HttpError.unauthorized('Invalid MFA challenge token.');
  }

  const user = await userModel.findByIdWithPassword(claims.sub);
  if (!user || user.status !== 'active') {
    throw HttpError.unauthorized('Account not found or inactive.');
  }
  if ((claims.tv ?? 0) !== (user.token_version ?? 0)) {
    throw HttpError.unauthorized('MFA challenge is no longer valid. Please sign in again.');
  }
  if (!user.mfa_enabled || !user.mfa_secret) {
    throw HttpError.badRequest('MFA is not enabled on this account.');
  }

  let verified = false;
  const secret = decryptSecret(user.mfa_secret);
  if (secret && verifyTotp(secret, code)) {
    verified = true;
  } else {
    const normalized = code.replace(/[\s-]/g, '').toUpperCase();
    const backups = Array.isArray(user.mfa_backup_codes) ? user.mfa_backup_codes : [];
    let matchIdx = -1;
    for (let i = 0; i < backups.length; i += 1) {
      if (await bcrypt.compare(normalized, backups[i])) {
        matchIdx = i;
        break;
      }
    }
    if (matchIdx !== -1) {
      const remaining = backups.filter((_, i) => i !== matchIdx);
      await db.query('UPDATE users SET mfa_backup_codes = $2::jsonb WHERE id = $1', [user.id, JSON.stringify(remaining)]);
      verified = true;
    }
  }

  if (!verified) {
    throw HttpError.unauthorized('Invalid authenticator or backup code.');
  }

  let store = null;
  if (user.store_id) {
    store = await storeModel.findById(user.store_id);
    tokenService.assertStoreUsable(store);
  }
  await userModel.updateLastLogin(user.id);
  const tokens = await tokenService.issueTokens('user', user, store, {
    ip: req.ip || null,
    userAgent: req.headers['user-agent'] || null,
  });
  return ok(res, tokens);
}));

router.use(requireAuth, requireRole('platform_admin'));

router.get('/status', asyncHandler(async (req, res) => {
  const { rows } = await db.query('SELECT mfa_enabled, mfa_secret, mfa_backup_codes FROM users WHERE id = $1', [req.auth.id]);
  const u = rows[0];
  if (!u) throw HttpError.notFound('User not found.');
  return ok(res, {
    enabled: Boolean(u.mfa_enabled),
    pending_enroll: !u.mfa_enabled && Boolean(u.mfa_secret),
    backup_codes_remaining: Array.isArray(u.mfa_backup_codes) ? u.mfa_backup_codes.length : 0,
  });
}));

router.post('/enroll', asyncHandler(async (req, res) => {
  if (req.auth.impersonating) throw HttpError.forbidden('Cannot enroll MFA while impersonating.');
  const { rows } = await db.query('SELECT email, mfa_enabled FROM users WHERE id = $1', [req.auth.id]);
  const u = rows[0];
  if (!u) throw HttpError.notFound('User not found.');
  if (u.mfa_enabled) throw HttpError.conflict('MFA is already enabled.');

  const secret = toBase32(crypto.randomBytes(20));
  await db.query('UPDATE users SET mfa_secret = $2 WHERE id = $1', [req.auth.id, encryptSecret(secret)]);
  const issuer = encodeURIComponent('CraveMart');
  const label = encodeURIComponent(`CraveMart:${u.email}`);
  return ok(res, { secret, otpauth_url: `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}` });
}));

router.post('/confirm', asyncHandler(async (req, res) => {
  const { rows } = await db.query('SELECT mfa_enabled, mfa_secret FROM users WHERE id = $1', [req.auth.id]);
  const u = rows[0];
  if (!u || !u.mfa_secret) throw HttpError.badRequest('Start MFA enrollment first.');
  const secret = decryptSecret(u.mfa_secret);
  if (!secret || !verifyTotp(secret, req.body.code)) {
    throw HttpError.unauthorized('Invalid authenticator code.');
  }
  const plainCodes = generateBackupCodes(8);
  const hashedCodes = await Promise.all(plainCodes.map((c) => bcrypt.hash(c, 8)));
  await db.query('UPDATE users SET mfa_enabled = TRUE, mfa_backup_codes = $2::jsonb WHERE id = $1', [req.auth.id, JSON.stringify(hashedCodes)]);
  return ok(res, { enabled: true, backup_codes: plainCodes });
}));

router.post('/disable', asyncHandler(async (req, res) => {
  const { rows } = await db.query('SELECT password_hash, mfa_secret FROM users WHERE id = $1', [req.auth.id]);
  const u = rows[0];
  if (!u) throw HttpError.notFound('User not found.');
  const pwOk = await bcrypt.compare(String(req.body.password || ''), u.password_hash);
  if (!pwOk) throw HttpError.unauthorized('Password is incorrect.');
  if (u.mfa_secret && !verifyTotp(decryptSecret(u.mfa_secret), req.body.code)) {
    throw HttpError.unauthorized('Invalid authenticator code.');
  }
  await db.query(`UPDATE users SET mfa_enabled = FALSE, mfa_secret = NULL, mfa_backup_codes = '[]'::jsonb WHERE id = $1`, [req.auth.id]);
  return ok(res, { enabled: false });
}));

router.post('/backup-codes/regenerate', asyncHandler(async (req, res) => {
  if (req.auth.impersonating) throw HttpError.forbidden('Cannot regenerate MFA backup codes while impersonating.');
  const { rows } = await db.query('SELECT mfa_enabled, mfa_secret FROM users WHERE id = $1', [req.auth.id]);
  const u = rows[0];
  if (!u?.mfa_enabled || !verifyTotp(decryptSecret(u.mfa_secret), req.body.code)) {
    throw HttpError.unauthorized('Invalid authenticator code.');
  }
  const plainCodes = generateBackupCodes(8);
  const hashedCodes = await Promise.all(plainCodes.map((c) => bcrypt.hash(c, 8)));
  await db.query('UPDATE users SET mfa_backup_codes = $2::jsonb WHERE id = $1', [req.auth.id, JSON.stringify(hashedCodes)]);
  return ok(res, { backup_codes: plainCodes });
}));

module.exports = router;
