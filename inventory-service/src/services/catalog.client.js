// Service-to-service client for catalog-service product lookups.
const config = require('../config/config');
const HttpError = require('../utils/http-error');

async function getProduct(storeId, productId) {
  const url = `${config.services.catalog}/api/products/${encodeURIComponent(productId)}?store_id=${encodeURIComponent(storeId)}`;

  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json', 'x-internal-key': config.internalApiKey },
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    throw new HttpError(502, 'CATALOG_UNAVAILABLE', 'The catalog service is not reachable.');
  }

  const body = await response.json().catch(() => null);
  if (response.status === 404) throw HttpError.notFound('Product not found.');
  if (!response.ok || !body || body.success === false) {
    const message =
      body && body.error && body.error.message ? body.error.message : 'Could not load the product.';
    const code = body && body.error && body.error.code ? body.error.code : 'PRODUCT_LOOKUP_FAILED';
    throw new HttpError(response.status >= 500 ? 502 : response.status, code, message);
  }
  return body.data;
}

module.exports = { getProduct };
