const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { boolOr } = require('../utils/values');
const settingsModel = require('../models/settings.model');
const platformClient = require('./platform.client');
const { resolveEffectiveFees } = require('../utils/fees');

const CURRENCIES = ['GBP', 'EUR', 'USD', 'CAD'];
const WRITABLE_FIELDS = ['currency', 'cod_enabled', 'card_enabled', 'online_enabled', 'wallet_enabled'];
const PROTECTED_STRIPE_FIELDS = [
  'stripe_account_id',
  'stripe_onboarding_status',
  'stripe_environment',
  'stripe_charges_enabled',
  'stripe_payouts_enabled',
  'stripe_details_submitted',
  'stripe_requirements_due',
  'stripe_connected_at',
  'stripe_last_synced_at',
  'charges_enabled',
  'commission_bps',
  'commission_fixed_pence',
  'fixed_fee_override_pence',
];

async function getGlobalGroceryDefaults() {
  try {
    return await platformClient.getGroceryConfig({ requireEnabled: false });
  } catch {
    return {
      enabled: false,
      environment: 'test',
      commission_enabled: true,
      default_commission_bps: 0,
      fixed_fee_enabled: true,
      default_fixed_fee_pence: 0,
      processing_fee_policy: 'deduct_from_store_settlement',
    };
  }
}

async function getSettings(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const [settings, globalCfg] = await Promise.all([
    settingsModel.getSettings(storeId),
    getGlobalGroceryDefaults(),
  ]);
  return {
    ...settings,
    grocery_online_enabled: Boolean(globalCfg.enabled),
    stripe_environment: globalCfg.environment || 'test',
    effective_fees: resolveEffectiveFees(globalCfg, settings),
  };
}

async function listAdminStoreFees() {
  const [rows, globalCfg] = await Promise.all([
    settingsModel.listAllSettings(),
    getGlobalGroceryDefaults(),
  ]);
  return {
    global_defaults: {
      commission_enabled: globalCfg.commission_enabled !== false,
      default_commission_bps: Number(globalCfg.default_commission_bps || 0),
      fixed_fee_enabled: globalCfg.fixed_fee_enabled !== false,
      default_fixed_fee_pence: Number(globalCfg.default_fixed_fee_pence || 0),
      processing_fee_policy: 'deduct_from_store_settlement',
    },
    items: rows.map((r) => ({
      store_id: r.store_id,
      online_enabled: Boolean(r.online_enabled),
      charges_enabled: r.charges_enabled ?? null,
      commission_bps: r.commission_bps ?? null,
      fixed_fee_override_pence: r.fixed_fee_override_pence ?? null,
      effective_fees: resolveEffectiveFees(globalCfg, r),
    })),
  };
}

async function getAdminStoreFees(storeId) {
  const [row, globalCfg] = await Promise.all([
    settingsModel.getSettings(storeId),
    getGlobalGroceryDefaults(),
  ]);
  return {
    store_id: storeId,
    online_enabled: Boolean(row.online_enabled),
    charges_enabled: row.charges_enabled ?? null,
    commission_bps: row.commission_bps ?? null,
    fixed_fee_override_pence: row.fixed_fee_override_pence ?? null,
    effective_fees: resolveEffectiveFees(globalCfg, row),
  };
}

