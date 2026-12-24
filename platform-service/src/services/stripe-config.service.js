// Stripe configuration stored encrypted in platform_settings under key 'integrations.stripe'.
// Reuses the existing AES-256-GCM encryption utility from utils/crypto.js.
// Separate credentials and webhook secrets are stored for Test and Live environments.
const crypto = require('crypto');
const HttpError = require('../utils/http-error');
const settingModel = require('../models/setting.model');
const auditService = require('./audit.service');
const {
  PASSWORD_MASK,
  encryptSecret,
  decryptSecret,
} = require('../utils/crypto');

const STRIPE_SETTINGS_KEY = 'integrations.stripe';
const ENVIRONMENTS = ['test', 'live'];

let onConfigChange = () => {};

function registerConfigChangeHook(fn) {
  onConfigChange = typeof fn === 'function' ? fn : () => {};
}

function emptyEnvBlock() {
  return {
    publishable_key: '',
    secret_key_encrypted: null,
    webhook_secret_encrypted: null,
    grocery_webhook_secret_encrypted: null,
    verified_at: null,
    verification_status: 'unverified',
  };
}

function defaultGroceryBlock() {
  return {
    enabled: false,
    commission_enabled: true,
    default_commission_bps: 0,
    fixed_fee_enabled: true,
    default_fixed_fee_pence: 0,
    refund_commission_on_refund: true,
    refund_fixed_fee_on_full_refund: false,
  };
}

function defaultStored() {
  return {
    environment: 'test',
    enabled: false,
    test: emptyEnvBlock(),
    live: emptyEnvBlock(),
    grocery_payments: defaultGroceryBlock(),
  };
}

function maskKeyPrefix(env, kind) {
  if (kind === 'webhook') return 'whsec_••••••••';
  return env === 'live' ? `sk_live_${PASSWORD_MASK}` : `sk_test_${PASSWORD_MASK}`;
}

function toPublicEnvView(env, block) {
  const b = block && typeof block === 'object' ? block : emptyEnvBlock();
  return {
    publishable_key: b.publishable_key || '',
    has_secret_key: Boolean(b.secret_key_encrypted),
    secret_key_masked: b.secret_key_encrypted ? maskKeyPrefix(env, 'secret') : null,
    has_webhook_secret: Boolean(b.webhook_secret_encrypted),
    webhook_secret_masked: b.webhook_secret_encrypted ? maskKeyPrefix(env, 'webhook') : null,
    configured: Boolean(b.publishable_key && b.secret_key_encrypted),
    webhook_configured: Boolean(b.webhook_secret_encrypted),
    verified_at: b.verified_at || null,
    verification_status: b.verification_status || 'unverified',
  };
}

function toPublicView(row) {
  const v = row && row.value ? row.value : defaultStored();
  const environment = ENVIRONMENTS.includes(v.environment) ? v.environment : 'test';
  const testView = toPublicEnvView('test', v.test);
  const liveView = toPublicEnvView('live', v.live);
  const activeView = environment === 'live' ? liveView : testView;

  return {
    environment,
    enabled: Boolean(v.enabled),
    configured: activeView.configured,
    webhook_configured: activeView.webhook_configured,
    publishable_key: activeView.publishable_key,
    has_secret_key: activeView.has_secret_key,
    secret_key_masked: activeView.secret_key_masked,
    has_webhook_secret: activeView.has_webhook_secret,
    webhook_secret_masked: activeView.webhook_secret_masked,
    verified_at: activeView.verified_at,
    verification_status: activeView.verification_status,
    environments: {
      test: testView,
      live: liveView,
    },
    updated_by: row ? row.updated_by || null : null,
    updated_at: row ? row.updated_at || null : null,
  };
}

