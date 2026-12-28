-- CraveMart epos-service schema (Authoritative Fresh-Deployment Schema — no migration files)
-- Owns: EPOS tills, till staff & PINs, check-ins/floats, held orders, printers & print jobs,
-- report counters, Z reports, single-use Z/drawer approval tokens, PIN lockout throttle,
-- staff timeclock, approval requests, remote support state, offline sync idempotency.

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- epos_tills (physical terminals / devices)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS epos_tills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  branch_id UUID,
  name TEXT NOT NULL,
  device_code TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'maintenance')),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_epos_tills_store ON epos_tills (store_id, branch_id);

-- ---------------------------------------------------------------------------
-- till_staff (EPOS operators with bcrypt PIN hashes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS till_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  branch_id UUID,
  till_id UUID REFERENCES epos_tills (id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'cashier' CHECK (role IN ('cashier', 'supervisor', 'manager')),
  can_approve BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_till_staff_store ON till_staff (store_id, branch_id);

-- ---------------------------------------------------------------------------
-- till_checkins (cash register open/close sessions)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS till_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  branch_id UUID,
  till_id UUID NOT NULL REFERENCES epos_tills (id) ON DELETE CASCADE,
  staff_id UUID REFERENCES till_staff (id) ON DELETE SET NULL,
  opening_float_pence INTEGER NOT NULL DEFAULT 0 CHECK (opening_float_pence >= 0),
  closing_counts JSONB,
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  checked_out_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_till_checkins_one_open
  ON till_checkins (store_id, till_id)
  WHERE checked_out_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_till_checkins_store ON till_checkins (store_id, till_id, checked_in_at DESC);

-- ---------------------------------------------------------------------------
-- held_orders (parked EPOS baskets)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS held_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  branch_id UUID,
  till_id UUID REFERENCES epos_tills (id) ON DELETE SET NULL,
  label TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_held_orders_store ON held_orders (store_id, till_id);

-- ---------------------------------------------------------------------------
-- report_counters (X/Z running counters per store)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS report_counters (
  store_id UUID PRIMARY KEY,
  period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  x_counter INTEGER NOT NULL DEFAULT 0,
  z_counter INTEGER NOT NULL DEFAULT 0,
  opening_float_pence INTEGER NOT NULL DEFAULT 0,
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- z_reports (committed end-of-day Z reports)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS z_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  branch_id UUID,
  till_id UUID REFERENCES epos_tills (id) ON DELETE SET NULL,
  z_no INTEGER NOT NULL,
  report JSONB NOT NULL DEFAULT '{}'::jsonb,
  counted_cash_pence INTEGER,
  variance_pence INTEGER,
  generated_by TEXT,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_z_reports_store ON z_reports (store_id, generated_at DESC);

-- ---------------------------------------------------------------------------
-- z_approvals (single-use hashed approval tokens for Z-report & drawer no-sale)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS z_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  till_id UUID,
  action TEXT NOT NULL CHECK (action IN ('z_report', 'drawer_no_sale')),
  expected_z_no INTEGER,
  token_hash TEXT NOT NULL UNIQUE,
  approver_staff_id UUID REFERENCES till_staff (id) ON DELETE SET NULL,
  approver_role TEXT,
  requested_by TEXT,
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'consumed', 'expired')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

-- ---------------------------------------------------------------------------
-- pin_throttle (DB-backed PIN brute-force lockout)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pin_throttle (
  key TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- staff_timeclock & staff_timeclock_events
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff_timeclock (
  store_id UUID NOT NULL,
  staff_id UUID NOT NULL REFERENCES till_staff (id) ON DELETE CASCADE,
  branch_id UUID,
  status TEXT NOT NULL DEFAULT 'out' CHECK (status IN ('in', 'out', 'break')),
  since TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  break_since TIMESTAMPTZ,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (store_id, staff_id)
);

CREATE TABLE IF NOT EXISTS staff_timeclock_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  staff_id UUID NOT NULL REFERENCES till_staff (id) ON DELETE CASCADE,
  branch_id UUID,
  event TEXT NOT NULL CHECK (event IN ('in', 'out', 'break', 'end_break')),
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_timeclock_events_store ON staff_timeclock_events (store_id, at DESC);

-- ---------------------------------------------------------------------------
-- approval_requests (PIN resets & manager approvals)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  branch_id UUID,
  app TEXT NOT NULL DEFAULT 'epos',
  till_id UUID,
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  order_id UUID,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID
);

CREATE INDEX IF NOT EXISTS idx_approval_requests_store ON approval_requests (store_id, status, created_at DESC);

-- ---------------------------------------------------------------------------
-- printers & print_jobs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS printers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  branch_id UUID,
  till_id UUID REFERENCES epos_tills (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'receipt' CHECK (role IN ('receipt', 'kitchen', 'label', 'packing')),
  connection_type TEXT NOT NULL DEFAULT 'network' CHECK (connection_type IN ('network', 'usb', 'agent')),
  host TEXT,
  port INTEGER DEFAULT 9100,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_printers_store ON printers (store_id, branch_id);

CREATE TABLE IF NOT EXISTS print_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  branch_id UUID,
  printer_id UUID REFERENCES printers (id) ON DELETE SET NULL,
  job_type TEXT NOT NULL DEFAULT 'receipt',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'leased', 'done', 'failed')),
  leased_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  done_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_print_jobs_queue ON print_jobs (store_id, status, created_at);

-- ---------------------------------------------------------------------------
-- remote_states (per-store remote support sessions, commands & screen states)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS remote_states (
  store_id UUID PRIMARY KEY,
  sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
  commands JSONB NOT NULL DEFAULT '[]'::jsonb,
  screens JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- sync_idempotency (offline-first outbox idempotency)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_idempotency (
  store_id UUID NOT NULL,
  idempotency_key TEXT NOT NULL,
  entity TEXT,
  op TEXT,
  server_id TEXT,
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, idempotency_key)
);

DROP TRIGGER IF EXISTS trg_epos_tills_updated_at ON epos_tills;
CREATE TRIGGER trg_epos_tills_updated_at BEFORE UPDATE ON epos_tills
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_till_staff_updated_at ON till_staff;
CREATE TRIGGER trg_till_staff_updated_at BEFORE UPDATE ON till_staff
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_held_orders_updated_at ON held_orders;
CREATE TRIGGER trg_held_orders_updated_at BEFORE UPDATE ON held_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS trg_printers_updated_at ON printers;
CREATE TRIGGER trg_printers_updated_at BEFORE UPDATE ON printers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
