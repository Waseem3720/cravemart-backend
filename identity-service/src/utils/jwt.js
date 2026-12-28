const jwt = require('jsonwebtoken');
const config = require('../config/config');

function signAccessToken(claims, options = {}) {
  return jwt.sign(claims, config.jwt.secret, { expiresIn: options.expiresIn || config.jwt.accessExpiresIn });
}

function verifyAccessToken(token) {
  return jwt.verify(token, config.jwt.secret);
}

// Converts '15m', '2h', '7d', '900' to seconds. Default 900.
function expiresInSeconds(value = config.jwt.accessExpiresIn) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  const match = /^(\d+)\s*([smhd]?)$/i.exec(String(value || '').trim());
  if (!match) return 900;
  const amount = Number(match[1]);
  const unit = (match[2] || 's').toLowerCase();
  const factor = { s: 1, m: 60, h: 3600, d: 86400 }[unit];
  return amount * factor;
}

module.exports = { signAccessToken, verifyAccessToken, expiresInSeconds };
