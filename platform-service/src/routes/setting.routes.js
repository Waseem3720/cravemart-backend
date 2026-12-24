const express = require('express');
const ctrl = require('../controllers/setting.controller');
const { adminEmailRouter } = require('./email.routes');
const stripeConfigRouter = require('./stripe-config.routes');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

// Dedicated encrypted integration routes MUST precede /:key
router.use('/email', adminEmailRouter);
router.use('/stripe', stripeConfigRouter);

router.get('/', platformAdmin, ctrl.listSettings);
router.get('/:key', platformAdmin, v.settingKeyRules, ctrl.getSetting);
router.put('/:key', platformAdmin, v.settingPutRules, ctrl.putSetting);
router.delete('/:key', platformAdmin, v.settingKeyRules, ctrl.deleteSetting);

module.exports = router;
