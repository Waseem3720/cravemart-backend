function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} was not found.`,
    },
  });
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  const status = err.status || err.statusCode || 500;
  const code = err.code || (status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');
  const message =
    status >= 500 && process.env.NODE_ENV === 'production'
      ? 'Internal server error.'
      : err.message || 'Request failed.';

  if (status >= 500) {
    console.error(`[api-gateway] ${req.method} ${req.originalUrl}:`, err);
  }

  return res.status(status).json({
    success: false,
    error: { code, message },
  });
}

module.exports = { notFoundHandler, errorHandler };
