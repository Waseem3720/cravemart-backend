const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function text(value, max = 255) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const clean = String(value).trim().slice(0, max);
  return clean || null;
}

module.exports = { isUuid, text };
