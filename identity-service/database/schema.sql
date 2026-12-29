-- CraveMart identity-service schema (fresh — no migration files)
-- Owns: stores (tenants + API keys + access/modules), branches, staff users (with admin roles/permissions),
-- customers, riders, rider join requests, store integrations, auth tokens, security audit logs.

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- stores (tenants)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  legal_name TEXT,
  email TEXT NOT NULL,
  phone TEXT,
  address_line1 TEXT,
  address_line2 TEXT,
  city TEXT,
  postcode TEXT,
  country VARCHAR(2) NOT NULL DEFAULT 'GB',
  currency VARCHAR(3) NOT NULL DEFAULT 'GBP',
  timezone TEXT NOT NULL DEFAULT 'Europe/London',
  logo_url TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'closed')),
  api_key TEXT UNIQUE,
  api_key_status TEXT NOT NULL DEFAULT 'active'
    CHECK (api_key_status IN ('active', 'disabled')),
  api_key_rotated_at TIMESTAMPTZ,
  access_level TEXT NOT NULL DEFAULT 'full'
    CHECK (access_level IN ('full', 'restricted', 'suspended')),
  modules JSONB NOT NULL DEFAULT '{"pos":true,"online":true,"reports":true,"delivery":true,"inventory":true,"procurement":true}'::jsonb,
  services JSONB NOT NULL DEFAULT '[]'::jsonb,
  dash_widgets JSONB,
  max_branches INTEGER NOT NULL DEFAULT 1 CHECK (max_branches >= 1),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stores_status ON stores (status);
CREATE INDEX IF NOT EXISTS idx_stores_api_key ON stores (api_key) WHERE api_key IS NOT NULL;

COMMENT ON TABLE stores IS 'Grocery stores. Each store is an independent tenant with optional multi-branch support and its own API key.';