function validateEnvKeyPrefixes(env, { publishableKey, secretKey, webhookSecret }) {
  if (publishableKey) {
    const expected = env === 'live' ? 'pk_live_' : 'pk_test_';
    if (!publishableKey.startsWith(expected)) {
      throw HttpError.badRequest(`For ${env} environment, publishable_key must start with "${expected}".`);
    }
  }
  if (secretKey) {
    const expected = env === 'live' ? 'sk_live_' : 'sk_test_';
    const restrictedExpected = env === 'live' ? 'rk_live_' : 'rk_test_';
    if (!secretKey.startsWith(expected) && !secretKey.startsWith(restrictedExpected)) {
      throw HttpError.badRequest(
        `For ${env} environment, secret_key must start with "${expected}" (or "${restrictedExpected}").`
      );
    }
  }
  if (webhookSecret && !webhookSecret.startsWith('whsec_')) {
    throw HttpError.badRequest('webhook_secret must start with "whsec_".');
  }
}

async function getRaw() {
  return settingModel.get(STRIPE_SETTINGS_KEY);
}

async function getConfig() {
  return toPublicView(await getRaw());
}

// Public non-secret config for store owners initiating SaaS checkout.
async function getPublicBillingConfig() {
  const row = await getRaw();
  const v = row && row.value ? row.value : defaultStored();
  const environment = ENVIRONMENTS.includes(v.environment) ? v.environment : 'test';
  const block = v[environment] || emptyEnvBlock();
  return {
    enabled: Boolean(v.enabled && block.secret_key_encrypted && block.publishable_key),
    environment,
    publishable_key: block.publishable_key || null,
  };
}

async function loadDecryptedEnvConfig(env = null, { requireEnabled = false } = {}) {
  const row = await getRaw();
  if (!row || !row.value) {
    throw new HttpError(400, 'STRIPE_NOT_CONFIGURED', 'Stripe integration is not configured yet.');
  }
  const v = row.value;
  const targetEnv = env && ENVIRONMENTS.includes(env)
    ? env
    : (ENVIRONMENTS.includes(v.environment) ? v.environment : 'test');

  if (requireEnabled && !v.enabled) {
    throw new HttpError(503, 'STRIPE_DISABLED', 'Stripe billing is currently disabled.');
  }
  const block = v[targetEnv] || emptyEnvBlock();
  if (!block.secret_key_encrypted) {
    throw new HttpError(
      400,
      'STRIPE_NOT_CONFIGURED',
      `Stripe ${targetEnv} secret key is not configured.`
    );
  }
  const secretKey = decryptSecret(block.secret_key_encrypted);
  const webhookSecret = block.webhook_secret_encrypted
    ? decryptSecret(block.webhook_secret_encrypted)
    : null;

  return {
    environment: targetEnv,
    active_environment: ENVIRONMENTS.includes(v.environment) ? v.environment : 'test',
    enabled: Boolean(v.enabled),
    publishable_key: block.publishable_key || '',
    secret_key: secretKey,
    webhook_secret: webhookSecret,
    updated_at: row.updated_at ? String(row.updated_at) : '',
  };
}

// Lists configured webhook secrets across test and live so webhook handler can match event.livemode.
async function loadWebhookSecrets() {
  const row = await getRaw();
  if (!row || !row.value) return [];
  const v = row.value;
  const secrets = [];
  for (const env of ENVIRONMENTS) {
    const block = v[env];
    if (block && block.webhook_secret_encrypted) {
      secrets.push({
        environment: env,
        webhook_secret: decryptSecret(block.webhook_secret_encrypted),
      });
    }
  }
  return secrets;
}

