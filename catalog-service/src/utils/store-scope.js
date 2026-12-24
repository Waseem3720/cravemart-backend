const HttpError = require('./http-error');
const { isUuid } = require('./normalize');

// The store a request works on. Store accounts use the store from the token.
// Internal service calls must pass store_id in the query or body.
function storeIdFor(auth, source = {}) {
  if (auth && auth.isService) {
    const id = source.store_id;
    if (!id) throw HttpError.badRequest('store_id is required for service calls.');
    if (!isUuid(id)) throw HttpError.badRequest('store_id must be a valid id.');
    return id;
  }
  if (!auth || !auth.storeId) {
    throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');
  }
  return auth.storeId;
}

function parseBool(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return undefined;
}

module.exports = { storeIdFor, parseBool };
