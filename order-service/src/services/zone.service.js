const zoneModel = require('../models/zone.model');
const identityClient = require('./identity.client');
const { storeIdFor, parseBool } = require('../utils/store-scope');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const { cleanText, intOr, boolOr } = require('../utils/values');

function normalizePostcode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '').slice(0, 12);
}

function normalizePrefixes(list) {
  const out = [];
  for (const raw of list || []) {
    const prefix = normalizePostcode(raw);
    if (prefix && !out.includes(prefix)) out.push(prefix);
  }
  return out;
}

// Finds the first active zone whose postcode prefix matches the address postcode.
function matchZone(zones, postcode) {
  const pc = normalizePostcode(postcode);
  if (!pc) return null;
  return (
    zones.find((zone) =>
      zone.postcode_prefixes.some((prefix) => {
        const p = normalizePostcode(prefix);
        return p.length > 0 && pc.startsWith(p);
      })
    ) || null
  );
}

function deliveryFeeFor(zone, subtotalPence) {
  const threshold = zone.free_delivery_threshold_pence;
  if (threshold !== null && threshold !== undefined && subtotalPence >= Number(threshold)) return 0;
  return Number(zone.delivery_fee_pence || 0);
}

// Public storefront check: is this postcode in a zone, and what is the fee?
async function publicCheck(query = {}) {
  const postcode = normalizePostcode(query.postcode);
  if (!postcode) throw HttpError.badRequest('postcode is required.');
  const store = await identityClient.resolvePublicStore(query);
  const subtotalPence = intOr(query.subtotal_pence, 0);
  const zones = await zoneModel.findActiveZones(store.id);
  const zone = matchZone(zones, query.postcode);

  if (!zone) {
    return {
      store_id: store.id,
      postcode,
      deliverable: false,
      meets_minimum: false,
      zone: null,
      delivery_fee_pence: null,
    };
  }

  return {
    store_id: store.id,
    postcode,
    deliverable: true,
    meets_minimum: subtotalPence >= zone.minimum_order_pence,
    zone: {
      id: zone.id,
      name: zone.name,
      postcode_prefixes: zone.postcode_prefixes,
      delivery_fee_pence: zone.delivery_fee_pence,
      free_delivery_threshold_pence: zone.free_delivery_threshold_pence,
      minimum_order_pence: zone.minimum_order_pence,
      estimated_minutes: zone.estimated_minutes,
    },
    delivery_fee_pence: deliveryFeeFor(zone, subtotalPence),
  };
}

async function listZones(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await zoneModel.list({
    storeId,
    isActive: parseBool(query.is_active),
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getZone(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const zone = await zoneModel.findById(id, storeId);
  if (!zone) throw HttpError.notFound('Delivery zone not found.');
  return zone;
}

function zoneData(payload, { partial = false } = {}) {
  const data = {};
  const nullableInt = (value) => (value === null || value === undefined || value === '' ? null : intOr(value));

  if (!partial || payload.name !== undefined) data.name = cleanText(payload.name, 100);
  if (!partial || payload.postcode_prefixes !== undefined) {
    data.postcode_prefixes = normalizePrefixes(payload.postcode_prefixes || []);
  }
  if (!partial || payload.delivery_fee_pence !== undefined) {
    data.delivery_fee_pence = intOr(payload.delivery_fee_pence, 0);
  }
  if (!partial || payload.free_delivery_threshold_pence !== undefined) {
    data.free_delivery_threshold_pence = nullableInt(payload.free_delivery_threshold_pence);
  }
  if (!partial || payload.minimum_order_pence !== undefined) {
    data.minimum_order_pence = intOr(payload.minimum_order_pence, 0);
  }
  if (!partial || payload.estimated_minutes !== undefined) {
    data.estimated_minutes = nullableInt(payload.estimated_minutes);
  }
  if (!partial || payload.is_active !== undefined) data.is_active = boolOr(payload.is_active, true);
  return data;
}

async function createZone(auth, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  const data = zoneData(payload);
  if (!data.name) throw HttpError.badRequest('name is required.');
  if (!data.postcode_prefixes.length) {
    throw HttpError.validation('Validation failed.', [
      { field: 'postcode_prefixes', message: 'Give at least one postcode prefix that has a letter or number.' },
    ]);
  }
  if (await zoneModel.findByName(storeId, data.name)) {
    throw new HttpError(409, 'ZONE_NAME_IN_USE', 'A delivery zone with this name already exists.');
  }
  return zoneModel.create({ ...data, store_id: storeId });
}

async function updateZone(auth, id, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await zoneModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Delivery zone not found.');

  const data = zoneData(payload, { partial: true });
  if (Object.keys(data).length === 0) throw HttpError.badRequest('Provide at least one field to update.');
  if (data.name !== undefined) {
    if (!data.name) throw HttpError.badRequest('name must not be empty.');
    if (await zoneModel.findByName(storeId, data.name, id)) {
      throw new HttpError(409, 'ZONE_NAME_IN_USE', 'A delivery zone with this name already exists.');
    }
  }
  if (data.postcode_prefixes !== undefined && !data.postcode_prefixes.length) {
    throw HttpError.validation('Validation failed.', [
      { field: 'postcode_prefixes', message: 'Give at least one postcode prefix that has a letter or number.' },
    ]);
  }
  return zoneModel.update(id, storeId, data);
}

async function deleteZone(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const removed = await zoneModel.remove(id, storeId);
  if (!removed) throw HttpError.notFound('Delivery zone not found.');
  return { deleted: true };
}

module.exports = {
  normalizePostcode,
  matchZone,
  deliveryFeeFor,
  publicCheck,
  listZones,
  getZone,
  createZone,
  updateZone,
  deleteZone,
};
