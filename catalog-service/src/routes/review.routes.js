const express = require('express');
const ctrl = require('../controllers/review.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Public storefront: visible reviews for one product, with the average rating.
router.get('/public', v.publicReviewListRules, ctrl.publicReviews);

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

// Store side: list and moderate reviews.
router.get('/', staffRead, v.staffReviewListRules, ctrl.listReviewsStaff);
router.patch('/:id/visibility', ownerManager, v.idParamRule, v.reviewVisibilityRules, ctrl.setReviewVisibility);

// Customer: own reviews.
router.get('/me', requireActor('customer'), requireStore, v.staffReviewListRules, ctrl.listMyReviews);
router.post('/', requireActor('customer'), requireStore, v.createReviewRules, ctrl.createReview);
router.patch('/:id', requireActor('customer'), requireStore, v.idParamRule, v.updateReviewRules, ctrl.updateMyReview);

// Customer deletes own review; owner/manager deletes a review in their store.
router.delete('/:id', v.idParamRule, ctrl.deleteReview);

module.exports = router;
