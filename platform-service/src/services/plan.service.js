const HttpError = require('../utils/http-error');
const { isUuid, slugifyCode } = require('../utils/normalize');
const { isPlatformAdmin } = require('../utils/actors');
const { cleanText, intOr, boolOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const planModel = require('../models/plan.model');

function nullableLimit(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const num = intOr(value, -1);
  if (num < 0) throw HttpError.badRequest('Limits must be 0 or more, or null for no limit.');
  return num;
}

function cleanFeatures(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw HttpError.badRequest('features must be an array of text items.');
  return value.map((item) => cleanText(item, 120)).filter(Boolean);
}

function priceValue(value, fallback) {
  if (value === undefined) return fallback;
  const num = intOr(value, -1);
  if (num < 0) throw HttpError.badRequest('Prices must be 0 or more pence.');
  return num;
}

async function listPlans(auth, query = {}) {
  const admin = isPlatformAdmin(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  let activeOnly = true;
  if (admin) {
    if (query.is_active !== undefined) activeOnly = boolOr(query.is_active, true) === true;
    else activeOnly = false;
  }
  const { rows, total } = await planModel.list({
    activeOnly,
    search: query.search ? String(query.search).trim() : null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getPlan(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const plan = await planModel.findById(id);
  if (!plan) throw HttpError.notFound('Plan not found.');
  if (!plan.is_active && !isPlatformAdmin(auth)) throw HttpError.notFound('Plan not found.');
  return plan;
}

async function createPlan(auth, payload = {}) {
  const name = cleanText(payload.name, 120);
  if (!name) throw HttpError.badRequest('name is required.');
  const code = slugifyCode(payload.code || name);
  if (!code) throw HttpError.badRequest('code is required.');
  const clash = await planModel.findByCode(code);
  if (clash) throw new HttpError(409, 'PLAN_CODE_TAKEN', 'A plan with this code already exists.');

  const monthly = priceValue(payload.monthly_price_pence, 0);
  const yearly = priceValue(payload.yearly_price_pence, monthly * 12);

  return planModel.create({
    code,
    name,
    plan_type: cleanText(payload.plan_type, 40) || 'store',
    description: cleanText(payload.description, 500),
    monthly_price_pence: monthly,
    yearly_price_pence: yearly,
    trial_days: Math.max(0, intOr(payload.trial_days, 14)),
    is_popular: boolOr(payload.is_popular, false),
    commission_bps: Math.min(10000, Math.max(0, intOr(payload.commission_bps, 0))),
    max_products: nullableLimit(payload.max_products) ?? null,
    max_users: nullableLimit(payload.max_users) ?? null,
    max_riders: nullableLimit(payload.max_riders) ?? null,
    max_branches: Math.max(1, intOr(payload.max_branches, 1)),
    max_terminals: Math.max(1, intOr(payload.max_terminals, 1)),
    features: cleanFeatures(payload.features) || [],
    is_active: boolOr(payload.is_active, true),
    sort_order: intOr(payload.sort_order, 0),
  });
}

async function updatePlan(auth, id, payload = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const plan = await planModel.findById(id);
  if (!plan) throw HttpError.notFound('Plan not found.');

  const patch = {};
  if (payload.name !== undefined) {
    const name = cleanText(payload.name, 120);
    if (!name) throw HttpError.badRequest('name must not be empty.');
    patch.name = name;
  }
  if (payload.code !== undefined) {
    const code = slugifyCode(payload.code);
    if (!code) throw HttpError.badRequest('code must use letters, numbers or underscores.');
    if (code !== plan.code.toLowerCase()) {
      const clash = await planModel.findByCode(code);
      if (clash && clash.id !== plan.id) {
        throw new HttpError(409, 'PLAN_CODE_TAKEN', 'A plan with this code already exists.');
      }
    }
    patch.code = code;
  }
  if (payload.plan_type !== undefined) patch.plan_type = cleanText(payload.plan_type, 40) || 'store';
  if (payload.description !== undefined) patch.description = cleanText(payload.description, 500);
  if (payload.monthly_price_pence !== undefined) {
    patch.monthly_price_pence = priceValue(payload.monthly_price_pence, plan.monthly_price_pence);
  }
  if (payload.yearly_price_pence !== undefined) {
    patch.yearly_price_pence = priceValue(payload.yearly_price_pence, plan.yearly_price_pence);
  }
  if (payload.trial_days !== undefined) patch.trial_days = Math.max(0, intOr(payload.trial_days, plan.trial_days ?? 14));
  if (payload.is_popular !== undefined) patch.is_popular = boolOr(payload.is_popular, plan.is_popular);
  if (payload.commission_bps !== undefined) patch.commission_bps = Math.min(10000, Math.max(0, intOr(payload.commission_bps, plan.commission_bps ?? 0)));
  if (payload.max_products !== undefined) patch.max_products = nullableLimit(payload.max_products);
  if (payload.max_users !== undefined) patch.max_users = nullableLimit(payload.max_users);
  if (payload.max_riders !== undefined) patch.max_riders = nullableLimit(payload.max_riders);
  if (payload.max_branches !== undefined) patch.max_branches = Math.max(1, intOr(payload.max_branches, plan.max_branches ?? 1));
  if (payload.max_terminals !== undefined) patch.max_terminals = Math.max(1, intOr(payload.max_terminals, plan.max_terminals ?? 1));
  if (payload.features !== undefined) patch.features = cleanFeatures(payload.features);
  if (payload.is_active !== undefined) patch.is_active = boolOr(payload.is_active, plan.is_active);
  if (payload.sort_order !== undefined) patch.sort_order = intOr(payload.sort_order, plan.sort_order);

  if (Object.keys(patch).length === 0) {
    throw HttpError.badRequest('Provide at least one plan field to change.');
  }
  return planModel.update(id, patch);
}

async function deletePlan(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const plan = await planModel.findById(id);
  if (!plan) throw HttpError.notFound('Plan not found.');
  const used = await planModel.countSubscriptions(id);
  if (used > 0) {
    throw new HttpError(
      409,
      'PLAN_IN_USE',
      'This plan has subscriptions. Set the plan to inactive instead.'
    );
  }
  await planModel.remove(id);
  return { id, deleted: true };
}

module.exports = { listPlans, getPlan, createPlan, updatePlan, deletePlan };
