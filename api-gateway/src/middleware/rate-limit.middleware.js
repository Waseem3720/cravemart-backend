const rateLimit = require('express-rate-limit');
const config = require('../config/config');

const rateLimitMessage = {
  success: false,
  error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' },
};

const apiLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage,
});

// Login, register and token routes get a stricter limit.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: config.rateLimit.authMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: rateLimitMessage,
});

module.exports = { apiLimiter, authLimiter };
