const express = require('express');
const ctrl = require('../controllers/overview.controller');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

router.get('/', platformAdmin, ctrl.getOverview);

module.exports = router;
