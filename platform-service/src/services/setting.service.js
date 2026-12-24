const HttpError = require('../utils/http-error');
const settingModel = require('../models/setting.model');

const KEY_RE = /^[a-z0-9][a-z0-9_.-]{0,79}$/;
const RESERVED_KEYS = new Set(['integrations.email', 'integrations.stripe']);

function checkKey(key) {
  const clean = String(key || '').trim();
  if (!KEY_RE.test(clean)) {
    throw HttpError.badRequest(
      'key must use lowercase letters, numbers, dots, hyphens or underscores (max 80).'
    );
  }
  return clean;
}

function assertNotReserved(key) {
  if (RESERVED_KEYS.has(key)) {
    const endpoint = key === 'integrations.stripe'
      ? '/api/platform/settings/stripe'
      : '/api/platform/settings/email';
    throw new HttpError(
      403,
      'RESERVED_SETTING',
      `Integration settings must be managed via ${endpoint}.`
    );
  }
}

async function listSettings(auth) {
  const rows = await settingModel.listAll();
  return rows.filter((r) => !RESERVED_KEYS.has(r.key));
}

async function getSetting(auth, key) {
  const cleanKey = checkKey(key);
  assertNotReserved(cleanKey);
  const setting = await settingModel.get(cleanKey);
  if (!setting) throw HttpError.notFound('Setting not found.');
  return setting;
}

async function putSetting(auth, key, payload = {}) {
  const cleanKey = checkKey(key);
  assertNotReserved(cleanKey);
  if (payload.value === undefined || payload.value === null) {
    throw HttpError.badRequest('value is required.');
  }
  return settingModel.upsert(cleanKey, payload.value, auth ? auth.id || null : null);
}

async function deleteSetting(auth, key) {
  const cleanKey = checkKey(key);
  assertNotReserved(cleanKey);
  const removed = await settingModel.remove(cleanKey);
  if (!removed) throw HttpError.notFound('Setting not found.');
  return { key: cleanKey, deleted: true };
}

module.exports = { RESERVED_KEYS, listSettings, getSetting, putSetting, deleteSetting };
