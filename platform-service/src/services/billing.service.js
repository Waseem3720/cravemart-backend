// CraveMart SaaS subscription billing (Phase 1).
// Uses existing plans, subscriptions, and invoices tables.
// Verified Stripe webhooks are the single source of truth for paid activation.
const crypto = require('crypto');
const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { isPlatformAdmin } = require('../utils/actors');
const planModel = require('../models/plan.model');
const subscriptionModel = require('../models/subscription.model');
const invoiceModel = require('../models/invoice.model');
const stripeEventModel = require('../models/stripe-event.model');
const identityClient = require('./identity.client');
const stripeConfigService = require('./stripe-config.service');
const stripeFactory = require('./stripe-client.factory');
const auditService = require('./audit.service');

const HANDLED_EVENTS = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
]);

function mapStripeStatus(stripeStatus) {
  if (stripeStatus === 'active') return 'active';
  if (stripeStatus === 'trialing') return 'trialing';
  if (stripeStatus === 'past_due' || stripeStatus === 'unpaid' || stripeStatus === 'incomplete') {
    return 'past_due';
  }
  return 'cancelled';
}

function unixToDate(sec) {
  if (!sec || !Number.isFinite(Number(sec))) return null;
  return new Date(Number(sec) * 1000);
}

function generateInvoiceNumber(prefix = 'INV-STR') {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  return `${prefix}-${date}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function assertValidRedirectUrl(url, field) {
  if (!url || typeof url !== 'string') {
    throw HttpError.badRequest(`${field} is required.`);
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw HttpError.badRequest(`${field} must be a valid URL.`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw HttpError.badRequest(`${field} must use http or https.`);
  }
  return parsed.toString();
}

function priceForCycle(plan, cycle) {
  return cycle === 'yearly' ? Number(plan.yearly_price_pence || 0) : Number(plan.monthly_price_pence || 0);
}

function subscriptionPeriodBounds(stripeSub) {
  // Stripe API v2025+ places current_period_* on subscription items; support both shapes.
  const firstItem = stripeSub.items && Array.isArray(stripeSub.items.data) ? stripeSub.items.data[0] : null;
  const startSec = stripeSub.current_period_start || (firstItem && firstItem.current_period_start) || stripeSub.start_date;
  const endSec = stripeSub.current_period_end || (firstItem && firstItem.current_period_end);
  const start = unixToDate(startSec) || new Date();
  const end = unixToDate(endSec) || new Date(start.getTime() + 30 * 864e5);
  return { start, end };
}

function extractCustomerId(val) {
  if (!val) return null;
  return typeof val === 'string' ? val : val.id || null;
}

function extractSubscriptionId(obj) {
  if (!obj) return null;
  if (obj.subscription) return typeof obj.subscription === 'string' ? obj.subscription : obj.subscription.id || null;
  if (obj.parent && obj.parent.subscription_details && obj.parent.subscription_details.subscription) {
    const s = obj.parent.subscription_details.subscription;
    return typeof s === 'string' ? s : s.id || null;
  }
  return null;
}

// ---------- Checkout Session Creation ----------

async function createCheckoutSession(auth, payload = {}, req) {
  const admin = isPlatformAdmin(auth);
  const storeId = admin ? payload.store_id : auth && auth.storeId;
  if (!storeId || !isUuid(storeId)) {
    throw new HttpError(403, 'STORE_REQUIRED', 'A valid store account is required for checkout.');
  }
  if (!admin && auth.role !== 'store_owner') {
    throw HttpError.forbidden('Only the store owner can start a subscription checkout.');
  }

  const planId = payload.plan_id;
  if (!planId || !isUuid(planId)) {
    throw HttpError.badRequest('plan_id must be a valid id.');
  }
  const cycle = payload.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
  const successUrl = assertValidRedirectUrl(payload.success_url, 'success_url');
  const cancelUrl = assertValidRedirectUrl(payload.cancel_url, 'cancel_url');

  const plan = await planModel.findById(planId);
  if (!plan) throw HttpError.notFound('Plan not found.');
  if (!plan.is_active) {
    throw new HttpError(400, 'PLAN_INACTIVE', 'This plan is not currently available.');
  }
  const amountPence = priceForCycle(plan, cycle);
  if (amountPence <= 0) {
    throw new HttpError(
      400,
      'FREE_PLAN_NO_CHECKOUT',
      'Free plans do not require Stripe Checkout. Contact platform support or switch plans directly.'
    );
  }

  // Prevent duplicate active subscription for the exact same plan and billing cycle.
  const current = await subscriptionModel.findActiveByStore(storeId);
  if (
    current &&
    current.status === 'active' &&
    current.plan_id === plan.id &&
    current.billing_cycle === cycle &&
    !current.cancel_at_period_end
  ) {
    throw new HttpError(
      409,
      'ALREADY_SUBSCRIBED',
      'This store already has an active subscription on the selected plan and billing cycle.'
    );
  }

  let store;
  try {
    store = await identityClient.getStore(storeId);
  } catch (err) {
    if (err.status === 404) throw new HttpError(400, 'STORE_NOT_FOUND', 'Store not found.');
    throw err;
  }

  const { stripe, config } = await stripeFactory.getActiveStripeClient({ requireEnabled: true });

  // Reuse existing Stripe customer for this store/environment if available.
  let customerId = await subscriptionModel.findLatestCustomerIdForStore(storeId, config.environment);
  if (!customerId) {
    try {
      const customer = await stripe.customers.create(
        {
          email: store.email || (auth && auth.email) || undefined,
          name: store.name || undefined,
          metadata: { store_id: storeId, environment: config.environment },
        },
        { idempotencyKey: `cravemart:cust:${config.environment}:${storeId}` }
      );
      customerId = customer.id;
    } catch (err) {
      throw new HttpError(502, 'STRIPE_ERROR', stripeFactory.safeStripeError(err, 'Could not create Stripe customer.'));
    }
  }

  // 5-minute idempotency window protects against double-clicks while allowing legitimate retries later.
  const windowBucket = Math.floor(Date.now() / (5 * 60 * 1000));
  const idempotencyKey = `cravemart:checkout:${config.environment}:${storeId}:${plan.id}:${cycle}:${windowBucket}`;

  let session;
  try {
    session = await stripe.checkout.sessions.create(
      {
        mode: 'subscription',
        customer: customerId,
        client_reference_id: storeId,
        success_url: successUrl,
        cancel_url: cancelUrl,
        metadata: {
          store_id: storeId,
          plan_id: plan.id,
          billing_cycle: cycle,
          environment: config.environment,
        },
        subscription_data: {
          metadata: {
            store_id: storeId,
            plan_id: plan.id,
            billing_cycle: cycle,
            environment: config.environment,
          },
        },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: String(store.currency || 'GBP').toLowerCase(),
              unit_amount: amountPence,
              recurring: { interval: cycle === 'yearly' ? 'year' : 'month' },
              product_data: {
                name: `CraveMart ${plan.name} Plan`,
                description: plan.description || `${cycle === 'yearly' ? 'Annual' : 'Monthly'} store subscription`,
              },
            },
          },
        ],
      },
      { idempotencyKey }
    );
  } catch (err) {
    throw new HttpError(
      502,
      'STRIPE_ERROR',
      stripeFactory.safeStripeError(err, 'Could not create Stripe Checkout Session.')
    );
  }

  await auditService.createAudit(
    auth,
    {
      store_id: storeId,
      action: 'stripe.checkout.created',
      entity_type: 'subscription',
      entity_id: session.id,
      metadata: {
        plan_id: plan.id,
        billing_cycle: cycle,
        amount_pence: amountPence,
        environment: config.environment,
      },
    },
    req
  ).catch(() => {});

  return {
    session_id: session.id,
    checkout_url: session.url,
    environment: config.environment,
    plan_id: plan.id,
    billing_cycle: cycle,
    amount_pence: amountPence,
  };
}

// ---------- Store Owner Cancel ----------

async function cancelMySubscription(auth, payload = {}, req) {
  if (!auth || !auth.storeId) {
    throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');
  }
  if (auth.role !== 'store_owner') {
    throw HttpError.forbidden('Only the store owner can cancel the store subscription.');
  }
  const existing = await subscriptionModel.findActiveByStore(auth.storeId);
  if (!existing) throw HttpError.notFound('No active subscription found.');

  const immediate = payload.immediate === true;

  if (existing.stripe_subscription_id) {
    const { stripe } = await stripeFactory.getStripeClientForEnv(existing.stripe_environment || null, {
      requireEnabled: false,
    });
    try {
      if (immediate) {
        await stripe.subscriptions.cancel(existing.stripe_subscription_id);
        await subscriptionModel.update(existing.id, {
          status: 'cancelled',
          cancel_at_period_end: false,
          cancelled_at: new Date(),
        });
      } else {
        await stripe.subscriptions.update(existing.stripe_subscription_id, {
          cancel_at_period_end: true,
        });
        await subscriptionModel.update(existing.id, { cancel_at_period_end: true });
      }
    } catch (err) {
      throw new HttpError(502, 'STRIPE_ERROR', stripeFactory.safeStripeError(err, 'Could not cancel subscription in Stripe.'));
    }
  } else {
    await subscriptionModel.update(existing.id, {
      status: 'cancelled',
      cancel_at_period_end: false,
      cancelled_at: new Date(),
    });
  }

  await auditService.createAudit(
    auth,
    {
      store_id: auth.storeId,
      action: immediate ? 'subscription.cancelled' : 'subscription.cancel_scheduled',
      entity_type: 'subscription',
      entity_id: existing.id,
      metadata: { immediate, stripe_subscription_id: existing.stripe_subscription_id || undefined },
    },
    req
  ).catch(() => {});

  return subscriptionModel.findById(existing.id);
}

// ---------- Webhook Sync Helpers ----------

async function syncStripeSubscription(stripeSub, environment, { checkoutSessionId = null, client } = {}) {
  if (!stripeSub || !stripeSub.id) return null;
  const meta = stripeSub.metadata || {};
  const existing = await subscriptionModel.findByStripeSubscriptionId(stripeSub.id, client);
  const storeId = existing ? existing.store_id : meta.store_id;
  if (!storeId || !isUuid(storeId)) return null;

  let planId = existing ? existing.plan_id : meta.plan_id;
  if (!planId || !isUuid(planId)) return null;
  const plan = await planModel.findById(planId, client);
  if (!plan) return null;

  const billingCycle = meta.billing_cycle === 'yearly'
    ? 'yearly'
    : (existing ? existing.billing_cycle : 'monthly');
  const nextStatus = mapStripeStatus(stripeSub.status);
  const { start, end } = subscriptionPeriodBounds(stripeSub);
  const customerId = extractCustomerId(stripeSub.customer);
  const trialEnds = unixToDate(stripeSub.trial_end);
  const cancelledAt = nextStatus === 'cancelled'
    ? (unixToDate(stripeSub.canceled_at) || new Date())
    : null;

  const patch = {
    plan_id: plan.id,
    status: nextStatus,
    billing_cycle: billingCycle,
    trial_ends_at: trialEnds,
    current_period_start: start,
    current_period_end: end,
    stripe_customer_id: customerId,
    stripe_subscription_id: stripeSub.id,
    stripe_environment: environment,
    cancel_at_period_end: Boolean(stripeSub.cancel_at_period_end),
    cancelled_at: cancelledAt,
  };
  if (checkoutSessionId) patch.stripe_checkout_session_id = checkoutSessionId;

  if (existing) {
    await subscriptionModel.update(existing.id, patch, client);
    return subscriptionModel.findById(existing.id, client);
  }

  // Cancel any prior open local subscription for this store to honor uq_subscriptions_active_store.
  if (['trialing', 'active', 'past_due'].includes(nextStatus)) {
    const active = await subscriptionModel.findActiveByStore(storeId, client);
    if (active && active.stripe_subscription_id !== stripeSub.id) {
      await subscriptionModel.update(
        active.id,
        { status: 'cancelled', cancelled_at: new Date(), cancel_at_period_end: false },
        client
      );
    }
  }

  const created = await subscriptionModel.create({ store_id: storeId, ...patch }, client);
  return subscriptionModel.findById(created.id, client);
}

async function syncStripeInvoice(stripeInv, environment, { paid = false, failed = false, client } = {}) {
  if (!stripeInv || !stripeInv.id) return null;
  const stripeSubId = extractSubscriptionId(stripeInv);
  let localSub = stripeSubId
    ? await subscriptionModel.findByStripeSubscriptionId(stripeSubId, client)
    : null;

  const existing = await invoiceModel.findByStripeInvoiceId(stripeInv.id, client);
  const storeId = existing
    ? existing.store_id
    : (localSub ? localSub.store_id : (stripeInv.metadata && stripeInv.metadata.store_id) || null);
  if (!storeId || !isUuid(storeId)) return null;

  const amountPaidOrDue = paid
    ? Number(stripeInv.amount_paid ?? stripeInv.total ?? 0)
    : Number(stripeInv.amount_due ?? stripeInv.total ?? 0);
  const taxPence = Number(stripeInv.tax ?? 0);
  const subtotalPence = Math.max(0, amountPaidOrDue - taxPence);
  const paymentIntentId = typeof stripeInv.payment_intent === 'string'
    ? stripeInv.payment_intent
    : (stripeInv.payment_intent && stripeInv.payment_intent.id) || null;
  const hostedUrl = stripeInv.hosted_invoice_url || null;
  const pdfUrl = stripeInv.invoice_pdf || null;
  const failureReason = failed
    ? (stripeInv.last_finalization_error && stripeInv.last_finalization_error.message) ||
      'Payment failed in Stripe.'
    : null;

  const status = paid ? 'paid' : (failed ? 'overdue' : 'open');
  const paidAt = paid
    ? (unixToDate(stripeInv.status_transitions && stripeInv.status_transitions.paid_at) || new Date())
    : null;

  let invoice;
  if (existing) {
    invoice = await invoiceModel.update(
      existing.id,
      {
        subscription_id: localSub ? localSub.id : existing.subscription_id,
        amount_pence: subtotalPence,
        tax_pence: taxPence,
        total_pence: amountPaidOrDue,
        status,
        paid_at: paidAt || existing.paid_at,
        pdf_url: pdfUrl || existing.pdf_url,
        stripe_hosted_invoice_url: hostedUrl || existing.stripe_hosted_invoice_url,
        stripe_payment_intent_id: paymentIntentId || existing.stripe_payment_intent_id,
        stripe_environment: environment,
        failure_reason: failed ? failureReason : null,
      },
      client
    );
  } else {
    invoice = await invoiceModel.create(
      {
        store_id: storeId,
        subscription_id: localSub ? localSub.id : null,
        invoice_number: stripeInv.number || generateInvoiceNumber(),
        amount_pence: subtotalPence,
        tax_pence: taxPence,
        total_pence: amountPaidOrDue,
        status,
        issued_at: unixToDate(stripeInv.created) || new Date(),
        due_at: unixToDate(stripeInv.due_date) || null,
        paid_at: paidAt,
        pdf_url: pdfUrl,
        stripe_invoice_id: stripeInv.id,
        stripe_payment_intent_id: paymentIntentId,
        stripe_hosted_invoice_url: hostedUrl,
        stripe_environment: environment,
        failure_reason: failureReason,
      },
      client
    );
  }

  // Keep subscription status aligned with invoice outcomes.
  if (localSub) {
    if (paid && ['past_due', 'trialing'].includes(localSub.status)) {
      await subscriptionModel.update(localSub.id, { status: 'active' }, client);
    } else if (failed && localSub.status === 'active') {
      await subscriptionModel.update(localSub.id, { status: 'past_due' }, client);
    }
  }

  return invoice;
}

// ---------- Admin Reconcile ----------

async function reconcileSubscription(auth, id, req) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const existing = await subscriptionModel.findById(id);
  if (!existing) throw HttpError.notFound('Subscription not found.');
  if (!existing.stripe_subscription_id) {
    throw new HttpError(400, 'NOT_STRIPE_SUBSCRIPTION', 'This subscription is not linked to Stripe.');
  }

  const { stripe, config } = await stripeFactory.getStripeClientForEnv(
    existing.stripe_environment || null,
    { requireEnabled: false }
  );

  let stripeSub;
  try {
    stripeSub = await stripe.subscriptions.retrieve(existing.stripe_subscription_id);
  } catch (err) {
    throw new HttpError(502, 'STRIPE_ERROR', stripeFactory.safeStripeError(err, 'Could not fetch subscription from Stripe.'));
  }

  const updated = await db.withTransaction((client) =>
    syncStripeSubscription(stripeSub, config.environment, { client })
  );

  await auditService.createAudit(
    auth,
    {
      store_id: existing.store_id,
      action: 'stripe.subscription.reconciled',
      entity_type: 'subscription',
      entity_id: existing.id,
      metadata: { stripe_subscription_id: existing.stripe_subscription_id, status: updated && updated.status },
    },
    req
  ).catch(() => {});

  return updated;
}

// ---------- Stripe Webhook Verification & Processing ----------

async function verifyWebhookEvent(req) {
  const sig = req.headers && req.headers['stripe-signature'];
  if (!sig) {
    throw new HttpError(400, 'MISSING_SIGNATURE', 'Missing Stripe-Signature header.');
  }
  const rawBody = req.rawBody;
  if (!rawBody || !Buffer.isBuffer(rawBody)) {
    throw new HttpError(400, 'MISSING_RAW_BODY', 'Raw request body is required for webhook verification.');
  }

  const secrets = await stripeConfigService.loadWebhookSecrets();
  if (!secrets.length) {
    throw new HttpError(400, 'WEBHOOK_NOT_CONFIGURED', 'Stripe webhook signing secret is not configured.');
  }

  const { stripe } = await stripeFactory.getActiveStripeClient({ requireEnabled: false }).catch(async () => {
    // Allow signature check even if only one env secret is configured.
    const Stripe = require('stripe');
    return { stripe: new Stripe('sk_test_webhook_verify_only') };
  });

  let event = null;
  let matchedEnv = null;
  for (const entry of secrets) {
    try {
      const candidate = stripe.webhooks.constructEvent(rawBody, sig, entry.webhook_secret);
      // Enforce environment match so live events cannot be accepted with a test secret (and vice versa).
      const eventEnv = candidate.livemode ? 'live' : 'test';
      if (eventEnv !== entry.environment) {
        continue;
      }
      event = candidate;
      matchedEnv = entry.environment;
      break;
    } catch {
      /* try next configured environment secret */
    }
  }

  if (!event) {
    throw new HttpError(400, 'INVALID_SIGNATURE', 'Invalid Stripe webhook signature.');
  }
  return { event, environment: matchedEnv };
}

async function handleStripeWebhook(req) {
  const { event, environment } = await verifyWebhookEvent(req);
  const obj = event.data && event.data.object ? event.data.object : {};

  if (!HANDLED_EVENTS.has(event.type)) {
    const claimed = await stripeEventModel.claimEvent({
      id: event.id,
      eventType: event.type,
      environment,
      objectId: obj.id || null,
    });
    if (claimed) await stripeEventModel.updateStatus(event.id, 'ignored');
    return { received: true, handled: false, duplicate: !claimed, event_id: event.id };
  }

  return db.withTransaction(async (client) => {
    const claimed = await stripeEventModel.claimEvent(
      { id: event.id, eventType: event.type, environment, objectId: obj.id || null },
      client
    );
    if (!claimed) {
      return { received: true, handled: false, duplicate: true, event_id: event.id };
    }

    try {
      if (event.type === 'checkout.session.completed') {
        const subId = extractSubscriptionId(obj);
        if (subId) {
          const { stripe } = await stripeFactory.getStripeClientForEnv(environment, {
            requireEnabled: false,
          });
          const stripeSub = await stripe.subscriptions.retrieve(subId);
          await syncStripeSubscription(stripeSub, environment, {
            checkoutSessionId: obj.id,
            client,
          });
        }
      } else if (
        event.type === 'customer.subscription.created' ||
        event.type === 'customer.subscription.updated' ||
        event.type === 'customer.subscription.deleted'
      ) {
        await syncStripeSubscription(obj, environment, { client });
      } else if (event.type === 'invoice.paid') {
        await syncStripeInvoice(obj, environment, { paid: true, client });
      } else if (event.type === 'invoice.payment_failed') {
        await syncStripeInvoice(obj, environment, { failed: true, client });
      }

      return { received: true, handled: true, duplicate: false, event_id: event.id, event_type: event.type };
    } catch (err) {
      // Throwing rolls back the transaction including the event claim so Stripe can safely retry.
      throw err;
    }
  });
}

module.exports = {
  HANDLED_EVENTS,
  createCheckoutSession,
  cancelMySubscription,
  reconcileSubscription,
  handleStripeWebhook,
  verifyWebhookEvent,
  syncStripeSubscription,
  syncStripeInvoice,
};
