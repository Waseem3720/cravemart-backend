const { createProxyMiddleware } = require('http-proxy-middleware');
const config = require('../config/config');

// Each entry lists the gateway path prefixes that belong to one service.
const ROUTE_TABLE = [
  {
    name: 'identity',
    prefixes: [
      '/api/auth',
      '/api/users',
      '/api/customers',
      '/api/riders',
      '/api/stores',
      '/api/branches',
      '/api/rider-requests',
      '/api/integrations',
    ],
  },
  {
    name: 'catalog',
    prefixes: ['/api/categories', '/api/brands', '/api/products', '/api/reviews', '/api/banners', '/api/favourites'],
  },
  {
    name: 'inventory',
    prefixes: ['/api/inventory', '/api/stock', '/api/reservations'],
  },
  {
    name: 'order',
    prefixes: ['/api/cart', '/api/coupons', '/api/zones', '/api/orders', '/api/deliveries', '/api/shifts'],
  },
  {
    name: 'procurement',
    prefixes: ['/api/suppliers', '/api/purchase-orders', '/api/purchase-receipts'],
  },
  {
    name: 'payment',
    prefixes: [
      '/api/payments',
      '/api/refunds',
      '/api/tips',
      '/api/wallets',
      '/api/settlements',
      '/api/payouts',
      '/api/cash-handovers',
      '/api/payment-settings',
    ],
  },
  {
    name: 'platform',
    prefixes: ['/api/platform'],
  },
  {
    name: 'media',
    prefixes: ['/api/media'],
  },
  {
    name: 'epos',
    prefixes: ['/api/epos', '/api/sync'],
  },
  {
    name: 'reporting',
    prefixes: ['/api/reports'],
  },
];

const IDENTITY_HEADERS = [
  'x-user-id',
  'x-actor-type',
  'x-user-role',
  'x-store-id',
  'x-branch-id',
  'x-impersonating',
  'x-request-id',
];

function createServiceProxy(serviceName, target, prefix) {
  return createProxyMiddleware({
    target,
    changeOrigin: true,
    xfwd: true,
    // The proxy is mounted on the prefix, so Express strips it from req.url.
    // Add it back: the services expect the full '/api/...' path.
    pathRewrite: (path) => prefix + (path.startsWith('/') ? path : `/${path}`),
    on: {
      proxyReq(proxyReq, req) {
        // Never trust identity headers from the client. Set them again from the token.
        for (const header of IDENTITY_HEADERS) {
          proxyReq.removeHeader(header);
        }

        if (req.auth) {
          proxyReq.setHeader('x-user-id', req.auth.id);
          proxyReq.setHeader('x-actor-type', req.auth.actorType);
          if (req.auth.role) proxyReq.setHeader('x-user-role', req.auth.role);
          if (req.auth.storeId) proxyReq.setHeader('x-store-id', req.auth.storeId);
          if (req.auth.branchId) proxyReq.setHeader('x-branch-id', req.auth.branchId);
          if (req.auth.impersonating) proxyReq.setHeader('x-impersonating', 'true');
        }
        if (req.requestId) proxyReq.setHeader('x-request-id', req.requestId);
      },
      error(err, req, res) {
        console.error(`[api-gateway] ${serviceName} proxy error:`, err.message);
        if (res.headersSent) return;
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            error: {
              code: 'SERVICE_UNAVAILABLE',
              message: `${serviceName}-service is not reachable.`,
            },
          })
        );
      },
    },
  });
}

function registerProxyRoutes(app) {
  for (const route of ROUTE_TABLE) {
    const target = config.services[route.name];
    if (!target) {
      console.warn(`[api-gateway] no target URL for ${route.name}-service`);
      continue;
    }
    for (const prefix of route.prefixes) {
      app.use(prefix, createServiceProxy(route.name, target, prefix));
    }
  }

  // Optional local-dev public file serving (GET/HEAD only) when Nginx is not
  // fronting /uploads/. In production, Nginx serves /uploads/ directly from disk.
  if (config.serveUploadsLocally && config.services.media) {
    app.use('/uploads', (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return res.status(405).json({
          success: false,
          error: {
            code: 'METHOD_NOT_ALLOWED',
            message: 'Only GET and HEAD are allowed on /uploads.',
          },
        });
      }
      return next();
    });
    app.use('/uploads', createServiceProxy('media', config.services.media, '/uploads'));
  }
}

module.exports = { registerProxyRoutes, ROUTE_TABLE };
