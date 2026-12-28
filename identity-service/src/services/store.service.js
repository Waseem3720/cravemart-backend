const bcrypt = require('bcryptjs');
const db = require('../config/db');
const storeModel = require('../models/store.model');
const branchModel = require('../models/branch.model');
const userModel = require('../models/user.model');
const securityAuditModel = require('../models/security-audit.model');
const { generateApiKey } = require('../utils/crypto');
const { normalizeEmail, normalizePhone, slugify, text, isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const HttpError = require('../utils/http-error');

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
  return {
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
    access_level: payload.access_level,
    modules: payload.modules,
    services: payload.services,
    dash_widgets: payload.dash_widgets,
    max_branches: payload.max_branches !== undefined ? Number(payload.max_branches) : undefined,
    settings: payload.settings,
    status: payload.status,
  };
}

// Creates a store, its default Main Branch, its API key, and (when provided) its first owner login in one transaction.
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
        api_key: generateApiKey(),
        api_key_status: 'active',
      },
      client
    );

    const defaultBranch = await branchModel.create(
      {
        store_id: store.id,
        name: `${store.name} (Main)`,
        code: 'MAIN',
        branch_type: 'store',
        email: store.email,
        phone: store.phone,
        address_line1: store.address_line1,
        address_line2: store.address_line2,
        city: store.city,
        postcode: store.postcode,
        is_default: true,
        status: 'active',
      },
      client
    );

    let owner = null;
    if (withOwner) {
      owner = await userModel.create(
        {
          store_id: store.id,
          branch_id: null,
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

    return { store: { ...store, branch_count: 1 }, owner, default_branch: defaultBranch };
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
  const isPlatform = auth.isService || auth.role === 'platform_admin';
  const canEdit =
    isPlatform ||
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

  // Platform-only governance fields (tenants cannot escalate their own access/modules/branches)
  if (isPlatform) {
    if (payload.access_level !== undefined) patch.access_level = payload.access_level;
    if (payload.modules !== undefined) patch.modules = { ...(store.modules || {}), ...(payload.modules || {}) };
    if (payload.services !== undefined) patch.services = Array.isArray(payload.services) ? payload.services : [];
    if (payload.dash_widgets !== undefined) patch.dash_widgets = payload.dash_widgets;
    if (payload.max_branches !== undefined) patch.max_branches = Math.max(1, Number(payload.max_branches) || 1);
  }

  if (payload.settings !== undefined) {
    patch.settings = { ...(store.settings || {}), ...(payload.settings || {}) };
  }

  if (patch.name !== undefined && !patch.name) throw HttpError.badRequest('name cannot be empty.');
  if (patch.slug !== undefined && patch.slug !== store.slug) {
    if (await storeSlugTaken(patch.slug)) {
      throw HttpError.conflict('This store slug is already in use.');
    }
  }

  return storeModel.update(store.id, patch);
}

async function updateStoreStatus(id, status, auth, ip) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const store = await storeModel.findById(id);
  if (!store) throw HttpError.notFound('Store not found.');
  const updated = await storeModel.update(id, { status });
  await securityAuditModel.log({
    storeId: id,
    actorId: auth?.id,
    actorRole: auth?.role,
    actorEmail: auth?.email,
    event: 'store.status.updated',
    subject: store.slug,
    detail: { from: store.status, to: status },
    ip,
  });
  return updated;
}

async function updateStoreAccess(id, payload, auth, ip) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const store = await storeModel.findById(id);
  if (!store) throw HttpError.notFound('Store not found.');
  const patch = {};
  if (payload.access_level !== undefined) patch.access_level = payload.access_level;
  if (payload.modules !== undefined) patch.modules = { ...(store.modules || {}), ...(payload.modules || {}) };
  if (payload.services !== undefined) patch.services = Array.isArray(payload.services) ? payload.services : [];
  if (payload.dash_widgets !== undefined) patch.dash_widgets = payload.dash_widgets;
  if (payload.max_branches !== undefined) patch.max_branches = Math.max(1, Number(payload.max_branches) || 1);
  if (payload.status !== undefined) patch.status = payload.status;

  const updated = await storeModel.update(id, patch);
  await securityAuditModel.log({
    storeId: id,
    actorId: auth?.id,
    actorRole: auth?.role,
    actorEmail: auth?.email,
    event: 'store.access.updated',
    subject: store.slug,
    detail: patch,
    ip,
  });
  return updated;
}

