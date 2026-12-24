const jwt = require('jsonwebtoken');
const config = require('../config/config');

// Public paths do not need a token. If a token is sent, it must be valid.
function isPublicRequest(req) {
  // Use originalUrl: inside app.use('/api', ...) req.path has no '/api' prefix.
  const path = (req.originalUrl || req.url || '').split('?')[0];
  const method = req.method.toUpperCase();

  if (path === '/health' || path === '/ready') return true;
  if (path.startsWith('/api/auth/')) return true;

  // Storefront product browsing is public for the site and the customer app.
  if (
    method === 'GET' &&
    /^\/api\/(categories|brands|products|reviews|banners)(\/|$)/.test(path)
  ) {
    return true;
  }

  // Storefront stock status: in stock or out of stock.
  if (method === 'GET' && /^\/api\/inventory\/public(\/|$)/.test(path)) {
    return true;
  }

  // Storefront delivery check and coupon list.
  if (method === 'GET' && /^\/api\/(zones|coupons)\/public(\/|$)/.test(path)) {
    return true;
  }

  // Public platform announcements for storefronts and apps.
  if (method === 'GET' && /^\/api\/platform\/public(\/|$)/.test(path)) return true;

  // Payment provider callbacks and public store lookup.
  if (path.startsWith('/api/payments/webhooks')) return true;
  if (method === 'POST' && /^\/api\/platform\/webhooks\/stripe(\/|$)/.test(path)) return true;
  if (method === 'GET' && /^\/api\/stores\/(public|slug)(\/|$)/.test(path)) return true;

  return false;
}

function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  const isPublic = isPublicRequest(req);

  if (!token) {
    if (isPublic) return next();
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
    });
  }

  try {
    const payload = jwt.verify(token, config.jwt.secret);
    const actorType = payload.actor_type || 'user';

    if (actorType === 'user' && !payload.role) {
      return res.status(401).json({
        success: false,
        error: { code: 'INVALID_TOKEN', message: 'Token has no role.' },
      });
    }

    req.auth = {
      id: payload.sub,
      actorType,
      role: payload.role || null,
      storeId: payload.store_id || null,
      email: payload.email || null,
    };
    return next();
  } catch (err) {
    const expired = err.name === 'TokenExpiredError';
    return res.status(401).json({
      success: false,
      error: {
        code: expired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
        message: expired ? 'Access token has expired.' : 'Access token is not valid.',
      },
    });
  }
}

module.exports = { authenticate, isPublicRequest };
