const bcrypt = require('bcryptjs');
const db = require('../config/db');
const storeModel = require('../models/store.model');
const userModel = require('../models/user.model');
const { normalizeEmail, normalizePhone, slugify, text, isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const HttpError = require('../utils/http-error');

// Finds a store from a store_slug or store_id in a public request.
async function resolveStoreRef({ store_slug: storeSlug, store_id: storeId } = {}) {
  if (storeSlug) {
    const store = await storeModel.findBySlug(String(storeSlug).trim().toLowerCase());
    if (!store) throw HttpError.notFound('Store not found.');
    return store;
  }
  if (storeId) {
    if (!isUuid(storeId)) throw HttpError.badRequest('store_id must be a valid id.');
    const store = await storeModel.findById(storeId);
    if (!store) throw HttpError.notFound('Store not found.');
    return store;
  }
  throw HttpError.badRequest('store_slug or store_id is required.');
}

async function generateUniqueSlug(name, client) {
  const base = slugify(name);
  let candidate = base;
  let counter = 0;
  while (await storeSlugTaken(candidate, client)) {
    counter += 1;
    const suffix = counter < 5 ? `-${counter + 1}` : `-${Math.random().toString(16).slice(2, 6)}`;
    candidate = `${base.slice(0, 60 - suffix.length)}${suffix}`;
  }
  return candidate;
}

async function storeSlugTaken(slug, client) {
  const { rows } = await (client || db).query('SELECT 1 FROM stores WHERE slug = $1 LIMIT 1', [slug]);
  return rows.length > 0;
}

function storePayload(payload) {
  const data = {
    name: text(payload.name ?? payload.store_name, 120),
    email: normalizeEmail(payload.email),
    phone: normalizePhone(payload.phone),
    legal_name: text(payload.legal_name, 160),
    address_line1: text(payload.address_line1, 160),
    address_line2: text(payload.address_line2, 160),
    city: text(payload.city, 80),
    postcode: text(payload.postcode, 20),
    country: payload.country ? String(payload.country).toUpperCase() : undefined,
    currency: payload.currency ? String(payload.currency).toUpperCase() : undefined,
    timezone: payload.timezone ? String(payload.timezone).trim() : undefined,
    logo_url: text(payload.logo_url, 500),
    settings: payload.settings,
    status: payload.status,
  };
  return data;
}

// Creates a store and, when owner details are given, its first owner login in one transaction.
async function createStoreWithOwner(payload, { defaultStatus = 'pending', requireOwner = true } = {}) {
  const data = storePayload(payload);
  if (!data.name) throw HttpError.badRequest('name is required.');

  const ownerInputGiven = Boolean(payload.owner_email || payload.owner_full_name || payload.owner_password);
  const withOwner = requireOwner || ownerInputGiven;
  let ownerFullName = null;
  let ownerEmail = null;
  let ownerPhone = null;
  let passwordHash = null;

  if (withOwner) {
    ownerFullName = text(payload.owner_full_name ?? payload.full_name, 120);
    ownerEmail = normalizeEmail(payload.owner_email ?? payload.email);
    const ownerPassword = payload.owner_password ?? payload.password;
    ownerPhone = normalizePhone(payload.owner_phone ?? payload.phone);

    if (!ownerFullName) throw HttpError.badRequest('owner_full_name is required.');
    if (!ownerEmail) throw HttpError.badRequest('owner_email is required.');
    if (!ownerPassword || String(ownerPassword).length < 8) {
      throw HttpError.badRequest('owner_password must be at least 8 characters.');
    }
    if (await userModel.emailInUse(ownerEmail)) {
      throw HttpError.conflict('This email is already used by another account.');
    }
    passwordHash = await bcrypt.hash(String(ownerPassword), 10);
  }

  const requestedSlug = payload.slug ? slugify(payload.slug) : null;

  return db.withTransaction(async (client) => {
    let slug = requestedSlug;
    if (slug) {
      if (await storeSlugTaken(slug, client)) {
        throw HttpError.conflict('This store slug is already in use.');
      }
    } else {
      slug = await generateUniqueSlug(data.name, client);
    }

    const store = await storeModel.create(
      {
        ...data,
        slug,
        email: normalizeEmail(payload.store_email ?? payload.email),
        status: payload.status || defaultStatus,
      },
      client
    );

    let owner = null;
    if (withOwner) {
      owner = await userModel.create(
        {
          store_id: store.id,
          full_name: ownerFullName,
          email: ownerEmail,
          phone: ownerPhone,
          password_hash: passwordHash,
          role: 'store_owner',
          status: 'active',
        },
        client
      );
    }

    return { store, owner };
  });
}

async function listStores(query = {}) {
  const { page, limit, offset } = parsePagination(query);
  const { rows, total } = await storeModel.list({
    search: query.search ? String(query.search).trim() : undefined,
    status: query.status,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getStoreForCaller(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const store = await storeModel.findById(id);
  if (!store) throw HttpError.notFound('Store not found.');

  if (auth.isService || auth.role === 'platform_admin') return store;
  if (auth.actorType === 'user' && auth.storeId === store.id) return store;
  throw HttpError.forbidden('You do not have permission to view this store.');
}

async function updateStore(auth, id, payload) {
  const store = await getStoreForCaller(auth, id);
  const canEdit =
    auth.isService ||
    auth.role === 'platform_admin' ||
    (auth.actorType === 'user' &&
      auth.storeId === store.id &&
      ['store_owner', 'store_manager'].includes(auth.role));
  if (!canEdit) throw HttpError.forbidden('You do not have permission to edit this store.');

  const patch = {};
  const fields = {
    name: (v) => text(v, 120),
    slug: (v) => slugify(v),
    legal_name: (v) => text(v, 160),
    email: (v) => normalizeEmail(v),
    phone: (v) => normalizePhone(v),
    address_line1: (v) => text(v, 160),
    address_line2: (v) => text(v, 160),
    city: (v) => text(v, 80),
    postcode: (v) => text(v, 20),
    country: (v) => (v ? String(v).toUpperCase() : undefined),
    currency: (v) => (v ? String(v).toUpperCase() : undefined),
    timezone: (v) => (v ? String(v).trim() : undefined),
    logo_url: (v) => text(v, 500),
  };
  for (const [key, convert] of Object.entries(fields)) {
    if (payload[key] !== undefined) {
      const value = convert(payload[key]);
      if (value !== undefined) patch[key] = value;
    }
  }

  if (payload.settings !== undefined) {
    patch.settings = { ...(store.settings || {}), ...(payload.settings || {}) };
  }

  // Store status changes only through PATCH /stores/:id/status.

  if (patch.name !== undefined && !patch.name) throw HttpError.badRequest('name cannot be empty.');
  if (patch.slug !== undefined && patch.slug !== store.slug) {
    if (await storeSlugTaken(patch.slug)) {
      throw HttpError.conflict('This store slug is already in use.');
    }
  }

  return storeModel.update(store.id, patch);
}

async function updateStoreStatus(id, status) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const store = await storeModel.findById(id);
  if (!store) throw HttpError.notFound('Store not found.');
  return storeModel.update(id, { status });
}

// Public data for the storefront and customer app.
async function getPublicStore(slug) {
  const store = await storeModel.findBySlug(String(slug || '').trim().toLowerCase());
  if (!store) throw HttpError.notFound('Store not found.');
  return store;
}

module.exports = {
  resolveStoreRef,
  createStoreWithOwner,
  listStores,
  getStoreForCaller,
  updateStore,
  updateStoreStatus,
  getPublicStore,
};
