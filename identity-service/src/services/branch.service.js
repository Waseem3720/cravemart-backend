const branchModel = require('../models/branch.model');
const storeModel = require('../models/store.model');
const securityAuditModel = require('../models/security-audit.model');
const { isUuid, text, normalizeEmail, normalizePhone } = require('../utils/normalize');
const HttpError = require('../utils/http-error');

function resolveStoreId(auth, requestedStoreId) {
  if (auth.isService || auth.role === 'platform_admin') {
    const id = requestedStoreId || auth.storeId;
    if (!id || !isUuid(id)) throw HttpError.badRequest('store_id must be a valid id.');
    return id;
  }
  if (!auth.storeId) throw HttpError.forbidden('Store context required.');
  if (requestedStoreId && requestedStoreId !== auth.storeId) {
    throw HttpError.forbidden('You cannot access branches of another store.');
  }
  return auth.storeId;
}

function assertSubset(parentList, childList, label) {
  if (!Array.isArray(parentList) || parentList.length === 0) return childList;
  const allowed = new Set(parentList);
  const invalid = childList.filter((item) => !allowed.has(item));
  if (invalid.length > 0) {
    throw HttpError.badRequest(`${label} contains items not enabled on the parent store: ${invalid.join(', ')}`);
  }
  return childList;
}

async function listBranches(auth, requestedStoreId) {
  const storeId = resolveStoreId(auth, requestedStoreId);
  const rows = await branchModel.listByStore(storeId);
  if (auth.branchId && !auth.isService && auth.role !== 'platform_admin') {
    return rows.filter((b) => b.id === auth.branchId);
  }
  return rows;
}

async function getBranch(auth, requestedStoreId, branchId) {
  const storeId = resolveStoreId(auth, requestedStoreId);
  if (!isUuid(branchId)) throw HttpError.badRequest('branchId must be a valid id.');
  const branch = await branchModel.findById(storeId, branchId);
  if (!branch) throw HttpError.notFound('Branch not found.');
  if (auth.branchId && auth.branchId !== branch.id && auth.role !== 'platform_admin' && !auth.isService) {
    throw HttpError.forbidden('You do not have access to this branch.');
  }
  return branch;
}

async function createBranch(auth, requestedStoreId, payload, ip) {
  const storeId = resolveStoreId(auth, requestedStoreId);
  if (!auth.isService && auth.role !== 'platform_admin' && auth.role !== 'store_owner') {
    throw HttpError.forbidden('Only a platform admin or store owner can create branches.');
  }
  if (auth.branchId && auth.role !== 'platform_admin' && !auth.isService) {
    throw HttpError.forbidden('Branch-scoped logins cannot create branches.');
  }
  const store = await storeModel.findById(storeId);
  if (!store) throw HttpError.notFound('Store not found.');

  const currentCount = await branchModel.countByStore(storeId);
  if (auth.role !== 'platform_admin' && !auth.isService && currentCount >= Number(store.max_branches || 1)) {
    throw HttpError.conflict(`Branch limit reached (${store.max_branches}). Upgrade plan to add more branches.`);
  }

  const branch = await branchModel.create({
    store_id: storeId,
    name: text(payload.name, 120),
    code: payload.code ? String(payload.code).trim().toUpperCase().slice(0, 24) : null,
    branch_type: payload.branch_type || 'store',
    email: payload.email ? normalizeEmail(payload.email) : null,
    phone: payload.phone ? normalizePhone(payload.phone) : null,
    address_line1: text(payload.address_line1, 160),
    address_line2: text(payload.address_line2, 160),
    city: text(payload.city, 80),
    postcode: text(payload.postcode, 20),
    is_default: currentCount === 0,
    status: payload.status || 'active',
    services: Array.isArray(payload.services) ? assertSubset(store.services, payload.services, 'services') : null,
    dash_widgets: Array.isArray(payload.dash_widgets) ? assertSubset(store.dash_widgets, payload.dash_widgets, 'dash_widgets') : null,
    settings: payload.settings || {},
  });

  await securityAuditModel.log({
    storeId,
    actorId: auth.id,
    actorRole: auth.role,
    actorEmail: auth.email,
    event: 'branch.created',
    subject: branch.id,
    detail: { name: branch.name, code: branch.code },
    ip,
  });

  return branch;
}

