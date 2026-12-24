// Dynamic Stripe SDK client factory.
// Loads active credentials from platform_settings and invalidates immediately on config change.
const crypto = require('crypto');
const Stripe = require('stripe');
const HttpError = require('../utils/http-error');
const stripeConfigService = require('./stripe-config.service');

const clientCache = new Map(); // env -> { sig, stripe, config }

function invalidateStripeClient() {
  clientCache.clear();
}

stripeConfigService.registerConfigChangeHook(invalidateStripeClient);

function signatureFor(cfg) {
  return crypto
    .createHash('sha256')
    .update(`${cfg.environment}:${cfg.secret_key}`)
    .digest('hex');
}

function createSdkInstance(secretKey) {
  return new Stripe(secretKey, {
    maxNetworkRetries: 2,
    timeout: 15000,
    appInfo: { name: 'CraveMart Platform', version: '1.0.0' },
  });
}

async function getStripeClientForEnv(env = null, { requireEnabled = true } = {}) {
  const cfg = await stripeConfigService.loadDecryptedEnvConfig(env, { requireEnabled });
  const sig = signatureFor(cfg);
  const cached = clientCache.get(cfg.environment);
  if (cached && cached.sig === sig) {
    return { stripe: cached.stripe, config: cfg };
  }
  const stripe = createSdkInstance(cfg.secret_key);
  clientCache.set(cfg.environment, { sig, stripe, config: cfg });
  return { stripe, config: cfg };
}

async function getActiveStripeClient({ requireEnabled = true } = {}) {
  return getStripeClientForEnv(null, { requireEnabled });
}

function safeStripeError(err, fallback = 'Stripe request failed.') {
  if (!err) return fallback;
  if (err.type === 'StripeAuthenticationError') {
    return 'Stripe rejected the secret key. Verify your Test/Live secret key.';
  }
  if (err.type === 'StripeConnectionError') {
    return 'Could not reach Stripe API. Check network connectivity.';
  }
  if (err.type === 'StripeRateLimitError') {
    return 'Stripe rate limit reached. Please retry shortly.';
  }
  if (err.message) return String(err.message).slice(0, 300);
  return fallback;
}

async function verifyConnection(auth, env = null, req) {
  const { stripe, config } = await getStripeClientForEnv(env, { requireEnabled: false });
  try {
    const balance = await stripe.balance.retrieve();
    const updatedView = await stripeConfigService.recordVerification(
      auth,
      config.environment,
      { ok: true },
      req
    );
    return {
      verified: true,
      environment: config.environment,
      livemode: Boolean(balance && balance.livemode),
      config: updatedView,
    };
  } catch (err) {
    invalidateStripeClient();
    const message = safeStripeError(err, 'Stripe connection verification failed.');
    await stripeConfigService.recordVerification(
      auth,
      config.environment,
      { ok: false, error: message },
      req
    );
    throw new HttpError(502, 'STRIPE_VERIFY_FAILED', message);
  }
}

module.exports = {
  invalidateStripeClient,
  getStripeClientForEnv,
  getActiveStripeClient,
  verifyConnection,
  safeStripeError,
};
