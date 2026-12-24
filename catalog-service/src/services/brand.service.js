const brandModel = require('../models/brand.model');
const { slugify, text } = require('../utils/normalize');
const { storeIdFor, parseBool } = require('../utils/store-scope');
const { parsePagination, paginated } = require('../utils/pagination');
const HttpError = require('../utils/http-error');
const identityClient = require('./identity.client');

async function uniqueSlug(storeId, base, excludeId = null) {
  const root = slugify(base);
  let candidate = root;
  let counter = 1;
  while (await brandModel.slugExists(storeId, candidate, excludeId)) {
    counter += 1;
    const suffix = counter < 50 ? `-${counter}` : `-${Math.random().toString(16).slice(2, 6)}`;
    candidate = `${root.slice(0, 80 - suffix.length)}${suffix}`;
  }
  return candidate;
}

function brandFields(payload, { partial = false } = {}) {
  const fields = {};
  if (payload.name !== undefined) {
    const name = text(payload.name, 100);
    if (!name) throw HttpError.badRequest('name cannot be empty.');
    fields.name = name;
  } else if (!partial) {
    throw HttpError.badRequest('name is required.');
  }
  if (payload.logo_url !== undefined) fields.logo_url = payload.logo_url ? text(payload.logo_url, 500) : null;
  if (payload.is_active !== undefined) fields.is_active = payload.is_active === true;
  return fields;
}

async function listBrands(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await brandModel.list({
    storeId,
    search: query.search ? String(query.search).trim() : undefined,
    isActive: parseBool(query.is_active),
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getBrand(auth, id) {
  const storeId = storeIdFor(auth, {});
  const brand = await brandModel.findById(id, storeId);
  if (!brand) throw HttpError.notFound('Brand not found.');
  return brand;
}

async function createBrand(auth, payload) {
  const storeId = storeIdFor(auth, payload);
  const fields = brandFields(payload);

  let slug;
  if (payload.slug) {
    slug = slugify(payload.slug);
    if (await brandModel.slugExists(storeId, slug)) {
      throw HttpError.conflict('A brand with this slug already exists.');
    }
  } else {
    slug = await uniqueSlug(storeId, fields.name);
  }

  return brandModel.create({ store_id: storeId, ...fields, slug });
}

async function updateBrand(auth, id, payload) {
  const storeId = storeIdFor(auth, payload);
  const existing = await brandModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Brand not found.');

  const fields = brandFields(payload, { partial: true });
  if (payload.slug !== undefined && payload.slug !== null) {
    const slug = slugify(payload.slug);
    if (slug !== existing.slug && (await brandModel.slugExists(storeId, slug, id))) {
      throw HttpError.conflict('A brand with this slug already exists.');
    }
    fields.slug = slug;
  }
  return brandModel.update(id, storeId, fields);
}

async function deleteBrand(auth, id) {
  const storeId = storeIdFor(auth, {});
  const existing = await brandModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Brand not found.');
  await brandModel.remove(id, storeId);
  return { deleted: true };
}

async function publicBrands(query) {
  const store = await identityClient.resolvePublicStore(query);
  const { rows } = await brandModel.list({ storeId: store.id, isActive: true, limit: 500, offset: 0 });
  return rows;
}

module.exports = { listBrands, getBrand, createBrand, updateBrand, deleteBrand, publicBrands };
