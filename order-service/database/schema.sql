-- CraveMart order-service schema
-- Owns: delivery zones, carts, coupons, orders, deliveries, rider shifts.
-- product_id (catalog), customer_id (identity), rider_id and staff ids are external ids.

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- delivery_zones
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS delivery_zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  name TEXT NOT NULL,
  postcode_prefixes JSONB NOT NULL DEFAULT '[]'::jsonb,
  delivery_fee_pence INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_pence >= 0),
  free_delivery_threshold_pence INTEGER CHECK (free_delivery_threshold_pence >= 0),
  minimum_order_pence INTEGER NOT NULL DEFAULT 0 CHECK (minimum_order_pence >= 0),
  estimated_minutes INTEGER CHECK (estimated_minutes >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delivery_zones_store ON delivery_zones (store_id, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_zones_store_name ON delivery_zones (store_id, name);

-- ---------------------------------------------------------------------------
-- coupons
-- discount_value: percent (1-100) when discount_type is 'percentage',
-- or pence when discount_type is 'fixed'.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  code TEXT NOT NULL,
  description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value INTEGER NOT NULL CHECK (discount_value > 0),
  min_order_pence INTEGER NOT NULL DEFAULT 0 CHECK (min_order_pence >= 0),
  max_discount_pence INTEGER CHECK (max_discount_pence >= 0),
  usage_limit INTEGER CHECK (usage_limit >= 0),
  per_customer_limit INTEGER CHECK (per_customer_limit >= 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_coupons_store_code
  ON coupons (store_id, UPPER(code));
CREATE INDEX IF NOT EXISTS idx_coupons_store_active ON coupons (store_id, is_active);

-- ---------------------------------------------------------------------------
-- carts
-- customer_id is NULL for guest carts (matched by guest_token).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS carts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  customer_id UUID,
  guest_token TEXT,
  order_type TEXT NOT NULL DEFAULT 'delivery' CHECK (order_type IN ('delivery', 'pickup')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'converted', 'abandoned')),
  coupon_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT carts_owner_check CHECK (customer_id IS NOT NULL OR guest_token IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_carts_store_customer ON carts (store_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_carts_guest_token ON carts (guest_token);
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_cart_customer
  ON carts (store_id, customer_id)
  WHERE status = 'active' AND customer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_cart_guest
  ON carts (store_id, guest_token)
  WHERE status = 'active' AND guest_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  cart_id UUID NOT NULL REFERENCES carts (id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cart_items_product
  ON cart_items (cart_id, product_id);
CREATE INDEX IF NOT EXISTS idx_cart_items_cart ON cart_items (store_id, cart_id);

-- ---------------------------------------------------------------------------
-- orders
-- status flow: pending -> confirmed -> preparing -> ready -> out_for_delivery
-- -> delivered. Ends as cancelled or failed.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  order_number TEXT NOT NULL,
  customer_id UUID,
  customer_name TEXT NOT NULL,
  customer_email TEXT,
  customer_phone TEXT,
  branch_id UUID,
  till_id UUID,
  source TEXT NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'epos', 'pos', 'phone', 'marketplace')),
  client_id TEXT,
  order_type TEXT NOT NULL DEFAULT 'delivery' CHECK (order_type IN ('delivery', 'pickup', 'in_store')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'cancelled', 'failed')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'paid', 'refunded', 'partially_refunded')),
  payment_method TEXT CHECK (payment_method IN ('card', 'cash', 'online', 'wallet')),
  subtotal_pence INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_pence >= 0),
  discount_pence INTEGER NOT NULL DEFAULT 0 CHECK (discount_pence >= 0),
  delivery_fee_pence INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_pence >= 0),
  tax_pence INTEGER NOT NULL DEFAULT 0 CHECK (tax_pence >= 0),
  tip_pence INTEGER NOT NULL DEFAULT 0 CHECK (tip_pence >= 0),
  total_pence INTEGER NOT NULL DEFAULT 0 CHECK (total_pence >= 0),
  coupon_code TEXT,
  zone_id UUID REFERENCES delivery_zones (id) ON DELETE SET NULL,
  address_line1 TEXT,
  address_line2 TEXT,
  city TEXT,
  postcode TEXT,
  latitude NUMERIC(9, 6),
  longitude NUMERIC(9, 6),
  customer_note TEXT,
  scheduled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  confirmed_at TIMESTAMPTZ,
  ready_at TIMESTAMPTZ,
  out_for_delivery_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_store_number ON orders (store_id, order_number);
