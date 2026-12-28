const jwt = require('jsonwebtoken');
const config = require('../config/config');

function extractToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

// Returns the caller identity. Needs a valid JWT, or the shared internal key
// for service-to-service calls.
function verifyRequest(req) {
  const token = extractToken(req);
  if (token) {
    const payload = jwt.verify(token, config.jwt.secret);
    return {
      id: payload.sub,
      actorType: payload.actor_type || 'user',
      role: payload.role || null,
      storeId: payload.store_id || null,
      branchId: payload.branch_id || null,
      email: payload.email || null,
      fullName: payload.full_name || null,
      adminRole: payload.admin_role || null,
      permissions: payload.permissions || null,
      tokenVersion: payload.tv ?? 0,
      impersonating: Boolean(payload.impersonating),
      impersonatorId: payload.impersonator_id || null,
      impersonatorEmail: payload.impersonator_email || null,
      isService: false,
    };
  }

  const internalKey = req.headers['x-internal-key'];
  if (internalKey && internalKey === config.internalApiKey) {
    return { id: null, actorType: 'service', role: 'service', storeId: null, isService: true };
  }

  const err = new Error('Authentication is required.');
  err.status = 401;
  err.code = 'UNAUTHENTICATED';
  throw err;
}

function requireAuth(req, res, next) {
  try {
    req.auth = verifyRequest(req);
    return next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        error: { code: 'TOKEN_EXPIRED', message: 'Access token has expired.' },
      });
    }
    if (err.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        error: { code: 'INVALID_TOKEN', message: 'Access token is not valid.' },
      });
    }
    return res.status(err.status || 401).json({
      success: false,
      error: { code: err.code || 'UNAUTHENTICATED', message: err.message },
    });
  }
}

// Only the listed roles can use the route. Service calls pass through.
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.auth) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
      });
    }
    if (req.auth.isService) return next();
    if (!roles.includes(req.auth.role)) {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'You do not have permission for this action.' },
      });
    }
    return next();
  };
}

// Limit a route to one or more actor types: user, customer, rider. Service calls pass through.
function requireActor(...actorTypes) {
  return (req, res, next) => {
    if (!req.auth) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
      });
    }
    if (req.auth.isService) return next();
    if (!actorTypes.includes(req.auth.actorType)) {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'This account type cannot use this route.' },
      });
    }
    if (actorTypes.includes('user') && actorTypes.length === 1 && req.auth.actorType === 'user' && !req.auth.role) {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'This account has no role.' },
      });
    }
    return next();
  };
}

// Store users must have a store. Platform admins do not.
function requireStore(req, res, next) {
  if (req.auth && !req.auth.isService && !req.auth.storeId) {
    return res.status(403).json({
      success: false,
      error: { code: 'STORE_REQUIRED', message: 'This route needs a store account.' },
    });
  }
  return next();
}

module.exports = { verifyRequest, requireAuth, requireRole, requireActor, requireStore };
