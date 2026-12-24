// Service-to-service client for identity-service rider and customer lookups.
const config = require('../config/config');
const HttpError = require('../utils/http-error');

async function identityGet(path, notFoundMessage) {
  const url = `${config.services.identity}${path}`;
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
  if (response.status === 404) throw HttpError.notFound(notFoundMessage);
  if (!response.ok || !body || body.success === false) {
    const message =
      body && body.error && body.error.message ? body.error.message : 'Could not load the record.';
    const code = body && body.error && body.error.code ? body.error.code : 'IDENTITY_LOOKUP_FAILED';
    throw new HttpError(response.status >= 500 ? 502 : response.status, code, message);
  }
  return body.data;
}

function getRider(riderId) {
  return identityGet(`/api/riders/${encodeURIComponent(riderId)}`, 'Rider not found.');
}

function getCustomer(customerId) {
  return identityGet(`/api/customers/${encodeURIComponent(customerId)}`, 'Customer not found.');
}

module.exports = { getRider, getCustomer };
