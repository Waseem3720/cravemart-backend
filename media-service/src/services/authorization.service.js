const HttpError = require('../utils/http-error');
const { normalizeUuid } = require('../utils/normalize');

/**
 * Finds the matching permission rule for an authenticated caller and category.
 * Internal service calls (x-internal-key) are always permitted.
 */
function matchPermissionRule(auth, categoryDef) {
  if (!auth) {
    throw HttpError.unauthorized('Authentication is required.');
  }
  if (auth.isService) {
    return { isService: true, requiresExplicitStoreId: true };
  }

  const rule = (categoryDef.permissions || []).find((perm) => {
    if (perm.actorType !== auth.actorType) return false;
    if (perm.actorType === 'user') {
      return Array.isArray(perm.roles) && perm.roles.includes(auth.role);
    }
    return true;
  });

  if (!rule) {
    throw HttpError.forbidden(
      `Your account does not have permission to manage ${categoryDef.name} media.`
    );
  }
  return { isService: false, requiresExplicitStoreId: Boolean(rule.requiresExplicitStoreId) };
}

/**
 * Resolves and strictly validates the tenant store_id for an upload operation.
 *
 * Rules:
 * - Store-scoped callers (store_owner, store_manager, rider) MUST have a valid
 *   store_id in their verified JWT. If they also pass a store_id in the request
 *   body/query and it differs from the JWT store_id, reject with 403 STORE_MISMATCH.
 * - Platform-level callers (platform_admin) and internal service calls MUST
 *   supply a valid UUID store_id explicitly.
 */
function resolveAuthorizedStoreId(auth, categoryDef, requestedStoreId) {
  const match = matchPermissionRule(auth, categoryDef);
  const rawReq =
    requestedStoreId !== undefined && requestedStoreId !== null && String(requestedStoreId).trim() !== ''
      ? String(requestedStoreId).trim()
      : null;

  if (match.isService || match.requiresExplicitStoreId) {
    if (!rawReq) {
      throw HttpError.badRequest('store_id is required for this account.', 'STORE_ID_REQUIRED');
    }
    const storeId = normalizeUuid(rawReq);
    if (!storeId) {
      throw HttpError.badRequest('store_id must be a valid UUID.', 'INVALID_STORE_ID');
    }
    return { storeId, requiresStoreExistenceCheck: true };
  }

  const tokenStoreId = normalizeUuid(auth.storeId);
  if (!tokenStoreId) {
    throw HttpError.forbidden('This action requires a store-scoped account.', 'STORE_REQUIRED');
  }

  if (rawReq !== null) {
    const reqStoreId = normalizeUuid(rawReq);
    if (!reqStoreId) {
      throw HttpError.badRequest('store_id must be a valid UUID.', 'INVALID_STORE_ID');
    }
    if (reqStoreId !== tokenStoreId) {
      throw HttpError.forbidden(
        'Cannot upload or manage media for a different store.',
        'STORE_MISMATCH'
      );
    }
  }

  return { storeId: tokenStoreId, requiresStoreExistenceCheck: false };
}

/**
 * Enforces category role permission AND strict store ownership for deletion
 * of an already-parsed storage key.
 */
function authorizeDeleteForKey(auth, categoryDef, parsedKey) {
  const match = matchPermissionRule(auth, categoryDef);

  if (match.isService || match.requiresExplicitStoreId) {
    return;
  }

  const tokenStoreId = normalizeUuid(auth.storeId);
  if (!tokenStoreId) {
    throw HttpError.forbidden('This action requires a store-scoped account.', 'STORE_REQUIRED');
  }

  if (parsedKey.storeId !== tokenStoreId) {
    throw HttpError.forbidden(
      'Cannot delete media belonging to another store.',
      'STORE_MISMATCH'
    );
  }
}

module.exports = {
  matchPermissionRule,
  resolveAuthorizedStoreId,
  authorizeDeleteForKey,
};
