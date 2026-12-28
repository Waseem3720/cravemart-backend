const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const config = require('./config/config');
const eposRoutes = require('./routes/epos.routes');
const syncRoutes = require('./routes/sync.routes');

const app = express();
app.use(helmet());
app.use(cors({ origin: config.corsOrigin.includes('*') ? true : config.corsOrigin, credentials: true }));
app.use(express.json({ limit: '2mb' }));
app.use(morgan(config.env === 'production' ? 'combined' : 'dev'));

app.get('/health', (_req, res) => {
  res.json({ success: true, data: { service: config.serviceName, status: 'ok' } });
});

app.use('/api/epos', eposRoutes);
app.use('/api/sync', syncRoutes);

app.use((req, res) => {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.originalUrl} was not found.` } });
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  res.status(status).json({
    success: false,
    error: { code: err.code || 'INTERNAL_ERROR', message: err.message || 'Internal server error.' },
  });
});

app.listen(config.port, () => {
  console.log(`${config.serviceName} listening on port ${config.port}`);
});