async function saveConfig(auth, payload = {}, req) {
  const existingRow = await getRaw();
  const prev = existingRow && existingRow.value ? existingRow.value : defaultStored();

  const environment = payload.environment !== undefined
    ? String(payload.environment).trim()
    : (ENVIRONMENTS.includes(prev.environment) ? prev.environment : 'test');
  if (!ENVIRONMENTS.includes(environment)) {
    throw HttpError.badRequest('environment must be "test" or "live".');
  }

  // Credentials update targets payload.target_environment (defaults to active environment).
  const targetEnv = payload.target_environment !== undefined
    ? String(payload.target_environment).trim()
    : environment;
  if (!ENVIRONMENTS.includes(targetEnv)) {
    throw HttpError.badRequest('target_environment must be "test" or "live".');
  }

  const prevBlock = prev[targetEnv] ? { ...emptyEnvBlock(), ...prev[targetEnv] } : emptyEnvBlock();
  const publishableKey = payload.publishable_key !== undefined
    ? String(payload.publishable_key || '').trim()
    : (prevBlock.publishable_key || '');
  const rawSecret = typeof payload.secret_key === 'string' ? payload.secret_key.trim() : '';
  const rawWebhook = typeof payload.webhook_secret === 'string' ? payload.webhook_secret.trim() : '';

  validateEnvKeyPrefixes(targetEnv, {
    publishableKey,
    secretKey: rawSecret || null,
    webhookSecret: rawWebhook || null,
  });

  let secretEncrypted = prevBlock.secret_key_encrypted || null;
  let secretUpdated = false;
  if (payload.clear_secret_key === true) {
    secretEncrypted = null;
    secretUpdated = true;
  } else if (rawSecret) {
    secretEncrypted = encryptSecret(rawSecret);
    secretUpdated = true;
  }

  let webhookEncrypted = prevBlock.webhook_secret_encrypted || null;
  let webhookUpdated = false;
  if (payload.clear_webhook_secret === true) {
    webhookEncrypted = null;
    webhookUpdated = true;
  } else if (rawWebhook) {
    webhookEncrypted = encryptSecret(rawWebhook);
    webhookUpdated = true;
  }

  const enabled = payload.enabled !== undefined
    ? (payload.enabled === true || payload.enabled === 'true')
    : Boolean(prev.enabled);

  const nextBlock = {
    publishable_key: publishableKey,
    secret_key_encrypted: secretEncrypted,
    webhook_secret_encrypted: webhookEncrypted,
    // Preserve separate grocery payment webhook secret during SaaS Billing updates.
    grocery_webhook_secret_encrypted: prevBlock.grocery_webhook_secret_encrypted || null,
    // Reset verification status when the secret key or publishable key changes.
    verified_at: secretUpdated ? null : prevBlock.verified_at,
    verification_status: secretUpdated ? 'unverified' : (prevBlock.verification_status || 'unverified'),
  };

  const nextValue = {
    ...defaultStored(),
    ...prev,
    environment,
    enabled,
    [targetEnv]: nextBlock,
    grocery_payments: prev.grocery_payments
      ? { ...defaultGroceryBlock(), ...prev.grocery_payments }
      : defaultGroceryBlock(),
  };

  const saved = await settingModel.upsert(STRIPE_SETTINGS_KEY, nextValue, auth ? auth.id || null : null);
  onConfigChange();

  await auditService.createAudit(
    auth,
    {
      action: 'stripe.config.updated',
      entity_type: 'platform_setting',
      entity_id: STRIPE_SETTINGS_KEY,
      metadata: {
        active_environment: environment,
        updated_environment: targetEnv,
        enabled,
        has_publishable_key: Boolean(publishableKey),
        secret_key_updated: secretUpdated,
        webhook_secret_updated: webhookUpdated,
      },
    },
    req
  ).catch(() => {});

  return toPublicView(saved);
}

