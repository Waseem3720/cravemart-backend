const app = require('./app');
const config = require('./config/config');

const server = app.listen(config.port, () => {
  console.log(`[api-gateway] listening on port ${config.port} (${config.env})`);
});

function shutdown(signal) {
  console.log(`[api-gateway] ${signal} received. Closing server.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[api-gateway] unhandled rejection:', reason);
});
