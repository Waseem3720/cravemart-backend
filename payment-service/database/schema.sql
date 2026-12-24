-- CraveMart payment-service schema (Authoritative Fresh-Deployment Schema)
-- Owns: payment settings, payments, transactions, refunds, tips, rider cash
-- handovers, rider pay policies, rider payouts, customer wallets, store settlements,
-- settlement line items, and centralized grocery Stripe webhook events.
--
-- Fresh deployment note:
--   This single file is the authoritative schema for the centralized
--   company-owned Stripe account model.
--
-- Boundaries:
--   order_id, customer_id, rider_id, shift_id, delivery_id, and user ids are
--   external ids. No cross-service foreign keys.
--   SaaS subscription billing lives separately in platform-service.
--   All monetary values are integer pence.

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- store_payment_settings (one row per store)
-- Per-store fee overrides: NULL inherits global default; 0 is a valid explicit
-- zero override. Global Stripe processing fee policy is NOT overridable.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS store_payment_settings (
  store_id UUID PRIMARY KEY,
  currency VARCHAR(3) NOT NULL DEFAULT 'GBP',
  cod_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  card_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  online_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  wallet_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  charges_enabled BOOLEAN,
  commission_bps INTEGER CHECK (commission_bps IS NULL OR (commission_bps BETWEEN 0 AND 10000)),
  fixed_fee_override_pence INTEGER CHECK (fixed_fee_override_pence IS NULL OR fixed_fee_override_pence >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE store_payment_settings IS 'Per-store accepted payment methods and platform-managed commission/fixed-fee overrides.';

-- ---------------------------------------------------------------------------
-- store_settlements (period settlement ledger for centralized Stripe collections)
-- Created before payments/refunds so settled_in_id intra-service FKs resolve cleanly.
-- net_pence is signed to allow negative carry-forward balances.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS store_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  gross_pence INTEGER NOT NULL DEFAULT 0 CHECK (gross_pence >= 0),
  commission_pence INTEGER NOT NULL DEFAULT 0 CHECK (commission_pence >= 0),
  fixed_fees_pence INTEGER NOT NULL DEFAULT 0 CHECK (fixed_fees_pence >= 0),
  stripe_fees_pence INTEGER NOT NULL DEFAULT 0 CHECK (stripe_fees_pence >= 0),
  refunds_pence INTEGER NOT NULL DEFAULT 0 CHECK (refunds_pence >= 0),
  commission_reversals_pence INTEGER NOT NULL DEFAULT 0 CHECK (commission_reversals_pence >= 0),
  fixed_fee_reversals_pence INTEGER NOT NULL DEFAULT 0 CHECK (fixed_fee_reversals_pence >= 0),
  disputes_pence INTEGER NOT NULL DEFAULT 0 CHECK (disputes_pence >= 0),
  adjustments_pence INTEGER NOT NULL DEFAULT 0,
  net_pence INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'processing', 'paid', 'failed')),
  payout_method TEXT NOT NULL DEFAULT 'manual_recorded',
  settlement_source TEXT NOT NULL DEFAULT 'stripe_centralized',
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  created_by UUID,
  paid_at TIMESTAMPTZ,
  reference TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT store_settlements_period_check CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_store_settlements_store
  ON store_settlements (store_id, period_start DESC);

COMMENT ON TABLE store_settlements IS 'Centralized Stripe grocery settlements per store and period. Supports negative net carry-forward balances.';

