const integrationModel = require('../models/integration.model');
const { maskConfigObject, mergeConfigWithSecrets } = require('../utils/crypto');
const { isUuid } = require('../utils/normalize');
const HttpError = require('../utils/http-error');

function resolveStoreId(auth, queryStoreId) {
  if (auth.isService || auth.role === 'platform_admin') {
    const id = queryStoreId || auth.storeId;
    if (!id || !isUuid(id)) throw HttpError.badRequest('store_id is required.');
    return id;
  }
  if (!['store_owner', 'store_manager'].includes(auth.role) || auth.branchId) {
    throw HttpError.forbidden('Only store owners, store managers, or platform admins can manage integrations.');
  }
  return auth.storeId;
}

async function listIntegrations(auth, queryStoreId) {
  const storeId = resolveStoreId(auth, queryStoreId);
  const rows = await integrationModel.listByStore(storeId);
  return rows.map((row) => ({
    ...row,
    config: maskConfigObject(row.config),
  }));
}

async function upsertIntegration(auth, provider, payload) {
  const storeId = resolveStoreId(auth, payload.store_id);
  const key = String(provider || '').trim().toLowerCase();
  if (!key || !/^[a-z0-9_-]{2,40}$/.test(key)) {
    throw HttpError.badRequest('Invalid integration provider key.');
  }
  const existing = await integrationModel.findByProvider(storeId, key);
  const nextConfig = mergeConfigWithSecrets(
    existing?.config || {},
    payload.config && typeof payload.config === 'object' ? payload.config : {},
    Boolean(payload.clear_keys)
  );
  const saved = await integrationModel.upsert(storeId, key, {
    is_enabled: payload.is_enabled,
    config: nextConfig,
  });
  return { ...saved, config: maskConfigObject(saved.config) };
}

module.exports = { listIntegrations, upsertIntegration };
