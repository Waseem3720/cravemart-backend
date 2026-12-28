const config = require('../config/config');

async function getJson(baseUrl, pathname, query = {}, authHeader = null) {
  const url = new URL(pathname, baseUrl);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const headers = { Accept: 'application/json', 'x-internal-key': config.internalApiKey };
  if (authHeader) headers.Authorization = authHeader;
  const res = await fetch(url, { headers });
  const json = await res.json().catch(() => null);
  if (!res.ok) return null;
  return json?.data ?? json;
}

module.exports = { getJson };
