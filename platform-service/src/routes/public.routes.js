const express = require('express');
const ctrl = require('../controllers/announcement.controller');
const v = require('../validators');

const router = express.Router();

// No auth. The gateway lets GET /api/platform/public/* through.
router.get('/announcements', v.activeAnnouncementsRules, ctrl.publicAnnouncements);

module.exports = router;
