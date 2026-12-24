const jwt = require('jsonwebtoken');
const config = require('../config/config');

function extractToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

function verifyRequest(req) {
  const token = extractToken(req);
  if (token) {
    const payload = jwt.verify(token, config.jwt.secret);
    const actorType = payload.actor_type || 'user';

    if (actorType === 'user' && !payload.role) {
      const err = new Error('Token has no role.');
      err.status = 401;
      err.code = 'INVALID_TOKEN';
      throw err;
    }

    return {
      id: payload.sub,
      actorType,
      role: payload.role || null,
      storeId: payload.store_id || null,
      email: payload.email || null,
      fullName: payload.full_name || null,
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

module.exports = { verifyRequest, requireAuth };
