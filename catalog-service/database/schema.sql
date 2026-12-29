-- CraveMart catalog-service schema
-- Owns: categories, brands, products, product images, product reviews, storefront banners.
-- Prices are integer pence. Products have no stock here (inventory-service owns stock).

BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- categories (self-referencing parent for subcategories)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  parent_id UUID REFERENCES categories (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  color VARCHAR(9),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_store_slug
  ON categories (store_id, slug);
CREATE INDEX IF NOT EXISTS idx_categories_store_parent
  ON categories (store_id, parent_id);

COMMENT ON TABLE categories IS 'Grocery categories per store. parent_id builds subcategories.';

-- ---------------------------------------------------------------------------
-- brands
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS brands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  logo_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_brands_store_slug
  ON brands (store_id, slug);
CREATE INDEX IF NOT EXISTS idx_brands_store ON brands (store_id);

-- ---------------------------------------------------------------------------
-- products
-- unit is a display label such as '500 g', '1 L', 'each', 'pack of 6'.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  category_id UUID REFERENCES categories (id) ON DELETE SET NULL,
  brand_id UUID REFERENCES brands (id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  sku TEXT,
  barcode TEXT,
  description TEXT,
  short_description TEXT,
  unit TEXT NOT NULL DEFAULT 'each',
  price_pence INTEGER NOT NULL CHECK (price_pence >= 0),
  compare_at_price_pence INTEGER CHECK (compare_at_price_pence >= 0),
  cost_price_pence INTEGER CHECK (cost_price_pence >= 0),
  tax_rate NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  age_restricted BOOLEAN NOT NULL DEFAULT FALSE,
  image_url TEXT,
  attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_products_store_slug
  ON products (store_id, slug);
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_store_sku
  ON products (store_id, sku)
  WHERE sku IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_store_barcode
  ON products (store_id, barcode)
  WHERE barcode IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_store_category
  ON products (store_id, category_id);
CREATE INDEX IF NOT EXISTS idx_products_store_brand
  ON products (store_id, brand_id);
CREATE INDEX IF NOT EXISTS idx_products_store_active
  ON products (store_id, is_active);

COMMENT ON TABLE products IS 'Sellable grocery products per store. Stock lives in inventory-service.';

-- ---------------------------------------------------------------------------
-- product_images
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  product_id UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  alt_text TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_images_product
  ON product_images (store_id, product_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_primary_image
  ON product_images (product_id)
  WHERE is_primary = TRUE;

-- ---------------------------------------------------------------------------
-- product_reviews
-- customer_id (identity-service) and order_id (order-service) are external ids.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS product_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  product_id UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  customer_id UUID NOT NULL,
  order_id UUID,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  is_visible BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_reviews_product
  ON product_reviews (store_id, product_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_product_review_customer_order
  ON product_reviews (product_id, customer_id, COALESCE(order_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ---------------------------------------------------------------------------
-- banners (storefront home banners)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS banners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT,
  image_url TEXT,
  link_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_banners_store ON banners (store_id, is_active);

-- ---------------------------------------------------------------------------
-- branch overrides (per-branch pricing and availability)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS branch_product_overrides (
  store_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  product_id UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  price_pence INTEGER CHECK (price_pence >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (branch_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_branch_product_overrides_store ON branch_product_overrides (store_id, branch_id);

CREATE TABLE IF NOT EXISTS branch_category_overrides (
  store_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  category_id UUID NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (branch_id, category_id)
);

CREATE INDEX IF NOT EXISTS idx_branch_category_overrides_store ON branch_category_overrides (store_id, branch_id);

-- ---------------------------------------------------------------------------
-- customer_favourites (saved wishlist items per customer)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS customer_favourites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id UUID NOT NULL,
  customer_id UUID NOT NULL,
  product_id UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, customer_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_favourites_customer
  ON customer_favourites (store_id, customer_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_categories_updated_at ON categories;
CREATE TRIGGER trg_categories_updated_at BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_brands_updated_at ON brands;
CREATE TRIGGER trg_brands_updated_at BEFORE UPDATE ON brands
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_products_updated_at ON products;
CREATE TRIGGER trg_products_updated_at BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_banners_updated_at ON banners;
CREATE TRIGGER trg_banners_updated_at BEFORE UPDATE ON banners
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
