const productModel = require('../models/product.model');
const imageModel = require('../models/image.model');
const categoryModel = require('../models/category.model');
const brandModel = require('../models/brand.model');
const { slugify, text, code, isUuid } = require('../utils/normalize');
const { storeIdFor, parseBool } = require('../utils/store-scope');
const { parsePagination, paginated } = require('../utils/pagination');
const HttpError = require('../utils/http-error');
const identityClient = require('./identity.client');

function intOrThrow(value, field, { min = 0, max = 100000000 } = {}) {
  const num = Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw HttpError.validation(`${field} must be a whole number between ${min} and ${max}.`);
  }
  return num;
}

// Reads and checks product fields from a request body.
function productFields(payload, { partial = false } = {}) {
  const fields = {};

  if (payload.name !== undefined) {
    const name = text(payload.name, 200);
    if (!name) throw HttpError.badRequest('name cannot be empty.');
    fields.name = name;
  } else if (!partial) {
    throw HttpError.badRequest('name is required.');
  }

  if (payload.price_pence !== undefined && payload.price_pence !== null && payload.price_pence !== '') {
    fields.price_pence = intOrThrow(payload.price_pence, 'price_pence');
  } else if (!partial) {
    throw HttpError.badRequest('price_pence is required.');
  }

  if (payload.category_id !== undefined) fields.category_id = payload.category_id || null;
  if (payload.brand_id !== undefined) fields.brand_id = payload.brand_id || null;
  if (payload.sku !== undefined) fields.sku = code(payload.sku, 60);
  if (payload.barcode !== undefined) fields.barcode = code(payload.barcode, 60);
  if (payload.description !== undefined) fields.description = payload.description ? text(payload.description, 5000) : null;
  if (payload.short_description !== undefined) fields.short_description = payload.short_description ? text(payload.short_description, 300) : null;
  if (payload.unit !== undefined) fields.unit = text(payload.unit, 30) || 'each';
  if (payload.compare_at_price_pence !== undefined) {
    fields.compare_at_price_pence =
      payload.compare_at_price_pence === null || payload.compare_at_price_pence === ''
        ? null
        : intOrThrow(payload.compare_at_price_pence, 'compare_at_price_pence');
  }
  if (payload.cost_price_pence !== undefined) {
    fields.cost_price_pence =
      payload.cost_price_pence === null || payload.cost_price_pence === ''
        ? null
        : intOrThrow(payload.cost_price_pence, 'cost_price_pence');
  }
  if (payload.tax_rate !== undefined) {
    const rate = Number(payload.tax_rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      throw HttpError.validation('tax_rate must be between 0 and 100.');
    }
    fields.tax_rate = rate;
  }
  if (payload.is_active !== undefined) fields.is_active = payload.is_active === true;
  if (payload.is_featured !== undefined) fields.is_featured = payload.is_featured === true;
  if (payload.age_restricted !== undefined) fields.age_restricted = payload.age_restricted === true;
  if (payload.image_url !== undefined) fields.image_url = payload.image_url ? text(payload.image_url, 500) : null;
  if (payload.attributes !== undefined) {
    fields.attributes = payload.attributes && typeof payload.attributes === 'object' ? payload.attributes : {};
  }
  return fields;
}

async function assertRefs(storeId, fields) {
  if (fields.category_id !== undefined && fields.category_id !== null) {
    if (!isUuid(fields.category_id)) throw HttpError.badRequest('category_id must be a valid id.');
    const category = await categoryModel.findById(fields.category_id, storeId);
    if (!category) throw new HttpError(400, 'INVALID_REFERENCE', 'Category not found in this store.');
  }
  if (fields.brand_id !== undefined && fields.brand_id !== null) {
    if (!isUuid(fields.brand_id)) throw HttpError.badRequest('brand_id must be a valid id.');
    const brand = await brandModel.findById(fields.brand_id, storeId);
    if (!brand) throw new HttpError(400, 'INVALID_REFERENCE', 'Brand not found in this store.');
  }
}

async function uniqueSlug(storeId, base, excludeId = null) {
  const root = slugify(base);
  let candidate = root;
  let counter = 1;
  while (await productModel.slugExists(storeId, candidate, excludeId)) {
    counter += 1;
    const suffix = counter < 50 ? `-${counter}` : `-${Math.random().toString(16).slice(2, 6)}`;
    candidate = `${root.slice(0, 80 - suffix.length)}${suffix}`;
  }
  return candidate;
}

async function assertCodesFree(storeId, fields, excludeId = null) {
  if (fields.sku && (await productModel.skuExists(storeId, fields.sku, excludeId))) {
    throw new HttpError(409, 'SKU_IN_USE', 'This SKU is already used by another product.');
  }
  if (fields.barcode && (await productModel.barcodeExists(storeId, fields.barcode, excludeId))) {
    throw new HttpError(409, 'BARCODE_IN_USE', 'This barcode is already used by another product.');
  }
}