async function setEnabled(auth, payload = {}, req) {
  const existingRow = await getRaw();
  if (!existingRow || !existingRow.value) {
    throw new HttpError(400, 'STRIPE_NOT_CONFIGURED', 'Configure Stripe settings before enabling.');
  }
  const prev = existingRow.value;
  const enabled = payload.enabled === true || payload.enabled === 'true';
  const activeEnv = ENVIRONMENTS.includes(prev.environment) ? prev.environment : 'test';
  const activeBlock = prev[activeEnv] || emptyEnvBlock();
  if (enabled && (!activeBlock.publishable_key || !activeBlock.secret_key_encrypted)) {
    throw new HttpError(
      400,
      'STRIPE_INCOMPLETE',
      `Configure ${activeEnv} publishable and secret keys before enabling Stripe.`
    );
  }
  const nextValue = { ...prev, enabled };
  const saved = await settingModel.upsert(STRIPE_SETTINGS_KEY, nextValue, auth ? auth.id || null : null);
  onConfigChange();

  await auditService.createAudit(
    auth,
    {
      action: enabled ? 'stripe.config.enabled' : 'stripe.config.disabled',
      entity_type: 'platform_setting',
      entity_id: STRIPE_SETTINGS_KEY,
      metadata: { environment: activeEnv, enabled },
    },
    req
  ).catch(() => {});

  return toPublicView(saved);
}

async function recordVerification(auth, env, { ok, error = null }, req) {
  const existingRow = await getRaw();
  if (!existingRow || !existingRow.value) return null;
  const prev = existingRow.value;
  const targetEnv = ENVIRONMENTS.includes(env) ? env : 'test';
  const prevBlock = prev[targetEnv] ? { ...emptyEnvBlock(), ...prev[targetEnv] } : emptyEnvBlock();
  const nextBlock = {
    ...prevBlock,
    verified_at: ok ? new Date().toISOString() : prevBlock.verified_at,
    verification_status: ok ? 'verified' : 'failed',
  };
  const saved = await settingModel.upsert(
    STRIPE_SETTINGS_KEY,
    { ...prev, [targetEnv]: nextBlock },
    auth ? auth.id || null : null
  );

  await auditService.createAudit(
    auth,
    {
      action: ok ? 'stripe.config.verified' : 'stripe.config.verify_failed',
      entity_type: 'platform_setting',
      entity_id: STRIPE_SETTINGS_KEY,
      metadata: { environment: targetEnv, status: ok ? 'verified' : 'failed', error: error || undefined },
    },
    req
  ).catch(() => {});

  return toPublicView(saved);
}

function grocerySecretEnvelope(block) {
  if (!block || typeof block !== 'object') return null;
  return block.grocery_webhook_secret_encrypted || null;
}

function effectiveGroceryBlock(v) {
  if (v && v.grocery_payments && typeof v.grocery_payments === 'object') {
    return { ...defaultGroceryBlock(), ...v.grocery_payments };
  }
  return defaultGroceryBlock();
}

function toPublicGroceryEnvView(env, block) {
  const b = block && typeof block === 'object' ? block : emptyEnvBlock();
  const hasWh = Boolean(grocerySecretEnvelope(b));
  return {
    publishable_key: b.publishable_key || '',
    configured: Boolean(b.publishable_key && b.secret_key_encrypted),
    has_secret_key: Boolean(b.secret_key_encrypted),
    secret_key_masked: b.secret_key_encrypted ? maskKeyPrefix(env, 'secret') : null,
    has_grocery_webhook_secret: hasWh,
    grocery_webhook_secret_masked: hasWh ? maskKeyPrefix(env, 'webhook') : null,
    webhook_configured: hasWh,
    verified_at: b.verified_at || null,
    verification_status: b.verification_status || 'unverified',
  };
}

