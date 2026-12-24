const crypto = require('crypto');
const config = require('../config/config');
const HttpError = require('./http-error');

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const PASSWORD_MASK = '••••••••••••';

function deriveKey() {
  const raw = String(config.encryptionKey || '').trim();
  if (!raw) {
    throw new HttpError(
      500,
      'ENCRYPTION_KEY_MISSING',
      'SETTINGS_ENCRYPTION_KEY is not configured on platform-service.'
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  // Support 32-byte base64 keys directly; otherwise derive a 256-bit key via SHA-256.
  const maybeB64 = Buffer.from(raw, 'base64');
  if (maybeB64.length === 32 && maybeB64.toString('base64') === raw) {
    return maybeB64;
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function encryptSecret(plaintext) {
  if (plaintext === undefined || plaintext === null || plaintext === '') return null;
  const key = deriveKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: ALGORITHM,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  };
}

function decryptSecret(envelope) {
  if (!envelope) return null;
  if (typeof envelope !== 'object' || envelope.alg !== ALGORITHM || !envelope.iv || !envelope.tag || !envelope.ct) {
    throw new HttpError(500, 'SECRET_DECRYPT_FAILED', 'Stored email credential format is invalid.');
  }
  try {
    const key = deriveKey();
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ct = Buffer.from(envelope.ct, 'base64');
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    throw new HttpError(
      500,
      'SECRET_DECRYPT_FAILED',
      'Failed to decrypt stored email credentials. Check SETTINGS_ENCRYPTION_KEY.'
    );
  }
}

function maskUsername(username) {
  if (!username) return null;
  const s = String(username);
  const at = s.indexOf('@');
  if (at > 0) {
    const local = s.slice(0, at);
    const domain = s.slice(at);
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***${domain}`;
  }
  if (s.length <= 3) return '•••';
  return `${s.slice(0, 2)}***${s.slice(-1)}`;
}

module.exports = {
  ALGORITHM,
  PASSWORD_MASK,
  encryptSecret,
  decryptSecret,
  maskUsername,
};
