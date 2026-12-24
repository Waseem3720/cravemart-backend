const config = require('../config/config');
const { LocalStorageAdapter } = require('./local.adapter');

function createStorageAdapter() {
  if (config.upload.storageDriver === 'local') {
    return new LocalStorageAdapter({
      rootDir: config.upload.dir,
      publicBaseUrl: config.upload.publicBaseUrl,
    });
  }
  throw new Error(`Unsupported STORAGE_DRIVER: ${config.upload.storageDriver}`);
}

module.exports = { createStorageAdapter };
