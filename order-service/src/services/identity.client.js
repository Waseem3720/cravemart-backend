// Service-to-service client for identity-service store and rider lookups.
const config = require('../config/config');
const HttpError = require('../utils/http-error');

const CACHE_TTL_MS = 60 * 1000;
const cache = new Map();

async function identityGet(path, { internal = false, notFoundMessage = 'Store not found.' } = {}) {
  const url = `${config.services.identity}${path}`;
  const headers = { Accept: 'application/json' };
  if (internal) headers['x-internal-key'] = config.internalApiKey;

  let response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
  } catch (err) {
    throw new HttpError(502, 'IDENTITY_UNAVAILABLE', 'The identity service is not reachable.');
  }

  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.success === false) {
    if (response.status === 404) throw HttpError.notFound(notFoundMessage);
    const message =
      body && body.error && body.error.message ? body.error.message : 'Could not load the record.';
    const code = body && body.error && body.error.code ? body.error.code : 'IDENTITY_LOOKUP_FAILED';
    throw new HttpError(response.status >= 500 ? 502 : response.status, code, message);
  }
  return body.data;
}

function cacheStore(store) {
  if (!store || !store.id) return;
  const expiresAt = Date.now() + CACHE_TTL_MS;
  cache.set(`id:${store.id}`, { store, expiresAt });
  if (store.slug) cache.set(`slug:${store.slug}`, { store, expiresAt });
}

// Finds the store for a public storefront request: by slug or by id.
async function resolvePublicStore({ store_slug: storeSlug, store_id: storeId } = {}) {
  if (!storeSlug && !storeId) {
    throw HttpError.badRequest('store_slug or store_id is required.');
  }

  const key = storeSlug
    ? `slug:${String(storeSlug).trim().toLowerCase()}`
    : `id:${String(storeId).trim()}`;

  const cached = cache.get(key);
  let store = cached && cached.expiresAt > Date.now() ? cached.store : null;

  if (!store) {
    if (storeSlug) {
      store = await identityGet(`/api/stores/public/${encodeURIComponent(String(storeSlug).trim().toLowerCase())}`);
    } else {
      store = await identityGet(`/api/stores/${encodeURIComponent(String(storeId).trim())}`, {
        internal: true,
      });
    }
    cacheStore(store);
  }

  if (!store || !store.id) throw HttpError.notFound('Store not found.');
  if (store.status === 'suspended' || store.status === 'closed') {
    throw new HttpError(403, 'STORE_UNAVAILABLE', 'This store is not available.');
  }
  return store;
}

// Rider record from identity-service for staff assignment checks. Not cached.
async function getRider(riderId) {
  return identityGet(`/api/riders/${encodeURIComponent(riderId)}`, {
    internal: true,
    notFoundMessage: 'Rider not found.',
  });
}

function clearCache() {
  cache.clear();
}

module.exports = { resolvePublicStore, getRider, clearCache };
