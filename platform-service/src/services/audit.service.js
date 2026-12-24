const HttpError = require('../utils/http-error');
const { isPlatformAdmin, actorTypeFor } = require('../utils/actors');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const auditModel = require('../models/audit.model');

const ACTOR_TYPES = ['user', 'customer', 'rider', 'platform_admin', 'system'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clientIp(req) {
  if (!req) return null;
  const forwarded = req.headers && req.headers['x-forwarded-for'];
  const raw = forwarded ? String(forwarded).split(',')[0].trim() : req.ip || null;
  if (!raw) return null;
  const clean = String(raw).replace(/^::ffff:/, '').trim();
  return clean || null;
}

async function createAudit(auth, payload = {}, req) {
  const action = cleanText(payload.action, 120);
  if (!action) throw HttpError.badRequest('action is required.');

  const admin = isPlatformAdmin(auth);
  const storeId = admin ? payload.store_id || null : auth.storeId || null;
  if (storeId && !UUID_RE.test(String(storeId))) {
    throw HttpError.badRequest('store_id must be a valid id.');
  }
  let metadata = {};
  if (payload.metadata !== undefined && payload.metadata !== null) {
    if (typeof payload.metadata !== 'object' || Array.isArray(payload.metadata)) {
      throw HttpError.badRequest('metadata must be a JSON object.');
    }
    metadata = payload.metadata;
  }

  return auditModel.create({
    store_id: storeId,
    actor_type: actorTypeFor(auth),
    actor_id: auth ? auth.id || null : null,
    action,
    entity_type: cleanText(payload.entity_type, 80),
    entity_id: cleanText(payload.entity_id, 120),
    metadata,
    ip_address: clientIp(req),
  });
}

async function listAuditLogs(auth, query = {}) {
  const admin = isPlatformAdmin(auth);
  let storeId = admin ? query.store_id || null : null;
  if (!admin) {
    if (!auth || !auth.storeId) {
      throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');
    }
    storeId = auth.storeId;
  }
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await auditModel.list({
    storeId,
    actorType: query.actor_type || null,
    actorId: query.actor_id || null,
    action: query.action || null,
    entityType: query.entity_type || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

module.exports = { ACTOR_TYPES, createAudit, listAuditLogs };
