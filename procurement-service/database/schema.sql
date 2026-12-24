-- CraveMart procurement-service schema
-- Owns: suppliers, supplier products, purchase orders, goods receipts.
-- product_id (catalog) and user ids are external ids.

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- suppliers
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  name TEXT NOT NULL,
  contact_person TEXT,
  email TEXT,
  phone TEXT,
  address_line1 TEXT,
  city TEXT,
  postcode TEXT,
  payment_terms TEXT,
  lead_time_days INTEGER CHECK (lead_time_days >= 0),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_suppliers_store ON suppliers (store_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_store_name ON suppliers (store_id, LOWER(name));

COMMENT ON TABLE suppliers IS 'Suppliers of one grocery store.';

-- ---------------------------------------------------------------------------
-- supplier_products (which supplier sells which product, and at what cost)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS supplier_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  supplier_id UUID NOT NULL REFERENCES suppliers (id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  supplier_sku TEXT,
  purchase_price_pence INTEGER NOT NULL CHECK (purchase_price_pence >= 0),
  pack_size INTEGER NOT NULL DEFAULT 1 CHECK (pack_size > 0),
  min_order_quantity INTEGER NOT NULL DEFAULT 1 CHECK (min_order_quantity > 0),
  is_preferred BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_products
  ON supplier_products (store_id, supplier_id, product_id);
CREATE INDEX IF NOT EXISTS idx_supplier_products_product
  ON supplier_products (store_id, product_id);

-- ---------------------------------------------------------------------------
-- purchase_orders
-- status flow: draft -> ordered -> partially_received -> received.
-- Ends as cancelled.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  po_number TEXT NOT NULL,
  supplier_id UUID NOT NULL REFERENCES suppliers (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'ordered', 'partially_received', 'received', 'cancelled')),
  expected_at DATE,
  subtotal_pence INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_pence >= 0),
  tax_pence INTEGER NOT NULL DEFAULT 0 CHECK (tax_pence >= 0),
  total_pence INTEGER NOT NULL DEFAULT 0 CHECK (total_pence >= 0),
  notes TEXT,
  created_by UUID,
  approved_by UUID,
  ordered_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_orders_store_number
  ON purchase_orders (store_id, po_number);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier
  ON purchase_orders (store_id, supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status
  ON purchase_orders (store_id, status);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  purchase_order_id UUID NOT NULL REFERENCES purchase_orders (id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  product_name TEXT NOT NULL,
  quantity_ordered INTEGER NOT NULL CHECK (quantity_ordered > 0),
  quantity_received INTEGER NOT NULL DEFAULT 0 CHECK (quantity_received >= 0),
  unit_cost_pence INTEGER NOT NULL CHECK (unit_cost_pence >= 0),
  line_total_pence INTEGER NOT NULL CHECK (line_total_pence >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT purchase_order_items_received_check CHECK (quantity_received <= quantity_ordered)
);

CREATE INDEX IF NOT EXISTS idx_purchase_order_items_po
  ON purchase_order_items (store_id, purchase_order_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_order_items_product
  ON purchase_order_items (purchase_order_id, product_id);

-- ---------------------------------------------------------------------------
-- purchase_receipts (goods received against a purchase order)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS purchase_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  purchase_order_id UUID NOT NULL REFERENCES purchase_orders (id) ON DELETE CASCADE,
  received_by UUID,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_receipts_po
  ON purchase_receipts (store_id, purchase_order_id);

CREATE TABLE IF NOT EXISTS purchase_receipt_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  purchase_receipt_id UUID NOT NULL REFERENCES purchase_receipts (id) ON DELETE CASCADE,
  purchase_order_item_id UUID NOT NULL REFERENCES purchase_order_items (id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost_pence INTEGER NOT NULL CHECK (unit_cost_pence >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_receipt_items_receipt
  ON purchase_receipt_items (store_id, purchase_receipt_id);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_suppliers_updated_at ON suppliers;
CREATE TRIGGER trg_suppliers_updated_at BEFORE UPDATE ON suppliers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_supplier_products_updated_at ON supplier_products;
CREATE TRIGGER trg_supplier_products_updated_at BEFORE UPDATE ON supplier_products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_purchase_orders_updated_at ON purchase_orders;
CREATE TRIGGER trg_purchase_orders_updated_at BEFORE UPDATE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
