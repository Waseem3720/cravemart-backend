const express = require('express');
const ctrl = require('../controllers/announcement.controller');
const v = require('../validators');
const { requireAuth, requireRole, requireActor } = require('../middleware/auth.middleware');

const router = express.Router();
router.use(requireAuth);

const anyActor = [requireActor('user', 'customer', 'rider')];
const platformAdmin = [requireActor('user'), requireRole('platform_admin')];

// Active announcements for the signed-in app.
router.get('/active', anyActor, v.activeAnnouncementsRules, ctrl.activeAnnouncements);

// Platform management.
router.get('/', platformAdmin, v.announcementListRules, ctrl.listAnnouncements);
router.post('/', platformAdmin, v.announcementCreateRules, ctrl.createAnnouncement);
router.get('/:id', platformAdmin, v.idParamRules, ctrl.getAnnouncement);
router.patch('/:id', platformAdmin, v.announcementUpdateRules, ctrl.updateAnnouncement);
router.delete('/:id', platformAdmin, v.idParamRules, ctrl.deleteAnnouncement);

module.exports = router;
