const db = require('../config/db');
const { maskApiKey } = require('../utils/crypto');

const STORE_COLUMNS = `
  id, name, slug, legal_name, email, phone,
  address_line1, address_line2, city, postcode, country,
  currency, timezone, logo_url, status,
  api_key_status, api_key_rotated_at,
  access_level, modules, services, dash_widgets, max_branches,
  settings, created_at, updated_at
`;

const STORE_COLUMNS_WITH_KEY = `${STORE_COLUMNS}, api_key`;

const UPDATABLE = [
  'name',
  'slug',
  'legal_name',
  'email',
  'phone',
  'address_line1',
  'address_line2',
  'city',
  'postcode',
  'country',
  'currency',
  'timezone',
  'logo_url',
  'status',
  'api_key',
  'api_key_status',
  'api_key_rotated_at',
  'access_level',
  'modules',
  'services',
  'dash_widgets',
  'max_branches',
  'settings',
];

const JSONB_FIELDS = new Set(['modules', 'services', 'dash_widgets', 'settings']);

function runner(client) {
  return client || db;
}

function sanitizeStoreRow(row) {
  if (!row) return null;
  const { api_key, ...rest } = row;
  return {
    ...rest,
    api_key_preview: maskApiKey(api_key),
    has_api_key: Boolean(api_key),
  };
}

async function findById(id, client) {
  const { rows } = await runner(client).query(`SELECT ${STORE_COLUMNS_WITH_KEY} FROM stores WHERE id = $1`, [id]);
  return sanitizeStoreRow(rows[0] || null);
}

async function findByIdWithApiKey(id, client) {
  const { rows } = await runner(client).query(`SELECT ${STORE_COLUMNS_WITH_KEY} FROM stores WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function findBySlug(slug, client) {
  const { rows } = await runner(client).query(`SELECT ${STORE_COLUMNS_WITH_KEY} FROM stores WHERE slug = $1`, [slug]);
  return sanitizeStoreRow(rows[0] || null);
}

async function findByApiKey(apiKey, client) {
  const { rows } = await runner(client).query(
    `SELECT ${STORE_COLUMNS_WITH_KEY} FROM stores WHERE api_key = $1 LIMIT 1`,
    [String(apiKey || '').trim()]
  );
  return rows[0] || null;
}

async function slugExists(slug) {
  const { rows } = await db.query('SELECT 1 FROM stores WHERE slug = $1', [slug]);
  return rows.length > 0;
}

async function create(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO stores
       (name, slug, legal_name, email, phone, address_line1, address_line2, city, postcode,
        country, currency, timezone, logo_url, status, api_key, api_key_status, api_key_rotated_at,
        access_level, modules, services, dash_widgets, max_branches, settings)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,
             COALESCE($10,'GB'),COALESCE($11,'GBP'),COALESCE($12,'Europe/London'),$13,
             COALESCE($14,'pending'),$15,COALESCE($16,'active'),CASE WHEN $15 IS NOT NULL THEN NOW() ELSE NULL END,
             COALESCE($17,'full'),
             COALESCE($18,'{"pos":true,"online":true,"reports":true,"delivery":true,"inventory":true,"procurement":true}'::jsonb),
             COALESCE($19,'[]'::jsonb),$20,COALESCE($21,1),COALESCE($22,'{}'::jsonb))
     RETURNING ${STORE_COLUMNS_WITH_KEY}`,
    [
      data.name,
      data.slug,
      data.legal_name ?? null,
      data.email,
      data.phone ?? null,
      data.address_line1 ?? null,
      data.address_line2 ?? null,
      data.city ?? null,
      data.postcode ?? null,
      data.country ? String(data.country).toUpperCase() : null,
      data.currency ? String(data.currency).toUpperCase() : null,
      data.timezone ?? null,
      data.logo_url ?? null,
      data.status ?? null,
      data.api_key ?? null,
      data.api_key_status ?? null,
      data.access_level ?? null,
      data.modules ? JSON.stringify(data.modules) : null,
      data.services ? JSON.stringify(data.services) : null,
      data.dash_widgets ? JSON.stringify(data.dash_widgets) : null,
      data.max_branches ?? null,
      data.settings ? JSON.stringify(data.settings) : null,
    ]
  );
  return sanitizeStoreRow(rows[0]);
}

