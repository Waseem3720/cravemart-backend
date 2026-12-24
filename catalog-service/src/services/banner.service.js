const bannerModel = require('../models/banner.model');
const { text, isUuid } = require('../utils/normalize');
const { storeIdFor, parseBool } = require('../utils/store-scope');
const { parsePagination, paginated } = require('../utils/pagination');
const HttpError = require('../utils/http-error');
const identityClient = require('./identity.client');

function parseDate(value, field) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw HttpError.badRequest(`${field} must be a valid date.`);
  return date.toISOString();
}

function bannerFields(payload, { partial = false } = {}) {
  const fields = {};
  if (payload.title !== undefined) {
    const title = text(payload.title, 150);
    if (!title) throw HttpError.badRequest('title cannot be empty.');
    fields.title = title;
  } else if (!partial) {
    throw HttpError.badRequest('title is required.');
  }
  if (payload.subtitle !== undefined) fields.subtitle = payload.subtitle ? text(payload.subtitle, 300) : null;
  if (payload.image_url !== undefined) fields.image_url = payload.image_url ? text(payload.image_url, 500) : null;
  if (payload.link_url !== undefined) fields.link_url = payload.link_url ? text(payload.link_url, 500) : null;
  if (payload.sort_order !== undefined) fields.sort_order = parseInt(payload.sort_order, 10) || 0;
  if (payload.is_active !== undefined) fields.is_active = payload.is_active === true;
  if (payload.starts_at !== undefined) fields.starts_at = parseDate(payload.starts_at, 'starts_at');
  if (payload.ends_at !== undefined) fields.ends_at = parseDate(payload.ends_at, 'ends_at');
  return fields;
}

function checkWindow(startsAt, endsAt) {
  if (startsAt && endsAt && new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
    throw HttpError.badRequest('ends_at must be after starts_at.');
  }
}

async function listBanners(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await bannerModel.list({
    storeId,
    isActive: parseBool(query.is_active),
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getBanner(auth, id) {
  const storeId = storeIdFor(auth, {});
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const banner = await bannerModel.findById(id, storeId);
  if (!banner) throw HttpError.notFound('Banner not found.');
  return banner;
}

async function createBanner(auth, payload) {
  const storeId = storeIdFor(auth, payload);
  const fields = bannerFields(payload);
  checkWindow(fields.starts_at, fields.ends_at);
  return bannerModel.create({ store_id: storeId, ...fields });
}

async function updateBanner(auth, id, payload) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await bannerModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Banner not found.');

  const fields = bannerFields(payload, { partial: true });
  checkWindow(
    fields.starts_at !== undefined ? fields.starts_at : existing.starts_at,
    fields.ends_at !== undefined ? fields.ends_at : existing.ends_at
  );
  return bannerModel.update(id, storeId, fields);
}

async function deleteBanner(auth, id) {
  const storeId = storeIdFor(auth, {});
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await bannerModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Banner not found.');
  await bannerModel.remove(id, storeId);
  return { deleted: true };
}

async function publicBanners(query) {
  const store = await identityClient.resolvePublicStore(query);
  return bannerModel.listActive(store.id);
}

module.exports = { listBanners, getBanner, createBanner, updateBanner, deleteBanner, publicBanners };
