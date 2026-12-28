const bcrypt = require('bcryptjs');
const userModel = require('../models/user.model');
const storeModel = require('../models/store.model');
const tokenService = require('./token.service');
const { normalizeEmail, normalizePhone, isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const HttpError = require('../utils/http-error');

const OWNER_ASSIGNABLE = ['store_manager', 'cashier', 'staff'];
const MANAGER_ASSIGNABLE = ['cashier', 'staff'];

function isAdminCaller(auth) {
  return auth.isService || auth.role === 'platform_admin';
}

function isStoreManagerCaller(auth) {
  return auth.actorType === 'user' && ['store_owner', 'store_manager'].includes(auth.role);
}

function assertCanManage(auth) {
  if (!isAdminCaller(auth) && !isStoreManagerCaller(auth)) {
    throw HttpError.forbidden('Only a store owner, store manager or platform admin can manage staff.');
  }
}

function assignableRoles(auth) {
  if (isAdminCaller(auth)) return null; // any role
  if (auth.role === 'store_owner') return OWNER_ASSIGNABLE;
  return MANAGER_ASSIGNABLE;
}

async function loadTarget(id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const target = await userModel.findById(id);
  if (!target) throw HttpError.notFound('User not found.');
  return target;
}

// Owners manage manager, cashier and staff accounts in their own store.
// Managers manage only cashier and staff accounts in their own store.
function assertCanModifyTarget(auth, target) {
  if (target.role === 'platform_admin' && !isAdminCaller(auth)) {
    throw HttpError.forbidden('You cannot modify a platform admin account.');
  }
  if (isAdminCaller(auth)) return;
  if (auth.actorType !== 'user') throw HttpError.forbidden('You do not have permission for this action.');
  if (!auth.storeId || auth.storeId !== target.store_id) {
    throw HttpError.forbidden('You cannot modify an account of another store.');
  }
  if (auth.role === 'store_owner') {
    if (!OWNER_ASSIGNABLE.includes(target.role)) {
      throw HttpError.forbidden('You cannot modify this account.');
    }
    return;
  }
  if (auth.role === 'store_manager') {
    if (!MANAGER_ASSIGNABLE.includes(target.role)) {
      throw HttpError.forbidden('You cannot modify this account.');
    }
    return;
  }
  throw HttpError.forbidden('You do not have permission for this action.');
}

async function listUsers(auth, query = {}) {
  assertCanManage(auth);
  const { page, limit, offset } = parsePagination(query);
  const storeId = isAdminCaller(auth) ? query.store_id || null : auth.storeId;
  const { rows, total } = await userModel.list({
    storeId,
    search: query.search ? String(query.search).trim() : undefined,
    role: query.role,
    status: query.status,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function createUser(auth, payload) {
  assertCanManage(auth);
  const role = payload.role;
  let storeId = payload.store_id || null;

  if (isAdminCaller(auth)) {
    if (role === 'platform_admin') {
      storeId = null;
    } else {
      if (!storeId) throw HttpError.badRequest('store_id is required for this role.');
      if (!isUuid(storeId)) throw HttpError.badRequest('store_id must be a valid id.');
      const store = await storeModel.findById(storeId);
      if (!store) throw new HttpError(400, 'INVALID_REFERENCE', 'Store not found.');
    }
  } else {
    const allowed = assignableRoles(auth);
    if (!allowed.includes(role)) {
      throw HttpError.forbidden('You cannot create an account with this role.');
    }
    storeId = auth.storeId;
    if (!storeId) throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');
  }

  const email = normalizeEmail(payload.email);
  if (await userModel.emailInUse(email)) {
    throw HttpError.conflict('This email is already used by another account.');
  }
  const phone = normalizePhone(payload.phone);
  const passwordHash = await bcrypt.hash(String(payload.password), 10);

  return userModel.create({
    store_id: storeId,
    branch_id: role === 'platform_admin' ? null : (payload.branch_id || null),
    full_name: String(payload.full_name).trim(),
    email,
    phone,
    password_hash: passwordHash,
    role,
    admin_role: role === 'platform_admin' ? (payload.admin_role || 'owner') : null,
    permissions: role === 'platform_admin' ? (payload.permissions !== undefined ? payload.permissions : 'ALL') : null,
    status: 'active',
  });
}

async function getUser(auth, id) {
  const user = await loadTarget(id);
  if (isAdminCaller(auth)) return user;
  if (auth.actorType === 'user' && auth.id === user.id) return user;
  if (auth.actorType === 'user' && auth.storeId && auth.storeId === user.store_id) {
    if (auth.role === 'store_owner') return user;
    if (auth.role === 'store_manager' && MANAGER_ASSIGNABLE.includes(user.role)) return user;
  }
  throw HttpError.forbidden('You do not have permission to view this user.');
}

async function updateUser(auth, id, payload) {
  const target = await loadTarget(id);
  assertCanModifyTarget(auth, target);

  const isSelf = auth.actorType === 'user' && auth.id === target.id;
  const patch = {};

  if (payload.full_name !== undefined) {
    const name = String(payload.full_name).trim();
    if (name.length < 2) throw HttpError.badRequest('full_name must be at least 2 characters.');
    patch.full_name = name;
  }
  if (payload.phone !== undefined) patch.phone = normalizePhone(payload.phone);

  let roleChanged = false;
  let statusChanged = false;

  if (payload.role !== undefined && payload.role !== target.role) {
    if (isSelf) throw HttpError.badRequest('You cannot change your own role.');
    const allowed = assignableRoles(auth);
    if (allowed && (!allowed.includes(payload.role) || !allowed.includes(target.role))) {
      throw HttpError.forbidden('You cannot change this account to that role.');
    }
    if (isAdminCaller(auth)) {
      if (payload.role === 'platform_admin') {
        patch.role = 'platform_admin';
        patch.store_id = null;
      } else if (!target.store_id) {
        throw HttpError.badRequest('This account has no store. Create a new store account for that role.');
      }
    }
    if (patch.role === undefined) patch.role = payload.role;
    roleChanged = true;
  }

  if (payload.status !== undefined && payload.status !== target.status) {
    if (isSelf) throw HttpError.badRequest('You cannot change your own status.');
    patch.status = payload.status;
    statusChanged = true;
  }

  if (isAdminCaller(auth)) {
    if (payload.admin_role !== undefined) patch.admin_role = payload.admin_role;
    if (payload.permissions !== undefined) patch.permissions = payload.permissions;
    if (payload.branch_id !== undefined) patch.branch_id = payload.branch_id || null;
  } else if (payload.branch_id !== undefined) {
    patch.branch_id = payload.branch_id || null;
  }

  const updated = await userModel.update(target.id, patch);
  if (roleChanged || (statusChanged && updated.status !== 'active')) {
    await userModel.bumpTokenVersion(target.id);
    await tokenService.revokeAllForActor('user', target.id);
  }
  return updated;
}

async function setUserStatus(auth, id, status) {
  const target = await loadTarget(id);
  assertCanModifyTarget(auth, target);
  if (auth.actorType === 'user' && auth.id === target.id) {
    throw HttpError.badRequest('You cannot change your own status.');
  }
  const updated = await userModel.update(target.id, { status });
  if (status !== 'active') {
    await userModel.bumpTokenVersion(target.id);
    await tokenService.revokeAllForActor('user', target.id);
  }
  return updated;
}

async function resetUserPassword(auth, id, password) {
  const target = await loadTarget(id);
  assertCanModifyTarget(auth, target);
  if (auth.actorType === 'user' && auth.id === target.id) {
    throw HttpError.badRequest('Use PATCH /api/auth/me to change your own password.');
  }
  const passwordHash = await bcrypt.hash(String(password), 10);
  const updated = await userModel.updatePassword(target.id, passwordHash);
  await tokenService.revokeAllForActor('user', target.id);
  return updated;
}

// Soft delete: the account is set inactive and all sessions end.
async function deleteUser(auth, id) {
  const target = await loadTarget(id);
  assertCanModifyTarget(auth, target);
  if (auth.actorType === 'user' && auth.id === target.id) {
    throw HttpError.badRequest('You cannot delete your own account.');
  }
  await userModel.update(target.id, { status: 'inactive' });
  await tokenService.revokeAllForActor('user', target.id);
  return { deleted: true };
}

module.exports = {
  listUsers,
  createUser,
  getUser,
  updateUser,
  setUserStatus,
  resetUserPassword,
  deleteUser,
};
