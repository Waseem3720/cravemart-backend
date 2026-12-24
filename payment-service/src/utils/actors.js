const HttpError = require('./http-error');

// Customer routes use the customer from the token.
function customerOf(auth) {
  if (!auth || auth.actorType !== 'customer' || !auth.id) {
    throw HttpError.forbidden('This route is for customer accounts.');
  }
  if (!auth.storeId) throw new HttpError(403, 'STORE_REQUIRED', 'This account has no store.');
  return {
    customerId: auth.id,
    storeId: auth.storeId,
    email: auth.email || null,
    fullName: auth.fullName || null,
  };
}

// Rider routes use the rider from the token.
function riderOf(auth) {
  if (!auth || auth.actorType !== 'rider' || !auth.id) {
    throw HttpError.forbidden('This route is for rider accounts.');
  }
  if (!auth.storeId) throw new HttpError(403, 'STORE_REQUIRED', 'This account has no store.');
  return { riderId: auth.id, storeId: auth.storeId, fullName: auth.fullName || null };
}

// Payment writes by staff are for the till and the store office.
function assertCashier(auth) {
  if (auth.isService) return;
  if (auth.actorType === 'user' && ['store_owner', 'store_manager', 'cashier'].includes(auth.role)) return;
  throw HttpError.forbidden('Only store owners, managers and cashiers can record payments.');
}

module.exports = { customerOf, riderOf, assertCashier };
