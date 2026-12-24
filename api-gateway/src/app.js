const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const config = require('./config/config');
const { apiLimiter, authLimiter } = require('./middleware/rate-limit.middleware');
const { authenticate } = require('./middleware/jwt.middleware');
const { registerProxyRoutes, ROUTE_TABLE } = require('./routes/proxy.routes');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    // Allow separately deployed Dashboard & Site 1 origins to render /uploads/* images.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(
  cors({
    origin: config.corsOrigin.includes('*') ? true : config.corsOrigin,
    credentials: true,
  })
);
if (config.env !== 'test') {
  app.use(morgan('combined'));
}

app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] || crypto.randomUUID();
  res.setHeader('x-request-id', req.requestId);
  next();
});

app.get('/', (req, res) => {
  res.json({
    success: true,
    data: {
      service: config.serviceName,
      status: 'ok',
      health: '/health',
      ready: '/ready',
    },
  });
});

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

app.get('/ready', (req, res) => {
  res.json({
    success: true,
    data: {
      service: config.serviceName,
      targets: ROUTE_TABLE.reduce((acc, route) => {
        acc[route.name] = config.services[route.name];
        return acc;
      }, {}),
    },
  });
});

// Auth check runs before the proxies. Public paths pass without a token.
app.use('/api/auth', authLimiter);
app.use('/api', apiLimiter, authenticate);

registerProxyRoutes(app);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
