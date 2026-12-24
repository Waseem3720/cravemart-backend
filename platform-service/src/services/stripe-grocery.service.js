// Centralized company-owned Stripe SDK operations for grocery orders.
// All secret keys and grocery webhook signing secrets remain exclusively inside platform-service.
// NO Stripe Connect / stripeAccount options are used.
const Stripe = require('stripe');
const HttpError = require('../utils/http-error');
const stripeConfigService = require('./stripe-config.service');
const stripeFactory = require('./stripe-client.factory');

function extractBalanceTx(charge) {
  if (!charge || typeof charge !== 'object') {
    return { chargeId: null, balanceTxId: null, feePence: null, feeStatus: 'pending' };
  }
  const chargeId = charge.id || null;
  const bt = charge.balance_transaction;
  if (bt && typeof bt === 'object' && Number.isFinite(Number(bt.fee))) {
    return {
      chargeId,
      balanceTxId: bt.id || null,
      feePence: Math.max(0, Math.round(Number(bt.fee))),
      feeStatus: 'actual',
    };
  }
  return {
    chargeId,
    balanceTxId: typeof bt === 'string' ? bt : null,
    feePence: null,
    feeStatus: 'pending',
  };
}

async function createPaymentIntent(payload = {}) {
  const groceryCfg = await stripeConfigService.getInternalGroceryConfig(payload.environment || null);
  if (!groceryCfg.configured) {
    throw new HttpError(400, 'STRIPE_NOT_CONFIGURED', 'Stripe grocery payments are not configured.');
  }
  if (!groceryCfg.enabled) {
    throw new HttpError(503, 'GROCERY_STRIPE_DISABLED', 'Online card payments are currently disabled.');
  }

  const amount = Number(payload.amount_pence);
  if (!Number.isInteger(amount) || amount < 1) {
    throw HttpError.badRequest('amount_pence must be a positive integer.');
  }
  const currency = String(payload.currency || 'GBP').trim().toLowerCase();
  const { stripe, config } = await stripeFactory.getStripeClientForEnv(groceryCfg.environment, {
    requireEnabled: false,
  });

  const metadata = {
    source: 'cravemart_grocery',
    store_id: String(payload.store_id || ''),
    order_id: String(payload.order_id || ''),
    payment_id: String(payload.payment_id || ''),
    environment: config.environment,
  };

  let pi;
  try {
    pi = await stripe.paymentIntents.create(
      {
        amount,
        currency,
        automatic_payment_methods: { enabled: true },
        receipt_email: payload.customer_email || undefined,
        description: payload.description || `CraveMart order ${payload.order_number || payload.order_id}`,
        metadata,
      },
      payload.idempotency_key ? { idempotencyKey: String(payload.idempotency_key) } : undefined
    );
  } catch (err) {
    throw new HttpError(
      502,
      'STRIPE_ERROR',
      stripeFactory.safeStripeError(err, 'Could not create Stripe PaymentIntent.')
    );
  }

  return {
    id: pi.id,
    client_secret: pi.client_secret,
    status: pi.status,
    amount_pence: Number(pi.amount),
    currency: String(pi.currency || currency).toUpperCase(),
    environment: config.environment,
    publishable_key: config.publishable_key,
  };
}

async function retrievePaymentIntent(paymentIntentId, environment = null) {
  const { stripe, config } = await stripeFactory.getStripeClientForEnv(environment, {
    requireEnabled: false,
  });
  let pi;
  try {
    pi = await stripe.paymentIntents.retrieve(paymentIntentId, {
      expand: ['latest_charge.balance_transaction'],
    });
  } catch (err) {
    throw new HttpError(
      502,
      'STRIPE_ERROR',
      stripeFactory.safeStripeError(err, 'Could not retrieve Stripe PaymentIntent.')
    );
  }
  const latestCharge = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const feeInfo = extractBalanceTx(latestCharge);
  return {
    id: pi.id,
    status: pi.status,
    amount_pence: Number(pi.amount),
    currency: String(pi.currency || 'gbp').toUpperCase(),
    environment: config.environment,
    metadata: pi.metadata || {},
    last_payment_error: pi.last_payment_error ? pi.last_payment_error.message : null,
    stripe_charge_id: feeInfo.chargeId,
    stripe_balance_tx_id: feeInfo.balanceTxId,
    stripe_fee_pence: feeInfo.feePence,
    stripe_fee_status: feeInfo.feeStatus,
  };
}

async function cancelPaymentIntent(paymentIntentId, environment = null) {
  const { stripe, config } = await stripeFactory.getStripeClientForEnv(environment, {
    requireEnabled: false,
  });
  let pi;
  try {
    pi = await stripe.paymentIntents.cancel(paymentIntentId);
  } catch (err) {
    throw new HttpError(
      502,
      'STRIPE_ERROR',
      stripeFactory.safeStripeError(err, 'Could not cancel Stripe PaymentIntent.')
    );
  }
  return {
    id: pi.id,
    status: pi.status,
    environment: config.environment,
  };
}

