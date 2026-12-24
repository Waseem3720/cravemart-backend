const { Pool } = require('pg');
const config = require('./config');

const pools = new Map();

function getPool(serviceName) {
  if (!config.referenceDbs[serviceName]) {
    throw new Error(`Unknown reference database: ${serviceName}`);
  }
  if (!pools.has(serviceName)) {
    const pool = new Pool(config.referenceDbs[serviceName]);
    pool.on('error', (err) => {
      console.error(`[media-service] ${serviceName} reference DB pool error:`, err.message);
    });
    pools.set(serviceName, pool);
  }
  return pools.get(serviceName);
}

async function query(serviceName, sql, params) {
  return getPool(serviceName).query(sql, params);
}

async function closeAll() {
  const closing = [];
  for (const pool of pools.values()) {
    closing.push(pool.end().catch(() => {}));
  }
  pools.clear();
  await Promise.all(closing);
}

module.exports = { getPool, query, closeAll };
