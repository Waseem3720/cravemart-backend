function cleanText(value, max = 255) {
  if (value === undefined || value === null) return null;
  const clean = String(value).trim().slice(0, max);
  return clean || null;
}

function intOr(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function boolOr(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return fallback;
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

module.exports = { cleanText, intOr, boolOr, numberOrNull };
