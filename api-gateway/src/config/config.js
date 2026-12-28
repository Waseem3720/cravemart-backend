const path = require('path');

require('dotenv').config();
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const config = {
  serviceName: 'api-gateway',
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.API_GATEWAY_PORT || process.env.PORT || 3000),
  corsOrigin: (process.env.CORS_ORIGIN || '*')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
  jwt: {
    secret: process.env.JWT_SECRET || 'development-only-secret',
  },
  rateLimit: {
    windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60000),
    max: Number(process.env.RATE_LIMIT_MAX || 300),
    authMax: Number(process.env.AUTH_RATE_LIMIT_MAX || 30),
  },
  serveUploadsLocally: process.env.SERVE_UPLOADS_LOCALLY === 'true',
  services: {
    identity: process.env.IDENTITY_SERVICE_URL || 'http://localhost:3001',
    catalog: process.env.CATALOG_SERVICE_URL || 'http://localhost:3002',
    inventory: process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003',
    order: process.env.ORDER_SERVICE_URL || 'http://localhost:3004',
    procurement: process.env.PROCUREMENT_SERVICE_URL || 'http://localhost:3005',
    payment: process.env.PAYMENT_SERVICE_URL || 'http://localhost:3006',
    platform: process.env.PLATFORM_SERVICE_URL || 'http://localhost:3007',
    media: process.env.MEDIA_SERVICE_URL || 'http://localhost:3008',
    epos: process.env.EPOS_SERVICE_URL || 'http://localhost:3009',
    reporting: process.env.REPORTING_SERVICE_URL || 'http://localhost:3010',
  },
};

module.exports = config;
