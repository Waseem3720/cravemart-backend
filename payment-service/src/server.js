const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const config = require('./config/config');
const db = require('./config/db');
const apiRoutes = require('./routes');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(helmet());
app.use(
  cors({
    origin: config.corsOrigin.includes('*') ? true : config.corsOrigin,
    credentials: true,
  })
);
// Webhooks need the raw body for signature checks. Keep a copy before JSON parsing.
app.use(
  express.json({
    limit: '1mb',
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true }));
if (config.env !== 'test') {
  app.use(morgan('combined'));
}

app.get('/health', (req, res) => {
  res.json({
    success: true,
    data: {
      service: config.serviceName,
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
    },
  });
});

app.get('/ready', async (req, res) => {
  try {
    await db.testConnection();
    res.json({ success: true, data: { service: config.serviceName, database: 'ok' } });
  } catch (err) {
    res.status(503).json({
      success: false,
      error: { code: 'DATABASE_UNAVAILABLE', message: 'Database is not reachable.' },
    });
  }
});

app.use('/api', apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(config.port, () => {
  console.log(`[${config.serviceName}] listening on port ${config.port} (${config.env})`);
});

function shutdown(signal) {
  console.log(`[${config.serviceName}] ${signal} received. Closing server.`);
  server.close(() => {
    db.close().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error(`[${config.serviceName}] unhandled rejection:`, reason);
});

module.exports = app;
