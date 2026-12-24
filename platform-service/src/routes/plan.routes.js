const express = require('express');
const ctrl = require('../controllers/plan.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const platformAdmin = [requireActor('user'), requireRole('platform_admin')];
const signedInUser = [requireActor('user')];

router.get('/', signedInUser, v.planListRules, ctrl.listPlans);
router.post('/', platformAdmin, v.planCreateRules, ctrl.createPlan);
router.get('/:id', signedInUser, v.idParamRules, ctrl.getPlan);
router.patch('/:id', platformAdmin, v.planUpdateRules, ctrl.updatePlan);
router.delete('/:id', platformAdmin, v.idParamRules, ctrl.deletePlan);

module.exports = router;
