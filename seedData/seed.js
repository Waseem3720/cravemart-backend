'use strict';

/**
 * CraveMart unified seed script.
 *
 * Seeds all 7 CraveMart service databases directly according to each service's
 * database/schema.sql and implementation rules:
 *   - identity-service    -> cravemart_identity
 *   - catalog-service     -> cravemart_catalog
 *   - inventory-service   -> cravemart_inventory
 *   - order-service       -> cravemart_order
 *   - procurement-service -> cravemart_procurement
 *   - payment-service     -> cravemart_payment
 *   - platform-service    -> cravemart_platform
 *
 * Usage (from anywhere in the repo):
 *   node seedData/seed.js
 *
 * Optional env vars (also loaded from D:\CraveMart\.env if present):
 *   DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_SSL
 *   IDENTITY_DB_NAME, CATALOG_DB_NAME, INVENTORY_DB_NAME, ORDER_DB_NAME,
 *   PROCUREMENT_DB_NAME, PAYMENT_DB_NAME, PLATFORM_DB_NAME
 *   SKIP_SCHEMA=true   (skip creating DBs / applying schema.sql files)
 *
 * Idempotent: safe to run multiple times without duplicating rows or
 * double-counting inventory movements.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PROJECT_ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Load pg, bcryptjs, and optional dotenv from service-level node_modules
// so no root npm install is required.
// ---------------------------------------------------------------------------
const SERVICE_DIRS = [
  'identity-service',
  'catalog-service',
  'inventory-service',
  'order-service',
  'procurement-service',
  'payment-service',
  'platform-service',
  'epos-service',
];

function loadFromServices(pkgName) {
  for (const svc of SERVICE_DIRS) {
    try {
      return require(path.join(PROJECT_ROOT, svc, 'node_modules', pkgName));
    } catch (_) {
      // try next service
    }
  }
  try {
    return require(pkgName);
  } catch (_) {
    return undefined;
  }
}

const dotenv = loadFromServices('dotenv');
if (dotenv) {
  dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });
}

const pg = loadFromServices('pg');
const bcrypt = loadFromServices('bcryptjs');

// ---------------------------------------------------------------------------
// Database configuration (matches all 7 services' src/config/config.js)
// ---------------------------------------------------------------------------
const DB_BASE_CONFIG = {
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  user: process.env.DB_USER || 'cravemart',
  password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : 'cravemart',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
};

const SERVICES = {
  identity: {
    dbName: process.env.IDENTITY_DB_NAME || 'cravemart_identity',
    schemaPath: path.join(PROJECT_ROOT, 'identity-service', 'database', 'schema.sql'),
  },
  catalog: {
    dbName: process.env.CATALOG_DB_NAME || 'cravemart_catalog',
    schemaPath: path.join(PROJECT_ROOT, 'catalog-service', 'database', 'schema.sql'),
  },
  inventory: {
    dbName: process.env.INVENTORY_DB_NAME || 'cravemart_inventory',
    schemaPath: path.join(PROJECT_ROOT, 'inventory-service', 'database', 'schema.sql'),
  },
  order: {
    dbName: process.env.ORDER_DB_NAME || 'cravemart_order',
    schemaPath: path.join(PROJECT_ROOT, 'order-service', 'database', 'schema.sql'),
  },
  procurement: {
    dbName: process.env.PROCUREMENT_DB_NAME || 'cravemart_procurement',
    schemaPath: path.join(PROJECT_ROOT, 'procurement-service', 'database', 'schema.sql'),
  },
  payment: {
    dbName: process.env.PAYMENT_DB_NAME || 'cravemart_payment',
    schemaPath: path.join(PROJECT_ROOT, 'payment-service', 'database', 'schema.sql'),
  },
  platform: {
    dbName: process.env.PLATFORM_DB_NAME || 'cravemart_platform',
    schemaPath: path.join(PROJECT_ROOT, 'platform-service', 'database', 'schema.sql'),
  },
  epos: {
    dbName: process.env.EPOS_DB_NAME || 'cravemart_epos',
    schemaPath: path.join(PROJECT_ROOT, 'epos-service', 'database', 'schema.sql'),
  },
};

// Matches bcryptjs salt rounds used across identity-service
const BCRYPT_ROUNDS = 10;
const CURRENCY = 'GBP';
const GBP = (pounds) => Math.round(pounds * 100);
const jsonb = (value) => JSON.stringify(value);

// ---------------------------------------------------------------------------
// Deterministic, collision-free UUIDs (preserving documented fixture IDs)
// ---------------------------------------------------------------------------
const IDs = {
  // Stores
  storeFreshMart:      '11111111-1111-4111-8111-111111111111',
  storeGreenBow:       '11111111-1111-4111-8111-111111111112',
  storeSouthShore:     '11111111-1111-4111-8111-111111111113',

  // Users (staff + platform admin)
  platformAdmin:       '00000000-0000-0000-0000-000000000001',
  storeOwner:          '22222222-2222-4222-8222-222222222201',
  storeManager:        '22222222-2222-4222-8222-222222222202',
  cashier:             '22222222-2222-4222-8222-222222222203',
  staff:               '22222222-2222-4222-8222-222222222204',
  greenBowOwner:       '22222222-2222-4222-8222-222222222205',
  southShoreOwner:     '22222222-2222-4222-8222-222222222206',

  // Customers & addresses
  customerSarah:       '77777777-7777-4777-8777-777777777777',
  customerDavid:       '77777777-7777-4777-8777-777777777778',
  addrSarahHome:       '33333333-3333-4333-8333-333333333301',
  addrSarahWork:       '33333333-3333-4333-8333-333333333302',
  addrDavidHome:       '33333333-3333-4333-8333-333333333303',

  // Riders
  riderAli:            '99999999-9999-4999-8999-999999999999',
  riderMaya:           '99999999-9999-4999-8999-999999999998',

  // Catalog: categories
  catProduce:          '44444444-4444-4444-8444-444444444401',
  catFruit:            '44444444-4444-4444-8444-444444444402',
  catDairy:            '44444444-4444-4444-8444-444444444403',
  catBakery:           '44444444-4444-4444-8444-444444444404',
  catDrinks:           '44444444-4444-4444-8444-444444444405',

  // Catalog: brands
  brandChiquita:       '44444444-4444-4444-8444-444444444411',
  brandFresh:          '44444444-4444-4444-8444-444444444412',
  brandInnocent:       '44444444-4444-4444-8444-444444444413',

  // Catalog: products
  prodBananas:         '55555555-5555-4555-8555-555555555555',
  prodMilk:            '66666666-6666-4666-8666-666666666666',
  prodBread:           '67777777-6777-4777-8777-677777777777',
  prodCroissant:       '68888888-6888-4888-8888-688888888888',
  prodOrangeJuice:     '69999999-6999-4999-8999-699999999999',
  prodApples:          '6aaaaaaa-6aaa-4aaa-8aaa-6aaaaaaaaaaa',
  prodEggs:            '6bbbbbbb-6bbb-4bbb-8bbb-6bbbbbbbbbbb',
  prodCheese:          '6ccccccc-6ccc-4ccc-8ccc-6ccccccccccc',

  // Catalog: images, reviews, banners
  imgBananas:          '44444444-4444-4444-8444-444444444421',
  imgMilk:             '44444444-4444-4444-8444-444444444422',
  imgBread:            '44444444-4444-4444-8444-444444444423',
  imgOrangeJuice:      '44444444-4444-4444-8444-444444444424',
  revBananasSarah:     '44444444-4444-4444-8444-444444444431',
  revMilkSarah:        '44444444-4444-4444-8444-444444444432',
  revBreadDavid:       '44444444-4444-4444-8444-444444444433',
  bannerWelcome:       '44444444-4444-4444-8444-444444444441',
  bannerBakery:        '44444444-4444-4444-8444-444444444442',

  // Inventory: movements
  movOpenBananas:      '55111111-1111-4111-8111-111111111101',
  movOpenMilk:         '55111111-1111-4111-8111-111111111102',
  movOpenBread:        '55111111-1111-4111-8111-111111111103',
  movOpenCroissant:    '55111111-1111-4111-8111-111111111104',
  movOpenJuice:        '55111111-1111-4111-8111-111111111105',
  movOpenApples:       '55111111-1111-4111-8111-111111111106',
  movOpenEggs:         '55111111-1111-4111-8111-111111111107',
  movOpenCheese:       '55111111-1111-4111-8111-111111111108',
  movRcptBananas:      '55121111-1111-4111-8111-111111111101',
  movRcptMilk:         '55121111-1111-4111-8111-111111111102',
  movSaleOrd1Bananas:  '55131111-1111-4111-8111-111111111101',
  movSaleOrd1Milk:     '55131111-1111-4111-8111-111111111102',

  // Inventory: reservations
  resOrd1Bananas:      '55211111-1111-4111-8111-111111111101',
  resOrd1Milk:         '55211111-1111-4111-8111-111111111102',
  resOrd2Bread:        '55211111-1111-4111-8111-111111111103',
  resOrd2Croissant:    '55211111-1111-4111-8111-111111111104',
  resOrd2Juice:        '55211111-1111-4111-8111-111111111105',
  resOrd3Apples:       '55211111-1111-4111-8111-111111111106',
  resOrd3Eggs:         '55211111-1111-4111-8111-111111111107',

  // Procurement
  supplierSunrise:     '77111111-1111-4111-8111-111111111101',
  supplierBakery:      '77111111-1111-4111-8111-111111111102',
  spBananas:           '77121111-1111-4111-8111-111111111101',
  spMilk:              '77121111-1111-4111-8111-111111111102',
  spApples:            '77121111-1111-4111-8111-111111111103',
  spBread:             '77121111-1111-4111-8111-111111111104',
  spCroissant:         '77121111-1111-4111-8111-111111111105',
  po1:                 '77222222-2222-4222-8222-222222222201',
  po2:                 '77222222-2222-4222-8222-222222222202',
  po1ItemBananas:      '77232222-2222-4222-8222-222222222201',
  po1ItemMilk:         '77232222-2222-4222-8222-222222222202',
  po2ItemBread:        '77232222-2222-4222-8222-222222222203',
  po2ItemCroissant:    '77232222-2222-4222-8222-222222222204',
  rcpt1:               '77333333-3333-4333-8333-333333333301',
  rcpt1ItemBananas:    '77343333-3333-4333-8333-333333333301',
  rcpt1ItemMilk:       '77343333-3333-4333-8333-333333333302',

  // Order service
  zoneCentral:         '88111111-1111-4111-8111-111111111101',
  zoneEast:            '88111111-1111-4111-8111-111111111102',
  couponFresh10:       '88222222-2222-4222-8222-222222222201',
  couponSave3:         '88222222-2222-4222-8222-222222222202',
  cartDavid:           '88333333-3333-4333-8333-333333333301',
  cartItemDavidCheese: '88343333-3333-4333-8333-333333333301',
  order1:              '88888888-8888-4888-8888-888888888888',
  order2:              '88888888-8888-4888-8888-888888888889',
  order3:              '88888888-8888-4888-8888-888888888890',
  oi1Bananas:          '88555555-5555-4555-8555-555555555501',
  oi1Milk:             '88555555-5555-4555-8555-555555555502',
  oi2Bread:            '88555555-5555-4555-8555-555555555503',
  oi2Croissant:        '88555555-5555-4555-8555-555555555504',
  oi2Juice:            '88555555-5555-4555-8555-555555555505',
  oi3Apples:           '88555555-5555-4555-8555-555555555506',
  oi3Eggs:             '88555555-5555-4555-8555-555555555507',
  osh1Pending:         '88666666-6666-4666-8666-666666666601',
  osh1Confirmed:       '88666666-6666-4666-8666-666666666602',
  osh1Preparing:       '88666666-6666-4666-8666-666666666603',
  osh1Ready:           '88666666-6666-4666-8666-666666666604',
  osh1Out:             '88666666-6666-4666-8666-666666666605',
  osh1Delivered:       '88666666-6666-4666-8666-666666666606',
  osh2Pending:         '88666666-6666-4666-8666-666666666611',
  osh2Confirmed:       '88666666-6666-4666-8666-666666666612',
  osh2Preparing:       '88666666-6666-4666-8666-666666666613',
  osh2Ready:           '88666666-6666-4666-8666-666666666614',
  osh3Pending:         '88666666-6666-4666-8666-666666666621',
  osh3Confirmed:       '88666666-6666-4666-8666-666666666622',
  redemptionOrd2:      '88777777-7777-4777-8777-777777777701',
  delivery1:           'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  delEv1Assigned:      'aa111111-1111-4111-8111-111111111101',
  delEv1Accepted:      'aa111111-1111-4111-8111-111111111102',
  delEv1PickedUp:      'aa111111-1111-4111-8111-111111111103',
  delEv1Out:           'aa111111-1111-4111-8111-111111111104',
  delEv1Delivered:     'aa111111-1111-4111-8111-111111111105',
  riderShift1:         'ab111111-1111-4111-8111-111111111101',

  // Payment service
  payment1:            'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  payment2:            'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc',
  payTx1Cod:           'bb111111-1111-4111-8111-111111111101',
  payTx1Refund:        'bb111111-1111-4111-8111-111111111102',
  payTx2Capture:       'bb111111-1111-4111-8111-111111111103',
  refund1:             'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  tip1:                'cc111111-1111-4111-8111-111111111101',
  handover1:           'cc222222-2222-4222-8222-222222222201',
  payout1:             'cc333333-3333-4333-8333-333333333301',
  walletTx1Topup:      'cc444444-4444-4444-8444-444444444401',
  settlement1:         'cc555555-5555-4555-8555-555555555501',

  // Platform service
  planStarter:         'dd111111-1111-4111-8111-111111111101',
  planPro:             'dd111111-1111-4111-8111-111111111102',
  planEnterprise:      'dd111111-1111-4111-8111-111111111103',
  subFreshMart:        'dd222222-2222-4222-8222-222222222201',
  subGreenBow:         'dd222222-2222-4222-8222-222222222202',
  invFreshMart:        'dd333333-3333-4333-8333-333333333301',
  invGreenBow:         'dd333333-3333-4333-8333-333333333302',
  ticket1:             'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
  ticketMsg1:          'ee111111-1111-4111-8111-111111111101',
  ticketMsg2:          'ee111111-1111-4111-8111-111111111102',
  auditLog1:           'ee222222-2222-4222-8222-222222222201',
  auditLog2:           'ee222222-2222-4222-8222-222222222202',
  annStores:           'ee333333-3333-4333-8333-333333333301',
  annCustomers:        'ee333333-3333-4333-8333-333333333302',
};

// ---------------------------------------------------------------------------
// Seed login credentials (printed on completion)
// ---------------------------------------------------------------------------
const LOGINS = {
  platformAdmin:   { email: 'admin@cravmart.test',    password: 'adminPassword123' },
  storeOwner:      { email: 'owner@freshmart.test',   password: 'ownerPassword123' },
  storeManager:    { email: 'manager@freshmart.test', password: 'managerPassword123' },
  cashier:         { email: 'till1@freshmart.test',   password: 'demoPassword123' },
  staff:           { email: 'staff1@freshmart.test',  password: 'staffPassword123' },
  greenBowOwner:   { email: 'owner@greenbow.test',    password: 'ownerPassword123' },
  southShoreOwner: { email: 'owner@southshore.test',  password: 'ownerPassword123' },
  customerSarah:   { email: 'sarah@example.com',      password: 'customerPassword123', storeSlug: 'fresh-mart' },
  customerDavid:   { email: 'david@example.com',      password: 'customerPassword123', storeSlug: 'fresh-mart' },
  riderAli:        { email: 'rider1@freshmart.test',  password: 'riderPassword123',    storeSlug: 'fresh-mart' },
  riderMaya:       { email: 'rider2@freshmart.test',  password: 'riderPassword123',    storeSlug: 'fresh-mart' },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function slugify(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'item';
}

async function hashPassword(password) {
  return bcrypt.hash(String(password), BCRYPT_ROUNDS);
}

function makePool(database) {
  return new pg.Pool({ ...DB_BASE_CONFIG, database });
}

function quoteIdent(name) {
  return '"' + String(name).replace(/"/g, '""') + '"';
}

async function ensureDatabaseExists(dbName) {
  const adminPool = makePool('postgres');
  try {
    const { rowCount } = await adminPool.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [dbName]
    );
    if (rowCount === 0) {
      await adminPool.query(`CREATE DATABASE ${quoteIdent(dbName)}`);
      console.log(`  [db] Created database ${dbName}`);
    }
  } finally {
    await adminPool.end();
  }
}

async function applySchema(pool, schemaPath, dbName) {
  const sql = fs.readFileSync(schemaPath, 'utf8');
  const client = await pool.connect();
  try {
    await client.query(sql);
    console.log(`  [schema] Applied ${path.relative(PROJECT_ROOT, schemaPath)} -> ${dbName}`);
  } finally {
    client.release();
  }
}

async function withDbTransaction(serviceKey, fn) {
  const svc = SERVICES[serviceKey];
  const pool = makePool(svc.dbName);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fn(client);
    await client.query('COMMIT');
    console.log(`  [seed] ${serviceKey} (${svc.dbName}) complete`);
  } catch (err) {
    await client.query('ROLLBACK');
    err.message = `[${serviceKey} / ${svc.dbName}] ${err.message}`;
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

// ---------------------------------------------------------------------------
// 1. identity-service (cravemart_identity)
// ---------------------------------------------------------------------------
async function seedIdentity(client, hashes) {
  // stores
  const stores = [
    {
      id: IDs.storeFreshMart,
      name: 'Fresh Mart',
      slug: 'fresh-mart',
      legal_name: 'Fresh Mart Ltd',
      email: 'hello@freshmart.test',
      phone: '02079460958',
      address_line1: '12 High Street',
      address_line2: null,
      city: 'London',
      postcode: 'SW1A 1AA',
      status: 'active',
      settings: {
        currency: CURRENCY,
        timezone: 'Europe/London',
        language: 'en',
        receipt_footer: 'Thank you for shopping with Fresh Mart.',
        description: 'Local fresh food shop in central London.',
      },
    },
    {
      id: IDs.storeGreenBow,
      name: 'Green Bow',
      slug: 'green-bow',
      legal_name: 'Green Bow Market Ltd',
      email: 'hello@greenbow.test',
      phone: '01612345678',
      address_line1: '4 Meade Street',
      address_line2: null,
      city: 'Manchester',
      postcode: 'M14 5BT',
      status: 'active',
      settings: { currency: CURRENCY, timezone: 'Europe/London' },
    },
    {
      id: IDs.storeSouthShore,
      name: 'South Shore Grocer',
      slug: 'south-shore-grocer',
      legal_name: 'South Shore Grocer Ltd',
      email: 'hello@southshore.test',
      phone: '01392123456',
      address_line1: '1 Seaton Terrace',
      address_line2: null,
      city: 'Exeter',
      postcode: 'EX2 8PA',
      status: 'pending',
      settings: { currency: CURRENCY, timezone: 'Europe/London' },
    },
  ];

  for (const s of stores) {
    const apiKey = `cm_live_${crypto.createHash('sha256').update(`seed:${s.slug}`).digest('hex').slice(0, 48)}`;
    await client.query(
      `INSERT INTO stores
         (id, name, slug, legal_name, email, phone, address_line1, address_line2,
          city, postcode, country, currency, timezone, logo_url, status, api_key, api_key_status, api_key_rotated_at, settings)
       SELECT $1, $2, $3, $4, LOWER($5), $6, $7, $8, $9, $10, 'GB', $11, 'Europe/London', NULL, $12, $13, 'active', NOW(), $14::jsonb
       WHERE NOT EXISTS (SELECT 1 FROM stores WHERE id = $1 OR slug = $3)`,
      [
        s.id, s.name, s.slug, s.legal_name, s.email, s.phone,
        s.address_line1, s.address_line2, s.city, s.postcode,
        CURRENCY, s.status, apiKey, jsonb(s.settings),
      ]
    );
    await client.query(
      `INSERT INTO branches (store_id, name, code, branch_type, email, phone, address_line1, address_line2, city, postcode, is_default, status)
       SELECT $1, $2, 'MAIN', 'store', LOWER($3), $4, $5, $6, $7, $8, TRUE, 'active'
       WHERE NOT EXISTS (SELECT 1 FROM branches WHERE store_id = $1 AND is_default = TRUE)`,
      [s.id, `${s.name} (Main)`, s.email, s.phone, s.address_line1, s.address_line2, s.city, s.postcode]
    );
  }

  // users (platform_admin has store_id = NULL; all other roles require store_id)
  const users = [
    { id: IDs.platformAdmin,   store_id: null,                full_name: 'Platform Admin',      email: LOGINS.platformAdmin.email,   phone: null,          hash: hashes.platformAdmin,   role: 'platform_admin' },
    { id: IDs.storeOwner,      store_id: IDs.storeFreshMart,  full_name: 'Fresh Mart Owner',    email: LOGINS.storeOwner.email,      phone: '02079460958', hash: hashes.storeOwner,      role: 'store_owner' },
    { id: IDs.storeManager,    store_id: IDs.storeFreshMart,  full_name: 'Fresh Mart Manager',  email: LOGINS.storeManager.email,    phone: '02079460959', hash: hashes.storeManager,    role: 'store_manager' },
    { id: IDs.cashier,         store_id: IDs.storeFreshMart,  full_name: 'Front Till',          email: LOGINS.cashier.email,         phone: null,          hash: hashes.cashier,         role: 'cashier' },
    { id: IDs.staff,           store_id: IDs.storeFreshMart,  full_name: 'Floor Staff',         email: LOGINS.staff.email,           phone: null,          hash: hashes.staff,           role: 'staff' },
    { id: IDs.greenBowOwner,   store_id: IDs.storeGreenBow,   full_name: 'Green Bow Owner',     email: LOGINS.greenBowOwner.email,   phone: '01612345678', hash: hashes.greenBowOwner,   role: 'store_owner' },
    { id: IDs.southShoreOwner, store_id: IDs.storeSouthShore, full_name: 'South Shore Owner',   email: LOGINS.southShoreOwner.email, phone: '01392123456', hash: hashes.southShoreOwner, role: 'store_owner' },
  ];

  for (const u of users) {
    await client.query(
      `INSERT INTO users
         (id, store_id, full_name, email, phone, password_hash, role, admin_role, permissions, status)
       SELECT $1, $2, $3, LOWER($4), $5, $6, $7,
              CASE WHEN $7 = 'platform_admin' THEN 'owner' ELSE NULL END,
              CASE WHEN $7 = 'platform_admin' THEN '"ALL"'::jsonb ELSE NULL END,
              'active'
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE id = $1 OR LOWER(email) = LOWER($4))`,
      [u.id, u.store_id, u.full_name, u.email, u.phone, u.hash, u.role]
    );
  }

  // customers (password_hash populated so email+password login works)
  const customers = [
    {
      id: IDs.customerSarah,
      store_id: IDs.storeFreshMart,
      full_name: 'Sarah Ahmed',
      email: LOGINS.customerSarah.email,
      phone: '07700900123',
      hash: hashes.customerSarah,
      marketing_opt_in: true,
    },
    {
      id: IDs.customerDavid,
      store_id: IDs.storeFreshMart,
      full_name: 'David Brooks',
      email: LOGINS.customerDavid.email,
      phone: '07700900456',
      hash: hashes.customerDavid,
      marketing_opt_in: false,
    },
  ];

  for (const c of customers) {
    await client.query(
      `INSERT INTO customers
         (id, store_id, full_name, email, phone, password_hash, status, marketing_opt_in, email_verified_at)
       SELECT $1, $2, $3, LOWER($4), $5, $6, 'active', $7, NOW()
       WHERE NOT EXISTS (
         SELECT 1 FROM customers
         WHERE id = $1
            OR (store_id = $2 AND LOWER(email) = LOWER($4))
            OR (store_id = $2 AND phone = $5)
       )`,
      [c.id, c.store_id, c.full_name, c.email, c.phone, c.hash, c.marketing_opt_in]
    );
  }

  // customer_addresses (label in home/work/other; postcode uppercased; one default per customer)
  const addresses = [
    {
      id: IDs.addrSarahHome,
      store_id: IDs.storeFreshMart,
      customer_id: IDs.customerSarah,
      label: 'home',
      address_line1: '12 High Street',
      address_line2: 'Flat 2B',
      city: 'London',
      postcode: 'SW1A 1AA',
      latitude: 51.501009,
      longitude: -0.141588,
      is_default: true,
    },
    {
      id: IDs.addrSarahWork,
      store_id: IDs.storeFreshMart,
      customer_id: IDs.customerSarah,
      label: 'work',
      address_line1: '40 Victoria Street',
      address_line2: 'Floor 3',
      city: 'London',
      postcode: 'SW1H 0NL',
      latitude: 51.497942,
      longitude: -0.133753,
      is_default: false,
    },
    {
      id: IDs.addrDavidHome,
      store_id: IDs.storeFreshMart,
      customer_id: IDs.customerDavid,
      label: 'home',
      address_line1: '28 Brick Lane',
      address_line2: null,
      city: 'London',
      postcode: 'E1 6RF',
      latitude: 51.521576,
      longitude: -0.071528,
      is_default: true,
    },
  ];

  for (const a of addresses) {
    await client.query(
      `INSERT INTO customer_addresses
         (id, store_id, customer_id, label, address_line1, address_line2,
          city, postcode, latitude, longitude, is_default)
       SELECT $1, $2, $3, $4, $5, $6, $7, UPPER($8), $9, $10, $11
       WHERE NOT EXISTS (
         SELECT 1 FROM customer_addresses
         WHERE id = $1 OR ($11 = TRUE AND customer_id = $3 AND is_default = TRUE)
       )`,
      [
        a.id, a.store_id, a.customer_id, a.label, a.address_line1, a.address_line2,
        a.city, a.postcode, a.latitude, a.longitude, a.is_default,
      ]
    );
  }

  // riders
  const riders = [
    {
      id: IDs.riderAli,
      store_id: IDs.storeFreshMart,
      full_name: 'Ali Khan',
      email: LOGINS.riderAli.email,
      phone: '07700900789',
      hash: hashes.riderAli,
      vehicle_type: 'bicycle',
      vehicle_registration: null,
      capacity: 4,
      is_available: true,
    },
    {
      id: IDs.riderMaya,
      store_id: IDs.storeFreshMart,
      full_name: 'Maya Patel',
      email: LOGINS.riderMaya.email,
      phone: '07700900790',
      hash: hashes.riderMaya,
      vehicle_type: 'scooter',
      vehicle_registration: 'AB24 XYZ',
      capacity: 8,
      is_available: true,
    },
  ];

  for (const r of riders) {
    await client.query(
      `INSERT INTO riders
         (id, store_id, full_name, email, phone, password_hash, vehicle_type,
          vehicle_registration, capacity, is_available, status)
       SELECT $1, $2, $3, LOWER($4), $5, $6, $7, $8, $9, $10, 'active'
       WHERE NOT EXISTS (
         SELECT 1 FROM riders
         WHERE id = $1
            OR (store_id = $2 AND LOWER(email) = LOWER($4))
            OR (store_id = $2 AND phone = $5)
       )`,
      [
        r.id, r.store_id, r.full_name, r.email, r.phone, r.hash,
        r.vehicle_type, r.vehicle_registration, r.capacity, r.is_available,
      ]
    );
  }
}

// ---------------------------------------------------------------------------
// 2. catalog-service (cravemart_catalog)
// ---------------------------------------------------------------------------
async function seedCatalog(client) {
  // categories
  const categories = [
    { id: IDs.catProduce, parent_id: null,           name: 'Fresh Produce', description: 'Seasonal fruit and vegetables.',    color: '#2e7d32', sort_order: 10 },
    { id: IDs.catFruit,   parent_id: IDs.catProduce, name: 'Fruit',         description: 'Fresh everyday and exotic fruit.',  color: '#43a047', sort_order: 20 },
    { id: IDs.catDairy,   parent_id: null,           name: 'Dairy & Eggs',  description: 'Milk, yoghurt, cheese and eggs.',   color: '#00838f', sort_order: 30 },
    { id: IDs.catBakery,  parent_id: null,           name: 'Bakery',        description: 'Bread, pastries and cakes.',        color: '#6d4c41', sort_order: 40 },
    { id: IDs.catDrinks,  parent_id: null,           name: 'Drinks',        description: 'Chilled juices and soft drinks.',   color: '#ef6c00', sort_order: 50 },
  ];

  for (const c of categories) {
    const slug = slugify(c.name);
    await client.query(
      `INSERT INTO categories
         (id, store_id, parent_id, name, slug, description, image_url, color, sort_order, is_active)
       SELECT $1, $2, $3, $4, $5, $6, NULL, $7, $8, TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM categories WHERE id = $1 OR (store_id = $2 AND slug = $5)
       )`,
      [c.id, IDs.storeFreshMart, c.parent_id, c.name, slug, c.description, c.color, c.sort_order]
    );
  }

  // brands
  const brands = [
    { id: IDs.brandChiquita, name: 'Chiquita' },
    { id: IDs.brandFresh,    name: 'Fresh Mart Own Brand' },
    { id: IDs.brandInnocent, name: 'Innocent' },
  ];

  for (const b of brands) {
    const slug = slugify(b.name);
    await client.query(
      `INSERT INTO brands (id, store_id, name, slug, logo_url, is_active)
       SELECT $1, $2, $3, $4, NULL, TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM brands WHERE id = $1 OR (store_id = $2 AND slug = $4)
       )`,
      [b.id, IDs.storeFreshMart, b.name, slug]
    );
  }

  // products (exact schema columns — stock lives in inventory-service)
  const products = [
    {
      id: IDs.prodBananas,
      category_id: IDs.catFruit,
      brand_id: IDs.brandChiquita,
      name: 'Bananas 1 kg',
      slug: 'bananas-1kg',
      sku: 'BAN-01',
      barcode: '5001234567801',
      description: 'Ripe bananas, sold by the kilo. Sweet and soft, good for baking or eating fresh.',
      short_description: 'Sweet bananas by the kilo.',
      unit: '1 kg',
      price_pence: GBP(1.20),
      compare_at_price_pence: null,
      cost_price_pence: GBP(0.55),
      tax_rate: 0,
      is_featured: true,
      image_url: 'https://example.test/cdn/fresh-mart/bananas-1kg.jpg',
      attributes: { origin: 'Ecuador', certification: 'Fairtrade' },
    },
    {
      id: IDs.prodMilk,
      category_id: IDs.catDairy,
      brand_id: IDs.brandFresh,
      name: 'Whole Milk 2 L',
      slug: 'whole-milk-2l',
      sku: 'MILK-2L',
      barcode: '5001234567890',
      description: 'Full-fat pasteurised whole milk. 2-litre bottle.',
      short_description: 'Full-fat milk in a 2-litre bottle.',
      unit: '2 L',
      price_pence: GBP(1.85),
      compare_at_price_pence: null,
      cost_price_pence: GBP(0.90),
      tax_rate: 0,
      is_featured: true,
      image_url: 'https://example.test/cdn/fresh-mart/whole-milk-2l.jpg',
      attributes: { fat_content: '3.5%', pasteurised: true },
    },
    {
      id: IDs.prodBread,
      category_id: IDs.catBakery,
      brand_id: IDs.brandFresh,
      name: 'Sourdough Loaf',
      slug: 'sourdough-loaf',
      sku: 'BREAD-SD',
      barcode: '5001234567802',
      description: 'Fresh sourdough loaf baked in-store each morning.',
      short_description: 'House sourdough, baked daily.',
      unit: 'loaf',
      price_pence: GBP(2.50),
      compare_at_price_pence: GBP(3.20),
      cost_price_pence: GBP(1.40),
      tax_rate: 0,
      is_featured: true,
      image_url: 'https://example.test/cdn/fresh-mart/sourdough-loaf.jpg',
      attributes: { size: '800 g', allergens: ['gluten'] },
    },
    {
      id: IDs.prodCroissant,
      category_id: IDs.catBakery,
      brand_id: IDs.brandFresh,
      name: 'Almond Croissant',
      slug: 'almond-croissant',
      sku: 'CRO-AL',
      barcode: null,
      description: 'Flaky croissant filled with almond cream and topped with toasted sliced almonds.',
      short_description: 'Almond cream croissant.',
      unit: 'each',
      price_pence: GBP(3.20),
      compare_at_price_pence: null,
      cost_price_pence: GBP(1.60),
      tax_rate: 0,
      is_featured: false,
      image_url: null,
      attributes: { allergens: ['nuts', 'milk', 'eggs', 'gluten'] },
    },
    {
      id: IDs.prodOrangeJuice,
      category_id: IDs.catDrinks,
      brand_id: IDs.brandInnocent,
      name: 'Fresh Orange Juice 1 L',
      slug: 'fresh-orange-juice-1l',
      sku: 'OJ-1L',
      barcode: '5001234567803',
      description: 'Not-from-concentrate squeezed orange juice with smooth texture.',
      short_description: 'Squeezed orange juice, 1 L carton.',
      unit: '1 L',
      price_pence: GBP(2.80),
      compare_at_price_pence: GBP(3.40),
      cost_price_pence: GBP(1.50),
      tax_rate: 20, // UK standard-rated VAT example (tax-inclusive pricing)
      is_featured: true,
      image_url: 'https://example.test/cdn/fresh-mart/orange-juice-1l.jpg',
      attributes: { from_concentrate: false, vegan: true },
    },
    {
      id: IDs.prodApples,
      category_id: IDs.catFruit,
      brand_id: IDs.brandFresh,
      name: 'Royal Gala Apples (Pack of 6)',
      slug: 'royal-gala-apples-6',
      sku: 'APP-06',
      barcode: '5001234567804',
      description: 'Crisp, sweet Royal Gala apples packed in recyclable cardboard.',
      short_description: 'Pack of 6 crisp Gala apples.',
      unit: 'pack of 6',
      price_pence: GBP(2.20),
      compare_at_price_pence: null,
      cost_price_pence: GBP(1.05),
      tax_rate: 0,
      is_featured: false,
      image_url: null,
      attributes: { origin: 'UK' },
    },
    {
      id: IDs.prodEggs,
      category_id: IDs.catDairy,
      brand_id: IDs.brandFresh,
      name: 'Free-Range Eggs (Pack of 6)',
      slug: 'free-range-eggs-6',
      sku: 'EGG-06',
      barcode: '5001234567805',
      description: 'Medium free-range British Lion eggs.',
      short_description: '6 medium free-range eggs.',
      unit: 'pack of 6',
      price_pence: GBP(2.95),
      compare_at_price_pence: null,
      cost_price_pence: GBP(1.65),
      tax_rate: 0,
      is_featured: false,
      image_url: null,
      attributes: { size: 'medium', origin: 'UK' },
    },
    {
      id: IDs.prodCheese,
      category_id: IDs.catDairy,
      brand_id: IDs.brandFresh,
      name: 'Mature Cheddar 400 g',
      slug: 'mature-cheddar-400g',
      sku: 'CHD-400',
      barcode: '5001234567806',
      description: 'Creamy, tangy mature British cheddar aged for 12 months.',
      short_description: '12-month aged cheddar block.',
      unit: '400 g',
      price_pence: GBP(3.75),
      compare_at_price_pence: null,
      cost_price_pence: GBP(2.10),
      tax_rate: 0,
      is_featured: false,
      image_url: null,
      attributes: { aged_months: 12, vegetarian: true },
    },
  ];

  for (const p of products) {
    await client.query(
      `INSERT INTO products
         (id, store_id, category_id, brand_id, name, slug, sku, barcode,
          description, short_description, unit, price_pence, compare_at_price_pence,
          cost_price_pence, tax_rate, is_active, is_featured, age_restricted,
          image_url, attributes)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, TRUE, $16, FALSE, $17, $18::jsonb
       WHERE NOT EXISTS (
         SELECT 1 FROM products
         WHERE id = $1
            OR (store_id = $2 AND slug = $6)
            OR ($7::text IS NOT NULL AND store_id = $2 AND sku = $7)
            OR ($8::text IS NOT NULL AND store_id = $2 AND barcode = $8)
       )`,
      [
        p.id, IDs.storeFreshMart, p.category_id, p.brand_id, p.name, p.slug,
        p.sku, p.barcode, p.description, p.short_description, p.unit,
        p.price_pence, p.compare_at_price_pence, p.cost_price_pence, p.tax_rate,
        p.is_featured, p.image_url, jsonb(p.attributes),
      ]
    );
  }

  // product_images (no updated_at column)
  const images = [
    { id: IDs.imgBananas,     product_id: IDs.prodBananas,     url: 'https://example.test/cdn/fresh-mart/bananas-1kg.jpg',      alt_text: 'Bananas 1 kg loose on a wooden tray' },
    { id: IDs.imgMilk,        product_id: IDs.prodMilk,        url: 'https://example.test/cdn/fresh-mart/whole-milk-2l.jpg',    alt_text: '2-litre bottle of whole milk' },
    { id: IDs.imgBread,       product_id: IDs.prodBread,       url: 'https://example.test/cdn/fresh-mart/sourdough-loaf.jpg',   alt_text: 'Freshly baked sourdough loaf' },
    { id: IDs.imgOrangeJuice, product_id: IDs.prodOrangeJuice, url: 'https://example.test/cdn/fresh-mart/orange-juice-1l.jpg',  alt_text: '1-litre carton of fresh orange juice' },
  ];

  for (const img of images) {
    await client.query(
      `INSERT INTO product_images
         (id, store_id, product_id, url, alt_text, sort_order, is_primary)
       SELECT $1, $2, $3, $4, $5, 0, TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM product_images WHERE id = $1 OR (product_id = $3 AND is_primary = TRUE)
       )`,
      [img.id, IDs.storeFreshMart, img.product_id, img.url, img.alt_text]
    );
  }

  // product_reviews (linked to external customer_id and order_id)
  const reviews = [
    { id: IDs.revBananasSarah, product_id: IDs.prodBananas, customer_id: IDs.customerSarah, order_id: IDs.order1, rating: 5, comment: 'Fresh and perfectly ripe, arrived quickly.' },
    { id: IDs.revMilkSarah,    product_id: IDs.prodMilk,    customer_id: IDs.customerSarah, order_id: IDs.order1, rating: 4, comment: 'Good quality milk with long expiry date.' },
    { id: IDs.revBreadDavid,   product_id: IDs.prodBread,   customer_id: IDs.customerDavid, order_id: null,       rating: 5, comment: 'Best sourdough crust in the neighbourhood.' },
  ];

  for (const rev of reviews) {
    await client.query(
      `INSERT INTO product_reviews
         (id, store_id, product_id, customer_id, order_id, rating, comment, is_visible)
       SELECT $1, $2, $3, $4, $5, $6, $7, TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM product_reviews
         WHERE id = $1 OR (
           product_id = $3
           AND customer_id = $4
           AND COALESCE(order_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($5::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
         )
       )`,
      [rev.id, IDs.storeFreshMart, rev.product_id, rev.customer_id, rev.order_id, rev.rating, rev.comment]
    );
  }

  // banners
  const banners = [
    {
      id: IDs.bannerWelcome,
      title: 'Fresh Groceries Delivered in 30 Mins',
      subtitle: 'Use code FRESH10 for 10% off your order.',
      image_url: 'https://example.test/cdn/fresh-mart/banner-welcome.jpg',
      link_url: '/categories/fresh-produce',
      sort_order: 10,
      starts_at: '2026-12-01T00:00:00.000Z',
      ends_at: '2027-12-31T23:59:59.999Z',
    },
    {
      id: IDs.bannerBakery,
      title: 'Morning Bakery Fresh From 8 AM',
      subtitle: 'House sourdough loaves and almond croissants baked daily.',
      image_url: 'https://example.test/cdn/fresh-mart/banner-bakery.jpg',
      link_url: '/categories/bakery',
      sort_order: 20,
      starts_at: '2026-12-01T00:00:00.000Z',
      ends_at: '2027-12-31T23:59:59.999Z',
    },
  ];

  for (const b of banners) {
    await client.query(
      `INSERT INTO banners
         (id, store_id, title, subtitle, image_url, link_url, sort_order, is_active, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8, $9)
       ON CONFLICT (id) DO NOTHING`,
      [b.id, IDs.storeFreshMart, b.title, b.subtitle, b.image_url, b.link_url, b.sort_order, b.starts_at, b.ends_at]
    );
  }
}

// ---------------------------------------------------------------------------
// 3. procurement-service (cravemart_procurement)
// ---------------------------------------------------------------------------
async function seedProcurement(client) {
  // suppliers
  const suppliers = [
    {
      id: IDs.supplierSunrise,
      name: 'Sunrise Produce Ltd',
      contact_person: 'Reena Patel',
      email: 'orders@sunriseproduce.test',
      phone: '02079460700',
      address_line1: '17 Hydepark Road',
      city: 'London',
      postcode: 'NW1 8PR',
      payment_terms: 'Net 30',
      lead_time_days: 2,
      notes: 'Primary fruit, vegetable and dairy supplier for Fresh Mart.',
    },
    {
      id: IDs.supplierBakery,
      name: 'Thames Artisan Bakery',
      contact_person: 'Oliver Grant',
      email: 'wholesale@thamesbakery.test',
      phone: '02079460711',
      address_line1: '9 Mill Lane',
      city: 'London',
      postcode: 'SE1 2TH',
      payment_terms: 'Net 14',
      lead_time_days: 1,
      notes: 'Early morning bread and pastry wholesale partner.',
    },
  ];

  for (const s of suppliers) {
    await client.query(
      `INSERT INTO suppliers
         (id, store_id, name, contact_person, email, phone, address_line1, city,
          postcode, payment_terms, lead_time_days, notes, status)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active'
       WHERE NOT EXISTS (
         SELECT 1 FROM suppliers WHERE id = $1 OR (store_id = $2 AND LOWER(name) = LOWER($3))
       )`,
      [
        s.id, IDs.storeFreshMart, s.name, s.contact_person, s.email, s.phone,
        s.address_line1, s.city, s.postcode, s.payment_terms, s.lead_time_days, s.notes,
      ]
    );
  }

  // supplier_products
  const supplierProducts = [
    { id: IDs.spBananas,   supplier_id: IDs.supplierSunrise, product_id: IDs.prodBananas,   sku: 'BAN-SU-01', price: GBP(0.55), pack: 12, min_qty: 1, preferred: true },
    { id: IDs.spMilk,      supplier_id: IDs.supplierSunrise, product_id: IDs.prodMilk,      sku: 'MLK-SU-01', price: GBP(0.90), pack: 10, min_qty: 2, preferred: true },
    { id: IDs.spApples,    supplier_id: IDs.supplierSunrise, product_id: IDs.prodApples,    sku: 'APP-SU-01', price: GBP(1.05), pack: 10, min_qty: 1, preferred: true },
    { id: IDs.spBread,     supplier_id: IDs.supplierBakery,  product_id: IDs.prodBread,     sku: 'BRD-TB-01', price: GBP(1.40), pack: 6,  min_qty: 1, preferred: true },
    { id: IDs.spCroissant, supplier_id: IDs.supplierBakery,  product_id: IDs.prodCroissant, sku: 'CRO-TB-01', price: GBP(1.60), pack: 12, min_qty: 1, preferred: true },
  ];

  for (const sp of supplierProducts) {
    await client.query(
      `INSERT INTO supplier_products
         (id, store_id, supplier_id, product_id, supplier_sku, purchase_price_pence,
          pack_size, min_order_quantity, is_preferred)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (store_id, supplier_id, product_id) DO NOTHING`,
      [sp.id, IDs.storeFreshMart, sp.supplier_id, sp.product_id, sp.sku, sp.price, sp.pack, sp.min_qty, sp.preferred]
    );
  }

  // PO-1 (received): 24 x 55p = 1320p + 12 x 90p = 1080p = 2400p subtotal, 0 tax
  const po1Subtotal = 24 * GBP(0.55) + 12 * GBP(0.90);
  await client.query(
    `INSERT INTO purchase_orders
       (id, store_id, po_number, supplier_id, status, expected_at,
        subtotal_pence, tax_pence, total_pence, notes, created_by, approved_by,
        ordered_at, received_at)
     VALUES ($1, $2, $3, $4, 'received', '2026-12-20', $5, 0, $5, $6, $7, $7, $8, $9)
     ON CONFLICT (store_id, po_number) DO NOTHING`,
    [
      IDs.po1, IDs.storeFreshMart, 'PO-20261220-ABCD01', IDs.supplierSunrise,
      po1Subtotal, 'Weekly fruit and milk order.', IDs.storeOwner,
      '2026-12-18T09:00:00.000Z', '2026-12-20T10:00:00.000Z',
    ]
  );

  const po1Items = [
    { id: IDs.po1ItemBananas, product_id: IDs.prodBananas, name: 'Bananas 1 kg',   qty: 24, recv: 24, cost: GBP(0.55) },
    { id: IDs.po1ItemMilk,    product_id: IDs.prodMilk,    name: 'Whole Milk 2 L', qty: 12, recv: 12, cost: GBP(0.90) },
  ];
  for (const item of po1Items) {
    await client.query(
      `INSERT INTO purchase_order_items
         (id, store_id, purchase_order_id, product_id, product_name,
          quantity_ordered, quantity_received, unit_cost_pence, line_total_pence)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (purchase_order_id, product_id) DO NOTHING`,
      [item.id, IDs.storeFreshMart, IDs.po1, item.product_id, item.name, item.qty, item.recv, item.cost, item.qty * item.cost]
    );
  }

  // PO-1 receipt (no updated_at; receipt_items have no product_name/line_total_pence/updated_at)
  await client.query(
    `INSERT INTO purchase_receipts
       (id, store_id, purchase_order_id, received_by, received_at, note)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO NOTHING`,
    [IDs.rcpt1, IDs.storeFreshMart, IDs.po1, IDs.storeOwner, '2026-12-20T10:00:00.000Z', 'Weekly receipt for PO-20261220-ABCD01.']
  );

  const rcpt1Items = [
    { id: IDs.rcpt1ItemBananas, po_item_id: IDs.po1ItemBananas, product_id: IDs.prodBananas, qty: 24, cost: GBP(0.55) },
    { id: IDs.rcpt1ItemMilk,    po_item_id: IDs.po1ItemMilk,    product_id: IDs.prodMilk,    qty: 12, cost: GBP(0.90) },
  ];
  for (const item of rcpt1Items) {
    await client.query(
      `INSERT INTO purchase_receipt_items
         (id, store_id, purchase_receipt_id, purchase_order_item_id, product_id, quantity, unit_cost_pence)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [item.id, IDs.storeFreshMart, IDs.rcpt1, item.po_item_id, item.product_id, item.qty, item.cost]
    );
  }

  // PO-2 (ordered, awaiting delivery): 12 x 140p + 12 x 160p = 3600p subtotal, 0 tax
  const po2Subtotal = 12 * GBP(1.40) + 12 * GBP(1.60);
  await client.query(
    `INSERT INTO purchase_orders
       (id, store_id, po_number, supplier_id, status, expected_at,
        subtotal_pence, tax_pence, total_pence, notes, created_by, approved_by, ordered_at)
     VALUES ($1, $2, $3, $4, 'ordered', '2026-12-24', $5, 0, $5, $6, $7, $7, $8)
     ON CONFLICT (store_id, po_number) DO NOTHING`,
    [
      IDs.po2, IDs.storeFreshMart, 'PO-20261222-EF0102', IDs.supplierBakery,
      po2Subtotal, 'Christmas Eve bakery replenishment.', IDs.storeManager,
      '2026-12-22T14:00:00.000Z',
    ]
  );

  const po2Items = [
    { id: IDs.po2ItemBread,     product_id: IDs.prodBread,     name: 'Sourdough Loaf',   qty: 12, cost: GBP(1.40) },
    { id: IDs.po2ItemCroissant, product_id: IDs.prodCroissant, name: 'Almond Croissant', qty: 12, cost: GBP(1.60) },
  ];
  for (const item of po2Items) {
    await client.query(
      `INSERT INTO purchase_order_items
         (id, store_id, purchase_order_id, product_id, product_name,
          quantity_ordered, quantity_received, unit_cost_pence, line_total_pence)
       VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8)
       ON CONFLICT (purchase_order_id, product_id) DO NOTHING`,
      [item.id, IDs.storeFreshMart, IDs.po2, item.product_id, item.name, item.qty, item.cost, item.qty * item.cost]
    );
  }
}

// ---------------------------------------------------------------------------
// 4. inventory-service (cravemart_inventory)
//    All levels, movements (balance_after = on_hand), and reservations
//    reconcile exactly with PO-1 receipt and Orders 1, 2, 3.
// ---------------------------------------------------------------------------
async function seedInventory(client) {
  // Final reconciled levels:
  //   Bananas:   24 (open) + 24 (PO-1) - 2 (Ord-1) = 46 on_hand, 0 reserved
  //   Milk:      18 (open) + 12 (PO-1) - 1 (Ord-1) = 29 on_hand, 0 reserved
  //   Bread:      8 (open)                         =  8 on_hand, 2 reserved (Ord-2)
  //   Croissant: 14 (open)                         = 14 on_hand, 1 reserved (Ord-2)
  //   Juice:     20 (open)                         = 20 on_hand, 1 reserved (Ord-2)
  //   Apples:    15 (open)                         = 15 on_hand, 2 reserved (Ord-3)
  //   Eggs:       4 (open)                         =  4 on_hand, 1 reserved (Ord-3) [LOW STOCK]
  //   Cheese:    12 (open)                         = 12 on_hand, 0 reserved
  const levels = [
    { product_id: IDs.prodBananas,     on_hand: 46, reserved: 0, reorder_level: 6, reorder_qty: 12 },
    { product_id: IDs.prodMilk,        on_hand: 29, reserved: 0, reorder_level: 4, reorder_qty: 10 },
    { product_id: IDs.prodBread,       on_hand: 8,  reserved: 2, reorder_level: 3, reorder_qty: 6 },
    { product_id: IDs.prodCroissant,   on_hand: 14, reserved: 1, reorder_level: 4, reorder_qty: 8 },
    { product_id: IDs.prodOrangeJuice, on_hand: 20, reserved: 1, reorder_level: 5, reorder_qty: 12 },
    { product_id: IDs.prodApples,      on_hand: 15, reserved: 2, reorder_level: 5, reorder_qty: 10 },
    { product_id: IDs.prodEggs,        on_hand: 4,  reserved: 1, reorder_level: 6, reorder_qty: 12 },
    { product_id: IDs.prodCheese,      on_hand: 12, reserved: 0, reorder_level: 4, reorder_qty: 8 },
  ];

  for (const lvl of levels) {
    await client.query(
      `INSERT INTO inventory_levels
         (store_id, product_id, quantity_on_hand, quantity_reserved,
          reorder_level, reorder_quantity, track_stock)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE)
       ON CONFLICT (store_id, product_id) DO NOTHING`,
      [IDs.storeFreshMart, lvl.product_id, lvl.on_hand, lvl.reserved, lvl.reorder_level, lvl.reorder_qty]
    );
  }

  // stock_movements (append-only ledger; explicit deterministic IDs for idempotency)
  const movements = [
    // Opening stock (reference_type = 'manual', matching inventory.service.js)
    { id: IDs.movOpenBananas,   product_id: IDs.prodBananas,     type: 'opening',          delta: 24, bal: 24, refType: 'manual',           refId: null,      reason: 'Opening stock',    note: 'Initial stock for Fresh Mart.',      by: IDs.storeOwner, at: '2026-12-01T08:00:00.000Z' },
    { id: IDs.movOpenMilk,      product_id: IDs.prodMilk,        type: 'opening',          delta: 18, bal: 18, refType: 'manual',           refId: null,      reason: 'Opening stock',    note: 'Initial stock for Fresh Mart.',      by: IDs.storeOwner, at: '2026-12-01T08:00:00.000Z' },
    { id: IDs.movOpenBread,     product_id: IDs.prodBread,       type: 'opening',          delta: 8,  bal: 8,  refType: 'manual',           refId: null,      reason: 'Opening stock',    note: 'Initial stock for Fresh Mart.',      by: IDs.storeOwner, at: '2026-12-01T08:00:00.000Z' },
    { id: IDs.movOpenCroissant, product_id: IDs.prodCroissant,   type: 'opening',          delta: 14, bal: 14, refType: 'manual',           refId: null,      reason: 'Opening stock',    note: 'Initial stock for Fresh Mart.',      by: IDs.storeOwner, at: '2026-12-01T08:00:00.000Z' },
    { id: IDs.movOpenJuice,     product_id: IDs.prodOrangeJuice, type: 'opening',          delta: 20, bal: 20, refType: 'manual',           refId: null,      reason: 'Opening stock',    note: 'Initial stock for Fresh Mart.',      by: IDs.storeOwner, at: '2026-12-01T08:00:00.000Z' },
    { id: IDs.movOpenApples,    product_id: IDs.prodApples,      type: 'opening',          delta: 15, bal: 15, refType: 'manual',           refId: null,      reason: 'Opening stock',    note: 'Initial stock for Fresh Mart.',      by: IDs.storeOwner, at: '2026-12-01T08:00:00.000Z' },
    { id: IDs.movOpenEggs,      product_id: IDs.prodEggs,        type: 'opening',          delta: 4,  bal: 4,  refType: 'manual',           refId: null,      reason: 'Opening stock',    note: 'Initial stock (low stock demo).',    by: IDs.storeOwner, at: '2026-12-01T08:00:00.000Z' },
    { id: IDs.movOpenCheese,    product_id: IDs.prodCheese,      type: 'opening',          delta: 12, bal: 12, refType: 'manual',           refId: null,      reason: 'Opening stock',    note: 'Initial stock for Fresh Mart.',      by: IDs.storeOwner, at: '2026-12-01T08:00:00.000Z' },

    // Goods received from PO-20261220-ABCD01 (receipt_id = IDs.rcpt1)
    { id: IDs.movRcptBananas,   product_id: IDs.prodBananas,     type: 'purchase_receipt', delta: 24, bal: 48, refType: 'purchase_receipt', refId: IDs.rcpt1, reason: 'Purchase receipt', note: 'Receipt of PO-20261220-ABCD01.',     by: IDs.storeOwner, at: '2026-12-20T10:00:00.000Z' },
    { id: IDs.movRcptMilk,      product_id: IDs.prodMilk,        type: 'purchase_receipt', delta: 12, bal: 30, refType: 'purchase_receipt', refId: IDs.rcpt1, reason: 'Purchase receipt', note: 'Receipt of PO-20261220-ABCD01.',     by: IDs.storeOwner, at: '2026-12-20T10:00:00.000Z' },

    // Order 1 delivered -> reservation consumed -> sale movement
    { id: IDs.movSaleOrd1Bananas, product_id: IDs.prodBananas,   type: 'sale',             delta: -2, bal: 46, refType: 'order',            refId: IDs.order1, reason: 'Order sale',      note: 'Consumed for ORD-20261222-A1B2C3.',  by: IDs.riderAli,   at: '2026-12-22T10:45:00.000Z' },
    { id: IDs.movSaleOrd1Milk,    product_id: IDs.prodMilk,      type: 'sale',             delta: -1, bal: 29, refType: 'order',            refId: IDs.order1, reason: 'Order sale',      note: 'Consumed for ORD-20261222-A1B2C3.',  by: IDs.riderAli,   at: '2026-12-22T10:45:00.000Z' },
  ];

  for (const m of movements) {
    await client.query(
      `INSERT INTO stock_movements
         (id, store_id, product_id, movement_type, quantity_change, balance_after,
          reference_type, reference_id, reason, note, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO NOTHING`,
      [
        m.id, IDs.storeFreshMart, m.product_id, m.type, m.delta, m.bal,
        m.refType, m.refId, m.reason, m.note, m.by, m.at,
      ]
    );
  }

  // stock_reservations (status in 'reserved' | 'released' | 'consumed'; no reference_* cols)
  const reservations = [
    { id: IDs.resOrd1Bananas,   order_id: IDs.order1, product_id: IDs.prodBananas,     qty: 2, status: 'consumed' },
    { id: IDs.resOrd1Milk,      order_id: IDs.order1, product_id: IDs.prodMilk,        qty: 1, status: 'consumed' },
    { id: IDs.resOrd2Bread,     order_id: IDs.order2, product_id: IDs.prodBread,       qty: 2, status: 'reserved' },
    { id: IDs.resOrd2Croissant, order_id: IDs.order2, product_id: IDs.prodCroissant,   qty: 1, status: 'reserved' },
    { id: IDs.resOrd2Juice,     order_id: IDs.order2, product_id: IDs.prodOrangeJuice, qty: 1, status: 'reserved' },
    { id: IDs.resOrd3Apples,    order_id: IDs.order3, product_id: IDs.prodApples,      qty: 2, status: 'reserved' },
    { id: IDs.resOrd3Eggs,      order_id: IDs.order3, product_id: IDs.prodEggs,        qty: 1, status: 'reserved' },
  ];

  for (const r of reservations) {
    await client.query(
      `INSERT INTO stock_reservations (id, store_id, product_id, order_id, quantity, status)
       SELECT $1, $2, $3, $4, $5, $6
       WHERE NOT EXISTS (
         SELECT 1 FROM stock_reservations
         WHERE id = $1 OR ($6 = 'reserved' AND order_id = $4 AND product_id = $3 AND status = 'reserved')
       )`,
      [r.id, IDs.storeFreshMart, r.product_id, r.order_id, r.qty, r.status]
    );
  }
}

// ---------------------------------------------------------------------------
// 5. order-service (cravemart_order)
//    Note: prices are tax-inclusive; total = subtotal - discount + delivery_fee.
//    postcodes normalized uppercase with spaces stripped.
// ---------------------------------------------------------------------------
async function seedOrders(client) {
  // delivery_zones (postcode_prefixes is a JSONB array of uppercase no-space prefixes)
  const zones = [
    {
      id: IDs.zoneCentral,
      name: 'Central London',
      postcode_prefixes: ['SW1', 'SW1A', 'SW1H', 'W1'],
      delivery_fee_pence: GBP(2.99),
      free_delivery_threshold_pence: GBP(30.00),
      minimum_order_pence: GBP(5.00),
      estimated_minutes: 30,
    },
    {
      id: IDs.zoneEast,
      name: 'East London',
      postcode_prefixes: ['E1', 'E2', 'EC1', 'EC2'],
      delivery_fee_pence: GBP(3.49),
      free_delivery_threshold_pence: GBP(40.00),
      minimum_order_pence: GBP(10.00),
      estimated_minutes: 45,
    },
  ];

  for (const z of zones) {
    await client.query(
      `INSERT INTO delivery_zones
         (id, store_id, name, postcode_prefixes, delivery_fee_pence,
          free_delivery_threshold_pence, minimum_order_pence, estimated_minutes, is_active)
       SELECT $1, $2, $3, $4::jsonb, $5, $6, $7, $8, TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM delivery_zones WHERE id = $1 OR (store_id = $2 AND LOWER(name) = LOWER($3))
       )`,
      [
        z.id, IDs.storeFreshMart, z.name, jsonb(z.postcode_prefixes),
        z.delivery_fee_pence, z.free_delivery_threshold_pence, z.minimum_order_pence, z.estimated_minutes,
      ]
    );
  }

  // coupons (is_active boolean; unique on (store_id, UPPER(code)))
  const coupons = [
    {
      id: IDs.couponFresh10,
      code: 'FRESH10',
      description: '10% off orders over £1 (up to £5 discount).',
      discount_type: 'percentage',
      discount_value: 10,
      min_order_pence: GBP(1.00),
      max_discount_pence: GBP(5.00),
      usage_limit: 100,
      per_customer_limit: 2,
      used_count: 1, // redeemed on Order 2
      starts_at: '2026-12-01T00:00:00.000Z',
      ends_at: '2027-06-30T23:59:59.999Z',
    },
    {
      id: IDs.couponSave3,
      code: 'SAVE3',
      description: '£3 off orders over £15.',
      discount_type: 'fixed',
      discount_value: GBP(3.00),
      min_order_pence: GBP(15.00),
      max_discount_pence: null,
      usage_limit: 50,
      per_customer_limit: 1,
      used_count: 0,
      starts_at: '2026-12-01T00:00:00.000Z',
      ends_at: '2027-06-30T23:59:59.999Z',
    },
  ];

  for (const c of coupons) {
    await client.query(
      `INSERT INTO coupons
         (id, store_id, code, description, discount_type, discount_value,
          min_order_pence, max_discount_pence, usage_limit, per_customer_limit,
          used_count, starts_at, ends_at, is_active)
       SELECT $1, $2, UPPER($3), $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM coupons WHERE id = $1 OR (store_id = $2 AND UPPER(code) = UPPER($3))
       )`,
      [
        c.id, IDs.storeFreshMart, c.code, c.description, c.discount_type, c.discount_value,
        c.min_order_pence, c.max_discount_pence, c.usage_limit, c.per_customer_limit,
        c.used_count, c.starts_at, c.ends_at,
      ]
    );
  }

  // active cart for David (demonstrates carts + cart_items)
  await client.query(
    `INSERT INTO carts (id, store_id, customer_id, guest_token, order_type, status, coupon_code)
     SELECT $1, $2, $3, NULL, 'delivery', 'active', NULL
     WHERE NOT EXISTS (
       SELECT 1 FROM carts WHERE id = $1 OR (store_id = $2 AND customer_id = $3 AND status = 'active')
     )`,
    [IDs.cartDavid, IDs.storeFreshMart, IDs.customerDavid]
  );
  await client.query(
    `INSERT INTO cart_items (id, store_id, cart_id, product_id, quantity, notes)
     VALUES ($1, $2, $3, $4, 1, 'Leave near porch if out')
     ON CONFLICT (cart_id, product_id) DO NOTHING`,
    [IDs.cartItemDavidCheese, IDs.storeFreshMart, IDs.cartDavid, IDs.prodCheese]
  );

  // Order 1: delivered, cash paid 724p, partial refund 120p -> payment_status = 'partially_refunded'
  await client.query(
    `INSERT INTO orders
       (id, store_id, order_number, customer_id, customer_name, customer_email, customer_phone,
        order_type, status, payment_status, payment_method,
        subtotal_pence, discount_pence, delivery_fee_pence, tax_pence, total_pence,
        coupon_code, zone_id, address_line1, address_line2, city, postcode,
        latitude, longitude, customer_note,
        confirmed_at, ready_at, out_for_delivery_at, delivered_at, created_at)
     VALUES
       ($1, $2, 'ORD-20261222-A1B2C3', $3, 'Sarah Ahmed', 'sarah@example.com', '07700900123',
        'delivery', 'delivered', 'partially_refunded', 'cash',
        425, 0, 299, 0, 724,
        NULL, $4, '12 High Street', 'Flat 2B', 'London', 'SW1A1AA',
        51.501009, -0.141588, 'Ring bell twice.',
        '2026-12-22T10:02:00.000Z', '2026-12-22T10:12:00.000Z',
        '2026-12-22T10:25:00.000Z', '2026-12-22T10:45:00.000Z', '2026-12-22T10:00:00.000Z')
     ON CONFLICT (store_id, order_number) DO NOTHING`,
    [IDs.order1, IDs.storeFreshMart, IDs.customerSarah, IDs.zoneCentral]
  );

  // Order 2: pickup, ready, card paid 990p, FRESH10 applied (10% of 1100 = 110p discount)
  // Included VAT on OJ (280p @ 20%) = round(280 - 28000/120) = 47p (informational only)
  const ord2Tax = Math.round(GBP(2.80) - (GBP(2.80) * 100) / 120);
  await client.query(
    `INSERT INTO orders
       (id, store_id, order_number, customer_id, customer_name, customer_email, customer_phone,
        order_type, status, payment_status, payment_method,
        subtotal_pence, discount_pence, delivery_fee_pence, tax_pence, total_pence,
        coupon_code, zone_id, address_line1, city, postcode, customer_note,
        confirmed_at, ready_at, created_at)
     VALUES
       ($1, $2, 'ORD-20261222-B4C5D6', $3, 'David Brooks', 'david@example.com', '07700900456',
        'pickup', 'ready', 'paid', 'card',
        1100, 110, 0, $4, 990,
        'FRESH10', NULL, NULL, NULL, NULL, 'Collecting at 1 PM.',
        '2026-12-22T11:16:00.000Z', '2026-12-22T11:30:00.000Z', '2026-12-22T11:15:00.000Z')
     ON CONFLICT (store_id, order_number) DO NOTHING`,
    [IDs.order2, IDs.storeFreshMart, IDs.customerDavid, ord2Tax]
  );

  // Order 3: delivery, confirmed, unpaid (stock actively reserved in inventory-service)
  await client.query(
    `INSERT INTO orders
       (id, store_id, order_number, customer_id, customer_name, customer_email, customer_phone,
        order_type, status, payment_status, payment_method,
        subtotal_pence, discount_pence, delivery_fee_pence, tax_pence, total_pence,
        coupon_code, zone_id, address_line1, address_line2, city, postcode,
        latitude, longitude, customer_note,
        confirmed_at, created_at)
     VALUES
       ($1, $2, 'ORD-20261223-C7D8E9', $3, 'Sarah Ahmed', 'sarah@example.com', '07700900123',
        'delivery', 'confirmed', 'unpaid', NULL,
        735, 0, 299, 0, 1034,
        NULL, $4, '40 Victoria Street', 'Floor 3', 'London', 'SW1H0NL',
        51.497942, -0.133753, 'Leave at reception.',
        '2026-12-23T09:05:00.000Z', '2026-12-23T09:00:00.000Z')
     ON CONFLICT (store_id, order_number) DO NOTHING`,
    [IDs.order3, IDs.storeFreshMart, IDs.customerSarah, IDs.zoneCentral]
  );

  // order_items (no updated_at column)
  const orderItems = [
    { id: IDs.oi1Bananas,   order_id: IDs.order1, product_id: IDs.prodBananas,     name: 'Bananas 1 kg',                  sku: 'BAN-01',   unit: '1 kg',      qty: 2, price: GBP(1.20), tax: 0,  total: GBP(2.40) },
    { id: IDs.oi1Milk,      order_id: IDs.order1, product_id: IDs.prodMilk,        name: 'Whole Milk 2 L',                sku: 'MILK-2L',  unit: '2 L',       qty: 1, price: GBP(1.85), tax: 0,  total: GBP(1.85) },
    { id: IDs.oi2Bread,     order_id: IDs.order2, product_id: IDs.prodBread,       name: 'Sourdough Loaf',                sku: 'BREAD-SD', unit: 'loaf',      qty: 2, price: GBP(2.50), tax: 0,  total: GBP(5.00) },
    { id: IDs.oi2Croissant, order_id: IDs.order2, product_id: IDs.prodCroissant,   name: 'Almond Croissant',              sku: 'CRO-AL',   unit: 'each',      qty: 1, price: GBP(3.20), tax: 0,  total: GBP(3.20) },
    { id: IDs.oi2Juice,     order_id: IDs.order2, product_id: IDs.prodOrangeJuice, name: 'Fresh Orange Juice 1 L',        sku: 'OJ-1L',    unit: '1 L',       qty: 1, price: GBP(2.80), tax: 20, total: GBP(2.80) },
    { id: IDs.oi3Apples,    order_id: IDs.order3, product_id: IDs.prodApples,      name: 'Royal Gala Apples (Pack of 6)', sku: 'APP-06',   unit: 'pack of 6', qty: 2, price: GBP(2.20), tax: 0,  total: GBP(4.40) },
    { id: IDs.oi3Eggs,      order_id: IDs.order3, product_id: IDs.prodEggs,        name: 'Free-Range Eggs (Pack of 6)',   sku: 'EGG-06',   unit: 'pack of 6', qty: 1, price: GBP(2.95), tax: 0,  total: GBP(2.95) },
  ];

  for (const oi of orderItems) {
    await client.query(
      `INSERT INTO order_items
         (id, store_id, order_id, product_id, product_name, sku, unit,
          quantity, unit_price_pence, tax_rate, line_total_pence, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULL)
       ON CONFLICT (id) DO NOTHING`,
      [oi.id, IDs.storeFreshMart, oi.order_id, oi.product_id, oi.name, oi.sku, oi.unit, oi.qty, oi.price, oi.tax, oi.total]
    );
  }

  // coupon_redemptions
  await client.query(
    `INSERT INTO coupon_redemptions
       (id, store_id, coupon_id, order_id, customer_id, discount_pence)
     VALUES ($1, $2, $3, $4, $5, 110)
     ON CONFLICT (order_id) DO NOTHING`,
    [IDs.redemptionOrd2, IDs.storeFreshMart, IDs.couponFresh10, IDs.order2, IDs.customerDavid]
  );

  // order_status_history (no cancel_reason column)
  const history = [
    { id: IDs.osh1Pending,   order_id: IDs.order1, status: 'pending',          note: 'Order placed',             byType: 'customer', byId: IDs.customerSarah, at: '2026-12-22T10:00:00.000Z' },
    { id: IDs.osh1Confirmed, order_id: IDs.order1, status: 'confirmed',        note: 'Accepted at till',         byType: 'user',     byId: IDs.cashier,       at: '2026-12-22T10:02:00.000Z' },
    { id: IDs.osh1Preparing, order_id: IDs.order1, status: 'preparing',        note: 'Packing order',            byType: 'user',     byId: IDs.staff,         at: '2026-12-22T10:05:00.000Z' },
    { id: IDs.osh1Ready,     order_id: IDs.order1, status: 'ready',            note: 'Ready for rider pickup',   byType: 'user',     byId: IDs.staff,         at: '2026-12-22T10:12:00.000Z' },
    { id: IDs.osh1Out,       order_id: IDs.order1, status: 'out_for_delivery', note: 'On the way to customer',   byType: 'rider',    byId: IDs.riderAli,      at: '2026-12-22T10:25:00.000Z' },
    { id: IDs.osh1Delivered, order_id: IDs.order1, status: 'delivered',        note: 'Delivered to Sarah Ahmed', byType: 'rider',    byId: IDs.riderAli,      at: '2026-12-22T10:45:00.000Z' },

    { id: IDs.osh2Pending,   order_id: IDs.order2, status: 'pending',          note: 'Order placed',             byType: 'customer', byId: IDs.customerDavid, at: '2026-12-22T11:15:00.000Z' },
    { id: IDs.osh2Confirmed, order_id: IDs.order2, status: 'confirmed',        note: 'Card payment captured',    byType: 'system',   byId: null,              at: '2026-12-22T11:16:00.000Z' },
    { id: IDs.osh2Preparing, order_id: IDs.order2, status: 'preparing',        note: 'Bagging bakery items',     byType: 'user',     byId: IDs.staff,         at: '2026-12-22T11:20:00.000Z' },
    { id: IDs.osh2Ready,     order_id: IDs.order2, status: 'ready',            note: 'Ready for pickup at till', byType: 'user',     byId: IDs.staff,         at: '2026-12-22T11:30:00.000Z' },

    { id: IDs.osh3Pending,   order_id: IDs.order3, status: 'pending',          note: 'Order placed',             byType: 'customer', byId: IDs.customerSarah, at: '2026-12-23T09:00:00.000Z' },
    { id: IDs.osh3Confirmed, order_id: IDs.order3, status: 'confirmed',        note: 'Accepted by manager',      byType: 'user',     byId: IDs.storeManager,  at: '2026-12-23T09:05:00.000Z' },
  ];

  for (const h of history) {
    await client.query(
      `INSERT INTO order_status_history
         (id, store_id, order_id, status, note, changed_by_type, changed_by_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [h.id, IDs.storeFreshMart, h.order_id, h.status, h.note, h.byType, h.byId, h.at]
    );
  }

  // deliveries (exact schema columns & status = 'delivered')
  await client.query(
    `INSERT INTO deliveries
       (id, store_id, order_id, rider_id, status, assigned_by,
        assigned_at, accepted_at, picked_up_at, out_for_delivery_at, delivered_at,
        delivery_note, customer_rating, customer_rating_note)
     VALUES
       ($1, $2, $3, $4, 'delivered', $5,
        '2026-12-22T10:10:00.000Z', '2026-12-22T10:11:00.000Z',
        '2026-12-22T10:15:00.000Z', '2026-12-22T10:25:00.000Z',
        '2026-12-22T10:45:00.000Z', 'Handed directly to customer.',
        5, 'Super fast and polite delivery!')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.delivery1, IDs.storeFreshMart, IDs.order1, IDs.riderAli, IDs.storeManager]
  );

  // delivery_events (store_id required; status matches delivery state enum)
  const delEvents = [
    { id: IDs.delEv1Assigned,  status: 'assigned',         note: 'Order assigned to Ali Khan.',  byType: 'user',  byId: IDs.storeManager, at: '2026-12-22T10:10:00.000Z' },
    { id: IDs.delEv1Accepted,  status: 'accepted',         note: 'Rider accepted the delivery.', byType: 'rider', byId: IDs.riderAli,     at: '2026-12-22T10:11:00.000Z' },
    { id: IDs.delEv1PickedUp,  status: 'picked_up',        note: 'Picked up at Fresh Mart.',     byType: 'rider', byId: IDs.riderAli,     at: '2026-12-22T10:15:00.000Z' },
    { id: IDs.delEv1Out,       status: 'out_for_delivery', note: 'On the way to 12 High Street.', byType: 'rider', byId: IDs.riderAli,    at: '2026-12-22T10:25:00.000Z' },
    { id: IDs.delEv1Delivered, status: 'delivered',        note: 'Delivered to Sarah Ahmed.',    byType: 'rider', byId: IDs.riderAli,     at: '2026-12-22T10:45:00.000Z' },
  ];

  for (const ev of delEvents) {
    await client.query(
      `INSERT INTO delivery_events
         (id, store_id, delivery_id, status, note, created_by_type, created_by_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [ev.id, IDs.storeFreshMart, IDs.delivery1, ev.status, ev.note, ev.byType, ev.byId, ev.at]
    );
  }

  // rider_shifts (closed shift for Ali covering Order 1 cash collection)
  await client.query(
    `INSERT INTO rider_shifts
       (id, store_id, rider_id, status, opening_float_pence, float_owner,
        started_at, ended_at, orders_delivered, cash_collected_pence,
        expected_closing_pence, actual_closing_pence, variance_pence, z_number, closing_note)
     VALUES
       ($1, $2, $3, 'closed', 5000, 'rider',
        '2026-12-22T09:00:00.000Z', '2026-12-22T17:00:00.000Z', 1, 724,
        5724, 5724, 0, 'RZ-1766422800000', 'All cash reconciled.')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.riderShift1, IDs.storeFreshMart, IDs.riderAli]
  );
}

// ---------------------------------------------------------------------------
// 6. payment-service (cravemart_payment)
// ---------------------------------------------------------------------------
async function seedPayments(client) {
  // store_payment_settings
  await client.query(
    `INSERT INTO store_payment_settings
       (store_id, currency, cod_enabled, card_enabled, online_enabled, wallet_enabled)
     VALUES
       ($1, $3, TRUE, TRUE, TRUE, TRUE),
       ($2, $3, TRUE, TRUE, FALSE, FALSE)
     ON CONFLICT (store_id) DO NOTHING`,
    [IDs.storeFreshMart, IDs.storeGreenBow, CURRENCY]
  );

  // payments
  // payment1: cash for Order 1 (724p), partially refunded (120p)
  await client.query(
    `INSERT INTO payments
       (id, store_id, order_id, customer_id, method, gateway, status,
        amount_pence, currency, reference, captured_at, created_at)
     VALUES
       ($1, $2, $3, $4, 'cash', 'cash', 'partially_refunded',
        724, $5, 'TILL-1', '2026-12-22T10:03:00.000Z', '2026-12-22T10:03:00.000Z')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.payment1, IDs.storeFreshMart, IDs.order1, IDs.customerSarah, CURRENCY]
  );

  // payment2: card (internal gateway) for Order 2 (990p), captured
  await client.query(
    `INSERT INTO payments
       (id, store_id, order_id, customer_id, method, gateway, status,
        amount_pence, currency, reference, captured_at, created_at)
     VALUES
       ($1, $2, $3, $4, 'card', 'internal', 'captured',
        990, $5, 'CARD-ORD2', '2026-12-22T11:15:30.000Z', '2026-12-22T11:15:30.000Z')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.payment2, IDs.storeFreshMart, IDs.order2, IDs.customerDavid, CURRENCY]
  );

  // refunds (processed partial refund of 120p against cash payment1)
  await client.query(
    `INSERT INTO refunds
       (id, store_id, order_id, payment_id, amount_pence, reason, status, notes,
        requested_by, approved_by, processed_by, processed_at, created_at)
     VALUES
       ($1, $2, $3, $4, 120, 'Customer returned damaged bananas', 'processed', 'Approved and refunded at till',
        $5, $5, $5, '2026-12-22T10:22:00.000Z', '2026-12-22T10:20:00.000Z')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.refund1, IDs.storeFreshMart, IDs.order1, IDs.payment1, IDs.storeManager]
  );

  // payment_transactions (exact schema: type, status, amount_pence, reference, metadata)
  const payTxs = [
    { id: IDs.payTx1Cod,     payment_id: IDs.payment1, type: 'cod_collection', status: 'succeeded', amount: 724, ref: 'TILL-1',      meta: { source: 'staff' },          at: '2026-12-22T10:03:00.000Z' },
    { id: IDs.payTx1Refund,  payment_id: IDs.payment1, type: 'refund',         status: 'succeeded', amount: 120, ref: IDs.refund1,   meta: { refund_id: IDs.refund1 }, at: '2026-12-22T10:22:00.000Z' },
    { id: IDs.payTx2Capture, payment_id: IDs.payment2, type: 'capture',        status: 'succeeded', amount: 990, ref: 'CARD-ORD2',   meta: { source: 'customer' },       at: '2026-12-22T11:15:30.000Z' },
  ];

  for (const tx of payTxs) {
    await client.query(
      `INSERT INTO payment_transactions
         (id, store_id, payment_id, type, status, amount_pence, reference, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
       ON CONFLICT (id) DO NOTHING`,
      [tx.id, IDs.storeFreshMart, tx.payment_id, tx.type, tx.status, tx.amount, tx.ref, jsonb(tx.meta), tx.at]
    );
  }

  // tips (one confirmed tip for delivered Order 1)
  await client.query(
    `INSERT INTO tips
       (id, store_id, order_id, delivery_id, rider_id, customer_id, amount_pence, method, status, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, 150, 'cash', 'confirmed', '2026-12-22T10:46:00.000Z')
     ON CONFLICT (store_id, order_id) DO NOTHING`,
    [IDs.tip1, IDs.storeFreshMart, IDs.order1, IDs.delivery1, IDs.riderAli, IDs.customerSarah]
  );

  // rider_cash_handovers (confirmed handover matching Ali's closed shift)
  await client.query(
    `INSERT INTO rider_cash_handovers
       (id, store_id, rider_id, shift_id, amount_pence, order_cash_pence, float_amount_pence,
        reference, status, submitted_at, confirmed_at, confirmed_by, note)
     VALUES
       ($1, $2, $3, $4, 5724, 724, 5000,
        'HO-20261222-ALI', 'confirmed', '2026-12-22T17:05:00.000Z',
        '2026-12-22T17:10:00.000Z', $5, 'End-of-shift cash handed to manager.')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.handover1, IDs.storeFreshMart, IDs.riderAli, IDs.riderShift1, IDs.storeManager]
  );

  // rider_pay_policies (PK is store_id)
  await client.query(
    `INSERT INTO rider_pay_policies
       (store_id, pay_per_delivery_pence, tips_kept_by_rider, updated_by)
     VALUES ($1, 350, TRUE, $2)
     ON CONFLICT (store_id) DO NOTHING`,
    [IDs.storeFreshMart, IDs.storeOwner]
  );

  // rider_payouts (1 delivery * 350p + 150p tip + 500p bonus = 1000p)
  await client.query(
    `INSERT INTO rider_payouts
       (id, store_id, rider_id, period_start, period_end,
        deliveries_count, delivery_pay_pence, tips_pence, bonus_pence, deductions_pence,
        total_pence, status, paid_at, paid_by, reference, note)
     VALUES
       ($1, $2, $3, '2026-12-01', '2026-12-22',
        1, 350, 150, 500, 0,
        1000, 'paid', '2026-12-23T09:00:00.000Z', $4, 'PAY-2026-12-FRESH-001', 'December rider payout.')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.payout1, IDs.storeFreshMart, IDs.riderAli, IDs.storeOwner]
  );

  // customer_wallets (PK is (store_id, customer_id)) + wallet_transactions
  await client.query(
    `INSERT INTO customer_wallets (store_id, customer_id, balance_pence)
     VALUES ($1, $2, 1000)
     ON CONFLICT (store_id, customer_id) DO NOTHING`,
    [IDs.storeFreshMart, IDs.customerSarah]
  );

  await client.query(
    `INSERT INTO wallet_transactions
       (id, store_id, customer_id, type, amount_pence, balance_after_pence,
        reference_type, reference_id, note, created_by, created_at)
     VALUES
       ($1, $2, $3, 'topup', 1000, 1000,
        'manual', NULL, 'Welcome store credit', $4, '2026-12-20T12:00:00.000Z')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.walletTx1Topup, IDs.storeFreshMart, IDs.customerSarah, IDs.storeOwner]
  );

  // store_settlements (matches settlement.service.js: non-cash gross 990 - comm 50 - processed refunds 120 = 820)
  await client.query(
    `INSERT INTO store_settlements
       (id, store_id, period_start, period_end, gross_pence, commission_pence,
        refunds_pence, net_pence, status, paid_at, reference, note)
     VALUES
       ($1, $2, '2026-12-01', '2026-12-22', 990, 50,
        120, 820, 'pending', NULL, 'SET-2026-12-FRESH-001', 'December non-cash settlement.')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.settlement1, IDs.storeFreshMart]
  );
}

// ---------------------------------------------------------------------------
// 7. platform-service (cravemart_platform)
// ---------------------------------------------------------------------------
async function seedPlatform(client) {
  // plans (features MUST be a JSON array of strings per validator/service)
  const plans = [
    {
      id: IDs.planStarter,
      code: 'starter',
      name: 'Starter',
      description: 'For new stores getting started with CraveMart.',
      monthly_price_pence: 0,
      yearly_price_pence: 0,
      max_products: 100,
      max_users: 5,
      max_riders: 2,
      features: ['Catalog management', 'Online orders', 'POS receipts'],
      sort_order: 1,
    },
    {
      id: IDs.planPro,
      code: 'pro',
      name: 'Pro',
      description: 'For established grocery stores with delivery and procurement.',
      monthly_price_pence: GBP(29.99),
      yearly_price_pence: GBP(299.90),
      max_products: 5000,
      max_users: 50,
      max_riders: 25,
      features: ['Catalog management', 'Online orders', 'Rider delivery', 'Procurement', 'Rider payouts', 'Customer wallets'],
      sort_order: 2,
    },
    {
      id: IDs.planEnterprise,
      code: 'enterprise',
      name: 'Enterprise',
      description: 'Unlimited capacity and dedicated support.',
      monthly_price_pence: GBP(99.00),
      yearly_price_pence: GBP(990.00),
      max_products: null,
      max_users: null,
      max_riders: null,
      features: ['Unlimited products', 'Unlimited staff & riders', 'Priority support', 'Custom integrations'],
      sort_order: 3,
    },
  ];

  for (const p of plans) {
    await client.query(
      `INSERT INTO plans
         (id, code, name, description, monthly_price_pence, yearly_price_pence,
          max_products, max_users, max_riders, features, is_active, sort_order)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, TRUE, $11
       WHERE NOT EXISTS (SELECT 1 FROM plans WHERE id = $1 OR LOWER(code) = LOWER($2))`,
      [
        p.id, p.code, p.name, p.description, p.monthly_price_pence, p.yearly_price_pence,
        p.max_products, p.max_users, p.max_riders, jsonb(p.features), p.sort_order,
      ]
    );
  }

  // subscriptions (one active/trialing/past_due subscription per store)
  const subs = [
    {
      id: IDs.subFreshMart,
      store_id: IDs.storeFreshMart,
      plan_id: IDs.planPro,
      status: 'active',
      billing_cycle: 'monthly',
      trial_ends_at: null,
      start: '2026-12-01T00:00:00.000Z',
      end: '2027-01-01T00:00:00.000Z',
    },
    {
      id: IDs.subGreenBow,
      store_id: IDs.storeGreenBow,
      plan_id: IDs.planStarter,
      status: 'trialing',
      billing_cycle: 'monthly',
      trial_ends_at: '2027-01-05T00:00:00.000Z',
      start: '2026-12-15T00:00:00.000Z',
      end: '2027-01-15T00:00:00.000Z',
    },
  ];

  for (const s of subs) {
    await client.query(
      `INSERT INTO subscriptions
         (id, store_id, plan_id, status, billing_cycle, trial_ends_at,
          current_period_start, current_period_end)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8
       WHERE NOT EXISTS (
         SELECT 1 FROM subscriptions
         WHERE id = $1
            OR (store_id = $2 AND status IN ('trialing', 'active', 'past_due'))
       )`,
      [s.id, s.store_id, s.plan_id, s.status, s.billing_cycle, s.trial_ends_at, s.start, s.end]
    );
  }

  // invoices (invoice_number, total_pence = amount_pence + tax_pence)
  const invoices = [
    {
      id: IDs.invFreshMart,
      store_id: IDs.storeFreshMart,
      subscription_id: IDs.subFreshMart,
      invoice_number: 'INV-20261201-A1B2C3',
      amount_pence: GBP(29.99),
      tax_pence: 600,
      total_pence: GBP(29.99) + 600,
      status: 'paid',
      issued_at: '2026-12-01T00:00:00.000Z',
      due_at: '2026-12-15T00:00:00.000Z',
      paid_at: '2026-12-12T09:30:00.000Z',
    },
    {
      id: IDs.invGreenBow,
      store_id: IDs.storeGreenBow,
      subscription_id: IDs.subGreenBow,
      invoice_number: 'INV-20261215-D4E5F6',
      amount_pence: 0,
      tax_pence: 0,
      total_pence: 0,
      status: 'open',
      issued_at: '2026-12-15T00:00:00.000Z',
      due_at: '2026-12-29T00:00:00.000Z',
      paid_at: null,
    },
  ];

  for (const inv of invoices) {
    await client.query(
      `INSERT INTO invoices
         (id, store_id, subscription_id, invoice_number, amount_pence, tax_pence,
          total_pence, status, issued_at, due_at, paid_at, pdf_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULL)
       ON CONFLICT (invoice_number) DO NOTHING`,
      [
        inv.id, inv.store_id, inv.subscription_id, inv.invoice_number,
        inv.amount_pence, inv.tax_pence, inv.total_pence, inv.status,
        inv.issued_at, inv.due_at, inv.paid_at,
      ]
    );
  }

  // platform_settings (columns: key, value, updated_by, updated_at — no created_at)
  const settings = [
    { key: 'platform.name',             value: 'CraveMart' },
    { key: 'platform.support_email',    value: 'support@cravmart.test' },
    { key: 'platform.default_currency', value: CURRENCY },
    {
      key: 'fresh_mart.open_hours',
      value: {
        mon: '08:00-18:00',
        tue: '08:00-18:00',
        wed: '08:00-18:00',
        thu: '08:00-18:00',
        fri: '08:00-18:00',
        sat: '08:00-17:00',
        sun: '09:00-17:00',
      },
    },
  ];

  for (const s of settings) {
    await client.query(
      `INSERT INTO platform_settings (key, value, updated_by)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (key) DO NOTHING`,
      [s.key, jsonb(s.value), IDs.platformAdmin]
    );
  }

  // support_tickets + support_ticket_messages
  await client.query(
    `INSERT INTO support_tickets
       (id, store_id, subject, category, priority, status,
        created_by_type, created_by_id, assigned_to, created_at)
     VALUES
       ($1, $2, 'Printer not printing receipts', 'hardware', 'high', 'open',
        'user', $3, $4, '2026-12-22T11:00:00.000Z')
     ON CONFLICT (id) DO NOTHING`,
    [IDs.ticket1, IDs.storeFreshMart, IDs.storeManager, IDs.platformAdmin]
  );

  const messages = [
    { id: IDs.ticketMsg1, sender_type: 'user',           sender_id: IDs.storeManager,  body: 'Till 1 printer shows a red light after the last receipt.', at: '2026-12-22T11:00:00.000Z' },
    { id: IDs.ticketMsg2, sender_type: 'platform_admin', sender_id: IDs.platformAdmin, body: 'Please check the paper roll sensor and restart the thermal printer.', at: '2026-12-22T11:15:00.000Z' },
  ];

  for (const msg of messages) {
    await client.query(
      `INSERT INTO support_ticket_messages
         (id, ticket_id, sender_type, sender_id, body, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO NOTHING`,
      [msg.id, IDs.ticket1, msg.sender_type, msg.sender_id, msg.body, msg.at]
    );
  }

  // audit_logs
  const logs = [
    {
      id: IDs.auditLog1,
      store_id: IDs.storeFreshMart,
      actor_type: 'user',
      actor_id: IDs.cashier,
      action: 'till.shift.open',
      entity_type: 'till',
      entity_id: '1',
      metadata: { opening_float_pence: 10000, staff_name: 'Front Till' },
      ip_address: '127.0.0.1',
      created_at: '2026-12-22T09:00:00.000Z',
    },
    {
      id: IDs.auditLog2,
      store_id: IDs.storeFreshMart,
      actor_type: 'platform_admin',
      actor_id: IDs.platformAdmin,
      action: 'store.activated',
      entity_type: 'store',
      entity_id: IDs.storeFreshMart,
      metadata: { store_slug: 'fresh-mart' },
      ip_address: '127.0.0.1',
      created_at: '2026-12-01T08:00:00.000Z',
    },
  ];

  for (const l of logs) {
    await client.query(
      `INSERT INTO audit_logs
         (id, store_id, actor_type, actor_id, action, entity_type, entity_id,
          metadata, ip_address, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::inet, $10)
       ON CONFLICT (id) DO NOTHING`,
      [l.id, l.store_id, l.actor_type, l.actor_id, l.action, l.entity_type, l.entity_id, jsonb(l.metadata), l.ip_address, l.created_at]
    );
  }

  // announcements
  const announcements = [
    {
      id: IDs.annStores,
      title: 'Holiday Support Hours',
      body: 'Platform support will operate reduced hours on 25 December.',
      audience: 'stores',
      starts_at: '2026-12-01T00:00:00.000Z',
      ends_at: '2027-01-31T23:59:59.999Z',
    },
    {
      id: IDs.annCustomers,
      title: 'Welcome to CraveMart',
      body: 'Fresh groceries delivered from local stores right to your door.',
      audience: 'customers',
      starts_at: '2026-12-01T00:00:00.000Z',
      ends_at: '2027-12-31T23:59:59.999Z',
    },
  ];

  for (const ann of announcements) {
    await client.query(
      `INSERT INTO announcements
         (id, title, body, audience, is_active, starts_at, ends_at, created_by)
       VALUES ($1, $2, $3, $4, TRUE, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [ann.id, ann.title, ann.body, ann.audience, ann.starts_at, ann.ends_at, IDs.platformAdmin]
    );
  }
}

async function seedEpos(client) {
  const till1Id = 'ee111111-1111-4111-8111-111111111101';
  const till2Id = 'ee111111-1111-4111-8111-111111111102';
  const staffMgrId = 'ee222222-2222-4222-8222-222222222201';
  const staffCashId = 'ee222222-2222-4222-8222-222222222202';

  const tills = [
    { id: till1Id, name: 'Till 1 — Main Counter', code: 'TILL-01' },
    { id: till2Id, name: 'Till 2 — Express Lane', code: 'TILL-02' },
  ];
  for (const t of tills) {
    await client.query(
      `INSERT INTO epos_tills (id, store_id, name, device_code, status, settings)
       VALUES ($1, $2, $3, $4, 'active', '{}'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [t.id, IDs.storeFreshMart, t.name, t.code]
    );
  }

  const mgrPinHash = await hashPassword('2468');
  const cashPinHash = await hashPassword('5831');
  const staffRows = [
    { id: staffMgrId, full_name: 'Fresh Mart Manager', pin_hash: mgrPinHash, role: 'manager', can_approve: true, till_id: till1Id },
    { id: staffCashId, full_name: 'Front Till', pin_hash: cashPinHash, role: 'cashier', can_approve: false, till_id: till1Id },
  ];
  for (const st of staffRows) {
    await client.query(
      `INSERT INTO till_staff (id, store_id, till_id, full_name, pin_hash, role, can_approve, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')
       ON CONFLICT (id) DO NOTHING`,
      [st.id, IDs.storeFreshMart, st.till_id, st.full_name, st.pin_hash, st.role, st.can_approve]
    );
  }
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------
async function run() {
  if (!pg) {
    throw new Error('Could not load `pg` from any service node_modules directory.');
  }
  if (!bcrypt) {
    throw new Error('Could not load `bcryptjs` from any service node_modules directory.');
  }

  console.log('CraveMart seed starting...');
  console.log(`Postgres: ${DB_BASE_CONFIG.user}@${DB_BASE_CONFIG.host}:${DB_BASE_CONFIG.port}`);

  // 1. Ensure each service database exists and its schema is applied
  if (process.env.SKIP_SCHEMA !== 'true') {
    for (const svc of Object.values(SERVICES)) {
      try {
        await ensureDatabaseExists(svc.dbName);
      } catch (err) {
        console.warn(`  [warn] Could not verify/create ${svc.dbName}: ${err.message}`);
      }
      const pool = makePool(svc.dbName);
      try {
        await applySchema(pool, svc.schemaPath, svc.dbName);
      } finally {
        await pool.end();
      }
    }
  } else {
    console.log('  [schema] SKIP_SCHEMA=true — skipping DB/schema bootstrap');
  }

  // 2. Hash passwords once (bcryptjs cost 10, matching identity-service)
  const hashes = {};
  for (const [key, login] of Object.entries(LOGINS)) {
    hashes[key] = await hashPassword(login.password);
  }

  // 3. Seed each service database inside its own transaction
  await withDbTransaction('identity',    (client) => seedIdentity(client, hashes));
  await withDbTransaction('catalog',     (client) => seedCatalog(client));
  await withDbTransaction('procurement', (client) => seedProcurement(client));
  await withDbTransaction('inventory',   (client) => seedInventory(client));
  await withDbTransaction('order',       (client) => seedOrders(client));
  await withDbTransaction('payment',     (client) => seedPayments(client));
  await withDbTransaction('platform',    (client) => seedPlatform(client));
  await withDbTransaction('epos',        (client) => seedEpos(client));

  console.log('\nCraveMart seed complete across all 8 databases.\n');
  console.log('Seed EPOS PINs (Fresh Mart): Manager 2468 | Cashier 5831');
  console.log('Seed logins:');
  for (const [role, login] of Object.entries(LOGINS)) {
    const scope = login.storeSlug ? ` (store_slug: ${login.storeSlug})` : '';
    console.log(`  ${role.padEnd(16)} ${login.email.padEnd(24)} / ${login.password}${scope}`);
  }
  console.log(`\nPrimary seeded store: Fresh Mart (slug: fresh-mart, id: ${IDs.storeFreshMart})`);
  console.log(`Additional stores:    Green Bow (${IDs.storeGreenBow}), South Shore Grocer (${IDs.storeSouthShore})`);
}

if (require.main === module) {
  run().catch((err) => {
    console.error('CraveMart seed failed:', err);
    process.exitCode = 1;
  });
}

module.exports = {
  run,
  SERVICES,
  IDs,
  LOGINS,
  GBP,
  slugify,
  hashPassword,
  BCRYPT_ROUNDS,
  seedIdentity,
  seedCatalog,
  seedProcurement,
  seedInventory,
  seedOrders,
  seedPayments,
  seedPlatform,
  seedEpos,
};
