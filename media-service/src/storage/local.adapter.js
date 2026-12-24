const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const StorageAdapter = require('./storage.adapter');
const { ALL_FOLDERS } = require('../config/media-categories');
const HttpError = require('../utils/http-error');

// Canonical storage key:
//   <access>/<folder>/<storeId>/<uuid>.<ext>
// Example:
//   public/products/11111111-1111-4111-8111-111111111111/5f8c...e2.jpg
const STORAGE_KEY_RE =
  /^(public|private)\/([a-z_]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf))$/;

function parseStorageKey(rawKey) {
  if (typeof rawKey !== 'string') return null;
  if (rawKey.includes('\0') || rawKey.includes('\\') || rawKey.includes('..') || rawKey.includes('%')) {
    return null;
  }
  const normalized = rawKey.trim().replace(/^\/+/, '');
  const match = normalized.match(STORAGE_KEY_RE);
  if (!match) return null;

  const [, access, folder, storeId, filename, ext] = match;
  if (!ALL_FOLDERS.includes(folder)) return null;

  return {
    key: `${access}/${folder}/${storeId}/${filename}`,
    access,
    folder,
    storeId,
    filename,
    ext,
    relativePublicPath: `${folder}/${storeId}/${filename}`,
  };
}

class LocalStorageAdapter extends StorageAdapter {
  constructor({ rootDir, publicBaseUrl }) {
    super();
    this.rootDir = path.resolve(rootDir);
    this.publicDir = path.join(this.rootDir, 'public');
    this.privateDir = path.join(this.rootDir, 'private');
    this.publicBaseUrl = String(publicBaseUrl).replace(/\/+$/, '');
  }

  async init() {
    for (const folder of ALL_FOLDERS) {
      await fsp.mkdir(path.join(this.publicDir, folder), { recursive: true });
    }
    // Prepare sibling private directory so future private categories stay
    // outside Nginx's /uploads -> public/ alias.
    await fsp.mkdir(this.privateDir, { recursive: true });
  }

  resolveSafePath(rawKey) {
    const parsed = parseStorageKey(rawKey);
    if (!parsed) {
      throw HttpError.badRequest('Invalid storage key.', 'INVALID_STORAGE_KEY');
    }

    const baseDir = parsed.access === 'private' ? this.privateDir : this.publicDir;
    const target = path.resolve(baseDir, parsed.folder, parsed.storeId, parsed.filename);
    const relative = path.relative(baseDir, target);

    if (
      !relative ||
      relative.startsWith('..') ||
      path.isAbsolute(relative)
    ) {
      throw HttpError.badRequest('Invalid storage path.', 'INVALID_STORAGE_PATH');
    }

    return { parsed, target };
  }

  buildKey({ access, folder, storeId, ext }) {
    const filename = `${crypto.randomUUID()}.${ext}`;
    const key = `${access}/${folder}/${storeId}/${filename}`;
    if (!parseStorageKey(key)) {
      throw HttpError.badRequest('Generated storage key failed validation.', 'INVALID_STORAGE_KEY');
    }
    return key;
  }

  async save(key, buffer) {
    const { parsed, target } = this.resolveSafePath(key);
    const dir = path.dirname(target);
    await fsp.mkdir(dir, { recursive: true });

    // Atomic write: temp file in same directory, then rename into final path.
    const tmpPath = path.join(dir, `.tmp-${crypto.randomUUID()}`);
    try {
      await fsp.writeFile(tmpPath, buffer, { mode: 0o644 });
      await fsp.rename(tmpPath, target);
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => {});
      throw err;
    }

    return {
      key: parsed.key,
      relativePublicPath: parsed.relativePublicPath,
      url: parsed.access === 'public' ? this.buildPublicUrl(parsed.key) : null,
    };
  }

  async exists(key) {
    const { target } = this.resolveSafePath(key);
    try {
      const stat = await fsp.stat(target);
      return stat.isFile();
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
  }

  async remove(key) {
    const { target } = this.resolveSafePath(key);
    try {
      await fsp.unlink(target);
      return true;
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
  }

  getReadStream(key) {
    const { target } = this.resolveSafePath(key);
    return fs.createReadStream(target);
  }

  buildPublicUrl(key) {
    const parsed = parseStorageKey(key);
    if (!parsed || parsed.access !== 'public') return null;
    return `${this.publicBaseUrl}/${parsed.relativePublicPath}`;
  }

  parseKeyFromUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
    const trimmed = rawUrl.trim();
    if (trimmed.includes('\0') || trimmed.includes('\\') || trimmed.includes('%')) {
      return null;
    }

    let pathname = trimmed;
    if (/^https?:\/\//i.test(trimmed)) {
      let parsedUrl;
      try {
        parsedUrl = new URL(trimmed);
      } catch (_) {
        return null;
      }
      // Require exact configured base URL prefix for full URLs.
      const base = new URL(this.publicBaseUrl);
      if (parsedUrl.origin !== base.origin) return null;
      const basePath = base.pathname.replace(/\/+$/, '');
      if (!parsedUrl.pathname.startsWith(`${basePath}/`)) return null;
      pathname = parsedUrl.pathname.slice(basePath.length + 1);
    } else {
      const basePath = (() => {
        try {
          return new URL(this.publicBaseUrl).pathname.replace(/\/+$/, '');
        } catch (_) {
          return '/uploads';
        }
      })();
      if (pathname.startsWith(`${basePath}/`)) {
        pathname = pathname.slice(basePath.length + 1);
      } else {
        pathname = pathname.replace(/^\/+/, '');
      }
    }

    const candidate = `public/${pathname}`;
    const parsed = parseStorageKey(candidate);
    return parsed ? parsed.key : null;
  }
}

module.exports = { LocalStorageAdapter, parseStorageKey, STORAGE_KEY_RE };
