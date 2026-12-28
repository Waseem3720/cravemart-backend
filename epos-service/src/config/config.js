const path = require('path');

require('dotenv').config();
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

module.exports = {
  serviceName: 'epos-service',
  env: process.env.NODE_ENV || 'development',
  port: Number(process.env.EPOS_SERVICE_PORT || process.env.PORT || 3009),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    name: process.env.DB_NAME || process.env.EPOS_DB_NAME || 'cravemart_epos',
    user: process.env.DB_USER || 'cravemart',
    password: process.env.DB_PASSWORD || 'cravemart',
    poolMax: Number(process.env.DB_POOL_MAX || 10),
    ssl: process.env.DB_SSL === 'true',
  },
  jwtSecret: process.env.JWT_SECRET || 'development-only-secret',
  internalApiKey: process.env.INTERNAL_API_KEY || 'dev-internal-key',
  corsOrigin: (process.env.CORS_ORIGIN || '*')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
};
