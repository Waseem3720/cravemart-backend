const db = require('../config/db');

function runner(client) {
  return client || db;
}

const DEFAULT_SETTINGS = {
  currency: 'GBP',
  cod_enabled: true,
  card_enabled: true,
  online_enabled: false,
  wallet_enabled: false,
  charges_enabled: null,
  commission_bps: null,
  fixed_fee_override_pence: null,
};

async function getSettings(storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM store_payment_settings WHERE store_id = $1',
    [storeId]
  );
  if (rows[0]) return rows[0];
  return { store_id: storeId, ...DEFAULT_SETTINGS };
}

// Updates only store-user editable payment settings. Never overwrites Stripe Connect
// identifiers, capability flags, or commission policy on conflict.
async function upsertSettings(storeId, patch, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO store_payment_settings
       (store_id, currency, cod_enabled, card_enabled, online_enabled, wallet_enabled)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (store_id) DO UPDATE SET
       currency = EXCLUDED.currency,
       cod_enabled = EXCLUDED.cod_enabled,
       card_enabled = EXCLUDED.card_enabled,
       online_enabled = EXCLUDED.online_enabled,
       wallet_enabled = EXCLUDED.wallet_enabled,
       updated_at = NOW()
     RETURNING *`,
    [
      storeId,
      patch.currency ?? DEFAULT_SETTINGS.currency,
      patch.cod_enabled ?? DEFAULT_SETTINGS.cod_enabled,
      patch.card_enabled ?? DEFAULT_SETTINGS.card_enabled,
      patch.online_enabled ?? DEFAULT_SETTINGS.online_enabled,
      patch.wallet_enabled ?? DEFAULT_SETTINGS.wallet_enabled,
    ]
  );
  return rows[0];
}

const DEFAULT_RIDER_PAY = {
  pay_per_delivery_pence: 0,
  tips_kept_by_rider: true,
};

async function getRiderPayPolicy(storeId, client) {
  const { rows } = await runner(client).query(
    'SELECT * FROM rider_pay_policies WHERE store_id = $1',
    [storeId]
  );
  if (rows[0]) return rows[0];
  return { store_id: storeId, ...DEFAULT_RIDER_PAY, updated_by: null };
}

async function upsertRiderPayPolicy(storeId, patch, updatedBy, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO rider_pay_policies
       (store_id, pay_per_delivery_pence, tips_kept_by_rider, updated_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (store_id) DO UPDATE SET
       pay_per_delivery_pence = EXCLUDED.pay_per_delivery_pence,
       tips_kept_by_rider = EXCLUDED.tips_kept_by_rider,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING *`,
    [
      storeId,
      patch.pay_per_delivery_pence ?? DEFAULT_RIDER_PAY.pay_per_delivery_pence,
      patch.tips_kept_by_rider ?? DEFAULT_RIDER_PAY.tips_kept_by_rider,
      updatedBy ?? null,
    ]
  );
  return rows[0];
}

async function listAllSettings() {
  const { rows } = await db.query('SELECT * FROM store_payment_settings ORDER BY store_id ASC');
  return rows;
}

// Platform-admin-only update for per-store charge overrides.
// Explicit null inherits global default; explicit 0 is preserved as a valid override.
async function updateAdminOverrides(storeId, patch, client) {
  const current = await getSettings(storeId, client);
  const chargesEnabled = patch.charges_enabled !== undefined ? patch.charges_enabled : (current.charges_enabled ?? null);
  const commissionBps = patch.commission_bps !== undefined ? patch.commission_bps : (current.commission_bps ?? null);
  const fixedFeeOverride = patch.fixed_fee_override_pence !== undefined
    ? patch.fixed_fee_override_pence
    : (current.fixed_fee_override_pence ?? null);

  const { rows } = await runner(client).query(
    `INSERT INTO store_payment_settings
       (store_id, charges_enabled, commission_bps, fixed_fee_override_pence)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (store_id) DO UPDATE SET
       charges_enabled = EXCLUDED.charges_enabled,
       commission_bps = EXCLUDED.commission_bps,
       fixed_fee_override_pence = EXCLUDED.fixed_fee_override_pence,
       updated_at = NOW()
     RETURNING *`,
    [storeId, chargesEnabled, commissionBps, fixedFeeOverride]
  );
  return rows[0];
}

module.exports = {
  getSettings,
  upsertSettings,
  listAllSettings,
  updateAdminOverrides,
  getRiderPayPolicy,
  upsertRiderPayPolicy,
};
