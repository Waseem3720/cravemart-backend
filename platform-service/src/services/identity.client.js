// Service-to-service client for identity-service store lookups.
const config = require('../config/config');
const HttpError = require('../utils/http-error');

async function getStore(storeId) {
  const url = `${config.services.identity}/api/stores/${encodeURIComponent(storeId)}`;
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json', 'x-internal-key': config.internalApiKey },
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    throw new HttpError(502, 'IDENTITY_UNAVAILABLE', 'The identity service is not reachable.');
  }

  const body = await response.json().catch(() => null);
  if (response.status === 404) throw HttpError.notFound('Store not found.');
  if (!response.ok || !body || body.success === false) {
    const message =
      body && body.error && body.error.message ? body.error.message : 'Could not load the store.';
    const code = body && body.error && body.error.code ? body.error.code : 'STORE_LOOKUP_FAILED';
    throw new HttpError(response.status >= 500 ? 502 : response.status, code, message);
  }
  return body.data;
}

module.exports = { getStore };
