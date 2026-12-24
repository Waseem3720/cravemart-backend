const { body, param, query, validationResult } = require('express-validator');
const HttpError = require('../utils/http-error');

const SORTS = ['name', 'newest', 'price_asc', 'price_desc'];

function validate(req, res, next) {
  const errors = validationResult(req);
  if (errors.isEmpty()) return next();
  const details = errors.array().map((e) => ({ field: e.path || e.param, message: e.msg }));
  return next(HttpError.validation('Validation failed.', details));
}

const uuid = (field, location = 'param', required = false) => {
  const chain = location === 'query' ? query(field) : location === 'body' ? body(field) : param(field);
  const base = required ? chain.exists({ values: 'falsy' }).withMessage(`${field} is required.`) : chain.optional({ nullable: true });
  return base.isUUID().withMessage(`${field} must be a valid id.`);
};

const optionalBool = (field, location = 'body') => (location === 'query' ? query(field) : body(field))
  .optional()
  .isIn(['true', 'false', true, false])
  .withMessage(`${field} must be true or false.`);

const paginationRules = [
  query('page').optional().isInt({ min: 1 }),
  query('limit').optional().isInt({ min: 1 }),
];

// Store reference for public storefront requests.
const storeRefQueryRules = [
  query('store_slug').optional({ nullable: true }).isString().trim().isLength({ max: 80 }),
  query('store_id').optional({ nullable: true }).isString().trim(),
];

const publicListRules = [...storeRefQueryRules, validate];

const slugRule = (field = 'slug') =>
  body(field)
    .optional({ nullable: true })
    .isString()
    .trim()
    .isLength({ max: 80 })
    .matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .withMessage(`${field} must use lowercase letters, numbers and single hyphens.`);

// ---------- Categories ----------

const categoryListRules = [
  ...paginationRules,
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('parent_id').optional({ nullable: true }).isUUID().withMessage('parent_id must be a valid id.'),
  optionalBool('is_active', 'query'),
  query('tree').optional().isIn(['true', 'false']),
  validate,
];

const createCategoryRules = [
  body('name').exists({ values: 'falsy' }).withMessage('name is required.').isString().trim().isLength({ min: 1, max: 100 }),
  slugRule('slug'),
  uuid('parent_id', 'body'),
  body('description').optional({ nullable: true }).isString().trim().isLength({ max: 1000 }),
  body('image_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('color').optional({ nullable: true }).isString().trim().isLength({ max: 9 }),
  body('sort_order').optional().isInt({ min: -100000, max: 100000 }),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.'),
  validate,
];

const updateCategoryRules = [
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }),
  slugRule('slug'),
  uuid('parent_id', 'body'),
  body('description').optional({ nullable: true }).isString().trim().isLength({ max: 1000 }),
  body('image_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('color').optional({ nullable: true }).isString().trim().isLength({ max: 9 }),
  body('sort_order').optional().isInt({ min: -100000, max: 100000 }),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.'),
  validate,
];

// ---------- Brands ----------

const brandListRules = [
  ...paginationRules,
  query('search').optional().isString().trim().isLength({ max: 100 }),
  optionalBool('is_active', 'query'),
  validate,
];

const createBrandRules = [
  body('name').exists({ values: 'falsy' }).withMessage('name is required.').isString().trim().isLength({ min: 1, max: 100 }),
  slugRule('slug'),
  body('logo_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.'),
  validate,
];

const updateBrandRules = [
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }),
  slugRule('slug'),
  body('logo_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.'),
  validate,
];

// ---------- Products ----------

const productListRules = [
  ...paginationRules,
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('category_id').optional({ nullable: true }).isUUID().withMessage('category_id must be a valid id.'),
  query('brand_id').optional({ nullable: true }).isUUID().withMessage('brand_id must be a valid id.'),
  query('include_children').optional().isIn(['true', 'false']),
  optionalBool('is_active', 'query'),
  optionalBool('is_featured', 'query'),
  query('sort').optional().isIn(SORTS).withMessage(`sort must be one of: ${SORTS.join(', ')}.`),
  validate,
];

