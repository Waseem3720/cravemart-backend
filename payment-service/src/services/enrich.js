// Best-effort, deduplicated cross-service name lookups.
// Downstream failures never break list/detail endpoints; missing fields default to null.
const identityClient = require('./identity.client');
const orderClient = require('./order.client');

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
  const map = await fetchMap(
    rows.map((r) => r && r.rider_id),
    (id) => identityClient.getRider(id)
  );
  return rows.map((r) => {
    if (!r) return r;
    const rider = r.rider_id ? map.get(r.rider_id) : null;
    const valid = rider && (!r.store_id || !rider.store_id || rider.store_id === r.store_id);
    return { ...r, rider_name: valid ? rider.full_name || null : r.rider_name ?? null };
  });
}

async function enrichCustomers(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const map = await fetchMap(
    rows.map((r) => r && r.customer_id),
    (id) => identityClient.getCustomer(id)
  );
  return rows.map((r) => {
    if (!r) return r;
    const customer = r.customer_id ? map.get(r.customer_id) : null;
    const valid = customer && (!r.store_id || !customer.store_id || customer.store_id === r.store_id);
    return {
      ...r,
      customer_name: valid ? customer.full_name || null : r.customer_name ?? null,
      customer_email: valid ? customer.email || null : r.customer_email ?? null,
    };
  });
}

async function enrichOrders(storeId, rows) {
  if (!Array.isArray(rows) || rows.length === 0 || !storeId) return rows;
  const map = await fetchMap(
    rows.map((r) => r && r.order_id),
    (id) => orderClient.getOrder(storeId, id)
  );
  return rows.map((r) => {
    if (!r) return r;
    const order = r.order_id ? map.get(r.order_id) : null;
    const valid = order && (!order.store_id || order.store_id === storeId);
    return { ...r, order_number: valid ? order.order_number || null : r.order_number ?? null };
  });
}

async function enrichTips(storeId, rows) {
  const withOrders = await enrichOrders(storeId, rows);
  return enrichRiders(withOrders);
}

async function enrichOne(fn, row) {
  if (!row) return row;
  const [out] = await fn([row]);
  return out;
}

module.exports = {
  enrichRiders,
  enrichCustomers,
  enrichOrders,
  enrichTips,
  enrichOne,
};
