const path = require('path');

// Load service-local .env first, then monorepo root .env.
require('dotenv').config();
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

function toPositiveInt(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

const maxImageMb = toPositiveInt(process.env.MAX_IMAGE_UPLOAD_MB, 5);
const maxPdfMb = toPositiveInt(process.env.MAX_PDF_UPLOAD_MB, 10);

const dbBase = {
  host: process.env.DB_HOST || 'localhost',
  port: toPositiveInt(process.env.DB_PORT, 5432),
  user: process.env.DB_USER || 'cravemart',
  password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : 'cravemart',
  max: toPositiveInt(process.env.DB_POOL_MAX, 5),
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
};

const config = {
  serviceName: 'media-service',
  env: process.env.NODE_ENV || 'development',
  port: toPositiveInt(process.env.MEDIA_SERVICE_PORT || process.env.PORT, 3008),
  corsOrigin: (process.env.CORS_ORIGIN || '*')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
  jwt: {
    secret: process.env.JWT_SECRET || 'development-only-secret',
  },
  internalApiKey: process.env.INTERNAL_API_KEY || 'dev-internal-key',
  upload: {
    // Root directory holding `public/` (and future `private/`) storage trees.
    dir: path.resolve(process.env.UPLOAD_DIR || '/var/lib/cravemart/uploads'),
    // Public URL prefix served by Nginx in production (or Express in local dev).
    publicBaseUrl: String(process.env.PUBLIC_UPLOAD_BASE_URL || 'http://localhost:3000/uploads').replace(/\/+$/, ''),
    // Only enable Express static serving when Nginx is not fronting /uploads.
    serveLocally: process.env.SERVE_UPLOADS_LOCALLY === 'true',
    maxImageBytes: maxImageMb * 1024 * 1024,
    maxPdfBytes: maxPdfMb * 1024 * 1024,
    maxImageWidth: toPositiveInt(process.env.MAX_IMAGE_WIDTH, 4096),
    maxImageHeight: toPositiveInt(process.env.MAX_IMAGE_HEIGHT, 4096),
    maxImagePixels: toPositiveInt(process.env.MAX_IMAGE_PIXELS, 4096 * 4096),
    // Modular adapter selector (only 'local' is implemented in v1).
    storageDriver: process.env.STORAGE_DRIVER || 'local',
  },
  // Read-only DB connections used to protect files still referenced by records
  // and to verify store existence for platform_admin uploads.
  referenceDbs: {
    identity: { ...dbBase, database: process.env.IDENTITY_DB_NAME || 'cravemart_identity' },
    catalog: { ...dbBase, database: process.env.CATALOG_DB_NAME || 'cravemart_catalog' },
    order: { ...dbBase, database: process.env.ORDER_DB_NAME || 'cravemart_order' },
    platform: { ...dbBase, database: process.env.PLATFORM_DB_NAME || 'cravemart_platform' },
  },
};

module.exports = config;
