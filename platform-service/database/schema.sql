-- CraveMart platform-service schema (Authoritative Fresh-Deployment Schema — no migration files)
-- Owns: plans, store subscriptions (with auto_renew/dunning), invoices, SaaS Stripe webhook events,
-- platform settings & meta (terms, languages, menu_presentation, system_setup, remote config),
-- remote access sessions/screens/commands, support tickets, audit logs, announcements.
--
-- Boundaries:
--   store_id, branch_id and actor ids are external ids (identity-service). No cross-service FKs.
--   Grocery customer payments live separately in payment-service.

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- plans
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  plan_type TEXT NOT NULL DEFAULT 'store',
  description TEXT,
  monthly_price_pence INTEGER NOT NULL DEFAULT 0 CHECK (monthly_price_pence >= 0),
  yearly_price_pence INTEGER NOT NULL DEFAULT 0 CHECK (yearly_price_pence >= 0),
  trial_days INTEGER NOT NULL DEFAULT 14 CHECK (trial_days >= 0),
  is_popular BOOLEAN NOT NULL DEFAULT FALSE,
  commission_bps INTEGER NOT NULL DEFAULT 0 CHECK (commission_bps >= 0 AND commission_bps <= 10000),
  max_products INTEGER CHECK (max_products >= 0),
  max_users INTEGER CHECK (max_users >= 0),
  max_riders INTEGER CHECK (max_riders >= 0),
  max_branches INTEGER NOT NULL DEFAULT 1 CHECK (max_branches >= 1),
  max_terminals INTEGER NOT NULL DEFAULT 1 CHECK (max_terminals >= 1),
  features JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE plans IS 'Subscription plans offered to grocery stores.';

-- ---------------------------------------------------------------------------
-- subscriptions (one active subscription per store)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  plan_id UUID NOT NULL REFERENCES plans (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'trialing'
    CHECK (status IN ('trialing', 'active', 'past_due', 'cancelled')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
  payment_method TEXT NOT NULL DEFAULT 'stripe',
  dunning_attempts INTEGER NOT NULL DEFAULT 0 CHECK (dunning_attempts >= 0),
  last_payment_error TEXT,
  last_attempt_at TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_period_end TIMESTAMPTZ NOT NULL,
  cancelled_at TIMESTAMPTZ,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  stripe_checkout_session_id TEXT,
  stripe_environment TEXT CHECK (stripe_environment IN ('test', 'live')),
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_store ON subscriptions (store_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_subscriptions_active_store
  ON subscriptions (store_id)
  WHERE status IN ('trialing', 'active', 'past_due');
CREATE UNIQUE INDEX IF NOT EXISTS uq_subscriptions_stripe_sub_id
  ON subscriptions (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_subscriptions_stripe_customer
  ON subscriptions (stripe_customer_id)
  WHERE stripe_customer_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- invoices (platform bills the store)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  subscription_id UUID REFERENCES subscriptions (id) ON DELETE SET NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  amount_pence INTEGER NOT NULL CHECK (amount_pence >= 0),
  tax_pence INTEGER NOT NULL DEFAULT 0 CHECK (tax_pence >= 0),
  total_pence INTEGER NOT NULL CHECK (total_pence >= 0),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('draft', 'open', 'paid', 'overdue', 'void')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  pdf_url TEXT,
  stripe_invoice_id TEXT,
  stripe_payment_intent_id TEXT,
  stripe_hosted_invoice_url TEXT,
  stripe_environment TEXT CHECK (stripe_environment IN ('test', 'live')),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_store ON invoices (store_id, issued_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_stripe_invoice_id
  ON invoices (stripe_invoice_id)
  WHERE stripe_invoice_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- stripe_webhook_events (idempotent Stripe event log)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('test', 'live')),
  object_id TEXT,
  status TEXT NOT NULL DEFAULT 'processed'
    CHECK (status IN ('processed', 'ignored', 'failed')),
  error_message TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stripe_webhook_events_type
  ON stripe_webhook_events (event_type, processed_at DESC);

-- ---------------------------------------------------------------------------
-- platform_settings (key/value platform configuration & meta: terms, languages,
-- menu_presentation, system_setup, remote, email, stripe_*, etc.)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- remote_access_states (remote support sessions, commands & till screen snapshots)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS remote_access_states (
  store_id UUID PRIMARY KEY,
  sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
  commands JSONB NOT NULL DEFAULT '[]'::jsonb,
  screens JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- support_tickets
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID,
  branch_id UUID,
  subject TEXT NOT NULL,
  category TEXT,
  channel TEXT NOT NULL DEFAULT 'dashboard',
  requester TEXT,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'closed')),
  created_by_type TEXT CHECK (created_by_type IN ('user', 'customer', 'rider', 'platform_admin', 'system')),
  created_by_id UUID,
  assigned_to UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_store ON support_tickets (store_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets (status);

CREATE TABLE IF NOT EXISTS support_ticket_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES support_tickets (id) ON DELETE CASCADE,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('user', 'customer', 'rider', 'platform_admin', 'system')),
  sender_id UUID,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_ticket
  ON support_ticket_messages (ticket_id, created_at);

-- ---------------------------------------------------------------------------
-- audit_logs (platform and store actions)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID,
  actor_type TEXT CHECK (actor_type IN ('user', 'customer', 'rider', 'platform_admin', 'system')),
  actor_id UUID,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address INET,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_store ON audit_logs (store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action, created_at DESC);

-- ---------------------------------------------------------------------------
-- announcements (platform messages to stores and apps)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'stores'
    CHECK (audience IN ('stores', 'customers', 'riders', 'all')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements (is_active, audience);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_plans_updated_at ON plans;
CREATE TRIGGER trg_plans_updated_at BEFORE UPDATE ON plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_subscriptions_updated_at ON subscriptions;
CREATE TRIGGER trg_subscriptions_updated_at BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_invoices_updated_at ON invoices;
CREATE TRIGGER trg_invoices_updated_at BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_platform_settings_updated_at ON platform_settings;
CREATE TRIGGER trg_platform_settings_updated_at BEFORE UPDATE ON platform_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_remote_access_states_updated_at ON remote_access_states;
CREATE TRIGGER trg_remote_access_states_updated_at BEFORE UPDATE ON remote_access_states
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_support_tickets_updated_at ON support_tickets;
CREATE TRIGGER trg_support_tickets_updated_at BEFORE UPDATE ON support_tickets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_announcements_updated_at ON announcements;
CREATE TRIGGER trg_announcements_updated_at BEFORE UPDATE ON announcements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
