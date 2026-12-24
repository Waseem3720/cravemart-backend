const defaultDb = require('../config/db');
const { escapeLike } = require('../utils/normalize');
const HttpError = require('../utils/http-error');

/**
 * Checks whether a store exists in cravemart_identity (read-only).
 * Fails closed (503) if the reference DB cannot be queried.
 */
async function storeExists(storeId, { db = defaultDb } = {}) {
  try {
    const { rowCount } = await db.query(
      'SELECT 1 FROM stores WHERE id = $1 LIMIT 1',
      [storeId]
    );
    return rowCount > 0;
  } catch (err) {
    console.error('[media-service] store lookup failed:', err.message);
    throw HttpError.serviceUnavailable(
      'Could not verify store existence. Upload rejected safely.',
      'REFERENCE_CHECK_UNAVAILABLE'
    );
  }
}

/**
 * Checks whether a stored media file is still referenced by any database
 * record for its category.
 *
 * Matches either:
 *   - the exact public URL (when provided), OR
 *   - any stored value ending with `/<folder>/<storeId>/<filename>`
 *     so changing PUBLIC_UPLOAD_BASE_URL never bypasses protection.
 *
 * Fails closed (503) if any owning database is unreachable so files are never
 * deleted blindly when reference safety cannot be guaranteed.
 */
async function findFileReference(categoryDef, parsedKey, publicUrl, { db = defaultDb } = {}) {
  const suffixPattern = `%/${escapeLike(parsedKey.relativePublicPath)}`;
  const refs = categoryDef.references || [];

  for (const ref of refs) {
    const sql =
      ref.table === 'stores'
        ? `SELECT id FROM ${ref.table}
           WHERE id = $1 AND (${ref.column} = $2 OR ${ref.column} LIKE $3 ESCAPE '\\')
           LIMIT 1`
        : `SELECT id FROM ${ref.table}
           WHERE store_id = $1 AND (${ref.column} = $2 OR ${ref.column} LIKE $3 ESCAPE '\\')
           LIMIT 1`;
    try {
      const { rows } = await db.query(sql, [
        parsedKey.storeId,
        publicUrl || '',
        suffixPattern,
      ]);
      if (rows.length > 0) {
        return { db: ref.db, table: ref.table, column: ref.column, recordId: rows[0].id };
      }
    } catch (err) {
      console.error(
        `[media-service] reference check failed (${ref.db}.${ref.table}.${ref.column}):`,
        err.message
      );
      throw HttpError.serviceUnavailable(
        'Could not verify whether file is still referenced. Deletion aborted safely.',
        'REFERENCE_CHECK_UNAVAILABLE'
      );
    }
  }

  return null;
}

module.exports = { storeExists, findFileReference };
