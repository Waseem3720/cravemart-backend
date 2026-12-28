const path = require('path');

require('dotenv').config();
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

module.exports = {
  serviceName: 'reporting-service',
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.REPORTING_SERVICE_PORT || process.env.PORT || 3010),
  jwtSecret: process.env.JWT_SECRET || 'development-only-secret',
  internalApiKey: process.env.INTERNAL_API_KEY || 'dev-internal-key',
  corsOrigin: (process.env.CORS_ORIGIN || '*')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
  services: {
    identity: process.env.IDENTITY_SERVICE_URL || 'http://localhost:3001',
    catalog: process.env.CATALOG_SERVICE_URL || 'http://localhost:3002',
    order: process.env.ORDER_SERVICE_URL || 'http://localhost:3004',
    epos: process.env.EPOS_SERVICE_URL || 'http://localhost:3009',
  },
};