function toPublicGroceryView(row) {
  const v = row && row.value ? row.value : defaultStored();
  const environment = ENVIRONMENTS.includes(v.environment) ? v.environment : 'test';
  const g = effectiveGroceryBlock(v);
  const testView = toPublicGroceryEnvView('test', v.test);
  const liveView = toPublicGroceryEnvView('live', v.live);
  const activeView = environment === 'live' ? liveView : testView;

  return {
    environment,
    enabled: Boolean(g.enabled),
    commission_enabled: Boolean(g.commission_enabled),
    default_commission_bps: Number(g.default_commission_bps || 0),
    fixed_fee_enabled: Boolean(g.fixed_fee_enabled),
    default_fixed_fee_pence: Number(g.default_fixed_fee_pence || 0),
    refund_commission_on_refund: g.refund_commission_on_refund !== false,
    refund_fixed_fee_on_full_refund: Boolean(g.refund_fixed_fee_on_full_refund),
    processing_fee_policy: 'deduct_from_store_settlement',
    configured: activeView.configured,
    publishable_key: activeView.publishable_key,
    has_secret_key: activeView.has_secret_key,
    secret_key_masked: activeView.secret_key_masked,
    has_grocery_webhook_secret: activeView.has_grocery_webhook_secret,
    grocery_webhook_secret_masked: activeView.grocery_webhook_secret_masked,
    webhook_configured: activeView.webhook_configured,
    verified_at: activeView.verified_at,
    verification_status: activeView.verification_status,
    environments: { test: testView, live: liveView },
    updated_by: row ? row.updated_by || null : null,
    updated_at: row ? row.updated_at || null : null,
  };
}

async function getGroceryConfig() {
  return toPublicGroceryView(await getRaw());
}