-- ---------------------------------------------------------------------------
-- payments
-- Preserves exact historical commission/fixed-fee snapshots and records actual
-- Stripe processing fees from balance_transaction data (never estimated).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  order_id UUID NOT NULL,
  customer_id UUID,
  method TEXT NOT NULL CHECK (method IN ('card', 'cash', 'online', 'wallet')),
  gateway TEXT NOT NULL DEFAULT 'internal' CHECK (gateway IN ('stripe', 'internal', 'cash')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'processing', 'authorized', 'captured',
      'failed', 'cancelled', 'refunded', 'partially_refunded'
    )),
  amount_pence INTEGER NOT NULL CHECK (amount_pence >= 0),
  currency VARCHAR(3) NOT NULL DEFAULT 'GBP',
  reference TEXT,
  gateway_payment_id TEXT,
  gateway_response JSONB,
  failure_reason TEXT,
  stripe_environment TEXT CHECK (stripe_environment IN ('test', 'live')),
  commission_bps_snapshot INTEGER,
  fixed_fee_pence_snapshot INTEGER,
  commission_pence INTEGER NOT NULL DEFAULT 0 CHECK (commission_pence >= 0),
  fixed_fee_pence INTEGER NOT NULL DEFAULT 0 CHECK (fixed_fee_pence >= 0),
  application_fee_pence INTEGER NOT NULL DEFAULT 0 CHECK (application_fee_pence >= 0),
  stripe_fee_pence INTEGER CHECK (stripe_fee_pence IS NULL OR stripe_fee_pence >= 0),
  stripe_fee_status TEXT NOT NULL DEFAULT 'not_applicable'
    CHECK (stripe_fee_status IN ('not_applicable', 'pending', 'actual', 'unavailable')),
  stripe_charge_id TEXT,
  stripe_balance_tx_id TEXT,
  disputed_pence INTEGER NOT NULL DEFAULT 0 CHECK (disputed_pence >= 0),
  dispute_status TEXT CHECK (dispute_status IS NULL OR dispute_status IN ('open', 'won', 'lost')),
  net_amount_pence INTEGER CHECK (net_amount_pence IS NULL OR net_amount_pence >= 0),
  idempotency_key TEXT,
  settled_in_id UUID REFERENCES store_settlements (id) ON DELETE SET NULL,
  captured_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_order ON payments (store_id, order_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments (store_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_gateway_id
  ON payments (gateway, gateway_payment_id)
  WHERE gateway_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_store_idempotency_key
  ON payments (store_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_unsettled
  ON payments (store_id, captured_at)
  WHERE gateway = 'stripe'
    AND settled_in_id IS NULL
    AND status IN ('captured', 'partially_refunded', 'refunded');
CREATE INDEX IF NOT EXISTS idx_payments_stripe_charge
  ON payments (stripe_charge_id)
  WHERE stripe_charge_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_fee_pending
  ON payments (store_id, created_at)
  WHERE gateway = 'stripe' AND stripe_fee_status = 'pending';

COMMENT ON TABLE payments IS 'Customer payments for grocery orders. Amounts and fee snapshots are integer pence.';

-- ---------------------------------------------------------------------------
-- payment_transactions (events for a payment: authorize, capture, refund, dispute)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  payment_id UUID NOT NULL REFERENCES payments (id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('authorize', 'capture', 'refund', 'chargeback', 'cod_collection', 'failure')),
  status TEXT NOT NULL DEFAULT 'succeeded' CHECK (status IN ('pending', 'succeeded', 'failed')),
  amount_pence INTEGER NOT NULL CHECK (amount_pence >= 0),
  reference TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_transactions_payment
  ON payment_transactions (store_id, payment_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_payment_type_ref
  ON payment_transactions (store_id, payment_id, type, reference)
  WHERE reference IS NOT NULL;

-- ---------------------------------------------------------------------------
-- refunds (requested by store staff or platform, approved and processed)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  order_id UUID NOT NULL,
  payment_id UUID REFERENCES payments (id) ON DELETE SET NULL,
  amount_pence INTEGER NOT NULL CHECK (amount_pence > 0),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'rejected', 'processed')),
  notes TEXT,
  stripe_refund_id TEXT,
  stripe_refund_status TEXT CHECK (stripe_refund_status IS NULL OR stripe_refund_status IN ('pending', 'succeeded', 'failed', 'canceled')),
  commission_reversal_pence INTEGER NOT NULL DEFAULT 0 CHECK (commission_reversal_pence >= 0),
  fixed_fee_reversal_pence INTEGER NOT NULL DEFAULT 0 CHECK (fixed_fee_reversal_pence >= 0),
  stripe_fee_adjustment_pence INTEGER,
  failure_reason TEXT,
  settled_in_id UUID REFERENCES store_settlements (id) ON DELETE SET NULL,
  requested_by UUID,
  approved_by UUID,
  processed_by UUID,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds (store_id, order_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refunds (store_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_refunds_stripe_refund_id
  ON refunds (stripe_refund_id)
  WHERE stripe_refund_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_refunds_unsettled
  ON refunds (store_id, processed_at)
  WHERE status = 'processed' AND settled_in_id IS NULL;

-- ---------------------------------------------------------------------------
-- settlement_line_items (traceability & hard DB guard against double settlement)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settlement_line_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id UUID NOT NULL REFERENCES store_settlements (id) ON DELETE CASCADE,
  store_id UUID NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('payment', 'refund', 'dispute', 'adjustment')),
  payment_id UUID REFERENCES payments (id) ON DELETE SET NULL,
  refund_id UUID REFERENCES refunds (id) ON DELETE SET NULL,
  order_id UUID,
  gross_pence INTEGER NOT NULL DEFAULT 0,
  commission_pence INTEGER NOT NULL DEFAULT 0,
  fixed_fee_pence INTEGER NOT NULL DEFAULT 0,
  stripe_fee_pence INTEGER NOT NULL DEFAULT 0,
  refund_pence INTEGER NOT NULL DEFAULT 0,
  commission_reversal_pence INTEGER NOT NULL DEFAULT 0,
  fixed_fee_reversal_pence INTEGER NOT NULL DEFAULT 0,
  dispute_pence INTEGER NOT NULL DEFAULT 0,
  adjustment_pence INTEGER NOT NULL DEFAULT 0,
  net_impact_pence INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_settlement_line_items_settlement
  ON settlement_line_items (settlement_id, item_type);
CREATE UNIQUE INDEX IF NOT EXISTS uq_settlement_line_payment
  ON settlement_line_items (payment_id)
  WHERE item_type = 'payment' AND payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_settlement_line_refund
  ON settlement_line_items (refund_id)
  WHERE item_type = 'refund' AND refund_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- stripe_grocery_webhook_events (atomic idempotency for centralized grocery webhooks)
-- Separate from platform-service's stripe_webhook_events (SaaS billing).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stripe_grocery_webhook_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('test', 'live')),
  object_id TEXT,
  payment_id UUID REFERENCES payments (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'processed'
    CHECK (status IN ('processed', 'ignored', 'failed')),
  error_message TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stripe_grocery_webhook_events_type
  ON stripe_grocery_webhook_events (event_type, processed_at DESC);

-- ---------------------------------------------------------------------------
-- tips (one tip per delivered order)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  order_id UUID NOT NULL,
  delivery_id UUID,
  rider_id UUID,
  customer_id UUID,
  amount_pence INTEGER NOT NULL CHECK (amount_pence >= 0),
  method TEXT NOT NULL CHECK (method IN ('cash', 'online')),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_tips_order ON tips (store_id, order_id);
CREATE INDEX IF NOT EXISTS idx_tips_rider ON tips (store_id, rider_id, created_at);

-- ---------------------------------------------------------------------------
-- rider_cash_handovers
-- Submitted by a rider; confirmed or rejected by store staff.
-- One pending (submitted) handover per rider is allowed.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rider_cash_handovers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  rider_id UUID NOT NULL,
  shift_id UUID,
  amount_pence INTEGER NOT NULL CHECK (amount_pence > 0),
  order_cash_pence INTEGER NOT NULL DEFAULT 0 CHECK (order_cash_pence >= 0),
  float_amount_pence INTEGER NOT NULL DEFAULT 0 CHECK (float_amount_pence >= 0),
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'confirmed', 'rejected')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at TIMESTAMPTZ,
  confirmed_by UUID,
  rejection_reason TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_handovers_rider ON rider_cash_handovers (store_id, rider_id);
CREATE INDEX IF NOT EXISTS idx_handovers_status ON rider_cash_handovers (store_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_handover_pending_rider
  ON rider_cash_handovers (store_id, rider_id)
  WHERE status = 'submitted';

-- ---------------------------------------------------------------------------
-- rider_pay_policies (one row per store)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rider_pay_policies (
  store_id UUID PRIMARY KEY,
  pay_per_delivery_pence INTEGER NOT NULL DEFAULT 0 CHECK (pay_per_delivery_pence >= 0),
  tips_kept_by_rider BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- rider_payouts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rider_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  rider_id UUID NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  deliveries_count INTEGER NOT NULL DEFAULT 0 CHECK (deliveries_count >= 0),
  delivery_pay_pence INTEGER NOT NULL DEFAULT 0 CHECK (delivery_pay_pence >= 0),
  tips_pence INTEGER NOT NULL DEFAULT 0 CHECK (tips_pence >= 0),
  bonus_pence INTEGER NOT NULL DEFAULT 0 CHECK (bonus_pence >= 0),
  deductions_pence INTEGER NOT NULL DEFAULT 0 CHECK (deductions_pence >= 0),
  total_pence INTEGER NOT NULL CHECK (total_pence >= 0),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'paid', 'cancelled')),
  paid_at TIMESTAMPTZ,
  paid_by UUID,
  reference TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT rider_payouts_period_check CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_rider_payouts_rider ON rider_payouts (store_id, rider_id);

-- ---------------------------------------------------------------------------
-- customer_wallets (store credit per customer)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_wallets (
  store_id UUID NOT NULL,
  customer_id UUID NOT NULL,
  balance_pence INTEGER NOT NULL DEFAULT 0 CHECK (balance_pence >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, customer_id)
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  customer_id UUID NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('topup', 'payment', 'refund', 'adjustment')),
  amount_pence INTEGER NOT NULL CHECK (amount_pence <> 0),
  balance_after_pence INTEGER NOT NULL CHECK (balance_after_pence >= 0),
  reference_type TEXT,
  reference_id UUID,
  note TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_customer
  ON wallet_transactions (store_id, customer_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_store_payment_settings_updated_at ON store_payment_settings;
CREATE TRIGGER trg_store_payment_settings_updated_at BEFORE UPDATE ON store_payment_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_store_settlements_updated_at ON store_settlements;
CREATE TRIGGER trg_store_settlements_updated_at BEFORE UPDATE ON store_settlements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_payments_updated_at ON payments;
CREATE TRIGGER trg_payments_updated_at BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_refunds_updated_at ON refunds;
CREATE TRIGGER trg_refunds_updated_at BEFORE UPDATE ON refunds
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_handovers_updated_at ON rider_cash_handovers;
CREATE TRIGGER trg_handovers_updated_at BEFORE UPDATE ON rider_cash_handovers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_rider_pay_policies_updated_at ON rider_pay_policies;
CREATE TRIGGER trg_rider_pay_policies_updated_at BEFORE UPDATE ON rider_pay_policies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_rider_payouts_updated_at ON rider_payouts;
CREATE TRIGGER trg_rider_payouts_updated_at BEFORE UPDATE ON rider_payouts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_customer_wallets_updated_at ON customer_wallets;
CREATE TRIGGER trg_customer_wallets_updated_at BEFORE UPDATE ON customer_wallets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
