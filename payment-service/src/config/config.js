const path = require('path');

require('dotenv').config();
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const config = {
  serviceName: 'payment-service',
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.PAYMENT_SERVICE_PORT || process.env.PORT || 3006),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    name: process.env.DB_NAME || process.env.PAYMENT_DB_NAME || 'cravemart_payment',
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
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || null,
  corsOrigin: (process.env.CORS_ORIGIN || '*')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
  services: {
    identity: process.env.IDENTITY_SERVICE_URL || 'http://localhost:3001',
    catalog: process.env.CATALOG_SERVICE_URL || 'http://localhost:3002',
    inventory: process.env.INVENTORY_SERVICE_URL || 'http://localhost:3003',
    order: process.env.ORDER_SERVICE_URL || 'http://localhost:3004',
    procurement: process.env.PROCUREMENT_SERVICE_URL || 'http://localhost:3005',
    platform: process.env.PLATFORM_SERVICE_URL || 'http://localhost:3007',
  },
};

module.exports = config;
