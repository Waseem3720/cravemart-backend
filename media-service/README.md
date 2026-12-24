# CraveMart Media Service

Centralized media upload, validation, and storage management for CraveMart.

## v1 Public Access Notice

For the initial deployment (v1), **all 8 media categories are intentionally publicly accessible** via URL without authentication:

- `product` (`products.image_url`)
- `product_gallery` (`product_images.url`)
- `category` (`categories.image_url`)
- `brand` (`brands.logo_url`)
- `banner` (`banners.image_url`)
- `store_logo` (`stores.logo_url`)
- `delivery_photo` (`deliveries.delivery_photo`) — **public in v1**
- `invoice_pdf` (`invoices.pdf_url`) — **public in v1**

> **Security Exposure:** Anyone who knows or obtains the URL of an `invoice_pdf` or `delivery_photo` can view it without logging in. Filenames use random UUIDv4 identifiers to prevent enumeration, and Nginx disables directory listing (`autoindex off`).
>
> **Future Private Access:** Public files are stored under `${UPLOAD_DIR}/public/<folder>/<store_id>/<uuid>.<ext>`. Nginx aliases `/uploads/` strictly to `public/`. To make a category private later, change its `access` property in `src/config/media-categories.js` to `'private'` so new files are written under `${UPLOAD_DIR}/private/` (never exposed by Nginx) and served via an authenticated download endpoint or Nginx `X-Accel-Redirect`.

## API Endpoints

### `POST /api/media/upload` (Authenticated)
`multipart/form-data`:
- `file`: image (`jpg`, `jpeg`, `png`, `webp`, max 5 MB, max 4096×4096, max 16 MP) or PDF (`pdf`, max 10 MB for `invoice_pdf`)
- `category`: one of the 8 keys above
- `store_id`: required for `platform_admin` (`store_logo`, `invoice_pdf`) and internal service calls; rejected with `403 STORE_MISMATCH` if a store-scoped caller supplies a different store's ID

Uploader permissions (verified against existing service routes):
- `product`, `product_gallery`, `category`, `brand`, `banner`: `user` (`store_owner`, `store_manager`), own store only
- `store_logo`: `platform_admin` (explicit `store_id`) OR `user` (`store_owner`, `store_manager`), own store only
- `delivery_photo`: `rider` only, own store only (matches `POST /api/deliveries/me/:id/complete`)
- `invoice_pdf`: `platform_admin` only (explicit `store_id`, matches `POST/PATCH /api/platform/invoices`)

### `DELETE /api/media` (Authenticated)
JSON body or query param: `{ "key": "public/..." }` or `{ "url": "https://.../uploads/..." }`.
- Enforces category role permission and strict store ownership (`403 STORE_MISMATCH` for cross-store attempts).
- Fails closed (`503 REFERENCE_CHECK_UNAVAILABLE`) if the owning database cannot be reached.
- Blocks deletion (`409 FILE_IN_USE`) if any database record still references the file.

### `GET /uploads/*` (Public — No Auth)
- **Production:** Served directly by Nginx from `/var/lib/cravemart/uploads/public/` (see `nginx/cravemart.conf`).
- **Local Dev:** Set `SERVE_UPLOADS_LOCALLY=true` to let Express serve `public/` directly (GET/HEAD only).

## VPS Setup
```bash
sudo mkdir -p /var/lib/cravemart/uploads/public /var/lib/cravemart/uploads/private
sudo chown -R 1000:1000 /var/lib/cravemart/uploads
sudo chmod -R 755 /var/lib/cravemart/uploads
```
UID/GID `1000:1000` matches the `node` user inside `node:20-alpine`.
