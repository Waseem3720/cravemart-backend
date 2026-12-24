// Best-effort, deduplicated cross-service product lookups.
// Downstream failures never break list/detail endpoints; missing fields default to null.
const catalogClient = require('./catalog.client');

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

async function enrichProducts(storeId, rows) {
  if (!Array.isArray(rows) || rows.length === 0 || !storeId) return rows;
  const map = await fetchMap(
    rows.map((r) => r && r.product_id),
    (id) => catalogClient.getProduct(storeId, id)
  );
  return rows.map((r) => {
    if (!r) return r;
    const prod = r.product_id ? map.get(r.product_id) : null;
    const valid = prod && (!prod.store_id || prod.store_id === storeId);
    return {
      ...r,
      product_name: valid ? prod.name || null : r.product_name ?? null,
      sku: valid ? prod.sku || null : r.sku ?? null,
    };
  });
}

async function enrichProduct(storeId, row) {
  if (!row) return row;
  const [out] = await enrichProducts(storeId, [row]);
  return out;
}

module.exports = { enrichProducts, enrichProduct };
