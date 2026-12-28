const express = require('express');
const jwt = require('jsonwebtoken');
const config = require('../config/config');
const { getJson } = require('../utils/client');

const router = express.Router();

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7).trim(), config.jwtSecret);
      req.auth = {
        id: payload.sub,
        role: payload.role || null,
        storeId: payload.store_id || null,
        branchId: payload.branch_id || null,
        authHeader: header,
      };
      return next();
    } catch {
      return res.status(401).json({ success: false, error: { code: 'INVALID_TOKEN', message: 'Access token is not valid.' } });
    }
  }
  return res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } });
}

router.use(requireAuth);

function resolveRange(query) {
  const to = query.to ? new Date(query.to) : new Date();
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - 30 * 86_400_000);
  return { from: from.toISOString(), to: to.toISOString() };
}

function storeFor(req) {
  if (req.auth.role === 'platform_admin') return req.query.store_id || null;
  return req.auth.storeId || null;
}

const ok = (res, data) => res.json({ success: true, data });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function fetchOrders(req, range) {
  const storeId = storeFor(req);
  const data = await getJson(
    config.services.order,
    '/api/orders',
    { store_id: storeId || undefined, from: range.from, to: range.to, limit: 100, page: 1 },
    req.auth.authHeader
  );
  return data?.items || [];
}

router.get('/dashboard', wrap(async (req, res) => {
  const range = resolveRange(req.query);
  const storeId = storeFor(req);
  const [orders, productsRes, customersRes] = await Promise.all([
    fetchOrders(req, range),
    getJson(config.services.catalog, '/api/products', { store_id: storeId || undefined, limit: 1 }, req.auth.authHeader),
    getJson(config.services.identity, '/api/customers', { store_id: storeId || undefined, limit: 1 }, req.auth.authHeader),
  ]);
  const valid = orders.filter((o) => !['cancelled', 'failed'].includes(o.status));
  const revenuePence = valid.reduce((s, o) => s + Number(o.total_pence || 0), 0);
  const activeOrders = orders.filter((o) => ['pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery'].includes(o.status)).length;
  return ok(res, {
    range,
    orders: orders.length,
    revenue_pence: revenuePence,
    active_orders: activeOrders,
    total_customers: customersRes?.pagination?.total ?? 0,
    total_products: productsRes?.pagination?.total ?? 0,
  });
}));

router.get('/orders', wrap(async (req, res) => {
  const range = resolveRange(req.query);
  const orders = await fetchOrders(req, range);
  const byStatus = {};
  const byType = {};
  for (const o of orders) {
    byStatus[o.status] = byStatus[o.status] || { count: 0, total_pence: 0 };
    byStatus[o.status].count += 1;
    byStatus[o.status].total_pence += Number(o.total_pence || 0);
    byType[o.order_type] = byType[o.order_type] || { count: 0, total_pence: 0 };
    byType[o.order_type].count += 1;
    byType[o.order_type].total_pence += Number(o.total_pence || 0);
  }
  return ok(res, { range, total_orders: orders.length, by_status: byStatus, by_type: byType });
}));

router.get('/sales', wrap(async (req, res) => {
  const range = resolveRange(req.query);
  const orders = await fetchOrders(req, range);
  const byDay = {};
  for (const o of orders) {
    if (['cancelled', 'failed'].includes(o.status)) continue;
    const day = String(o.created_at || '').slice(0, 10);
    byDay[day] = byDay[day] || { day, orders: 0, revenue_pence: 0 };
    byDay[day].orders += 1;
    byDay[day].revenue_pence += Number(o.total_pence || 0);
  }
  return ok(res, { range, series: Object.values(byDay).sort((a, b) => a.day.localeCompare(b.day)) });
}));

router.get('/earnings', wrap(async (req, res) => {
  const range = resolveRange(req.query);
  const orders = await fetchOrders(req, range);
  const delivered = orders.filter((o) => o.status === 'delivered');
  const sum = (k) => delivered.reduce((s, o) => s + Number(o[k] || 0), 0);
  return ok(res, {
    range,
    orders: delivered.length,
    subtotal_pence: sum('subtotal_pence'),
    discounts_pence: sum('discount_pence'),
    delivery_fee_pence: sum('delivery_fee_pence'),
    tax_pence: sum('tax_pence'),
    tips_pence: sum('tip_pence'),
    net_pence: sum('total_pence'),
  });
}));

