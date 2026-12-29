const bcrypt = require('bcryptjs');
const db = require('../config/db');
const customerModel = require('../models/customer.model');
const addressModel = require('../models/address.model');
const storeModel = require('../models/store.model');
const tokenService = require('./token.service');
const { assertActiveCustomer } = require('./address.service');
const { normalizeEmail, normalizePhone, isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const { actorView, storeSummary } = require('../utils/views');
const HttpError = require('../utils/http-error');

const OWNER_MANAGER = ['store_owner', 'store_manager'];

function isAdminCaller(auth) {
  return auth.isService || auth.role === 'platform_admin';
}

// Store staff and service calls can read customers. Platform admins read any store.
function assertStoreStaff(auth) {
  if (isAdminCaller(auth)) return;
  if (auth.actorType !== 'user' || !auth.role || !auth.storeId) {
    throw HttpError.forbidden('Only store staff can use this route.');
  }
}

function assertCanChangeCustomer(auth) {
  if (isAdminCaller(auth)) return;
  if (auth.actorType !== 'user' || !OWNER_MANAGER.includes(auth.role) || !auth.storeId) {
    throw HttpError.forbidden('Only a store owner or store manager can change customer status.');
  }
}

function staffStoreId(auth, query = {}) {
  if (isAdminCaller(auth)) return query.store_id || null;
  return auth.storeId;
}

async function listCustomers(auth, query = {}) {
  assertStoreStaff(auth);
  const { page, limit, offset } = parsePagination(query);
  const storeId = staffStoreId(auth, query);
  if (storeId && !isUuid(storeId)) throw HttpError.badRequest('store_id must be a valid id.');
  const { rows, total } = await customerModel.list({
    storeId,
    search: query.search ? String(query.search).trim() : undefined,
    status: query.status,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getCustomer(auth, id) {
  assertStoreStaff(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const customer = await customerModel.findById(id);
  if (!customer) throw HttpError.notFound('Customer not found.');
  if (!isAdminCaller(auth) && customer.store_id !== auth.storeId) {
    throw HttpError.forbidden('You cannot view a customer of another store.');
  }
  return customer;
}

async function setCustomerStatus(auth, id, status) {
  assertCanChangeCustomer(auth);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const customer = await customerModel.findById(id);
  if (!customer) throw HttpError.notFound('Customer not found.');
  if (!isAdminCaller(auth) && customer.store_id !== auth.storeId) {
    throw HttpError.forbidden('You cannot change a customer of another store.');
  }
  const updated = await customerModel.update(id, { status });
  if (status !== 'active') {
    await tokenService.revokeAllForActor('customer', id);
  }
  return updated;
}

// ---------- Customer self service ----------

async function getMe(auth) {
  const customer = await assertActiveCustomer(auth);
  const store = await storeModel.findById(customer.store_id);
  return { user: actorView(customer), store: storeSummary(store) };
}

async function updateMe(auth, payload) {
  const customer = await assertActiveCustomer(auth);
  const patch = {};

  if (payload.full_name !== undefined) {
    const name = String(payload.full_name).trim();
    if (name.length < 2) throw HttpError.badRequest('full_name must be at least 2 characters.');
    patch.full_name = name;
  }

  if (payload.phone !== undefined) {
    const phone = normalizePhone(payload.phone);
    if (phone) {
      const other = await customerModel.findByStoreAndPhone(customer.store_id, phone);
      if (other && other.id !== customer.id) {
        throw new HttpError(409, 'PHONE_IN_USE', 'This phone number is used by another account.');
      }
    }
    patch.phone = phone;
  }

  if (payload.email !== undefined && payload.email !== null) {
    const email = normalizeEmail(payload.email);
    if (email) {
      const other = await customerModel.findByStoreAndEmail(customer.store_id, email);
      if (other && other.id !== customer.id) {
        throw new HttpError(409, 'EMAIL_IN_USE', 'This email is used by another account.');
      }
      patch.email = email;
    }
  }

  if (payload.avatar_url !== undefined) {
    patch.avatar_url = payload.avatar_url ? String(payload.avatar_url).trim() : null;
  }

  if (payload.marketing_opt_in !== undefined) {
    patch.marketing_opt_in = payload.marketing_opt_in === true;
  }

  let passwordHash = null;
  if (payload.new_password) {
    if (customer.password_hash) {
      if (!payload.current_password) {
        throw HttpError.badRequest('current_password is required to change the password.');
      }
      const matches = await bcrypt.compare(String(payload.current_password), customer.password_hash);
      if (!matches) throw new HttpError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is not correct.');
    }
    passwordHash = await bcrypt.hash(String(payload.new_password), 10);
  }

  let updated = await customerModel.update(customer.id, patch);
  if (passwordHash) {
    updated = await customerModel.updatePassword(customer.id, passwordHash);
    await tokenService.revokeAllForActor('customer', customer.id);
  }

  const store = await storeModel.findById(customer.store_id);
  return { user: actorView(updated), store: storeSummary(store) };
}

// Closes the customer account: removes addresses, blocks the account and removes personal details.
async function deleteMe(auth) {
  const customer = await assertActiveCustomer(auth);
  await db.withTransaction(async (client) => {
    await addressModel.removeAllForCustomer(customer.store_id, customer.id, client);
    await customerModel.anonymize(customer.id, client);
  });
  await tokenService.revokeAllForActor('customer', customer.id);
  return { deleted: true };
}

module.exports = {
  listCustomers,
  getCustomer,
  setCustomerStatus,
  getMe,
  updateMe,
  deleteMe,
};
