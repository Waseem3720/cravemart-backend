const config = require('../config/config');

const PG_ERRORS = {
  23505: { status: 409, code: 'DUPLICATE', message: 'A record with the same value already exists.' },
  23503: { status: 400, code: 'INVALID_REFERENCE', message: 'A linked record was not found.' },
  23514: { status: 400, code: 'CHECK_FAILED', message: 'A field value is not allowed.' },
  '22P02': { status: 400, code: 'INVALID_INPUT', message: 'A value has the wrong format.' },
  '23502': { status: 400, code: 'MISSING_FIELD', message: 'A required field is missing.' },
};

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.originalUrl} was not found.` },
  });
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  let { status, code, message, details } = err;

  if (err.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Request body is not valid JSON.';
  } else if (PG_ERRORS[err.code]) {
    ({ status, code, message } = PG_ERRORS[err.code]);
  } else if (err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND' || err.code === 'ETIMEDOUT') {
    status = 502;
    code = 'SERVICE_UNAVAILABLE';
    message = 'A required service is not reachable.';
  }

  status = status || 500;
  code = code || (status === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');
  if (status >= 500 && !message) message = 'Internal server error.';
  if (status >= 500 && config.env === 'production') message = 'Internal server error.';

  if (status >= 500) {
    console.error(`[${config.serviceName}] ${req.method} ${req.originalUrl}:`, err);
  }

  const body = { success: false, error: { code, message: message || 'Request failed.' } };
  if (details) body.error.details = details;
  return res.status(status).json(body);
}

module.exports = { notFoundHandler, errorHandler };