const publicProductListRules = [
  ...storeRefQueryRules,
  ...paginationRules,
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('category_id').optional({ nullable: true }).isUUID().withMessage('category_id must be a valid id.'),
  query('brand_id').optional({ nullable: true }).isUUID().withMessage('brand_id must be a valid id.'),
  query('include_children').optional().isIn(['true', 'false']),
  optionalBool('is_featured', 'query'),
  query('sort').optional().isIn(SORTS).withMessage(`sort must be one of: ${SORTS.join(', ')}.`),
  validate,
];

const publicProductDetailRules = [
  ...storeRefQueryRules,
  param('id').isUUID().withMessage('id must be a valid id.'),
  validate,
];

const createProductRules = [
  body('name').exists({ values: 'falsy' }).withMessage('name is required.').isString().trim().isLength({ min: 1, max: 200 }),
  slugRule('slug'),
  uuid('category_id', 'body'),
  uuid('brand_id', 'body'),
  body('sku').optional({ nullable: true }).isString().trim().isLength({ max: 60 }),
  body('barcode').optional({ nullable: true }).isString().trim().isLength({ max: 60 }),
  body('description').optional({ nullable: true }).isString().trim().isLength({ max: 5000 }),
  body('short_description').optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body('unit').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('price_pence').exists({ values: 'null' }).withMessage('price_pence is required.').isInt({ min: 0, max: 100000000 }).withMessage('price_pence must be a whole number of pence, 0 or more.'),
  body('compare_at_price_pence').optional({ nullable: true }).isInt({ min: 0, max: 100000000 }).withMessage('compare_at_price_pence must be a whole number of pence, 0 or more.'),
  body('cost_price_pence').optional({ nullable: true }).isInt({ min: 0, max: 100000000 }).withMessage('cost_price_pence must be a whole number of pence, 0 or more.'),
  body('tax_rate').optional().isFloat({ min: 0, max: 100 }).withMessage('tax_rate must be 0 to 100.'),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.'),
  body('is_featured').optional().isBoolean().withMessage('is_featured must be true or false.'),
  body('age_restricted').optional().isBoolean().withMessage('age_restricted must be true or false.'),
  body('image_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('attributes').optional().isObject().withMessage('attributes must be an object.'),
  validate,
];

const updateProductRules = [
  body('name').optional().isString().trim().isLength({ min: 1, max: 200 }),
  slugRule('slug'),
  uuid('category_id', 'body'),
  uuid('brand_id', 'body'),
  body('sku').optional({ nullable: true }).isString().trim().isLength({ max: 60 }),
  body('barcode').optional({ nullable: true }).isString().trim().isLength({ max: 60 }),
  body('description').optional({ nullable: true }).isString().trim().isLength({ max: 5000 }),
  body('short_description').optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body('unit').optional({ nullable: true }).isString().trim().isLength({ max: 30 }),
  body('price_pence').optional().isInt({ min: 0, max: 100000000 }).withMessage('price_pence must be a whole number of pence, 0 or more.'),
  body('compare_at_price_pence').optional({ nullable: true }).isInt({ min: 0, max: 100000000 }).withMessage('compare_at_price_pence must be a whole number of pence, 0 or more.'),
  body('cost_price_pence').optional({ nullable: true }).isInt({ min: 0, max: 100000000 }).withMessage('cost_price_pence must be a whole number of pence, 0 or more.'),
  body('tax_rate').optional().isFloat({ min: 0, max: 100 }).withMessage('tax_rate must be 0 to 100.'),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.'),
  body('is_featured').optional().isBoolean().withMessage('is_featured must be true or false.'),
  body('age_restricted').optional().isBoolean().withMessage('age_restricted must be true or false.'),
  body('image_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('attributes').optional().isObject().withMessage('attributes must be an object.'),
  validate,
];

const bulkProductsRules = [
  body('rows').isArray({ min: 1, max: 500 }).withMessage('rows must be an array of 1 to 500 products.'),
  validate,
];

// ---------- Product images ----------

const createImageRules = [
  body('url').exists({ values: 'falsy' }).withMessage('url is required.').isString().trim().isLength({ min: 1, max: 500 }),
  body('alt_text').optional({ nullable: true }).isString().trim().isLength({ max: 200 }),
  body('sort_order').optional().isInt({ min: -100000, max: 100000 }),
  body('is_primary').optional().isBoolean().withMessage('is_primary must be true or false.'),
  validate,
];

const updateImageRules = [
  body('url').optional().isString().trim().isLength({ min: 1, max: 500 }),
  body('alt_text').optional({ nullable: true }).isString().trim().isLength({ max: 200 }),
  body('sort_order').optional().isInt({ min: -100000, max: 100000 }),
  body('is_primary').optional().isBoolean().withMessage('is_primary must be true or false.'),
  validate,
];

// ---------- Reviews ----------

const publicReviewListRules = [
  ...storeRefQueryRules,
  ...paginationRules,
  query('product_id').exists({ values: 'falsy' }).withMessage('product_id is required.').isUUID().withMessage('product_id must be a valid id.'),
  validate,
];

const staffReviewListRules = [
  ...paginationRules,
  query('product_id').optional({ nullable: true }).isUUID().withMessage('product_id must be a valid id.'),
  query('rating').optional().isInt({ min: 1, max: 5 }),
  optionalBool('is_visible', 'query'),
  validate,
];

const createReviewRules = [
  body('product_id').exists({ values: 'falsy' }).withMessage('product_id is required.').isUUID().withMessage('product_id must be a valid id.'),
  body('order_id').optional({ nullable: true }).isUUID().withMessage('order_id must be a valid id.'),
  body('rating').exists({ values: 'falsy' }).withMessage('rating is required.').isInt({ min: 1, max: 5 }).withMessage('rating must be 1 to 5.'),
  body('comment').optional({ nullable: true }).isString().trim().isLength({ max: 2000 }),
  validate,
];

const updateReviewRules = [
  body('rating').optional().isInt({ min: 1, max: 5 }).withMessage('rating must be 1 to 5.'),
  body('comment').optional({ nullable: true }).isString().trim().isLength({ max: 2000 }),
  validate,
];

const reviewVisibilityRules = [
  body('is_visible').exists({ values: 'null' }).withMessage('is_visible is required.').isBoolean().withMessage('is_visible must be true or false.'),
  validate,
];

// ---------- Banners ----------

const publicBannersRules = [...storeRefQueryRules, validate];

const bannerListRules = [
  ...paginationRules,
  optionalBool('is_active', 'query'),
  validate,
];

const createBannerRules = [
  body('title').exists({ values: 'falsy' }).withMessage('title is required.').isString().trim().isLength({ min: 1, max: 150 }),
  body('subtitle').optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body('image_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('link_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('sort_order').optional().isInt({ min: -100000, max: 100000 }),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.'),
  body('starts_at').optional({ nullable: true }).isISO8601().withMessage('starts_at must be an ISO date.'),
  body('ends_at').optional({ nullable: true }).isISO8601().withMessage('ends_at must be an ISO date.'),
  validate,
];

const updateBannerRules = [
  body('title').optional().isString().trim().isLength({ min: 1, max: 150 }),
  body('subtitle').optional({ nullable: true }).isString().trim().isLength({ max: 300 }),
  body('image_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('link_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
  body('sort_order').optional().isInt({ min: -100000, max: 100000 }),
  body('is_active').optional().isBoolean().withMessage('is_active must be true or false.'),
  body('starts_at').optional({ nullable: true }).isISO8601().withMessage('starts_at must be an ISO date.'),
  body('ends_at').optional({ nullable: true }).isISO8601().withMessage('ends_at must be an ISO date.'),
  validate,
];

const idParamRule = [param('id').isUUID().withMessage('id must be a valid id.'), validate];
const imageIdParamRule = [
  param('id').isUUID().withMessage('id must be a valid id.'),
  param('imageId').isUUID().withMessage('imageId must be a valid id.'),
  validate,
];

module.exports = {
  validate,
  publicListRules,
  idParamRule,
  imageIdParamRule,
  categoryListRules,
  createCategoryRules,
  updateCategoryRules,
  brandListRules,
  createBrandRules,
  updateBrandRules,
  productListRules,
  publicProductListRules,
  publicProductDetailRules,
  createProductRules,
  updateProductRules,
  bulkProductsRules,
  createImageRules,
  updateImageRules,
  publicReviewListRules,
  staffReviewListRules,
  createReviewRules,
  updateReviewRules,
  reviewVisibilityRules,
  publicBannersRules,
  bannerListRules,
  createBannerRules,
  updateBannerRules,
};