// Resolves a category filter to one id or an id plus all subcategories.
async function categoryFilter(storeId, query) {
  if (!query.category_id) return undefined;
  if (query.include_children === 'true') {
    return categoryModel.descendantIds(storeId, query.category_id);
  }
  return [query.category_id];
}

async function listProducts(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const categoryIds = await categoryFilter(storeId, query);

  const { rows, total } = await productModel.list({
    storeId,
    search: query.search ? String(query.search).trim() : undefined,
    categoryIds,
    brandId: query.brand_id || undefined,
    isActive: parseBool(query.is_active),
    isFeatured: parseBool(query.is_featured),
    sort: query.sort,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getProduct(auth, id, query = {}) {
  const storeId = storeIdFor(auth, query);
  const product = await productModel.findById(id, storeId);
  if (!product) throw HttpError.notFound('Product not found.');
  const images = await imageModel.listByProduct(product.id, storeId);
  return { ...product, images };
}

async function createProduct(auth, payload) {
  const storeId = storeIdFor(auth, payload);
  const fields = productFields(payload);
  await assertRefs(storeId, fields);
  await assertCodesFree(storeId, fields);

  let slug;
  if (payload.slug) {
    slug = slugify(payload.slug);
    if (await productModel.slugExists(storeId, slug)) {
      throw HttpError.conflict('A product with this slug already exists.');
    }
  } else {
    slug = await uniqueSlug(storeId, fields.name);
  }

  const product = await productModel.create({ store_id: storeId, ...fields, slug });
  return { ...product, images: [] };
}

async function updateProduct(auth, id, payload) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await productModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Product not found.');

  const fields = productFields(payload, { partial: true });
  await assertRefs(storeId, fields);
  await assertCodesFree(storeId, fields, id);

  if (payload.slug !== undefined && payload.slug !== null) {
    const slug = slugify(payload.slug);
    if (slug !== existing.slug && (await productModel.slugExists(storeId, slug, id))) {
      throw HttpError.conflict('A product with this slug already exists.');
    }
    fields.slug = slug;
  }

  const product = await productModel.update(id, storeId, fields);
  if (!product) throw HttpError.notFound('Product not found.');
  const images = await imageModel.listByProduct(product.id, storeId);
  return { ...product, images };
}

// Soft delete: the product is switched off so past orders keep their item names.
async function deleteProduct(auth, id) {
  const storeId = storeIdFor(auth, {});
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const product = await productModel.deactivate(id, storeId);
  if (!product) throw HttpError.notFound('Product not found.');
  return { deleted: true, deactivated: true };
}

// Bulk create or update. Each row is: id (for update), name, price_pence, category, etc.
// A bad row is reported in errors and does not stop the other rows.
async function bulkUpsertProducts(auth, payload) {
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const storeId = storeIdFor(auth, payload);
  let created = 0;
  let updated = 0;
  const errors = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    try {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw HttpError.badRequest('Row must be an object.');
      }
      const rowWithStore = { ...row, store_id: storeId };
      if (row.id) {
        if (!isUuid(String(row.id))) throw HttpError.badRequest('id must be a valid id.');
        const existing = await productModel.findById(String(row.id), storeId);
        if (!existing) throw HttpError.notFound('Product not found.');
        await updateProduct(auth, String(row.id), rowWithStore);
        updated += 1;
      } else {
        await createProduct(auth, rowWithStore);
        created += 1;
      }
    } catch (err) {
      const message = err.message || 'Row failed.';
      errors.push({ row: index + 1, message });
    }
  }

  return { created, updated, failed: errors.length, errors };
}

// ---------- Public storefront ----------

async function publicProducts(query = {}) {
  const store = await identityClient.resolvePublicStore(query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const categoryIds = await categoryFilter(store.id, query);

  const { rows, total } = await productModel.list({
    storeId: store.id,
    search: query.search ? String(query.search).trim() : undefined,
    categoryIds,
    brandId: query.brand_id || undefined,
    isActive: true,
    isFeatured: parseBool(query.is_featured),
    sort: query.sort,
    limit,
    offset,
  });
  return { store: { id: store.id, slug: store.slug, currency: store.currency }, ...paginated(rows, total, page, limit) };
}

async function publicProduct(id, query = {}) {
  const store = await identityClient.resolvePublicStore(query);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const product = await productModel.findById(id, store.id, { activeOnly: true });
  if (!product) throw HttpError.notFound('Product not found.');
  const images = await imageModel.listByProduct(product.id, store.id);
  return { ...product, images };
}

module.exports = {
  listProducts,
  getProduct,
  createProduct,
  updateProduct,
  deleteProduct,
  bulkUpsertProducts,
  publicProducts,
  publicProduct,
};
