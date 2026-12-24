const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function slugify(value) {
  const slug = String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'item';
}

// Trim and limit a text value. Returns undefined when the field is absent.
function text(value, max = 255) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return String(value).trim().slice(0, max);
}

// Clean an optional short code (SKU / barcode). Empty string becomes null.
function code(value, max = 60) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const clean = String(value).trim().slice(0, max);
  return clean || null;
}

function nullableNumber(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return num;
}

module.exports = { isUuid, slugify, text, code, nullableNumber };
