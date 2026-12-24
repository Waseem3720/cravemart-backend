const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { isPlatformAdmin } = require('../utils/actors');
const { cleanText, boolOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const announcementModel = require('../models/announcement.model');

const AUDIENCES = ['stores', 'customers', 'riders', 'all'];

function parseDate(value, field) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw HttpError.badRequest(`${field} must be a valid date.`);
  return date;
}

// The audience an app sees by default, from the signed-in user type.
function defaultAudience(auth) {
  if (!auth) return 'customers';
  if (auth.actorType === 'customer') return 'customers';
  if (auth.actorType === 'rider') return 'riders';
  return 'stores';
}

async function listAnnouncements(auth, query = {}) {
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const isActive =
    query.is_active === undefined ? undefined : boolOr(query.is_active, true) === true;
  const { rows, total } = await announcementModel.listAll({
    audience: query.audience || null,
    isActive,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getAnnouncement(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const announcement = await announcementModel.findById(id);
  if (!announcement) throw HttpError.notFound('Announcement not found.');
  return announcement;
}

function checkWindow(startsAt, endsAt) {
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
    throw HttpError.badRequest('ends_at must be after starts_at.');
  }
}

async function createAnnouncement(auth, payload = {}) {
  const title = cleanText(payload.title, 200);
  if (!title) throw HttpError.badRequest('title is required.');
  const body = cleanText(payload.body, 5000);
  if (!body) throw HttpError.badRequest('body is required.');
  const audience = payload.audience || 'stores';
  if (!AUDIENCES.includes(audience)) {
    throw HttpError.badRequest(`audience must be one of: ${AUDIENCES.join(', ')}.`);
  }
  const startsAt = parseDate(payload.starts_at, 'starts_at') ?? null;
  const endsAt = parseDate(payload.ends_at, 'ends_at') ?? null;
  checkWindow(startsAt, endsAt);

  return announcementModel.create({
    title,
    body,
    audience,
    is_active: boolOr(payload.is_active, true),
    starts_at: startsAt,
    ends_at: endsAt,
    created_by: auth ? auth.id || null : null,
  });
}

async function updateAnnouncement(auth, id, payload = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await announcementModel.findById(id);
  if (!existing) throw HttpError.notFound('Announcement not found.');

  const patch = {};
  if (payload.title !== undefined) {
    const title = cleanText(payload.title, 200);
    if (!title) throw HttpError.badRequest('title must not be empty.');
    patch.title = title;
  }
  if (payload.body !== undefined) {
    const body = cleanText(payload.body, 5000);
    if (!body) throw HttpError.badRequest('body must not be empty.');
    patch.body = body;
  }
  if (payload.audience !== undefined) {
    if (!AUDIENCES.includes(payload.audience)) {
      throw HttpError.badRequest(`audience must be one of: ${AUDIENCES.join(', ')}.`);
    }
    patch.audience = payload.audience;
  }
  if (payload.is_active !== undefined) patch.is_active = boolOr(payload.is_active, existing.is_active);
  if (payload.starts_at !== undefined) patch.starts_at = parseDate(payload.starts_at, 'starts_at');
  if (payload.ends_at !== undefined) patch.ends_at = parseDate(payload.ends_at, 'ends_at');

  const startsAt = patch.starts_at !== undefined ? patch.starts_at : existing.starts_at;
  const endsAt = patch.ends_at !== undefined ? patch.ends_at : existing.ends_at;
  checkWindow(startsAt, endsAt);
  if (Object.keys(patch).length === 0) {
    throw HttpError.badRequest('Provide at least one announcement field to change.');
  }
  return announcementModel.update(id, patch);
}

async function deleteAnnouncement(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const removed = await announcementModel.remove(id);
  if (!removed) throw HttpError.notFound('Announcement not found.');
  return { id, deleted: true };
}

// Active announcements for the apps. A caller sees the audience for its account type.
async function activeAnnouncements(auth, query = {}) {
  let audience;
  if (auth && isPlatformAdmin(auth)) {
    audience = query.audience || null;
  } else if (auth) {
    audience = query.audience || defaultAudience(auth);
  } else {
    audience = query.audience || 'customers';
  }
  if (audience && !AUDIENCES.includes(audience)) {
    throw HttpError.badRequest(`audience must be one of: ${AUDIENCES.join(', ')}.`);
  }
  return announcementModel.listActive(audience);
}

module.exports = {
  AUDIENCES,
  listAnnouncements,
  getAnnouncement,
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  activeAnnouncements,
};