async function saveGroceryConfig(auth, payload = {}, req) {
  const existingRow = await getRaw();
  const prev = existingRow && existingRow.value ? existingRow.value : defaultStored();
  const activeEnv = ENVIRONMENTS.includes(prev.environment) ? prev.environment : 'test';
  const targetEnv = payload.target_environment !== undefined
    ? String(payload.target_environment).trim()
    : activeEnv;
  if (!ENVIRONMENTS.includes(targetEnv)) {
    throw HttpError.badRequest('target_environment must be "test" or "live".');
  }

  const prevBlock = prev[targetEnv] ? { ...emptyEnvBlock(), ...prev[targetEnv] } : emptyEnvBlock();
  const prevGrocery = effectiveGroceryBlock(prev);

  const nextEnvironment = payload.environment !== undefined
    ? String(payload.environment).trim()
    : activeEnv;
  if (!ENVIRONMENTS.includes(nextEnvironment)) {
    throw HttpError.badRequest('environment must be "test" or "live".');
  }

  const publishableKey = payload.publishable_key !== undefined
    ? String(payload.publishable_key || '').trim()
    : (prevBlock.publishable_key || '');
  const rawSecret = typeof payload.secret_key === 'string' ? payload.secret_key.trim() : '';
  const rawWh = typeof payload.grocery_webhook_secret === 'string' ? payload.grocery_webhook_secret.trim() : '';

  validateEnvKeyPrefixes(targetEnv, {
    publishableKey,
    secretKey: rawSecret || null,
    webhookSecret: rawWh || null,
  });

  let secretEncrypted = prevBlock.secret_key_encrypted || null;
  let secretUpdated = false;
  if (payload.clear_secret_key === true) {
    secretEncrypted = null;
    secretUpdated = true;
  } else if (rawSecret) {
    secretEncrypted = encryptSecret(rawSecret);
    secretUpdated = true;
  }

  let whEncrypted = grocerySecretEnvelope(prevBlock);
  let whUpdated = false;
  if (payload.clear_grocery_webhook_secret === true) {
    whEncrypted = null;
    whUpdated = true;
  } else if (rawWh) {
    whEncrypted = encryptSecret(rawWh);
    whUpdated = true;
  }

  const bps = payload.default_commission_bps !== undefined
    ? Number(payload.default_commission_bps)
    : Number(prevGrocery.default_commission_bps || 0);
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
    throw HttpError.badRequest('default_commission_bps must be an integer between 0 and 10000.');
  }

  const fixedPence = payload.default_fixed_fee_pence !== undefined
    ? Number(payload.default_fixed_fee_pence)
    : Number(prevGrocery.default_fixed_fee_pence || 0);
  if (!Number.isInteger(fixedPence) || fixedPence < 0) {
    throw HttpError.badRequest('default_fixed_fee_pence must be an integer 0 or more.');
  }

  const enabled = payload.enabled !== undefined
    ? (payload.enabled === true || payload.enabled === 'true')
    : Boolean(prevGrocery.enabled);
  const commissionEnabled = payload.commission_enabled !== undefined
    ? (payload.commission_enabled === true || payload.commission_enabled === 'true')
    : Boolean(prevGrocery.commission_enabled);
  const fixedFeeEnabled = payload.fixed_fee_enabled !== undefined
    ? (payload.fixed_fee_enabled === true || payload.fixed_fee_enabled === 'true')
    : Boolean(prevGrocery.fixed_fee_enabled);
  const refundComm = payload.refund_commission_on_refund !== undefined
    ? (payload.refund_commission_on_refund === true || payload.refund_commission_on_refund === 'true')
    : prevGrocery.refund_commission_on_refund !== false;
  const refundFixed = payload.refund_fixed_fee_on_full_refund !== undefined
    ? (payload.refund_fixed_fee_on_full_refund === true || payload.refund_fixed_fee_on_full_refund === 'true')
    : Boolean(prevGrocery.refund_fixed_fee_on_full_refund);

  const nextBlock = {
    ...prevBlock,
    publishable_key: publishableKey,
    secret_key_encrypted: secretEncrypted,
    grocery_webhook_secret_encrypted: whEncrypted,
    verified_at: secretUpdated ? null : prevBlock.verified_at,
    verification_status: secretUpdated ? 'unverified' : (prevBlock.verification_status || 'unverified'),
  };

  if (enabled) {
    const checkBlock = targetEnv === nextEnvironment ? nextBlock : (prev[nextEnvironment] || emptyEnvBlock());
    if (!checkBlock.publishable_key || !checkBlock.secret_key_encrypted) {
      throw new HttpError(
        400,
        'STRIPE_INCOMPLETE',
        `Configure ${nextEnvironment} publishable and secret keys before enabling grocery online payments.`
      );
    }
  }

  const nextGrocery = {
    enabled,
    commission_enabled: commissionEnabled,
    default_commission_bps: bps,
    fixed_fee_enabled: fixedFeeEnabled,
    default_fixed_fee_pence: fixedPence,
    refund_commission_on_refund: refundComm,
    refund_fixed_fee_on_full_refund: refundFixed,
  };

  const nextValue = {
    ...defaultStored(),
    ...prev,
    environment: nextEnvironment,
    [targetEnv]: nextBlock,
    grocery_payments: nextGrocery,
  };

  const saved = await settingModel.upsert(STRIPE_SETTINGS_KEY, nextValue, auth ? auth.id || null : null);
  onConfigChange();

  await auditService.createAudit(
    auth,
    {
      action: 'stripe.grocery.config.updated',
      entity_type: 'platform_setting',
      entity_id: STRIPE_SETTINGS_KEY,
      metadata: {
        active_environment: nextEnvironment,
        updated_environment: targetEnv,
        enabled,
        commission_enabled: commissionEnabled,
        default_commission_bps: bps,
        fixed_fee_enabled: fixedFeeEnabled,
        default_fixed_fee_pence: fixedPence,
        refund_commission_on_refund: refundComm,
        refund_fixed_fee_on_full_refund: refundFixed,
        secret_key_updated: secretUpdated,
        grocery_webhook_secret_updated: whUpdated,
      },
    },
    req
  ).catch(() => {});

  return toPublicGroceryView(saved);
}

