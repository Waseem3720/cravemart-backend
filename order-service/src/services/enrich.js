// Best-effort, deduplicated cross-service name lookups.
// Downstream failures never break list/detail endpoints; missing fields default to null.
const identityClient = require('./identity.client');

const CHUNK_SIZE = 10;

async function fetchMap(ids, fetcher) {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = new Map();
  for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
    const chunk = unique.slice(i, i + CHUNK_SIZE);
    const results = await Promise.allSettled(chunk.map((id) => fetcher(id)));
    chunk.forEach((id, idx) => {
      const r = results[idx];
      if (r.status === 'fulfilled' && r.value) map.set(id, r.value);
    });
  }
  return map;
}

async function enrichRiders(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const riderMap = await fetchMap(
    rows.map((r) => r && r.rider_id),
    (id) => identityClient.getRider(id)
  );
  return rows.map((r) => {
    if (!r) return r;
    const rider = r.rider_id ? riderMap.get(r.rider_id) : null;
    const valid = rider && (!r.store_id || !rider.store_id || rider.store_id === r.store_id);
    return {
      ...r,
      rider_name: valid ? rider.full_name || null : r.rider_name ?? null,
    };
  });
}

async function enrichRider(row) {
  if (!row) return row;
  const [out] = await enrichRiders([row]);
  return out;
}

module.exports = { enrichRiders, enrichRider };
