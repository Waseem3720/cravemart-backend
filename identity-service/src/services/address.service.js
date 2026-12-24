const db = require('../config/db');
const addressModel = require('../models/address.model');
const customerModel = require('../models/customer.model');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');

async function assertActiveCustomer(auth) {
  if (auth.actorType !== 'customer' || !auth.id) {
    throw HttpError.forbidden('This route is for customer accounts.');
  }
  const customer = await customerModel.findById(auth.id);
  if (!customer) throw HttpError.unauthorized('Account not found.');
  if (customer.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_BLOCKED', 'This account is blocked.');
  }
  return customer;
}

function addressFields(payload) {
  const addressLine1 = payload.address_line1 !== undefined ? String(payload.address_line1).trim().slice(0, 200) : undefined;
  if (addressLine1 !== undefined && addressLine1.length < 3) {
    throw HttpError.badRequest('address_line1 must be at least 3 characters.');
  }
  return {
    label: payload.label !== undefined ? payload.label || 'home' : undefined,
    address_line1: addressLine1,
    address_line2: payload.address_line2 !== undefined ? payload.address_line2 : undefined,
    city: payload.city !== undefined ? payload.city : undefined,
    postcode: payload.postcode !== undefined ? String(payload.postcode).trim().toUpperCase().slice(0, 20) : undefined,
    latitude: payload.latitude !== undefined ? payload.latitude : undefined,
    longitude: payload.longitude !== undefined ? payload.longitude : undefined,
  };
}

async function requireAddressId(id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
}

async function listAddresses(auth) {
  const customer = await assertActiveCustomer(auth);
  return addressModel.listByCustomer(customer.store_id, customer.id);
}

async function createAddress(auth, payload) {
  const customer = await assertActiveCustomer(auth);
  const fields = addressFields(payload);

  return db.withTransaction(async (client) => {
    const count = await addressModel.countForCustomer(customer.store_id, customer.id, client);
    const makeDefault = payload.is_default === true || count === 0;
    if (makeDefault) {
      await addressModel.clearDefault(customer.store_id, customer.id, null, client);
    }
    return addressModel.create(
      {
        store_id: customer.store_id,
        customer_id: customer.id,
        ...fields,
        is_default: makeDefault,
      },
      client
    );
  });
}

async function updateAddress(auth, id, payload) {
  const customer = await assertActiveCustomer(auth);
  await requireAddressId(id);
  const existing = await addressModel.findForCustomer(id, customer.store_id, customer.id);
  if (!existing) throw HttpError.notFound('Address not found.');

  const fields = addressFields(payload);

  await db.withTransaction(async (client) => {
    const updated = await addressModel.update(id, customer.store_id, customer.id, fields, client);
    if (!updated) throw HttpError.notFound('Address not found.');
    if (payload.is_default === true && !updated.is_default) {
      await addressModel.clearDefault(customer.store_id, customer.id, id, client);
      await addressModel.markDefault(id, customer.store_id, customer.id, client);
    } else if (payload.is_default === false && updated.is_default) {
      await addressModel.setDefaultFlag(id, customer.store_id, customer.id, false, client);
    }
  });

  return addressModel.findForCustomer(id, customer.store_id, customer.id);
}

async function setDefaultAddress(auth, id) {
  const customer = await assertActiveCustomer(auth);
  await requireAddressId(id);
  const existing = await addressModel.findForCustomer(id, customer.store_id, customer.id);
  if (!existing) throw HttpError.notFound('Address not found.');

  return db.withTransaction(async (client) => {
    await addressModel.clearDefault(customer.store_id, customer.id, id, client);
    const updated = await addressModel.markDefault(id, customer.store_id, customer.id, client);
    if (!updated) throw HttpError.notFound('Address not found.');
    return updated;
  });
}

async function deleteAddress(auth, id) {
  const customer = await assertActiveCustomer(auth);
  await requireAddressId(id);

  return db.withTransaction(async (client) => {
    const existing = await addressModel.findForCustomer(id, customer.store_id, customer.id);
    if (!existing) throw HttpError.notFound('Address not found.');
    await addressModel.remove(id, customer.store_id, customer.id, client);

    let newDefaultId = null;
    if (existing.is_default) {
      const remaining = await addressModel.listByCustomer(customer.store_id, customer.id);
      const next = remaining.find((row) => row.id !== id);
      if (next) {
        const promoted = await addressModel.markDefault(next.id, customer.store_id, customer.id, client);
        newDefaultId = promoted ? promoted.id : null;
      }
    }
    return { deleted: true, default_address_id: newDefaultId };
  });
}

module.exports = {
  assertActiveCustomer,
  listAddresses,
  createAddress,
  updateAddress,
  setDefaultAddress,
  deleteAddress,
};
