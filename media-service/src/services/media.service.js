const { getCategory, getCategoryByFolder } = require('../config/media-categories');
const { validateUpload } = require('../utils/file-validation');
const { parseStorageKey } = require('../storage/local.adapter');
const {
  resolveAuthorizedStoreId,
  authorizeDeleteForKey,
} = require('./authorization.service');
const defaultRefCheck = require('./reference-check.service');
const HttpError = require('../utils/http-error');

function createMediaService({ storage, refCheck = defaultRefCheck } = {}) {
  if (!storage) throw new Error('createMediaService requires a storage adapter.');

  async function uploadMedia({ auth, file, categoryName, storeId: requestedStoreId }) {
    const categoryDef = getCategory(categoryName);
    if (!categoryDef) {
      throw HttpError.badRequest(
        'Invalid or missing media category.',
        'INVALID_CATEGORY'
      );
    }

    // 1. Enforce exact role + strict store-level tenant isolation BEFORE decoding file.
    const { storeId, requiresStoreExistenceCheck } = resolveAuthorizedStoreId(
      auth,
      categoryDef,
      requestedStoreId
    );

    if (requiresStoreExistenceCheck) {
      const exists = await refCheck.storeExists(storeId);
      if (!exists) {
        throw HttpError.notFound('Target store not found.', 'STORE_NOT_FOUND');
      }
    }

    // 2. Validate actual content (magic bytes + Sharp full decode/re-encode for images,
    //    or header + EOF check for PDFs) and enforce size/dimension limits.
    const validated = await validateUpload(file, categoryDef);

    // 3. Build canonical UUID-based key and persist atomically.
    const key = storage.buildKey({
      access: categoryDef.access,
      folder: categoryDef.folder,
      storeId,
      ext: validated.ext,
    });

    const saved = await storage.save(key, validated.buffer, {
      mimeType: validated.mimeType,
      category: categoryDef.name,
      storeId,
    });

    return {
      key: saved.key,
      url: saved.url,
      access: categoryDef.access,
      category: categoryDef.name,
      store_id: storeId,
      mime_type: validated.mimeType,
      format: validated.format,
      size_bytes: validated.sizeBytes,
      width: validated.width,
      height: validated.height,
    };
  }

  async function deleteMedia({ auth, key: rawKey, url: rawUrl }) {
    let key = null;
    if (typeof rawKey === 'string' && rawKey.trim()) {
      key = rawKey.trim();
    } else if (typeof rawUrl === 'string' && rawUrl.trim()) {
      key = storage.parseKeyFromUrl(rawUrl);
    } else {
      throw HttpError.badRequest('Either key or url is required.', 'MEDIA_KEY_REQUIRED');
    }

    const parsed = parseStorageKey(key);
    if (!parsed) {
      throw HttpError.badRequest('Invalid media key or URL.', 'INVALID_STORAGE_KEY');
    }

    const categoryDef = getCategoryByFolder(parsed.folder);
    if (!categoryDef) {
      throw HttpError.badRequest('Unsupported media folder.', 'INVALID_CATEGORY');
    }

    // 1. Enforce exact role + strict store ownership BEFORE touching DB or disk.
    authorizeDeleteForKey(auth, categoryDef, parsed);

    // 2. Protect files still referenced by database records (fail-closed on DB errors).
    const publicUrl = parsed.access === 'public' ? storage.buildPublicUrl(parsed.key) : null;
    const reference = await refCheck.findFileReference(categoryDef, parsed, publicUrl);
    if (reference) {
      throw HttpError.conflict(
        `Cannot delete media because it is still referenced by ${reference.table}.${reference.column}.`,
        'FILE_IN_USE'
      );
    }

    // 3. Remove from storage.
    const removed = await storage.remove(parsed.key);
    if (!removed) {
      throw HttpError.notFound('Media file not found.', 'FILE_NOT_FOUND');
    }

    return { deleted: true, key: parsed.key };
  }

  return { uploadMedia, deleteMedia };
}

module.exports = { createMediaService };
