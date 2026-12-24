const HttpError = require('./http-error');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function isEmail(value) {
  return EMAIL_RE.test(String(value || '').trim());
}

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

// Keeps a leading '+' and digits only. Accepts '00' as '+'.
function normalizePhone(value) {
  if (value === null || value === undefined) return null;
  let phone = String(value).trim().replace(/[\s\-().]/g, '');
  if (!phone) return null;
  if (phone.startsWith('00')) phone = `+${phone.slice(2)}`;
  if (!/^\+?\d{7,15}$/.test(phone)) {
    throw new HttpError(400, 'INVALID_PHONE', 'Enter a valid phone number.');
  }
  return phone;
}

function slugify(value) {
  const slug = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'store';
}

// Trim and limit a text value. Returns undefined when the field is absent.
function text(value, max = 255) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return String(value).trim().slice(0, max);
}

module.exports = { normalizeEmail, normalizePhone, slugify, text, isEmail, isUuid };
