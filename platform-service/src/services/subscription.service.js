const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const subscriptionModel = require('../models/subscription.model');
const planModel = require('../models/plan.model');
const identityClient = require('./identity.client');

const SUB_STATUSES = ['trialing', 'active', 'past_due', 'cancelled'];
const BILLING_CYCLES = ['monthly', 'yearly'];

function parseDate(value, field) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw HttpError.badRequest(`${field} must be a valid date.`);
  return date;
}

// One billing period from the start date.
function periodEnd(start, cycle) {
  const end = new Date(start);
  if (cycle === 'yearly') end.setUTCFullYear(end.getUTCFullYear() + 1);
  else end.setUTCMonth(end.getUTCMonth() + 1);
  return end;
}

async function listSubscriptions(auth, query = {}) {
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await subscriptionModel.list({
    storeId: query.store_id || null,
    status: query.status || null,
    planId: query.plan_id || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

// The store's own active subscription (or the latest one).
async function currentSubscription(auth) {
  if (!auth || !auth.storeId) {
    throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');
  }
  const active = await subscriptionModel.findActiveByStore(auth.storeId);
  if (active) return active;
  return subscriptionModel.findLatestByStore(auth.storeId);
}

async function getSubscription(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const subscription = await subscriptionModel.findById(id);
  if (!subscription) throw HttpError.notFound('Subscription not found.');
  return subscription;
}

// Assigns a plan to a store. An open subscription for the store ends first.
async function createSubscription(auth, payload = {}) {
  if (!isUuid(payload.store_id)) throw HttpError.badRequest('store_id must be a valid id.');
  let store;
  try {
    store = await identityClient.getStore(payload.store_id);
  } catch (err) {
    if (err.status === 404) throw new HttpError(400, 'STORE_NOT_FOUND', 'Store not found.');
    throw err;
  }
  if (!isUuid(payload.plan_id)) throw HttpError.badRequest('plan_id must be a valid id.');
  const plan = await planModel.findById(payload.plan_id);
  if (!plan) throw HttpError.notFound('Plan not found.');
  if (!plan.is_active) {
    throw new HttpError(400, 'PLAN_INACTIVE', 'This plan is not active. Choose an active plan.');
  }

  const status = payload.status || 'active';
  if (!['trialing', 'active'].includes(status)) {
    throw HttpError.badRequest('status must be trialing or active for a new subscription.');
  }
  const cycle = payload.billing_cycle || 'monthly';
  if (!BILLING_CYCLES.includes(cycle)) {
    throw HttpError.badRequest('billing_cycle must be monthly or yearly.');
  }
  const start = parseDate(payload.current_period_start, 'current_period_start') || new Date();
  const end = parseDate(payload.current_period_end, 'current_period_end') || periodEnd(start, cycle);
  const trialEnds = parseDate(payload.trial_ends_at, 'trial_ends_at');
  if (end <= start) {
    throw HttpError.badRequest('current_period_end must be after current_period_start.');
  }

  try {
    return await db.withTransaction(async (client) => {
      const active = await subscriptionModel.findActiveByStore(payload.store_id, client);
      if (active) {
        await subscriptionModel.update(
          active.id,
          { status: 'cancelled', cancelled_at: new Date() },
          client
        );
      }
      const created = await subscriptionModel.create(
        {
          store_id: store.id,
          plan_id: plan.id,
          status,
          billing_cycle: cycle,
          auto_renew: payload.auto_renew !== undefined ? (payload.auto_renew === true || payload.auto_renew === 'true') : true,
          trial_ends_at: trialEnds ?? null,
          current_period_start: start,
          current_period_end: end,
        },
        client
      );
      return subscriptionModel.findById(created.id, client);
    });
  } catch (err) {
    if (err && err.code === '23505') {
      throw new HttpError(
        409,
        'SUBSCRIPTION_EXISTS',
        'This store already has an open subscription. Reload and try again.'
      );
    }
    throw err;
  }
}

async function updateSubscription(auth, id, payload = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await subscriptionModel.findById(id);
  if (!existing) throw HttpError.notFound('Subscription not found.');

  const patch = {};
  if (payload.plan_id !== undefined) {
    if (!isUuid(payload.plan_id)) throw HttpError.badRequest('plan_id must be a valid id.');
    const plan = await planModel.findById(payload.plan_id);
    if (!plan) throw HttpError.notFound('Plan not found.');
    if (!plan.is_active && payload.plan_id !== existing.plan_id) {
      throw new HttpError(400, 'PLAN_INACTIVE', 'This plan is not active. Choose an active plan.');
    }
    patch.plan_id = plan.id;
  }
  if (payload.status !== undefined) {
    if (!SUB_STATUSES.includes(payload.status)) {
      throw HttpError.badRequest(`status must be one of: ${SUB_STATUSES.join(', ')}.`);
    }
    patch.status = payload.status;
    if (payload.status === 'cancelled' && existing.status !== 'cancelled') {
      patch.cancelled_at = new Date();
    }
  }
  if (payload.billing_cycle !== undefined) {
    if (!BILLING_CYCLES.includes(payload.billing_cycle)) {
      throw HttpError.badRequest('billing_cycle must be monthly or yearly.');
    }
    patch.billing_cycle = payload.billing_cycle;
  }
  if (payload.auto_renew !== undefined) {
    patch.auto_renew = payload.auto_renew === true || payload.auto_renew === 'true';
  }
  if (payload.trial_ends_at !== undefined) patch.trial_ends_at = parseDate(payload.trial_ends_at, 'trial_ends_at');
  if (payload.current_period_start !== undefined) {
    patch.current_period_start = parseDate(payload.current_period_start, 'current_period_start');
  }
  if (payload.current_period_end !== undefined) {
    patch.current_period_end = parseDate(payload.current_period_end, 'current_period_end');
  }

  const start = patch.current_period_start || existing.current_period_start;
  const end = patch.current_period_end || existing.current_period_end;
  if (start && end && new Date(end) <= new Date(start)) {
    throw HttpError.badRequest('current_period_end must be after current_period_start.');
  }
  if (Object.keys(patch).length === 0) {
    throw HttpError.badRequest('Provide at least one subscription field to change.');
  }

  try {
    return await db.withTransaction(async (client) => {
      await subscriptionModel.update(id, patch, client);
      return subscriptionModel.findById(id, client);
    });
  } catch (err) {
    if (err && err.code === '23505') {
      throw new HttpError(
        409,
        'SUBSCRIPTION_EXISTS',
        'This store already has another open subscription.'
      );
    }
    throw err;
  }
}

async function cancelSubscription(auth, id) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await subscriptionModel.findById(id);
  if (!existing) throw HttpError.notFound('Subscription not found.');
  if (existing.status === 'cancelled') {
    throw new HttpError(409, 'INVALID_STATUS', 'This subscription is already cancelled.');
  }
  await subscriptionModel.update(id, { status: 'cancelled', cancelled_at: new Date() });
  return subscriptionModel.findById(id);
}

module.exports = {
  SUB_STATUSES,
  BILLING_CYCLES,
  listSubscriptions,
  currentSubscription,
  getSubscription,
  createSubscription,
  updateSubscription,
  cancelSubscription,
};
