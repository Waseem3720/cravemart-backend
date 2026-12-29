const config = require('./config');

/**
 * Declarative media category registry.
 *
 * Uploader permissions mirror the exact route/service authorization already
 * enforced by CraveMart microservices:
 *   - product / product_gallery / category / brand / banner:
 *       catalog-service -> actor 'user', roles ['store_owner', 'store_manager'], store-scoped
 *   - store_logo:
 *       identity-service -> 'platform_admin' (explicit store_id) OR
 *                           actor 'user', roles ['store_owner', 'store_manager'], store-scoped
 *   - delivery_photo:
 *       order-service POST /api/deliveries/me/:id/complete -> actor 'rider' ONLY, store-scoped
 *   - invoice_pdf:
 *       platform-service POST/PATCH /api/platform/invoices -> 'platform_admin' ONLY (explicit store_id)
 *
 * v1 EXPOSURE NOTE:
 * All 8 categories are intentionally configured with access = 'public' for v1,
 * including `delivery_photo` and `invoice_pdf`. Files under `public/` are served
 * directly by Nginx without authentication. To restrict a category later, change
 * its `access` to 'private' (files will be stored under `${UPLOAD_DIR}/private/`
 * outside Nginx's public alias) and expose an authenticated download route.
 */
const IMAGE_FORMATS = ['jpeg', 'png', 'webp'];
const PDF_FORMATS = ['pdf'];

const MEDIA_CATEGORIES = Object.freeze({
  product: {
    folder: 'products',
    kind: 'image',
    allowedFormats: IMAGE_FORMATS,
    maxBytes: config.upload.maxImageBytes,
    access: 'public',
    permissions: [{ actorType: 'user', roles: ['store_owner', 'store_manager'] }],
    references: [
      { db: 'catalog', table: 'products', column: 'image_url' },
      { db: 'catalog', table: 'product_images', column: 'url' },
    ],
  },
  product_gallery: {
    folder: 'products',
    kind: 'image',
    allowedFormats: IMAGE_FORMATS,
    maxBytes: config.upload.maxImageBytes,
    access: 'public',
    permissions: [{ actorType: 'user', roles: ['store_owner', 'store_manager'] }],
    references: [
      { db: 'catalog', table: 'products', column: 'image_url' },
      { db: 'catalog', table: 'product_images', column: 'url' },
    ],
  },
  category: {
    folder: 'categories',
    kind: 'image',
    allowedFormats: IMAGE_FORMATS,
    maxBytes: config.upload.maxImageBytes,
    access: 'public',
    permissions: [{ actorType: 'user', roles: ['store_owner', 'store_manager'] }],
    references: [{ db: 'catalog', table: 'categories', column: 'image_url' }],
  },
  brand: {
    folder: 'brands',
    kind: 'image',
    allowedFormats: IMAGE_FORMATS,
    maxBytes: config.upload.maxImageBytes,
    access: 'public',
    permissions: [{ actorType: 'user', roles: ['store_owner', 'store_manager'] }],
    references: [{ db: 'catalog', table: 'brands', column: 'logo_url' }],
  },
  banner: {
    folder: 'banners',
    kind: 'image',
    allowedFormats: IMAGE_FORMATS,
    maxBytes: config.upload.maxImageBytes,
    access: 'public',
    permissions: [{ actorType: 'user', roles: ['store_owner', 'store_manager'] }],
    references: [{ db: 'catalog', table: 'banners', column: 'image_url' }],
  },
  store_logo: {
    folder: 'stores',
    kind: 'image',
    allowedFormats: IMAGE_FORMATS,
    maxBytes: config.upload.maxImageBytes,
    access: 'public',
    permissions: [
      { actorType: 'user', roles: ['platform_admin'], requiresExplicitStoreId: true },
      { actorType: 'user', roles: ['store_owner', 'store_manager'] },
    ],
    references: [{ db: 'identity', table: 'stores', column: 'logo_url' }],
  },
  delivery_photo: {
    folder: 'deliveries',
    kind: 'image',
    allowedFormats: IMAGE_FORMATS,
    maxBytes: config.upload.maxImageBytes,
    access: 'public',
    permissions: [{ actorType: 'rider', roles: [] }],
    references: [{ db: 'order', table: 'deliveries', column: 'delivery_photo' }],
  },
  invoice_pdf: {
    folder: 'invoices',
    kind: 'pdf',
    allowedFormats: PDF_FORMATS,
    maxBytes: config.upload.maxPdfBytes,
    access: 'public',
    permissions: [{ actorType: 'user', roles: ['platform_admin'], requiresExplicitStoreId: true }],
    references: [{ db: 'platform', table: 'invoices', column: 'pdf_url' }],
  },
  customer_avatar: {
    folder: 'customers',
    kind: 'image',
    allowedFormats: IMAGE_FORMATS,
    maxBytes: config.upload.maxImageBytes,
    access: 'public',
    permissions: [{ actorType: 'customer', roles: [] }],
    references: [{ db: 'identity', table: 'customers', column: 'avatar_url' }],
  },
});

// Lookup by folder name (used when authorizing deletes from a storage key).
const FOLDER_TO_CATEGORY = Object.freeze(
  Object.entries(MEDIA_CATEGORIES).reduce((acc, [name, def]) => {
    if (!acc[def.folder]) acc[def.folder] = { name, ...def };
    return acc;
  }, {})
);

const ALL_FOLDERS = Object.freeze(Object.keys(FOLDER_TO_CATEGORY));

function getCategory(name) {
  if (!name || typeof name !== 'string') return null;
  const key = name.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(MEDIA_CATEGORIES, key)
    ? { name: key, ...MEDIA_CATEGORIES[key] }
    : null;
}

function getCategoryByFolder(folder) {
  if (!folder || typeof folder !== 'string') return null;
  const key = folder.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(FOLDER_TO_CATEGORY, key)
    ? FOLDER_TO_CATEGORY[key]
    : null;
}

module.exports = {
  MEDIA_CATEGORIES,
  FOLDER_TO_CATEGORY,
  ALL_FOLDERS,
  getCategory,
  getCategoryByFolder,
};
