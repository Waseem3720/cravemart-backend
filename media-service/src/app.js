const crypto = require('crypto');
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const config = require('./config/config');
const { createStorageAdapter } = require('./storage');
const { createMediaService } = require('./services/media.service');
const { createMediaController } = require('./controllers/media.controller');
const { createMediaRouter } = require('./routes/media.routes');
const { notFoundHandler, errorHandler } = require('./middleware/error.middleware');
const { MEDIA_CATEGORIES } = require('./config/media-categories');

function createApp({ storage, refCheck } = {}) {
  const resolvedStorage = storage || createStorageAdapter();
  const mediaService = createMediaService({ storage: resolvedStorage, refCheck });
  const mediaController = createMediaController(mediaService);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Allow storefront/admin origins to display publicly served images.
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

  app.use(express.json({ limit: '100kb' }));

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
        storageDriver: config.upload.storageDriver,
        serveLocally: config.upload.serveLocally,
        categories: Object.keys(MEDIA_CATEGORIES),
      },
    });
  });

  // Optional local-dev fallback when Nginx is not fronting /uploads/.
  // Serves ONLY the `public/` directory (never `private/`).
  if (config.upload.serveLocally) {
    const publicDir = path.join(path.resolve(config.upload.dir), 'public');
    app.use('/uploads', (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return res.status(405).json({
          success: false,
          error: { code: 'METHOD_NOT_ALLOWED', message: 'Only GET and HEAD are allowed on /uploads.' },
        });
      }
      return next();
    });
    app.use(
      '/uploads',
      express.static(publicDir, {
        dotfiles: 'deny',
        fallthrough: false,
        index: false,
        redirect: false,
        maxAge: '7d',
        setHeaders(res) {
          res.setHeader('X-Content-Type-Options', 'nosniff');
        },
      })
    );
  }

  app.use('/api/media', createMediaRouter(mediaController));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, storage: resolvedStorage };
}

module.exports = { createApp };
