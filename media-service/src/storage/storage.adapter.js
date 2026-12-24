/**
 * Storage adapter contract.
 *
 * All storage drivers (local VPS disk today; S3/GCS/private-signed drivers in
 * the future) must implement these methods so media.service.js never depends
 * on filesystem or provider specifics.
 */
class StorageAdapter {
  async init() {
    throw new Error('StorageAdapter.init() not implemented');
  }

  async save(/* key, buffer, meta */) {
    throw new Error('StorageAdapter.save() not implemented');
  }

  async remove(/* key */) {
    throw new Error('StorageAdapter.remove() not implemented');
  }

  async exists(/* key */) {
    throw new Error('StorageAdapter.exists() not implemented');
  }

  getReadStream(/* key */) {
    throw new Error('StorageAdapter.getReadStream() not implemented');
  }

  buildPublicUrl(/* key */) {
    throw new Error('StorageAdapter.buildPublicUrl() not implemented');
  }

  parseKeyFromUrl(/* url */) {
    throw new Error('StorageAdapter.parseKeyFromUrl() not implemented');
  }
}

module.exports = StorageAdapter;
