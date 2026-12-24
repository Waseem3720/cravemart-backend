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

module.exports = { customerOf, riderOf };