async function setGroceryEnabled(auth, payload = {}, req) {
  const existingRow = await getRaw();
  if (!existingRow || !existingRow.value) {
    throw new HttpError(400, 'STRIPE_NOT_CONFIGURED', 'Configure Stripe settings before enabling grocery payments.');
  }
  const prev = existingRow.value;
  const activeEnv = ENVIRONMENTS.includes(prev.environment) ? prev.environment : 'test';
  const activeBlock = prev[activeEnv] || emptyEnvBlock();
  const enabled = payload.enabled === true || payload.enabled === 'true';
  if (enabled && (!activeBlock.publishable_key || !activeBlock.secret_key_encrypted)) {
    throw new HttpError(
      400,
      'STRIPE_INCOMPLETE',
      `Configure ${activeEnv} publishable and secret keys before enabling grocery online payments.`
    );
  }
  const prevGrocery = effectiveGroceryBlock(prev);
  const nextValue = {
    ...defaultStored(),
    ...prev,
    grocery_payments: { ...prevGrocery, enabled },
  };
  const saved = await settingModel.upsert(STRIPE_SETTINGS_KEY, nextValue, auth ? auth.id || null : null);
  onConfigChange();

  await auditService.createAudit(
    auth,
    {
      action: enabled ? 'stripe.grocery.enabled' : 'stripe.grocery.disabled',
      entity_type: 'platform_setting',
      entity_id: STRIPE_SETTINGS_KEY,
      metadata: { environment: activeEnv, enabled },
    },
    req
  ).catch(() => {});

  return toPublicGroceryView(saved);
}

// Non-secret summary for payment-service internal calls (no secret key / webhook secret ever leaves platform-service).
async function getInternalGroceryConfig(env = null) {
  const row = await getRaw();
  const v = row && row.value ? row.value : defaultStored();
  const activeEnv = ENVIRONMENTS.includes(v.environment) ? v.environment : 'test';
  const targetEnv = env && ENVIRONMENTS.includes(env) ? env : activeEnv;
  const block = v[targetEnv] || emptyEnvBlock();
  const g = effectiveGroceryBlock(v);
  const configured = Boolean(block.publishable_key && block.secret_key_encrypted);
  const version = crypto
    .createHash('sha256')
    .update(JSON.stringify([targetEnv, activeEnv, g, configured, Boolean(grocerySecretEnvelope(block)), row ? row.updated_at : '']))
    .digest('hex')
    .slice(0, 24);

  return {
    configured,
    environment: targetEnv,
    active_environment: activeEnv,
    enabled: Boolean(g.enabled && configured),
    publishable_key: block.publishable_key || null,
    commission_enabled: Boolean(g.commission_enabled),
    default_commission_bps: Number(g.default_commission_bps || 0),
    fixed_fee_enabled: Boolean(g.fixed_fee_enabled),
    default_fixed_fee_pence: Number(g.default_fixed_fee_pence || 0),
    refund_commission_on_refund: g.refund_commission_on_refund !== false,
    refund_fixed_fee_on_full_refund: Boolean(g.refund_fixed_fee_on_full_refund),
    processing_fee_policy: 'deduct_from_store_settlement',
    webhook_configured: Boolean(grocerySecretEnvelope(block)),
    config_version: version,
  };
}

async function loadGroceryWebhookSecrets() {
  const row = await getRaw();
  if (!row || !row.value) return [];
  const v = row.value;
  const list = [];
  for (const env of ENVIRONMENTS) {
    const envBlock = v[env];
    const enc = grocerySecretEnvelope(envBlock);
    if (enc) {
      list.push({
        environment: env,
        webhook_secret: decryptSecret(enc),
      });
    }
  }
  return list;
}

module.exports = {
  STRIPE_SETTINGS_KEY,
  ENVIRONMENTS,
  registerConfigChangeHook,
  getConfig,
  getGroceryConfig,
  getPublicBillingConfig,
  getInternalGroceryConfig,
  loadDecryptedEnvConfig,
  loadWebhookSecrets,
  loadGroceryWebhookSecrets,
  saveConfig,
  saveGroceryConfig,
  setEnabled,
  setGroceryEnabled,
  recordVerification,
  toPublicView,
  toPublicGroceryView,
};
