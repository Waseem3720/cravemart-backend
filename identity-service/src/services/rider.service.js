const bcrypt = require('bcryptjs');
const riderModel = require('../models/rider.model');
const storeModel = require('../models/store.model');
const storeService = require('./store.service');
const tokenService = require('./token.service');
const { normalizeEmail, normalizePhone, isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const { actorView, storeSummary } = require('../utils/views');
const HttpError = require('../utils/http-error');

const DUMMY_HASH = bcrypt.hashSync('cravemart-dummy-password', 10);
const OWNER_MANAGER = ['store_owner', 'store_manager'];

function isAdminCaller(auth) {
  return auth.isService || auth.role === 'platform_admin';
}

function assertStoreStaff(auth) {
  if (isAdminCaller(auth)) return;
  if (auth.actorType !== 'user' || !auth.role || !auth.storeId) {
    throw HttpError.forbidden('Only store staff can use this route.');
  }
}

function assertCanManageRiders(auth) {
  if (isAdminCaller(auth)) return;
  if (auth.actorType === 'user' && OWNER_MANAGER.includes(auth.role) && auth.storeId) return;
  throw HttpError.forbidden('Only a store owner or store manager can manage riders.');
}

async function requireRiderId(id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
}

async function assertActiveRider(auth) {
  if (auth.actorType !== 'rider' || !auth.id) {
    throw HttpError.forbidden('This route is for rider accounts.');
  }
  const rider = await riderModel.findById(auth.id);
  if (!rider) throw HttpError.unauthorized('Account not found.');
  if (rider.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is not active.');
  }
  return rider;
}

// ---------- Rider auth ----------

async function loginRider(payload, meta) {
  const store = await storeService.resolveStoreRef(payload);
  tokenService.assertStoreUsable(store);

  const email = normalizeEmail(payload.email);
  const rider = await riderModel.findByStoreAndEmail(store.id, email);
  const matches = await bcrypt.compare(
    String(payload.password || ''),
    rider && rider.password_hash ? rider.password_hash : DUMMY_HASH
  );
  if (!rider || !matches) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (rider.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is not active.');
  }
  await riderModel.updateLastLogin(rider.id);
  return tokenService.issueTokens('rider', rider, store, meta);
}

// ---------- Rider self service ----------

async function getMe(auth) {
  const rider = await assertActiveRider(auth);
  const store = await storeModel.findById(rider.store_id);
  return { user: actorView(rider), store: storeSummary(store) };
}

async function updateMe(auth, payload) {
  const rider = await assertActiveRider(auth);
  const patch = {};

  if (payload.full_name !== undefined) {
    const name = String(payload.full_name).trim();
    if (name.length < 2) throw HttpError.badRequest('full_name must be at least 2 characters.');
    patch.full_name = name;
  }
  if (payload.phone !== undefined) patch.phone = normalizePhone(payload.phone);
  if (payload.vehicle_type !== undefined) patch.vehicle_type = payload.vehicle_type;
  if (payload.vehicle_registration !== undefined) patch.vehicle_registration = payload.vehicle_registration;
  if (payload.capacity !== undefined) patch.capacity = payload.capacity;

  let passwordHash = null;
  if (payload.new_password) {
    if (!payload.current_password) {
      throw HttpError.badRequest('current_password is required to change the password.');
    }
    const rider = await riderModel.findByIdWithPassword(auth.id);
    const matches = await bcrypt.compare(String(payload.current_password), rider.password_hash);
    if (!matches) throw new HttpError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is not correct.');
    passwordHash = await bcrypt.hash(String(payload.new_password), 10);
  }

  let updated = await riderModel.update(rider.id, patch);
  if (passwordHash) {
    updated = await riderModel.updatePassword(rider.id, passwordHash);
    await tokenService.revokeAllForActor('rider', rider.id);
  }

  const store = await storeModel.findById(rider.store_id);
  return { user: actorView(updated), store: storeSummary(store) };
}

async function setAvailability(auth, isAvailable) {
  const rider = await assertActiveRider(auth);
  return riderModel.update(rider.id, { is_available: isAvailable === true });
}

// ---------- Store side ----------

async function listRiders(auth, query = {}) {
  assertStoreStaff(auth);
  const { page, limit, offset } = parsePagination(query);
  const storeId = isAdminCaller(auth) ? query.store_id || null : auth.storeId;
  if (storeId && !isUuid(storeId)) throw HttpError.badRequest('store_id must be a valid id.');
  let isAvailable;
  if (query.is_available !== undefined) isAvailable = query.is_available === 'true' || query.is_available === true;
  const { rows, total } = await riderModel.list({
    storeId,
    search: query.search ? String(query.search).trim() : undefined,
    status: query.status,
    isAvailable,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getRider(auth, id) {
  await requireRiderId(id);
  const rider = await riderModel.findById(id);
  if (!rider) throw HttpError.notFound('Rider not found.');

  if (auth.actorType === 'rider' && auth.id === rider.id) return rider;
  if (isAdminCaller(auth)) return rider;
  if (auth.actorType === 'user' && auth.storeId && auth.storeId === rider.store_id) return rider;
  throw HttpError.forbidden('You do not have permission to view this rider.');
}

async function createRider(auth, payload) {
  assertCanManageRiders(auth);
  let storeId;
  if (isAdminCaller(auth)) {
    if (!payload.store_id) throw HttpError.badRequest('store_id is required.');
    if (!isUuid(payload.store_id)) throw HttpError.badRequest('store_id must be a valid id.');
    const store = await storeModel.findById(payload.store_id);
    if (!store) throw new HttpError(400, 'INVALID_REFERENCE', 'Store not found.');
    storeId = payload.store_id;
  } else {
    storeId = auth.storeId;
  }

  const email = normalizeEmail(payload.email);
  if (await riderModel.findByStoreAndEmail(storeId, email)) {
    throw new HttpError(409, 'EMAIL_IN_USE', 'A rider with this email already exists in this store.');
  }
  const phone = normalizePhone(payload.phone);
  const passwordHash = await bcrypt.hash(String(payload.password), 10);

  return riderModel.create({
    store_id: storeId,
    full_name: String(payload.full_name).trim(),
    email,
    phone,
    password_hash: passwordHash,
    vehicle_type: payload.vehicle_type ?? null,
    vehicle_registration: payload.vehicle_registration ?? null,
    capacity: payload.capacity ?? 0,
    is_available: payload.is_available ?? true,
    status: 'active',
  });
}

async function loadManageableRider(auth, id) {
  assertCanManageRiders(auth);
  await requireRiderId(id);
  const rider = await riderModel.findById(id);
  if (!rider) throw HttpError.notFound('Rider not found.');
  if (!isAdminCaller(auth) && rider.store_id !== auth.storeId) {
    throw HttpError.forbidden('You cannot change a rider of another store.');
  }
  return rider;
}

async function updateRider(auth, id, payload) {
  const rider = await loadManageableRider(auth, id);
  const patch = {};
  if (payload.full_name !== undefined) {
    const name = String(payload.full_name).trim();
    if (name.length < 2) throw HttpError.badRequest('full_name must be at least 2 characters.');
    patch.full_name = name;
  }
  if (payload.phone !== undefined) patch.phone = normalizePhone(payload.phone);
  if (payload.vehicle_type !== undefined) patch.vehicle_type = payload.vehicle_type;
  if (payload.vehicle_registration !== undefined) patch.vehicle_registration = payload.vehicle_registration;
  if (payload.capacity !== undefined) patch.capacity = payload.capacity;
  return riderModel.update(rider.id, patch);
}

async function setRiderStatus(auth, id, status) {
  const rider = await loadManageableRider(auth, id);
  const updated = await riderModel.update(rider.id, { status });
  if (status !== 'active') {
    await tokenService.revokeAllForActor('rider', rider.id);
  }
  return updated;
}

async function resetRiderPassword(auth, id, password) {
  const rider = await loadManageableRider(auth, id);
  if (auth.actorType === 'rider' && auth.id === rider.id) {
    throw HttpError.badRequest('Use PATCH /api/riders/me to change your own password.');
  }
  const passwordHash = await bcrypt.hash(String(password), 10);
  const updated = await riderModel.updatePassword(rider.id, passwordHash);
  await tokenService.revokeAllForActor('rider', rider.id);
  return updated;
}

async function deleteRider(auth, id) {
  const rider = await loadManageableRider(auth, id);
  await riderModel.update(rider.id, { status: 'inactive', is_available: false });
  await tokenService.revokeAllForActor('rider', rider.id);
  return { deleted: true };
}

module.exports = {
  loginRider,
  getMe,
  updateMe,
  setAvailability,
  listRiders,
  getRider,
  createRider,
  updateRider,
  setRiderStatus,
  resetRiderPassword,
  deleteRider,
};