// Explicit null resets to global default; explicit 0 is a valid zero override!
async function updateAdminStoreFees(storeId, payload = {}) {
  const patch = {};
  if (payload.charges_enabled !== undefined) {
    patch.charges_enabled = payload.charges_enabled === null
      ? null
      : (payload.charges_enabled === true || payload.charges_enabled === 'true');
  }
  if (payload.commission_bps !== undefined) {
    if (payload.commission_bps === null || payload.commission_bps === '') {
      patch.commission_bps = null;
    } else {
      const n = Number(payload.commission_bps);
      if (!Number.isInteger(n) || n < 0 || n > 10000) {
        throw HttpError.badRequest('commission_bps must be null or an integer between 0 and 10000.');
      }
      patch.commission_bps = n;
    }
  }
  if (payload.fixed_fee_override_pence !== undefined) {
    if (payload.fixed_fee_override_pence === null || payload.fixed_fee_override_pence === '') {
      patch.fixed_fee_override_pence = null;
    } else {
      const n = Number(payload.fixed_fee_override_pence);
      if (!Number.isInteger(n) || n < 0) {
        throw HttpError.badRequest('fixed_fee_override_pence must be null or an integer 0 or more.');
      }
      patch.fixed_fee_override_pence = n;
    }
  }
  if (Object.keys(patch).length === 0) {
    throw HttpError.badRequest('Provide at least one store fee override field.');
  }
  const updated = await settingsModel.updateAdminOverrides(storeId, patch);
  const globalCfg = await getGlobalGroceryDefaults();
  return {
    store_id: storeId,
    online_enabled: Boolean(updated.online_enabled),
    charges_enabled: updated.charges_enabled ?? null,
    commission_bps: updated.commission_bps ?? null,
    fixed_fee_override_pence: updated.fixed_fee_override_pence ?? null,
    effective_fees: resolveEffectiveFees(globalCfg, updated),
  };
}

async function updateSettings(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);

  // Stripe Connect identifiers, capabilities, and platform commission rates
  // can never be modified by store users via PATCH /api/payment-settings.
  for (const field of PROTECTED_STRIPE_FIELDS) {
    if (payload[field] !== undefined) {
      throw HttpError.forbidden(
        `The field "${field}" is managed by the platform and cannot be modified through store payment settings.`
      );
    }
  }

  const current = await settingsModel.getSettings(storeId);

  const patch = {
    currency: current.currency,
    cod_enabled: current.cod_enabled,
    card_enabled: current.card_enabled,
    online_enabled: current.online_enabled,
    wallet_enabled: current.wallet_enabled,
  };

  if (payload.currency !== undefined) {
    const currency = String(payload.currency).trim().toUpperCase();
    if (!CURRENCIES.includes(currency)) {
      throw HttpError.badRequest(
        `currency must be one of: ${CURRENCIES.join(', ')}.`
      );
    }
    patch.currency = currency;
  }
  for (const key of ['cod_enabled', 'card_enabled', 'online_enabled', 'wallet_enabled']) {
    if (payload[key] !== undefined) patch[key] = boolOr(payload[key], current[key]);
  }

  const changed = WRITABLE_FIELDS.filter((key) => payload[key] !== undefined);
  if (changed.length === 0) {
    throw HttpError.badRequest('Provide at least one payment setting to change.');
  }
  return settingsModel.upsertSettings(storeId, patch);
}

async function getRiderPay(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  return settingsModel.getRiderPayPolicy(storeId);
}

async function updateRiderPay(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const current = await settingsModel.getRiderPayPolicy(storeId);
  const changed = ['pay_per_delivery_pence', 'tips_kept_by_rider'].filter((key) => payload[key] !== undefined);
  if (changed.length === 0) {
    throw HttpError.badRequest(
      'Provide pay_per_delivery_pence or tips_kept_by_rider to change.'
    );
  }
  const patch = {
    pay_per_delivery_pence:
      payload.pay_per_delivery_pence === undefined
        ? Number(current.pay_per_delivery_pence)
        : Number(payload.pay_per_delivery_pence),
    tips_kept_by_rider:
      payload.tips_kept_by_rider === undefined
        ? current.tips_kept_by_rider
        : boolOr(payload.tips_kept_by_rider, current.tips_kept_by_rider),
  };
  if (!Number.isFinite(patch.pay_per_delivery_pence) || patch.pay_per_delivery_pence < 0) {
    throw HttpError.badRequest('pay_per_delivery_pence must be 0 or more.');
  }
  return settingsModel.upsertRiderPayPolicy(storeId, patch, auth.id || null);
}

module.exports = {
  getSettings,
  updateSettings,
  listAdminStoreFees,
  getAdminStoreFees,
  updateAdminStoreFees,
  getRiderPay,
  updateRiderPay,
};
