const db = require('../config/db');
const imageModel = require('../models/image.model');
const productModel = require('../models/product.model');
const { text } = require('../utils/normalize');
const { storeIdFor } = require('../utils/store-scope');
const HttpError = require('../utils/http-error');

async function loadProduct(storeId, productId) {
  const product = await productModel.findById(productId, storeId);
  if (!product) throw HttpError.notFound('Product not found.');
  return product;
}

async function listImages(auth, productId) {
  const storeId = storeIdFor(auth, {});
  await loadProduct(storeId, productId);
  return imageModel.listByProduct(productId, storeId);
}

async function addImage(auth, productId, payload) {
  const storeId = storeIdFor(auth, payload);
  await loadProduct(storeId, productId);

  const data = {
    store_id: storeId,
    product_id: productId,
    url: text(payload.url, 500),
    alt_text: payload.alt_text !== undefined ? text(payload.alt_text, 200) : null,
    sort_order: payload.sort_order !== undefined ? parseInt(payload.sort_order, 10) || 0 : 0,
    is_primary: payload.is_primary === true,
  };
  if (!data.url) throw HttpError.badRequest('url is required.');

  return db.withTransaction(async (client) => {
    if (data.is_primary) await imageModel.clearPrimary(productId, null, client);
    return imageModel.create(data, client);
  });
}

async function updateImage(auth, productId, imageId, payload) {
  const storeId = storeIdFor(auth, payload);
  await loadProduct(storeId, productId);
  const existing = await imageModel.findById(imageId, productId, storeId);
  if (!existing) throw HttpError.notFound('Image not found.');

  const patch = {};
  if (payload.url !== undefined) patch.url = text(payload.url, 500);
  if (payload.alt_text !== undefined) patch.alt_text = payload.alt_text ? text(payload.alt_text, 200) : null;
  if (payload.sort_order !== undefined) patch.sort_order = parseInt(payload.sort_order, 10) || 0;
  if (payload.is_primary !== undefined) patch.is_primary = payload.is_primary === true;

  return db.withTransaction(async (client) => {
    if (patch.is_primary === true) await imageModel.clearPrimary(productId, imageId, client);
    return imageModel.update(imageId, productId, storeId, patch, client);
  });
}

async function deleteImage(auth, productId, imageId) {
  const storeId = storeIdFor(auth, {});
  await loadProduct(storeId, productId);
  const existing = await imageModel.findById(imageId, productId, storeId);
  if (!existing) throw HttpError.notFound('Image not found.');
  await imageModel.remove(imageId, productId, storeId);
  return { deleted: true };
}

module.exports = { listImages, addImage, updateImage, deleteImage };
