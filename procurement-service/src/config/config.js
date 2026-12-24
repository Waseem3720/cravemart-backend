const path = require('path');

require('dotenv').config();
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const config = {
  serviceName: 'procurement-service',
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PROCUREMENT_SERVICE_PORT || process.env.PORT || 3005),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    name: process.env.DB_NAME || process.env.PROCUREMENT_DB_NAME || 'cravemart_procurement',
    user: process.env.DB_USER || 'cravemart',
    password: process.env.DB_PASSWORD || 'cravemart',
    poolMax: Number(process.env.DB_POOL_MAX || 10),
    ssl: process.env.DB_SSL === 'true',
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'development-only-secret',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshExpiresInDays: Number(process.env.JWT_REFRESH_EXPIRES_IN_DAYS || 30),
  },
  internalApiKey: process.env.INTERNAL_API_KEY || 'dev-internal-key',
  corsOrigin: (process.env.CORS_ORIGIN || '*')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
  services: {
    identity: process.env.IDENTITY_SERVICE_URL || 'http://localhost:3001',
    catalog: process.env.CATALOG_SERVICE_URL || 'http://localhost:3002',
    inventory: process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003',
    order: process.env.ORDER_SERVICE_URL || 'http://localhost:3004',
    payment: process.env.PAYMENT_SERVICE_URL || 'http://localhost:3006',
    platform: process.env.PLATFORM_SERVICE_URL || 'http://localhost:3007',
  },
};

module.exports = config;