async function updateBranch(auth, requestedStoreId, branchId, payload) {
  const storeId = resolveStoreId(auth, requestedStoreId);
  if (!auth.isService && auth.role !== 'platform_admin' && !['store_owner', 'store_manager'].includes(auth.role)) {
    throw HttpError.forbidden('You do not have permission to edit branches.');
  }
  const existing = await getBranch(auth, storeId, branchId);
  const patch = {};
  if (payload.name !== undefined) patch.name = text(payload.name, 120);
  if (payload.code !== undefined) patch.code = payload.code ? String(payload.code).trim().toUpperCase().slice(0, 24) : null;
  if (payload.branch_type !== undefined) patch.branch_type = payload.branch_type;
  if (payload.email !== undefined) patch.email = payload.email ? normalizeEmail(payload.email) : null;
  if (payload.phone !== undefined) patch.phone = payload.phone ? normalizePhone(payload.phone) : null;
  if (payload.address_line1 !== undefined) patch.address_line1 = text(payload.address_line1, 160);
  if (payload.address_line2 !== undefined) patch.address_line2 = text(payload.address_line2, 160);
  if (payload.city !== undefined) patch.city = text(payload.city, 80);
  if (payload.postcode !== undefined) patch.postcode = text(payload.postcode, 20);
  if (payload.status !== undefined) patch.status = payload.status;
  if (payload.settings !== undefined) patch.settings = { ...(existing.settings || {}), ...(payload.settings || {}) };

  return branchModel.update(storeId, existing.id, patch);
}

async function updateBranchServices(auth, requestedStoreId, branchId, payload, ip) {
  const storeId = resolveStoreId(auth, requestedStoreId);
  if (!auth.isService && auth.role !== 'platform_admin' && auth.role !== 'store_owner') {
    throw HttpError.forbidden('Only a platform admin or store owner can configure branch services.');
  }
  const store = await storeModel.findById(storeId);
  if (!store) throw HttpError.notFound('Store not found.');
  const existing = await getBranch(auth, storeId, branchId);
  const patch = {};
  if (payload.services !== undefined) {
    patch.services = payload.services === null
      ? null
      : assertSubset(store.services, Array.isArray(payload.services) ? payload.services : [], 'services');
  }
  if (payload.dash_widgets !== undefined) {
    patch.dash_widgets = payload.dash_widgets === null
      ? null
      : assertSubset(store.dash_widgets, Array.isArray(payload.dash_widgets) ? payload.dash_widgets : [], 'dash_widgets');
  }
  const updated = await branchModel.update(storeId, existing.id, patch);
  await securityAuditModel.log({
    storeId,
    actorId: auth.id,
    actorRole: auth.role,
    actorEmail: auth.email,
    event: 'branch.services.updated',
    subject: existing.id,
    detail: patch,
    ip,
  });
  return updated;
}

async function deleteBranch(auth, requestedStoreId, branchId, ip) {
  const storeId = resolveStoreId(auth, requestedStoreId);
  if (!auth.isService && auth.role !== 'platform_admin' && auth.role !== 'store_owner') {
    throw HttpError.forbidden('Only a platform admin or store owner can delete branches.');
  }
  const existing = await getBranch(auth, storeId, branchId);
  if (existing.is_default) {
    throw HttpError.badRequest('Cannot delete the default main branch.');
  }
  await branchModel.deleteById(storeId, existing.id);
  await securityAuditModel.log({
    storeId,
    actorId: auth.id,
    actorRole: auth.role,
    actorEmail: auth.email,
    event: 'branch.deleted',
    subject: existing.id,
    detail: { name: existing.name },
    ip,
  });
  return { deleted: true, id: existing.id };
}

module.exports = {
  listBranches,
  getBranch,
  createBranch,
  updateBranch,
  updateBranchServices,
  deleteBranch,
};
