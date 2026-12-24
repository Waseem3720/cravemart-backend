const express = require('express');
const ctrl = require('../controllers/zone.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor, requireStore } = require('../middleware/auth.middleware');

const router = express.Router();

// Public storefront: delivery area and fee check for a postcode.
router.get('/public/check', v.publicZoneCheckRules, ctrl.publicCheck);

router.use(requireAuth);

const staffRead = [requireActor('user'), requireRole('store_owner', 'store_manager', 'cashier', 'staff'), requireStore];
const ownerManager = [requireActor('user'), requireRole('store_owner', 'store_manager'), requireStore];

router.get('/', staffRead, v.zoneListRules, ctrl.listZones);
router.post('/', ownerManager, v.createZoneRules, ctrl.createZone);
router.get('/:id', staffRead, v.idParamRules, ctrl.getZone);
router.patch('/:id', ownerManager, v.plainIdParamRules, v.updateZoneRules, ctrl.updateZone);
router.delete('/:id', ownerManager, v.idParamRules, ctrl.deleteZone);

module.exports = router;
