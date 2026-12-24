-- CraveMart inventory-service schema
-- Owns: stock levels, stock movements, stock reservations.
-- product_id (catalog), order_id (order) and user ids are external ids.

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- inventory_levels (one row per product per store)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS inventory_levels (
  store_id UUID NOT NULL,
  product_id UUID NOT NULL,
  quantity_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  quantity_reserved INTEGER NOT NULL DEFAULT 0 CHECK (quantity_reserved >= 0),
  reorder_level INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  reorder_quantity INTEGER NOT NULL DEFAULT 0 CHECK (reorder_quantity >= 0),
  track_stock BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, product_id),
  CONSTRAINT inventory_levels_reserved_check CHECK (quantity_reserved <= quantity_on_hand)
);

CREATE INDEX IF NOT EXISTS idx_inventory_levels_store ON inventory_levels (store_id);
CREATE INDEX IF NOT EXISTS idx_inventory_levels_low_stock
  ON inventory_levels (store_id)
  WHERE track_stock = TRUE AND quantity_on_hand <= reorder_level;

COMMENT ON TABLE inventory_levels IS 'Current stock per store and product. quantity_reserved is held for open orders.';

-- ---------------------------------------------------------------------------
-- stock_movements (append-only ledger of every stock change)
-- quantity_change: positive = stock in, negative = stock out.
-- reference_type: order, purchase_receipt, manual, reservation, reservation_release.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  product_id UUID NOT NULL,
  movement_type TEXT NOT NULL
    CHECK (movement_type IN ('opening', 'purchase_receipt', 'sale', 'return', 'adjustment', 'wastage', 'reservation_release')),
  quantity_change INTEGER NOT NULL CHECK (quantity_change <> 0),
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reference_type TEXT,
  reference_id UUID,
  reason TEXT,
  note TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product
  ON stock_movements (store_id, product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_reference
  ON stock_movements (store_id, reference_type, reference_id);

COMMENT ON TABLE stock_movements IS 'Stock ledger. Every stock change writes one row here.';

-- ---------------------------------------------------------------------------
-- stock_reservations (stock held while an order is open)
-- order_id is from order-service.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  product_id UUID NOT NULL,
  order_id UUID NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'released', 'consumed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_reservations_order ON stock_reservations (store_id, order_id);
CREATE INDEX IF NOT EXISTS idx_stock_reservations_product ON stock_reservations (store_id, product_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_reservations_order_product
  ON stock_reservations (order_id, product_id)
  WHERE status = 'reserved';

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_inventory_levels_updated_at ON inventory_levels;
CREATE TRIGGER trg_inventory_levels_updated_at BEFORE UPDATE ON inventory_levels
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_stock_reservations_updated_at ON stock_reservations;
CREATE TRIGGER trg_stock_reservations_updated_at BEFORE UPDATE ON stock_reservations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
