const express = require('express');

const categoryRoutes = require('./category.routes');
const brandRoutes = require('./brand.routes');
const productRoutes = require('./product.routes');
const reviewRoutes = require('./review.routes');
const bannerRoutes = require('./banner.routes');
const branchOverridesRoutes = require('./branch-overrides.routes');
const favouriteRoutes = require('./favourite.routes');

const router = express.Router();

router.use('/categories', categoryRoutes);
router.use('/brands', brandRoutes);
router.use('/products', branchOverridesRoutes);
router.use('/products', productRoutes);
router.use('/reviews', reviewRoutes);
router.use('/banners', bannerRoutes);
router.use('/favourites', favouriteRoutes);

module.exports = router;