async function getChargeFee(chargeId, environment = null) {
  const { stripe, config } = await stripeFactory.getStripeClientForEnv(environment, {
    requireEnabled: false,
  });
  let charge;
  try {
    charge = await stripe.charges.retrieve(chargeId, {
      expand: ['balance_transaction'],
    });
  } catch (err) {
    throw new HttpError(
      502,
      'STRIPE_ERROR',
      stripeFactory.safeStripeError(err, 'Could not retrieve Stripe charge fee.')
    );
  }
  const feeInfo = extractBalanceTx(charge);
  return {
    environment: config.environment,
    stripe_charge_id: feeInfo.chargeId,
    stripe_balance_tx_id: feeInfo.balanceTxId,
    stripe_fee_pence: feeInfo.feePence,
    stripe_fee_status: feeInfo.feeStatus,
  };
}

async function createRefund(payload = {}) {
  const { stripe, config } = await stripeFactory.getStripeClientForEnv(payload.environment || null, {
    requireEnabled: false,
  });
  const paymentIntentId = String(payload.payment_intent_id || '').trim();
  const amount = Number(payload.amount_pence);
  if (!paymentIntentId) throw HttpError.badRequest('payment_intent_id is required.');
  if (!Number.isInteger(amount) || amount < 1) {
    throw HttpError.badRequest('amount_pence must be a positive integer.');
  }

  const allowedReasons = new Set(['duplicate', 'fraudulent', 'requested_by_customer']);
  const params = {
    payment_intent: paymentIntentId,
    amount,
    metadata: {
      source: 'cravemart_grocery_refund',
      store_id: String(payload.store_id || ''),
      order_id: String(payload.order_id || ''),
      refund_id: String(payload.refund_id || ''),
    },
    expand: ['balance_transaction'],
  };
  if (payload.reason && allowedReasons.has(payload.reason)) {
    params.reason = payload.reason;
  }

  let refund;
  try {
    refund = await stripe.refunds.create(
      params,
      payload.idempotency_key ? { idempotencyKey: String(payload.idempotency_key) } : undefined
    );
  } catch (err) {
    throw new HttpError(
      502,
      'STRIPE_REFUND_FAILED',
      stripeFactory.safeStripeError(err, 'Stripe refund failed.')
    );
  }

  // Only record actual fee adjustment if Stripe returned a balance transaction fee.
  let feeAdjustment = null;
  if (
    refund.balance_transaction &&
    typeof refund.balance_transaction === 'object' &&
    Number.isFinite(Number(refund.balance_transaction.fee))
  ) {
    feeAdjustment = Math.round(Number(refund.balance_transaction.fee));
  }

  return {
    id: refund.id,
    status: refund.status,
    amount_pence: Number(refund.amount),
    currency: String(refund.currency || 'gbp').toUpperCase(),
    environment: config.environment,
    failure_reason: refund.failure_reason || null,
    stripe_fee_adjustment_pence: feeAdjustment,
  };
}

// Verifies raw webhook body against encrypted grocery webhook secret(s).
// Enforces event.livemode === (env === 'live'). Secret never leaves platform-service.
async function verifyGroceryWebhook({ raw_body_base64, signature } = {}) {
  if (!signature || typeof signature !== 'string') {
    throw new HttpError(400, 'MISSING_SIGNATURE', 'Missing Stripe-Signature header.');
  }
  if (!raw_body_base64 || typeof raw_body_base64 !== 'string') {
    throw new HttpError(400, 'MISSING_RAW_BODY', 'Raw webhook body is required.');
  }
  const rawBody = Buffer.from(raw_body_base64, 'base64');

  const secrets = await stripeConfigService.loadGroceryWebhookSecrets();
  if (!secrets.length) {
    throw new HttpError(
      503,
      'WEBHOOK_NOT_CONFIGURED',
      'Grocery payment webhook signing secret is not configured.'
    );
  }

  const verifier = new Stripe('sk_test_webhook_verify_only');
  let event = null;
  let matchedEnv = null;
  for (const entry of secrets) {
    try {
      const candidate = verifier.webhooks.constructEvent(rawBody, signature, entry.webhook_secret);
      const eventEnv = candidate.livemode ? 'live' : 'test';
      if (eventEnv !== entry.environment) continue;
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

module.exports = {
  createPaymentIntent,
  retrievePaymentIntent,
  cancelPaymentIntent,
  getChargeFee,
  createRefund,
  verifyGroceryWebhook,
};
