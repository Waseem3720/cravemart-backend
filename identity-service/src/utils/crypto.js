const crypto = require('crypto');
const config = require('../config/config');

const SECRET_MASK = '••••••••';
const ENCRYPTED_PREFIX = 'enc:v1:';

function deriveKey() {
  const seed = process.env.SECRETS_ENCRYPTION_KEY || config.jwt.secret || 'cravemart-dev-secret';
  return crypto.createHash('sha256').update(String(seed)).digest();
}

function generateApiKey() {
  return `cm_live_${crypto.randomBytes(24).toString('hex')}`;
}

function maskApiKey(key) {
  if (!key) return null;
  const s = String(key);
  if (s.length <= 14) return SECRET_MASK;
  return `${s.slice(0, 10)}••••${s.slice(-4)}`;
}

function encryptSecret(plain) {
  if (plain === null || plain === undefined || plain === '') return plain;
  const text = String(plain);
  if (text.startsWith(ENCRYPTED_PREFIX)) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(), iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(value) {
  if (typeof value !== 'string' || !value.startsWith(ENCRYPTED_PREFIX)) return value;
  try {
    const [ivHex, tagHex, encHex] = value.slice(ENCRYPTED_PREFIX.length).split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function isSecretKeyName(key) {
  return /secret|password|token|api_?key|private_?key|webhook/i.test(String(key || ''));
}

function maskConfigObject(obj = {}) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = maskConfigObject(v);
    } else if (isSecretKeyName(k) && v) {
      out[k] = SECRET_MASK;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function mergeConfigWithSecrets(existing = {}, incoming = {}, clearKeys = false) {
  const out = clearKeys ? {} : { ...(existing || {}) };
  for (const [k, v] of Object.entries(incoming || {})) {
    if (isSecretKeyName(k)) {
      if (v === SECRET_MASK && !clearKeys) continue;
      if (v === null || v === '') {
        delete out[k];
      } else {
        out[k] = encryptSecret(v);
      }
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = mergeConfigWithSecrets(existing?.[k] || {}, v, clearKeys);
    } else {
      out[k] = v;
    }
  }
  return out;
}

module.exports = {
  SECRET_MASK,
  generateApiKey,
  maskApiKey,
  encryptSecret,
  decryptSecret,
  maskConfigObject,
  mergeConfigWithSecrets,
};
