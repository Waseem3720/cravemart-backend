const express = require('express');
const ctrl = require('../controllers/cart.controller');
const v = require('../validators');
const { requireAuth, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();

// Every cart route uses the signed-in customer from the token.
router.use(requireAuth, requireActor('customer'));

router.get('/', v.cartGetRules, ctrl.getCart);
router.patch('/', v.cartUpdateRules, ctrl.updateCart);
router.delete('/', ctrl.abandonCart);
router.post('/items', v.addCartItemRules, ctrl.addItem);
router.patch('/items/:productId', v.updateCartItemRules, ctrl.updateItem);
router.delete('/items/:productId', v.cartItemParamRules, ctrl.removeItem);

module.exports = router;