async function update(id, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      const isJson = JSONB_FIELDS.has(key);
      params.push(isJson && patch[key] !== null ? JSON.stringify(patch[key]) : patch[key]);
      const cast = isJson && patch[key] !== null ? '::jsonb' : '';
      sets.push(`${key} = $${params.length}${cast}`);
    }
  }
  if (sets.length === 0) return findById(id, client);
  params.push(id);
  const { rows } = await runner(client).query(
    `UPDATE stores SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${STORE_COLUMNS_WITH_KEY}`,
    params
  );
  return sanitizeStoreRow(rows[0] || null);
}

async function deleteById(id, client) {
  const { rows } = await runner(client).query(
    'DELETE FROM stores WHERE id = $1 RETURNING id, name, slug',
    [id]
  );
  return rows[0] || null;
}

async function list({ search, status, limit, offset }) {
  const where = [];
  const params = [];
  if (status) {
    params.push(status);
    where.push(`s.status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(s.name ILIKE $${params.length} OR s.slug ILIKE $${params.length} OR s.email ILIKE $${params.length} OR COALESCE(s.city,'') ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM stores s ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT s.id, s.name, s.slug, s.legal_name, s.email, s.phone,
            s.address_line1, s.address_line2, s.city, s.postcode, s.country,
            s.currency, s.timezone, s.logo_url, s.status,
            s.api_key, s.api_key_status, s.api_key_rotated_at,
            s.access_level, s.modules, s.services, s.dash_widgets, s.max_branches,
            s.settings, s.created_at, s.updated_at,
            (SELECT COUNT(*)::int FROM branches b WHERE b.store_id = s.id) AS branch_count
     FROM stores s
     ${whereSql}
     ORDER BY s.created_at DESC
     LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows: rows.map(sanitizeStoreRow), total: totalResult.rows[0].total };
}

// Public storefront data. Exposes only safe whitelisted settings keys (no private settings or API keys).
function publicView(store) {
  if (!store) return null;
  const raw = store.settings && typeof store.settings === 'object' ? store.settings : {};
  const publicSettings = {};
  if (raw.tagline) publicSettings.tagline = raw.tagline;
  if (raw.description) publicSettings.description = raw.description;
  if (raw.latitude !== undefined && raw.latitude !== null && raw.latitude !== '') {
    publicSettings.latitude = raw.latitude;
  }
  if (raw.longitude !== undefined && raw.longitude !== null && raw.longitude !== '') {
    publicSettings.longitude = raw.longitude;
  }
  if (raw.social && typeof raw.social === 'object') {
    const social = {};
    for (const key of ['facebook', 'instagram', 'twitter', 'tiktok', 'website']) {
      if (raw.social[key]) social[key] = raw.social[key];
    }
    if (Object.keys(social).length) publicSettings.social = social;
  }
  if (raw.story && typeof raw.story === 'object') {
    const story = {};
    for (const key of ['eyebrow', 'title', 'paragraph1', 'paragraph2', 'paragraph3', 'image', 'circleLabel']) {
      if (raw.story[key]) story[key] = raw.story[key];
    }
    if (Object.keys(story).length) publicSettings.story = story;
  }

  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    legal_name: store.legal_name,
    email: store.email,
    logo_url: store.logo_url,
    phone: store.phone,
    address_line1: store.address_line1,
    address_line2: store.address_line2,
    city: store.city,
    postcode: store.postcode,
    country: store.country,
    currency: store.currency,
    timezone: store.timezone,
    status: store.status,
    settings: publicSettings,
  };
}

module.exports = {
  STORE_COLUMNS,
  findById,
  findByIdWithApiKey,
  findBySlug,
  findByApiKey,
  slugExists,
  create,
  update,
  deleteById,
  list,
  publicView,
};
