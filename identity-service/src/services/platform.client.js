// Service-to-service client for platform-service internal email delivery.
// SMTP credentials stay encrypted inside platform-service and never leave it.
const config = require('../config/config');

async function sendPasswordResetOtp({ to, recipientName, code, expiresInMinutes = 5 }) {
  const url = `${config.services.platform}/api/platform/internal/email/send-otp`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'x-internal-key': config.internalApiKey,
    },
    body: JSON.stringify({
      to,
      recipient_name: recipientName || undefined,
      code: String(code),
      expires_in_minutes: expiresInMinutes,
    }),
    signal: AbortSignal.timeout(15000),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.success === false) {
    const errObj = payload && payload.error ? payload.error : {};
    const err = new Error(errObj.message || 'Email delivery failed.');
    err.status = response.status;
    err.code = errObj.code || 'EMAIL_DELIVERY_FAILED';
    throw err;
  }
  return payload.data;
}

module.exports = { sendPasswordResetOtp };