-- ---------------------------------------------------------------------------
-- branches (store branches)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT,
  branch_type TEXT NOT NULL DEFAULT 'store'
    CHECK (branch_type IN ('store', 'dark_store', 'warehouse', 'kiosk')),
  email TEXT,
  phone TEXT,
  address_line1 TEXT,
  address_line2 TEXT,
  city TEXT,
  postcode TEXT,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  services JSONB,
  dash_widgets JSONB,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_branches_store ON branches (store_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_branches_store_default
  ON branches (store_id)
  WHERE is_default = TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS uq_branches_store_code
  ON branches (store_id, LOWER(code))
  WHERE code IS NOT NULL;

COMMENT ON TABLE branches IS 'Branches belonging to a store. Each store has one default branch.';

-- ---------------------------------------------------------------------------
-- users (platform admins and store staff)
-- store_id is NULL only for platform_admin.
-- branch_id scopes store staff to one branch when set.
-- admin_role / permissions store granular access metadata for platform_admin.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID REFERENCES stores (id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches (id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL
    CHECK (role IN ('platform_admin', 'store_owner', 'store_manager', 'cashier', 'staff')),
  admin_role TEXT
    CHECK (admin_role IS NULL OR admin_role IN ('owner', 'finance', 'support', 'custom')),
  permissions JSONB,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive', 'suspended')),
  token_version INTEGER NOT NULL DEFAULT 0,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret TEXT,
  mfa_backup_codes JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT users_role_store_check CHECK (
    (role = 'platform_admin' AND store_id IS NULL) OR
    (role <> 'platform_admin' AND store_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email
  ON users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_store ON users (store_id);
CREATE INDEX IF NOT EXISTS idx_users_branch ON users (branch_id);
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

COMMENT ON TABLE users IS 'Platform admins (with admin_role/permissions) and store/branch staff accounts.';

-- ---------------------------------------------------------------------------
-- customers (storefront and customer app accounts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  avatar_url TEXT,
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'blocked')),
  marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_store_email
  ON customers (store_id, LOWER(email))
  WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_store_phone
  ON customers (store_id, phone)
  WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_customers_store ON customers (store_id);

COMMENT ON TABLE customers IS 'Customers of one store. Accounts are separate per store.';

-- ---------------------------------------------------------------------------
-- customer_addresses
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  label TEXT,
  address_line1 TEXT NOT NULL,
  address_line2 TEXT,
  city TEXT,
  postcode TEXT NOT NULL,
  latitude NUMERIC(9, 6),
  longitude NUMERIC(9, 6),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_addresses_customer
  ON customer_addresses (store_id, customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_default_address
  ON customer_addresses (customer_id)
  WHERE is_default = TRUE;

-- ---------------------------------------------------------------------------
-- riders (delivery riders)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS riders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches (id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  password_hash TEXT NOT NULL,
  vehicle_type TEXT,
  vehicle_registration TEXT,
  capacity INTEGER NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive', 'suspended')),
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_riders_store_email
  ON riders (store_id, LOWER(email));
CREATE UNIQUE INDEX IF NOT EXISTS uq_riders_store_phone
  ON riders (store_id, phone)
  WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_riders_store ON riders (store_id);
CREATE INDEX IF NOT EXISTS idx_riders_branch ON riders (branch_id);

-- ---------------------------------------------------------------------------
-- rider_join_requests (new joining applications before approval)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rider_join_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  branch_id UUID REFERENCES branches (id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  vehicle_type TEXT,
  vehicle_registration TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  reject_reason TEXT,
  rider_id UUID REFERENCES riders (id) ON DELETE SET NULL,
  created_by UUID REFERENCES users (id) ON DELETE SET NULL,
  decided_by UUID REFERENCES users (id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_requests_pending_phone
  ON rider_join_requests (store_id, phone)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_rider_requests_store ON rider_join_requests (store_id, status);

-- ---------------------------------------------------------------------------
-- store_integrations (encrypted per-provider credentials per store)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS store_integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_store_integrations_store ON store_integrations (store_id);

-- ---------------------------------------------------------------------------
-- security_audit_logs (append-only auth, API key, impersonation, permission events)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS security_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  store_id UUID REFERENCES stores (id) ON DELETE SET NULL,
  actor_id UUID,
  actor_role TEXT,
  actor_email TEXT,
  event TEXT NOT NULL,
  subject TEXT,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address INET,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_audit_store ON security_audit_logs (store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_audit_event ON security_audit_logs (event, created_at DESC);

-- ---------------------------------------------------------------------------
-- auth_tokens (refresh/session tokens for users, customers, riders)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'customer', 'rider')),
  actor_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  ip_address INET,
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_actor
  ON auth_tokens (actor_type, actor_id);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires ON auth_tokens (expires_at);

COMMENT ON TABLE auth_tokens IS 'Hashed refresh tokens. actor_id is a user, customer or rider id.';

-- ---------------------------------------------------------------------------
-- password_resets
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS password_resets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'customer', 'rider')),
  actor_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_resets_actor
  ON password_resets (actor_type, actor_id);

-- ---------------------------------------------------------------------------
-- otp_codes (email or phone verification codes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS otp_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('login', 'verify_email', 'verify_phone', 'reset_password')),
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_codes_target ON otp_codes (target, purpose);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_stores_updated_at ON stores;
CREATE TRIGGER trg_stores_updated_at BEFORE UPDATE ON stores
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_branches_updated_at ON branches;
CREATE TRIGGER trg_branches_updated_at BEFORE UPDATE ON branches
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_customers_updated_at ON customers;
CREATE TRIGGER trg_customers_updated_at BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_customer_addresses_updated_at ON customer_addresses;
CREATE TRIGGER trg_customer_addresses_updated_at BEFORE UPDATE ON customer_addresses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_riders_updated_at ON riders;
CREATE TRIGGER trg_riders_updated_at BEFORE UPDATE ON riders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_rider_join_requests_updated_at ON rider_join_requests;
CREATE TRIGGER trg_rider_join_requests_updated_at BEFORE UPDATE ON rider_join_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_store_integrations_updated_at ON store_integrations;
CREATE TRIGGER trg_store_integrations_updated_at BEFORE UPDATE ON store_integrations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