CREATE INDEX IF NOT EXISTS idx_orders_store_status ON orders (store_id, status);
CREATE INDEX IF NOT EXISTS idx_orders_store_created ON orders (store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders (store_id, customer_id);

COMMENT ON TABLE orders IS 'Grocery orders per store. totals and address are snapshots at checkout.';

-- ---------------------------------------------------------------------------
-- order_items
-- product_id and product fields are snapshots from catalog-service.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  product_name TEXT NOT NULL,
  sku TEXT,
  unit TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_pence INTEGER NOT NULL CHECK (unit_price_pence >= 0),
  tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0),
  line_total_pence INTEGER NOT NULL CHECK (line_total_pence >= 0),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (store_id, order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items (store_id, product_id);

-- ---------------------------------------------------------------------------
-- order_status_history
-- changed_by_id is a user, customer or rider id based on changed_by_type.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT,
  changed_by_type TEXT CHECK (changed_by_type IN ('user', 'customer', 'rider', 'system')),
  changed_by_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_status_history_order
  ON order_status_history (store_id, order_id, created_at);

-- ---------------------------------------------------------------------------
-- coupon_redemptions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  coupon_id UUID NOT NULL REFERENCES coupons (id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  customer_id UUID,
  discount_pence INTEGER NOT NULL CHECK (discount_pence >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_coupon_redemptions_order ON coupon_redemptions (order_id);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_coupon ON coupon_redemptions (store_id, coupon_id);

-- ---------------------------------------------------------------------------
-- deliveries (one active delivery per order; assigned to one rider)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  order_id UUID NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  rider_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'assigned'
    CHECK (status IN ('assigned', 'accepted', 'picked_up', 'out_for_delivery', 'delivered', 'failed', 'cancelled')),
  assigned_by UUID,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  out_for_delivery_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  failure_reason TEXT,
  delivery_note TEXT,
  delivery_photo TEXT,
  customer_rating SMALLINT CHECK (customer_rating BETWEEN 1 AND 5),
  customer_rating_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deliveries_store_status ON deliveries (store_id, status);
CREATE INDEX IF NOT EXISTS idx_deliveries_rider ON deliveries (store_id, rider_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_order ON deliveries (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_deliveries_active_order
  ON deliveries (order_id)
  WHERE status IN ('assigned', 'accepted', 'picked_up', 'out_for_delivery');

COMMENT ON TABLE deliveries IS 'Rider assignment and delivery steps for an order. rider_id is from identity-service.';

-- ---------------------------------------------------------------------------
-- delivery_events (timeline for a delivery)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS delivery_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  delivery_id UUID NOT NULL REFERENCES deliveries (id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT,
  created_by_type TEXT CHECK (created_by_type IN ('user', 'rider', 'system')),
  created_by_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delivery_events_delivery
  ON delivery_events (store_id, delivery_id, created_at);

-- ---------------------------------------------------------------------------
-- rider_shifts (rider work shift and cash count)
-- Cash handovers and rider pay live in payment-service.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rider_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  rider_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_float_pence INTEGER NOT NULL DEFAULT 0 CHECK (opening_float_pence >= 0),
  float_owner TEXT NOT NULL DEFAULT 'rider' CHECK (float_owner IN ('rider', 'restaurant')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  orders_delivered INTEGER NOT NULL DEFAULT 0 CHECK (orders_delivered >= 0),
  cash_collected_pence INTEGER NOT NULL DEFAULT 0 CHECK (cash_collected_pence >= 0),
  expected_closing_pence INTEGER NOT NULL DEFAULT 0 CHECK (expected_closing_pence >= 0),
  actual_closing_pence INTEGER NOT NULL DEFAULT 0 CHECK (actual_closing_pence >= 0),
  variance_pence INTEGER NOT NULL DEFAULT 0,
  z_number TEXT,
  closing_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rider_shifts_rider ON rider_shifts (store_id, rider_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_open_shift
  ON rider_shifts (store_id, rider_id)
  WHERE status = 'open';

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_delivery_zones_updated_at ON delivery_zones;
CREATE TRIGGER trg_delivery_zones_updated_at BEFORE UPDATE ON delivery_zones
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_coupons_updated_at ON coupons;
CREATE TRIGGER trg_coupons_updated_at BEFORE UPDATE ON coupons
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_carts_updated_at ON carts;
CREATE TRIGGER trg_carts_updated_at BEFORE UPDATE ON carts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_cart_items_updated_at ON cart_items;
CREATE TRIGGER trg_cart_items_updated_at BEFORE UPDATE ON cart_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_orders_updated_at ON orders;
CREATE TRIGGER trg_orders_updated_at BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_deliveries_updated_at ON deliveries;
CREATE TRIGGER trg_deliveries_updated_at BEFORE UPDATE ON deliveries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_rider_shifts_updated_at ON rider_shifts;
CREATE TRIGGER trg_rider_shifts_updated_at BEFORE UPDATE ON rider_shifts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