router.get('/products', wrap(async (req, res) => {
  const range = resolveRange(req.query);
  const orders = await fetchOrders(req, range);
  const map = {};
  for (const o of orders) {
    if (['cancelled', 'failed'].includes(o.status)) continue;
    for (const item of o.items || []) {
      const k = item.product_id || item.product_name;
      map[k] = map[k] || { product_id: item.product_id, name: item.product_name, qty: 0, revenue_pence: 0 };
      map[k].qty += Number(item.quantity || 0);
      map[k].revenue_pence += Number(item.line_total_pence || 0);
    }
  }
  return ok(res, { range, items: Object.values(map).sort((a, b) => b.revenue_pence - a.revenue_pence).slice(0, 200) });
}));

router.get('/x', wrap(async (req, res) => {
  const range = resolveRange(req.query);
  const storeId = storeFor(req);
  const [orders, counters] = await Promise.all([
    fetchOrders(req, range),
    storeId ? getJson(config.services.epos, '/api/epos/counts', { store_id: storeId }, req.auth.authHeader) : null,
  ]);
  const valid = orders.filter((o) => !['cancelled', 'failed'].includes(o.status));
  return ok(res, {
    range,
    orders: valid.length,
    gross_pence: valid.reduce((s, o) => s + Number(o.total_pence || 0), 0),
    discounts_pence: valid.reduce((s, o) => s + Number(o.discount_pence || 0), 0),
    tips_pence: valid.reduce((s, o) => s + Number(o.tip_pence || 0), 0),
    counters: counters || { x_counter: 0, z_counter: 0, opening_float_pence: 0 },
  });
}));

router.get('/z', wrap(async (req, res) => {
  const day = req.query.day || new Date().toISOString().slice(0, 10);
  const storeId = storeFor(req);
  const [orders, zList] = await Promise.all([
    fetchOrders(req, { from: `${day}T00:00:00.000Z`, to: `${day}T23:59:59.999Z` }),
    storeId ? getJson(config.services.epos, '/api/epos/z-reports', { store_id: storeId }, req.auth.authHeader) : null,
  ]);
  const valid = orders.filter((o) => !['cancelled', 'failed'].includes(o.status));
  return ok(res, {
    day,
    orders: valid.length,
    gross_pence: valid.reduce((s, o) => s + Number(o.total_pence || 0), 0),
    cash_orders: valid.filter((o) => o.payment_method === 'cash').length,
    card_orders: valid.filter((o) => ['card', 'online'].includes(o.payment_method)).length,
    cancelled: orders.filter((o) => o.status === 'cancelled').length,
    history: zList?.items || [],
  });
}));

router.get('/drivers', wrap(async (req, res) => {
  const range = resolveRange(req.query);
  const storeId = storeFor(req);
  const data = await getJson(
    config.services.order,
    '/api/deliveries',
    { store_id: storeId || undefined, from: range.from, to: range.to, limit: 100 },
    req.auth.authHeader
  );
  const deliveries = data?.items || [];
  const byRider = {};
  for (const d of deliveries) {
    if (!d.rider_id) continue;
    byRider[d.rider_id] = byRider[d.rider_id] || { rider_id: d.rider_id, delivered: 0, active: 0, failed: 0 };
    if (d.status === 'delivered') byRider[d.rider_id].delivered += 1;
    else if (d.status === 'failed' || d.status === 'cancelled') byRider[d.rider_id].failed += 1;
    else byRider[d.rider_id].active += 1;
  }
  return ok(res, { range, items: Object.values(byRider) });
}));

router.get('/approvals', wrap(async (req, res) => {
  const storeId = storeFor(req);
  const data = storeId
    ? await getJson(config.services.epos, '/api/epos/approvals', { store_id: storeId }, req.auth.authHeader)
    : { items: [] };
  return ok(res, { items: data?.items || [] });
}));

module.exports = router;
