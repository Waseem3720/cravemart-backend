# CraveMartBackend

Standalone microservices backend for **CraveMart**, fronted by a single API Gateway and backed by PostgreSQL 16 (7 isolated service databases) plus persistent local VPS media storage.

> **Deployment note:** `CraveMartBackend`, `CraveMartDashboard`, and `CraveMartSite1` are **3 separate projects** with independent `.env` files, builds, and deployments.

## Services

| Service | Internal Port | Exposure | Responsibility |
| --- | --- | --- | --- |
| `api-gateway` | `3000` | `127.0.0.1:6100` (behind reverse proxy) | Reverse proxy, rate limiting, JWT check, CORS |
| `identity-service` | `3001` | Internal only | Auth, stores, staff, customers, riders, OTP reset |
| `catalog-service` | `3002` | Internal only | Categories, brands, products, reviews, banners |
| `inventory-service` | `3003` | Internal only | Stock levels, adjustments, wastage, reservations |
| `order-service` | `3004` | Internal only | Cart, coupons, zones, orders, deliveries, shifts |
| `procurement-service` | `3005` | Internal only | Suppliers, purchase orders, purchase receipts |
| `payment-service` | `3006` | Internal only | Payments, refunds, wallets, tips, payouts, settlements |
| `platform-service` | `3007` | Internal only | Plans, subscriptions, invoices, SMTP & Stripe configs, tickets |
| `media-service` | `3008` | Internal only | Upload/delete & validation (Sharp/PDF) to VPS disk |
| `db` | `5432` | Internal only | PostgreSQL 16 (`init-db.sh` initializes all 7 schemas) |

## VPS Deployment (Docker Compose)

1. **Create `.env` and fill in production secrets/domains:**

   ```bash
   cp .env.example .env
   nano .env
   ```

   Generate strong secrets:

   ```bash
   openssl rand -hex 48   # JWT_SECRET
   openssl rand -hex 32   # INTERNAL_API_KEY
   openssl rand -hex 32   # SETTINGS_ENCRYPTION_KEY
   openssl rand -base64 24 # POSTGRES_PASSWORD
   ```

   Make sure `CORS_ORIGIN` includes your exact frontend origins (e.g. `https://admin.yourdomain.com,https://shop.yourdomain.com`) and `PUBLIC_UPLOAD_BASE_URL` matches your API domain (e.g. `https://api.yourdomain.com/uploads`).

2. **Prepare persistent media upload directory (owned by container `node` user `1000:1000`):**

   ```bash
   sudo mkdir -p /var/lib/cravemart/uploads/public /var/lib/cravemart/uploads/private
   sudo chown -R 1000:1000 /var/lib/cravemart/uploads
   sudo chmod 755 /var/lib/cravemart/uploads /var/lib/cravemart/uploads/public
   sudo chmod 700 /var/lib/cravemart/uploads/private
   ```

3. **Build and start the backend stack:**

   ```bash
   docker compose up --build -d
   docker compose ps
   ```

   `docker compose` will fail fast if required secrets (`POSTGRES_PASSWORD`, `JWT_SECRET`, `INTERNAL_API_KEY`, `SETTINGS_ENCRYPTION_KEY`, `CORS_ORIGIN`, `PUBLIC_UPLOAD_BASE_URL`) are missing.

4. **Verify gateway & service health:**

   ```bash
   curl http://127.0.0.1:6100/health
   curl http://127.0.0.1:6100/ready
   ```

5. **Connect your reverse proxy / HTTPS (Simple Setup — Option A):**

   Point your reverse proxy (Coolify, Dokploy, Nginx Proxy Manager, Caddy, or basic Nginx + Certbot) for `api.yourdomain.com` directly to **`http://127.0.0.1:6100`** with `client_max_body_size 12m;` (or equivalent upload limit).

   Because `SERVE_UPLOADS_LOCALLY=true` is enabled by default, `api-gateway` handles **both** `/api/*` and `/uploads/*` (`GET`/`HEAD` only, `public/` directory only) automatically — no extra static-file proxy rule is required.

   `api-gateway` streams raw request bodies intact to `/api/payments/webhooks/stripe` and `/api/platform/webhooks/stripe` for HMAC signature verification.

6. **Optional one-time seed data (fresh deployment only):**

   `seedData/seed.js` is not run automatically on container start. If you want sample records on a fresh database, run it explicitly against the database with `DB_HOST`, `DB_USER`, and `DB_PASSWORD` configured, then immediately change all seeded passwords and upload real images via the Dashboard.

## Dashboard-Managed Runtime Settings

These credentials are stored encrypted (AES-256-GCM using `SETTINGS_ENCRYPTION_KEY`) in `cravemart_platform` and configured through **CraveMartDashboard → Platform Settings** (not `.env`):

- **Email / SMTP Configuration**: Provider (SMTP / Ethereal), host, port, credentials, sender address
- **Stripe SaaS Billing**: Test/Live keys and SaaS webhook signing secret
- **Stripe Grocery Payments & Fees**: Test/Live keys, grocery webhook signing secret, global commission and fixed order fee defaults

## v1 Public Media Exposure Notice

All 8 media categories under `/var/lib/cravemart/uploads/public/` are publicly readable via `/uploads/` without authentication in v1 (including `delivery_photo` and `invoice_pdf`). Filenames are random UUIDv4s, directory listing is disabled, dotfiles are denied, and only `GET`/`HEAD` are allowed. Future private files go under `uploads/private/`, which is never served publicly.
