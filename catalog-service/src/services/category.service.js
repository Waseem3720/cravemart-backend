const categoryModel = require('../models/category.model');
const { slugify, text, isUuid } = require('../utils/normalize');
const { storeIdFor, parseBool } = require('../utils/store-scope');
const HttpError = require('../utils/http-error');
const identityClient = require('./identity.client');

async function uniqueSlug(storeId, base, excludeId = null) {
  const root = slugify(base);
  let candidate = root;
  let counter = 1;
  while (await categoryModel.slugExists(storeId, candidate, excludeId)) {
    counter += 1;
    const suffix = counter < 50 ? `-${counter}` : `-${Math.random().toString(16).slice(2, 6)}`;
    candidate = `${root.slice(0, 80 - suffix.length)}${suffix}`;
  }
  return candidate;
}

function categoryFields(payload, { partial = false } = {}) {
  const fields = {};
  if (payload.name !== undefined) {
    const name = text(payload.name, 100);
    if (!name) throw HttpError.badRequest('name cannot be empty.');
    fields.name = name;
  } else if (!partial) {
    throw HttpError.badRequest('name is required.');
  }
  if (payload.description !== undefined) fields.description = payload.description ? text(payload.description, 1000) : null;
  if (payload.image_url !== undefined) fields.image_url = payload.image_url ? text(payload.image_url, 500) : null;
  if (payload.color !== undefined) fields.color = payload.color ? text(payload.color, 9) : null;
  if (payload.sort_order !== undefined) fields.sort_order = parseInt(payload.sort_order, 10) || 0;
  if (payload.is_active !== undefined) fields.is_active = payload.is_active === true;
  if (payload.parent_id !== undefined) fields.parent_id = payload.parent_id || null;
  return fields;
}

function buildTree(rows) {
  const byId = new Map();
  for (const row of rows) byId.set(row.id, { ...row, children: [] });
  const roots = [];
  for (const node of byId.values()) {
    if (node.parent_id && byId.has(node.parent_id)) {
      byId.get(node.parent_id).children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

async function listCategories(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const rows = await categoryModel.list({
    storeId,
    search: query.search ? String(query.search).trim() : undefined,
    parentId: query.parent_id || undefined,
    isActive: parseBool(query.is_active),
  });
  return query.tree === 'true' ? buildTree(rows) : rows;
}

async function getCategory(auth, id) {
  const storeId = storeIdFor(auth, {});
  const category = await categoryModel.findById(id, storeId);
  if (!category) throw HttpError.notFound('Category not found.');
  return category;
}

async function assertParent(storeId, parentId, categoryId = null) {
  if (!parentId) return;
  if (!isUuid(parentId)) throw HttpError.badRequest('parent_id must be a valid id.');
  const parent = await categoryModel.findById(parentId, storeId);
  if (!parent) throw new HttpError(400, 'INVALID_REFERENCE', 'Parent category not found in this store.');
  if (categoryId) {
    if (parentId === categoryId) {
      throw HttpError.badRequest('A category cannot be placed under itself.');
    }
    const underSelf = await categoryModel.isSelfOrDescendant(storeId, categoryId, parentId);
    if (underSelf) {
      throw HttpError.badRequest('A category cannot be placed under its own subcategory.');
    }
  }
}

async function createCategory(auth, payload) {
  const storeId = storeIdFor(auth, payload);
  const fields = categoryFields(payload);

  if (fields.parent_id) await assertParent(storeId, fields.parent_id);

  let slug;
  if (payload.slug) {
    slug = slugify(payload.slug);
    if (await categoryModel.slugExists(storeId, slug)) {
      throw HttpError.conflict('A category with this slug already exists.');
    }
  } else {
    slug = await uniqueSlug(storeId, fields.name);
  }

  return categoryModel.create({ store_id: storeId, ...fields, slug });
}

async function updateCategory(auth, id, payload) {
  const storeId = storeIdFor(auth, payload);
  const existing = await categoryModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Category not found.');

  const fields = categoryFields(payload, { partial: true });
  if (fields.parent_id !== undefined) await assertParent(storeId, fields.parent_id, id);

  if (payload.slug !== undefined && payload.slug !== null) {
    const slug = slugify(payload.slug);
    if (slug !== existing.slug && (await categoryModel.slugExists(storeId, slug, id))) {
      throw HttpError.conflict('A category with this slug already exists.');
    }
    fields.slug = slug;
  }
  // Keep the current slug when only the name changes. Slugs change only when sent.

  return categoryModel.update(id, storeId, fields);
}

async function deleteCategory(auth, id) {
  const storeId = storeIdFor(auth, {});
  const existing = await categoryModel.findById(id, storeId);
  if (!existing) throw HttpError.notFound('Category not found.');
  await categoryModel.remove(id, storeId);
  return { deleted: true };
}

// Public storefront categories: active categories, nested by parent.
async function publicCategories(query) {
  const store = await identityClient.resolvePublicStore(query);
  const rows = await categoryModel.list({ storeId: store.id, isActive: true });
  return buildTree(rows);
}

module.exports = {
  listCategories,
  getCategory,
  createCategory,
  updateCategory,
  deleteCategory,
  publicCategories,
};
