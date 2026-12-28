const express = require('express');
const ctrl = require('../controllers/branch.controller');
const { requireAuth } = require('../middleware/auth.middleware');

const router = express.Router();

router.get('/', requireAuth, ctrl.listBranches);
router.post('/', requireAuth, ctrl.createBranch);
router.get('/:branchId', requireAuth, ctrl.getBranch);
router.patch('/:branchId', requireAuth, ctrl.updateBranch);
router.patch('/:branchId/services', requireAuth, ctrl.updateBranchServices);
router.delete('/:branchId', requireAuth, ctrl.deleteBranch);

module.exports = router;
