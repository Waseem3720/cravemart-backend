const bcrypt = require('bcryptjs');
const db = require('../config/db');
const reqModel = require('../models/rider-request.model');
const riderModel = require('../models/rider.model');
const { isUuid, normalizeEmail, normalizePhone, text } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const HttpError = require('../utils/http-error');

function resolveStoreId(auth, queryStoreId) {
  if (auth.isService || auth.role === 'platform_admin') return queryStoreId || null;
  if (!auth.storeId) throw HttpError.forbidden('Store context required.');
  return auth.storeId;
}

async function listRequests(auth, query = {}) {
  const { page, limit, offset } = parsePagination(query);
  const storeId = resolveStoreId(auth, query.store_id);
  const { rows, total } = await reqModel.list({
    storeId,
    branchId: auth.branchId || query.branch_id || null,
    status: query.status,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function createRequest(auth, payload) {
  const storeId = auth.role === 'platform_admin' || auth.isService ? payload.store_id : auth.storeId;
  if (!storeId || !isUuid(storeId)) throw HttpError.badRequest('store_id is required.');
  const fullName = text(payload.full_name, 120);
  const phone = normalizePhone(payload.phone);
  if (!fullName || !phone) throw HttpError.badRequest('full_name and phone are required.');
  try {
    return await reqModel.create({
      store_id: storeId,
      branch_id: payload.branch_id || auth.branchId || null,
      full_name: fullName,
      phone,
      email: payload.email ? normalizeEmail(payload.email) : null,
      vehicle_type: text(payload.vehicle_type, 40),
      vehicle_registration: text(payload.vehicle_registration, 30),
      note: text(payload.note, 500),
      created_by: auth.id || null,
    });
  } catch (err) {
    if (err.code === '23505') {
      throw HttpError.conflict('A pending joining request already exists for this phone number.');
    }
    throw err;
  }
}

async function approveRequest(auth, id, payload) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  if (!payload.password || String(payload.password).length < 8) {
    throw HttpError.badRequest('password (at least 8 characters) is required to approve a rider.');
  }
  const existing = await reqModel.findById(id);
  if (!existing) throw HttpError.notFound('Rider request not found.');
  if (!auth.isService && auth.role !== 'platform_admin' && auth.storeId !== existing.store_id) {
    throw HttpError.forbidden('You cannot approve a request for another store.');
  }
  if (existing.status !== 'pending') {
    throw HttpError.conflict(`Request is already ${existing.status}.`);
  }

  const email = normalizeEmail(payload.email || existing.email);
  if (!email) throw HttpError.badRequest('email is required to create the rider account.');
  const passwordHash = await bcrypt.hash(String(payload.password), 10);

  return db.withTransaction(async (client) => {
    const rider = await riderModel.create(
      {
        store_id: existing.store_id,
        branch_id: existing.branch_id || null,
        full_name: existing.full_name,
        email,
        phone: existing.phone,
        password_hash: passwordHash,
        vehicle_type: existing.vehicle_type,
        vehicle_registration: existing.vehicle_registration,
        capacity: 0,
        status: 'active',
      },
      client
    );
    const updated = await reqModel.markApproved(id, { riderId: rider.id, decidedBy: auth.id }, client);
    return { request: updated, rider };
  });
}

async function rejectRequest(auth, id, payload) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const reason = text(payload.reason, 300);
  if (!reason || reason.length < 3) throw HttpError.badRequest('reason must be 3 to 300 characters.');
  const existing = await reqModel.findById(id);
  if (!existing) throw HttpError.notFound('Rider request not found.');
  if (!auth.isService && auth.role !== 'platform_admin' && auth.storeId !== existing.store_id) {
    throw HttpError.forbidden('You cannot reject a request for another store.');
  }
  if (existing.status !== 'pending') {
    throw HttpError.conflict(`Request is already ${existing.status}.`);
  }
  return reqModel.markRejected(id, { reason, decidedBy: auth.id });
}

module.exports = { listRequests, createRequest, approveRequest, rejectRequest };
