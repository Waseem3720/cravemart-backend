const config = require('./config/config');
const db = require('./config/db');
const { createApp } = require('./app');

async function start() {
  const { app, storage } = createApp();
  await storage.init();

  const server = app.listen(config.port, () => {
    console.log(
      `[media-service] listening on port ${config.port} (driver=${config.upload.storageDriver}, dir=${config.upload.dir}, serveLocally=${config.upload.serveLocally})`
    );
  });

  const shutdown = async (signal) => {
    console.log(`[media-service] ${signal} received, shutting down...`);
    server.close(async () => {
      await db.closeAll();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  console.error('[media-service] failed to start:', err);
  process.exit(1);
});
