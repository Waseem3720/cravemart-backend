const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function normalizeUuid(value) {
  if (!isUuid(value)) return null;
  return value.trim().toLowerCase();
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}

module.exports = { UUID_RE, isUuid, normalizeUuid, escapeLike };
