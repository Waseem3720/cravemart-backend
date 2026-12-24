const db = require('../config/db');

const STORE_COLUMNS = `
  id, name, slug, legal_name, email, phone,
  address_line1, address_line2, city, postcode, country,
  currency, timezone, logo_url, status, settings, created_at, updated_at
`;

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
  'settings',
];

function runner(client) {
  return client || db;
}

async function findById(id, client) {
  const { rows } = await runner(client).query(`SELECT ${STORE_COLUMNS} FROM stores WHERE id = $1`, [id]);
  return rows[0] || null;
}

async function findBySlug(slug, client) {
  const { rows } = await runner(client).query(`SELECT ${STORE_COLUMNS} FROM stores WHERE slug = $1`, [slug]);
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
        country, currency, timezone, logo_url, status, settings)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10,'GB'),COALESCE($11,'GBP'),COALESCE($12,'Europe/London'),$13,COALESCE($14,'pending'),COALESCE($15,'{}'::jsonb))
     RETURNING ${STORE_COLUMNS}`,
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
      data.settings ? JSON.stringify(data.settings) : null,
    ]
  );
  return rows[0];
}

async function update(id, patch, client) {
  const sets = [];
  const params = [];
  for (const key of UPDATABLE) {
    if (patch[key] !== undefined) {
      params.push(key === 'settings' ? JSON.stringify(patch[key]) : patch[key]);
      const cast = key === 'settings' ? '::jsonb' : '';
      sets.push(`${key} = $${params.length}${cast}`);
    }
  }
  if (sets.length === 0) return findById(id, client);
  params.push(id);
  const { rows } = await runner(client).query(
    `UPDATE stores SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${STORE_COLUMNS}`,
    params
  );
  return rows[0] || null;
}

async function list({ search, status, limit, offset }) {
  const where = [];
  const params = [];
  if (status) {
    params.push(status);
    where.push(`status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(name ILIKE $${params.length} OR slug ILIKE $${params.length} OR email ILIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totalResult = await db.query(`SELECT COUNT(*)::int AS total FROM stores ${whereSql}`, params);
  const listParams = [...params, limit, offset];
  const { rows } = await db.query(
    `SELECT ${STORE_COLUMNS} FROM stores ${whereSql} ORDER BY created_at DESC LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams
  );
  return { rows, total: totalResult.rows[0].total };
}

// Public storefront data. Exposes only safe whitelisted settings keys (no private settings).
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

module.exports = { STORE_COLUMNS, findById, findBySlug, slugExists, create, update, list, publicView };
