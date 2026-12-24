const announcementService = require('../services/announcement.service');
const { ok, created } = require('../utils/response');
const asyncHandler = require('../utils/async-handler');

exports.listAnnouncements = asyncHandler(async (req, res) => {
  return ok(res, await announcementService.listAnnouncements(req.auth, req.query));
});

exports.activeAnnouncements = asyncHandler(async (req, res) => {
  return ok(res, await announcementService.activeAnnouncements(req.auth, req.query));
});

exports.publicAnnouncements = asyncHandler(async (req, res) => {
  return ok(res, await announcementService.activeAnnouncements(null, req.query));
});

exports.getAnnouncement = asyncHandler(async (req, res) => {
  return ok(res, await announcementService.getAnnouncement(req.auth, req.params.id));
});

exports.createAnnouncement = asyncHandler(async (req, res) => {
  return created(res, await announcementService.createAnnouncement(req.auth, req.body));
});

exports.updateAnnouncement = asyncHandler(async (req, res) => {
  return ok(res, await announcementService.updateAnnouncement(req.auth, req.params.id, req.body));
});

exports.deleteAnnouncement = asyncHandler(async (req, res) => {
  return ok(res, await announcementService.deleteAnnouncement(req.auth, req.params.id));
});