async function getStoreApiKey(id, auth, ip) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const store = await storeModel.findByIdWithApiKey(id);
  if (!store) throw HttpError.notFound('Store not found.');
  let apiKey = store.api_key;
  if (!apiKey) {
    apiKey = generateApiKey();
    await storeModel.update(id, { api_key: apiKey, api_key_status: 'active', api_key_rotated_at: new Date() });
  }
  await securityAuditModel.log({
    storeId: id,
    actorId: auth?.id,
    actorRole: auth?.role,
    actorEmail: auth?.email,
    event: 'store.api_key.viewed',
    subject: store.slug,
    ip,
  });
  return {
    store_id: store.id,
    api_key: apiKey,
    api_key_status: store.api_key_status || 'active',
    api_key_rotated_at: store.api_key_rotated_at,
  };
}

async function regenerateStoreApiKey(id, auth, ip) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const store = await storeModel.findById(id);
  if (!store) throw HttpError.notFound('Store not found.');
  const apiKey = generateApiKey();
  const rotatedAt = new Date();
  await storeModel.update(id, { api_key: apiKey, api_key_status: 'active', api_key_rotated_at: rotatedAt });
  await securityAuditModel.log({
    storeId: id,
    actorId: auth?.id,
    actorRole: auth?.role,
    actorEmail: auth?.email,
    event: 'store.api_key.regenerated',
    subject: store.slug,
    ip,
  });
  return { store_id: id, api_key: apiKey, api_key_status: 'active', api_key_rotated_at: rotatedAt };
}

async function updateStoreApiKeyStatus(id, status, auth, ip) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const store = await storeModel.findById(id);
  if (!store) throw HttpError.notFound('Store not found.');
  const updated = await storeModel.update(id, { api_key_status: status });
  await securityAuditModel.log({
    storeId: id,
    actorId: auth?.id,
    actorRole: auth?.role,
    actorEmail: auth?.email,
    event: 'store.api_key.status',
    subject: store.slug,
    detail: { status },
    ip,
  });
  return { store_id: id, api_key_status: updated.api_key_status, api_key_preview: updated.api_key_preview };
}

async function verifyApiKey(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') {
    throw HttpError.unauthorized('API key is required.');
  }
  const store = await storeModel.findByApiKey(rawKey);
  if (!store) throw HttpError.unauthorized('Invalid store API key.');
  if (store.api_key_status !== 'active') {
    throw HttpError.forbidden('This store API key is disabled.');
  }
  if (store.status !== 'active') {
    throw HttpError.forbidden('This store is not currently active.');
  }
  return {
    store_id: store.id,
    name: store.name,
    slug: store.slug,
    status: store.status,
    access_level: store.access_level,
    modules: store.modules,
    services: store.services,
  };
}

async function deleteStore(id, auth, ip) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const store = await storeModel.findById(id);
  if (!store) throw HttpError.notFound('Store not found.');
  await securityAuditModel.log({
    storeId: null,
    actorId: auth?.id,
    actorRole: auth?.role,
    actorEmail: auth?.email,
    event: 'store.deleted',
    subject: store.slug,
    detail: { deleted_store_id: store.id, name: store.name },
    ip,
  });
  await storeModel.deleteById(id);
  return { deleted: true, id: store.id, name: store.name };
}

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
  updateStoreAccess,
  getStoreApiKey,
  regenerateStoreApiKey,
  updateStoreApiKeyStatus,
  verifyApiKey,
  deleteStore,
  getPublicStore,
};
