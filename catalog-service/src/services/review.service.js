const reviewModel = require('../models/review.model');
const productModel = require('../models/product.model');
const { text, isUuid } = require('../utils/normalize');
const { storeIdFor, parseBool } = require('../utils/store-scope');
const { parsePagination, paginated } = require('../utils/pagination');
const HttpError = require('../utils/http-error');
const identityClient = require('./identity.client');

function publicReview(review) {
  const { customer_id, is_visible, store_id, ...rest } = review;
  return rest;
}

async function publicReviews(query = {}) {
  const store = await identityClient.resolvePublicStore(query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const productId = query.product_id;

  if (!isUuid(productId)) throw HttpError.badRequest('product_id must be a valid id.');
  const product = await productModel.findById(productId, store.id);
  if (!product) throw HttpError.notFound('Product not found.');

  const { rows, total } = await reviewModel.list({
    storeId: store.id,
    productId,
    isVisible: true,
    limit,
    offset,
  });
  const summary = await reviewModel.summary(store.id, productId);
  return { summary, ...paginated(rows.map(publicReview), total, page, limit) };
}

async function listReviewsStaff(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await reviewModel.list({
    storeId,
    productId: query.product_id || undefined,
    rating: query.rating ? parseInt(query.rating, 10) : undefined,
    isVisible: parseBool(query.is_visible),
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function createReview(auth, payload) {
  const storeId = storeIdFor(auth, payload);
  const productId = payload.product_id;
  if (!isUuid(productId)) throw HttpError.badRequest('product_id must be a valid id.');

  const product = await productModel.findById(productId, storeId, { activeOnly: true });
  if (!product) throw HttpError.notFound('Product not found.');

  const orderId = payload.order_id || null;
  const existing = await reviewModel.findByCustomerProduct(storeId, productId, auth.id, orderId);
  if (existing) throw new HttpError(409, 'REVIEW_EXISTS', 'You already reviewed this product.');

  return reviewModel.create({
    store_id: storeId,
    product_id: productId,
    customer_id: auth.id,
    order_id: orderId,
    rating: payload.rating,
    comment: payload.comment ? text(payload.comment, 2000) : null,
    is_visible: true,
  });
}

async function loadReview(auth, id, source = {}) {
  const storeId = storeIdFor(auth, source);
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const review = await reviewModel.findById(id, storeId);
  if (!review) throw HttpError.notFound('Review not found.');
  return { review, storeId };
}

// Customer edits their own review.
async function updateMyReview(auth, id, payload) {
  const { review, storeId } = await loadReview(auth, id);
  if (auth.actorType === 'customer' && review.customer_id !== auth.id) {
    throw HttpError.forbidden('You can only edit your own review.');
  }
  const patch = {};
  if (payload.rating !== undefined) patch.rating = payload.rating;
  if (payload.comment !== undefined) patch.comment = payload.comment ? text(payload.comment, 2000) : null;
  return reviewModel.update(review.id, storeId, patch);
}

// The signed-in customer's own reviews.
async function listMyReviews(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await reviewModel.list({
    storeId,
    customerId: auth.id,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

// Store owner or manager hides or shows a review.
async function setReviewVisibility(auth, id, isVisible, source = {}) {
  const { review, storeId } = await loadReview(auth, id, source);
  return reviewModel.update(review.id, storeId, { is_visible: isVisible === true });
}

// Customers delete their own review. Store owner/manager can delete reviews in their store.
async function deleteReview(auth, id, source = {}) {
  const { review, storeId } = await loadReview(auth, id, source);

  if (auth.actorType === 'customer') {
    if (review.customer_id !== auth.id) throw HttpError.forbidden('You can only delete your own review.');
  } else if (auth.actorType === 'rider') {
    throw HttpError.forbidden('Riders cannot delete reviews.');
  } else if (!auth.isService && !['store_owner', 'store_manager'].includes(auth.role)) {
    throw HttpError.forbidden('You do not have permission to delete this review.');
  }

  await reviewModel.remove(review.id, storeId);
  return { deleted: true };
}

module.exports = {
  publicReviews,
  listReviewsStaff,
  listMyReviews,
  createReview,
  updateMyReview,
  setReviewVisibility,
  deleteReview,
};
