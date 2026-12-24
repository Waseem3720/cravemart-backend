// Internal service-to-service client for centralized Stripe Grocery Payments on platform-service.
// All Stripe secret keys & webhook secrets remain exclusively inside platform-service.
// Never falls back to hardcoded or .env Stripe secrets.
const config = require('../config/config');
const HttpError = require('../utils/http-error');

const CACHE_TTL_MS = 30 * 1000;
const cache = new Map();

function invalidateCache(env = null) {
  if (env) {
    cache.delete(env);
    cache.delete('active');
    return;
  }
  cache.clear();
}

async function platformRequest(method, path, body = undefined, timeoutMs = 15000) {
  const url = `${config.services.platform}${path}`;
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        'x-internal-key': config.internalApiKey,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new HttpError(
      502,
      'PLATFORM_UNAVAILABLE',
      'The platform configuration service is not reachable.'
    );
  }

  const json = await response.json().catch(() => null);
  if (!response.ok || !json || json.success === false) {
    const errObj = json && json.error ? json.error : {};
    const status = response.status >= 500 && response.status !== 503 ? 502 : response.status;
    throw new HttpError(
      status,
      errObj.code || 'PLATFORM_STRIPE_ERROR',
      errObj.message || 'Stripe platform request failed.'
    );
  }
  return json.data;
}

async function getGroceryConfig({ environment = null, requireEnabled = false, forceRefresh = false } = {}) {
  const key = environment || 'active';
  const now = Date.now();
  const cached = !forceRefresh ? cache.get(key) : null;
  let data;

  if (cached && cached.expiresAt > now) {
    data = cached.data;
  } else {
    const qs = environment ? `?environment=${encodeURIComponent(environment)}` : '';
    data = await platformRequest('GET', `/api/platform/internal/stripe/grocery/config${qs}`, undefined, 5000);
    if (cached && cached.version && data && data.config_version && cached.version !== data.config_version) {
      cache.clear();
    }
    cache.set(key, {
      data,
      version: data && data.config_version ? data.config_version : null,
      expiresAt: now + CACHE_TTL_MS,
    });
  }

  if (requireEnabled && (!data || !data.enabled)) {
    throw new HttpError(
      503,
      'GROCERY_STRIPE_DISABLED',
      'Online card payments are currently disabled.'
    );
  }
  return data;
}

function createPaymentIntent(payload) {
  return platformRequest('POST', '/api/platform/internal/stripe/grocery/payment-intents', payload);
}

function retrievePaymentIntent(paymentIntentId, environment = null) {
  const qs = environment ? `?environment=${encodeURIComponent(environment)}` : '';
  return platformRequest(
    'GET',
    `/api/platform/internal/stripe/grocery/payment-intents/${encodeURIComponent(paymentIntentId)}${qs}`
  );
}

function cancelPaymentIntent(paymentIntentId, environment = null) {
  return platformRequest(
    'POST',
    `/api/platform/internal/stripe/grocery/payment-intents/${encodeURIComponent(paymentIntentId)}/cancel`,
    { environment }
  );
}

function getChargeFee(chargeId, environment = null) {
  const qs = environment ? `?environment=${encodeURIComponent(environment)}` : '';
  return platformRequest(
    'GET',
    `/api/platform/internal/stripe/grocery/charges/${encodeURIComponent(chargeId)}/fee${qs}`
  );
}

function createRefund(payload) {
  return platformRequest('POST', '/api/platform/internal/stripe/grocery/refunds', payload);
}

function verifyGroceryWebhook(rawBodyBuffer, signature) {
  return platformRequest('POST', '/api/platform/internal/stripe/grocery/verify-webhook', {
    raw_body_base64: rawBodyBuffer.toString('base64'),
    signature,
  });
}

module.exports = {
  CACHE_TTL_MS,
  invalidateCache,
  getGroceryConfig,
  createPaymentIntent,
  retrievePaymentIntent,
  cancelPaymentIntent,
  getChargeFee,
  createRefund,
  verifyGroceryWebhook,
};
