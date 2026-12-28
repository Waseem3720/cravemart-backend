const jwt = require('jsonwebtoken');
const config = require('../config/config');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7).trim(), config.jwtSecret);
      req.auth = {
        id: payload.sub,
        actorType: payload.actor_type || 'user',
        role: payload.role || null,
        storeId: payload.store_id || null,
        branchId: payload.branch_id || null,
        email: payload.email || null,
        fullName: payload.full_name || null,
        isService: false,
      };
      return next();
    } catch {
      return res.status(401).json({ success: false, error: { code: 'INVALID_TOKEN', message: 'Access token is not valid.' } });
    }
  }
  if (req.headers['x-internal-key'] === config.internalApiKey) {
    req.auth = { id: null, actorType: 'service', role: 'service', storeId: null, branchId: null, isService: true };
    return next();
  }
  return res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } });
}

function resolveStoreId(auth, requested) {
  if (auth.isService || auth.role === 'platform_admin') return requested || auth.storeId || null;
  return auth.storeId || null;
}

module.exports = { requireAuth, resolveStoreId };
