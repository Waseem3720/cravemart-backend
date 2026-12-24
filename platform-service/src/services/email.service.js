const crypto = require('crypto');
const nodemailer = require('nodemailer');
const config = require('../config/config');
const HttpError = require('../utils/http-error');
const settingModel = require('../models/setting.model');
const auditService = require('./audit.service');
const {
  PASSWORD_MASK,
  encryptSecret,
  decryptSecret,
  maskUsername,
} = require('../utils/crypto');
const { buildPasswordResetOtpEmail } = require('../utils/email-template');

const EMAIL_SETTINGS_KEY = 'integrations.email';
const PROVIDERS = ['smtp', 'ethereal'];

let cachedTransporter = null;
let cachedSignature = null;

function invalidateTransporter() {
  if (cachedTransporter && typeof cachedTransporter.close === 'function') {
    try { cachedTransporter.close(); } catch { /* ignore */ }
  }
  cachedTransporter = null;
  cachedSignature = null;
}

function defaultStored() {
  return {
    provider: 'smtp',
    host: '',
    port: 587,
    secure: false,
    username_encrypted: null,
    password_encrypted: null,
    from_name: 'CraveMart',
    from_email: '',
    reply_to: null,
    enabled: false,
  };
}

function toPublicView(row) {
  if (!row || !row.value) {
    return {
      configured: false,
      provider: 'smtp',
      host: '',
      port: 587,
      secure: false,
      has_username: false,
      username_masked: null,
      has_password: false,
      password_masked: null,
      from_name: 'CraveMart',
      from_email: '',
      reply_to: null,
      enabled: false,
      updated_by: null,
      updated_at: null,
    };
  }
  const v = row.value;
  let usernameMasked = null;
  if (v.username_encrypted) {
    try {
      usernameMasked = maskUsername(decryptSecret(v.username_encrypted));
    } catch {
      usernameMasked = '••••••';
    }
  }
  return {
    configured: Boolean(v.host && v.from_email),
    provider: PROVIDERS.includes(v.provider) ? v.provider : 'smtp',
    host: v.host || '',
    port: Number(v.port) || 587,
    secure: Boolean(v.secure),
    has_username: Boolean(v.username_encrypted),
    username_masked: usernameMasked,
    has_password: Boolean(v.password_encrypted),
    password_masked: v.password_encrypted ? PASSWORD_MASK : null,
    from_name: v.from_name || 'CraveMart',
    from_email: v.from_email || '',
    reply_to: v.reply_to || null,
    enabled: Boolean(v.enabled),
    updated_by: row.updated_by || null,
    updated_at: row.updated_at || null,
  };
}

async function loadDecryptedConfig({ requireEnabled = false } = {}) {
  const row = await settingModel.get(EMAIL_SETTINGS_KEY);
  if (!row || !row.value) {
    throw new HttpError(
      400,
      'EMAIL_NOT_CONFIGURED',
      'Email integration is not configured yet.'
    );
  }
  const v = row.value;
  if (requireEnabled && !v.enabled) {
    throw new HttpError(
      503,
      'EMAIL_DISABLED',
      'Email delivery is currently disabled.'
    );
  }
  const host = String(v.host || '').trim();
  const port = Number(v.port) || 587;
  const fromEmail = String(v.from_email || '').trim();
  if (!host || !fromEmail) {
    throw new HttpError(
      400,
      'EMAIL_INCOMPLETE',
      'SMTP host and sender email are required.'
    );
  }
  const username = v.username_encrypted ? decryptSecret(v.username_encrypted) : null;
  const password = v.password_encrypted ? decryptSecret(v.password_encrypted) : null;

  return {
    provider: PROVIDERS.includes(v.provider) ? v.provider : 'smtp',
    host,
    port,
    secure: Boolean(v.secure),
    username,
    password,
    from_name: String(v.from_name || 'CraveMart').trim(),
    from_email: fromEmail,
    reply_to: v.reply_to ? String(v.reply_to).trim() : null,
    enabled: Boolean(v.enabled),
    updated_at: row.updated_at ? String(row.updated_at) : '',
  };
}

function configSignature(cfg) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        cfg.provider,
        cfg.host,
        cfg.port,
        cfg.secure,
        cfg.username || '',
        cfg.password || '',
        cfg.updated_at || '',
      ])
    )
    .digest('hex');
}

function getTransporter(cfg) {
  const sig = configSignature(cfg);
  if (cachedTransporter && cachedSignature === sig) {
    return cachedTransporter;
  }
  invalidateTransporter();
  const opts = {
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  };
  if (cfg.username || cfg.password) {
    opts.auth = {
      user: cfg.username || '',
      pass: cfg.password || '',
    };
  }
  cachedTransporter = nodemailer.createTransport(opts);
  cachedSignature = sig;
  return cachedTransporter;
}

function formatFrom(cfg) {
  const name = String(cfg.from_name || 'CraveMart').replace(/["\r\n]/g, '').trim();
  return name ? `"${name}" <${cfg.from_email}>` : cfg.from_email;
}

function safeSmtpError(err, fallback = 'SMTP operation failed.') {
  const code = err && err.code ? String(err.code) : '';
  const responseCode = err && err.responseCode ? Number(err.responseCode) : null;
  if (code === 'EAUTH' || responseCode === 535) {
    return 'SMTP authentication failed. Check the saved username and password.';
  }
  if (code === 'ECONNECTION' || code === 'ECONNREFUSED') {
    return 'Could not connect to the SMTP server. Check host and port.';
  }
  if (code === 'ETIMEDOUT') {
    return 'Connection to the SMTP server timed out.';
  }
  if (code === 'ESOCKET' || code === 'ECONNRESET') {
    return 'Secure connection to the SMTP server failed. Verify port and SSL/TLS setting.';
  }
  return fallback;
}

async function getConfig() {
  const row = await settingModel.get(EMAIL_SETTINGS_KEY);
  return toPublicView(row);
}

async function saveConfig(auth, payload = {}, req) {
  const existingRow = await settingModel.get(EMAIL_SETTINGS_KEY);
  const prev = existingRow && existingRow.value ? existingRow.value : defaultStored();

  const provider = payload.provider || prev.provider || 'smtp';
  if (!PROVIDERS.includes(provider)) {
    throw HttpError.badRequest(`provider must be one of: ${PROVIDERS.join(', ')}.`);
  }

  const host = payload.host !== undefined ? String(payload.host).trim() : String(prev.host || '').trim();
  const port = payload.port !== undefined ? Number(payload.port) : Number(prev.port || 587);
  const secure = payload.secure !== undefined
    ? payload.secure === true || payload.secure === 'true'
    : Boolean(prev.secure);
  const fromName = payload.from_name !== undefined
    ? String(payload.from_name).trim() || 'CraveMart'
    : prev.from_name || 'CraveMart';
  const fromEmail = payload.from_email !== undefined
    ? String(payload.from_email).trim()
    : String(prev.from_email || '').trim();
  const replyTo = payload.reply_to !== undefined
    ? (payload.reply_to ? String(payload.reply_to).trim() : null)
    : (prev.reply_to || null);
  const enabled = payload.enabled !== undefined
    ? payload.enabled === true || payload.enabled === 'true'
    : Boolean(prev.enabled);

  if (!host) throw HttpError.badRequest('host is required.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw HttpError.badRequest('port must be an integer between 1 and 65535.');
  }
  if (!fromEmail) throw HttpError.badRequest('from_email is required.');

  let usernameEncrypted = prev.username_encrypted || null;
  let usernameChanged = false;
  if (payload.clear_username === true) {
    usernameEncrypted = null;
    usernameChanged = true;
  } else if (typeof payload.username === 'string' && payload.username.trim() !== '') {
    usernameEncrypted = encryptSecret(payload.username.trim());
    usernameChanged = true;
  }

  let passwordEncrypted = prev.password_encrypted || null;
  let passwordChanged = false;
  if (payload.clear_password === true) {
    passwordEncrypted = null;
    passwordChanged = true;
  } else if (typeof payload.password === 'string' && payload.password !== '') {
    passwordEncrypted = encryptSecret(payload.password);
    passwordChanged = true;
  }

  const nextValue = {
    provider,
    host,
    port,
    secure,
    username_encrypted: usernameEncrypted,
    password_encrypted: passwordEncrypted,
    from_name: fromName,
    from_email: fromEmail,
    reply_to: replyTo,
    enabled,
  };

  const saved = await settingModel.upsert(EMAIL_SETTINGS_KEY, nextValue, auth ? auth.id || null : null);
  invalidateTransporter();

  // Audit log strictly excludes credentials.
  await auditService.createAudit(
    auth,
    {
      action: 'email.config.updated',
      entity_type: 'platform_setting',
      entity_id: EMAIL_SETTINGS_KEY,
      metadata: {
        provider,
        host,
        port,
        secure,
        from_name: fromName,
        from_email: fromEmail,
        has_reply_to: Boolean(replyTo),
        enabled,
        username_updated: usernameChanged,
        password_updated: passwordChanged,
      },
    },
    req
  ).catch(() => {});

  return toPublicView(saved);
}

async function setEnabled(auth, payload = {}, req) {
  const existingRow = await settingModel.get(EMAIL_SETTINGS_KEY);
  if (!existingRow || !existingRow.value) {
    throw new HttpError(400, 'EMAIL_NOT_CONFIGURED', 'Configure SMTP settings before enabling email.');
  }
  const enabled = payload.enabled === true || payload.enabled === 'true';
  if (enabled && (!existingRow.value.host || !existingRow.value.from_email)) {
    throw new HttpError(400, 'EMAIL_INCOMPLETE', 'SMTP host and sender email are required before enabling.');
  }
  const nextValue = { ...existingRow.value, enabled };
  const saved = await settingModel.upsert(EMAIL_SETTINGS_KEY, nextValue, auth ? auth.id || null : null);
  invalidateTransporter();

  await auditService.createAudit(
    auth,
    {
      action: enabled ? 'email.config.enabled' : 'email.config.disabled',
      entity_type: 'platform_setting',
      entity_id: EMAIL_SETTINGS_KEY,
      metadata: { enabled },
    },
    req
  ).catch(() => {});

  return toPublicView(saved);
}

async function verifyConnection() {
  const cfg = await loadDecryptedConfig({ requireEnabled: false });
  const transporter = getTransporter(cfg);
  try {
    await transporter.verify();
    return { verified: true, provider: cfg.provider, host: cfg.host, port: cfg.port };
  } catch (err) {
    invalidateTransporter();
    throw new HttpError(502, 'SMTP_VERIFY_FAILED', safeSmtpError(err, 'SMTP connection verification failed.'));
  }
}

async function sendTestEmail(auth, payload = {}, req) {
  const to = String(payload.to || '').trim();
  if (!to) throw HttpError.badRequest('Recipient email (to) is required.');

  const cfg = await loadDecryptedConfig({ requireEnabled: false });
  const transporter = getTransporter(cfg);
  const sampleCode = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const { subject, text, html } = buildPasswordResetOtpEmail({
    recipientName: auth && auth.fullName ? auth.fullName : 'Admin',
    code: sampleCode,
    expiresInMinutes: 5,
    isTest: true,
  });

  const mail = {
    from: formatFrom(cfg),
    to,
    subject,
    text,
    html,
  };
  if (cfg.reply_to) mail.replyTo = cfg.reply_to;

  let info;
  try {
    info = await transporter.sendMail(mail);
  } catch (err) {
    invalidateTransporter();
    throw new HttpError(502, 'SMTP_SEND_FAILED', safeSmtpError(err, 'Failed to send test email.'));
  }

  await auditService.createAudit(
    auth,
    {
      action: 'email.test.sent',
      entity_type: 'platform_setting',
      entity_id: EMAIL_SETTINGS_KEY,
      metadata: { provider: cfg.provider, to },
    },
    req
  ).catch(() => {});

  const result = {
    sent: true,
    provider: cfg.provider,
    message_id: info && info.messageId ? info.messageId : null,
  };
  // Ethereal preview URL is strictly development-only.
  if (config.env !== 'production' && cfg.provider === 'ethereal') {
    const preview = nodemailer.getTestMessageUrl(info);
    if (preview) result.preview_url = preview;
  }
  return result;
}

// Internal-only: called by identity-service with x-internal-key.
async function sendPasswordResetOtp(payload = {}) {
  const to = String(payload.to || '').trim();
  const code = String(payload.code || '').trim();
  const recipientName = payload.recipient_name ? String(payload.recipient_name).trim() : '';
  const expiresInMinutes = Number(payload.expires_in_minutes) || 5;

  if (!to || !/^\d{6}$/.test(code)) {
    throw HttpError.badRequest('Valid recipient email and 6-digit code are required.');
  }

  const cfg = await loadDecryptedConfig({ requireEnabled: true });
  const transporter = getTransporter(cfg);
  const { subject, text, html } = buildPasswordResetOtpEmail({
    recipientName,
    code,
    expiresInMinutes,
    isTest: false,
  });

  const mail = {
    from: formatFrom(cfg),
    to,
    subject,
    text,
    html,
  };
  if (cfg.reply_to) mail.replyTo = cfg.reply_to;

  let info;
  try {
    info = await transporter.sendMail(mail);
  } catch (err) {
    invalidateTransporter();
    throw new HttpError(502, 'SMTP_SEND_FAILED', safeSmtpError(err, 'Failed to deliver OTP email.'));
  }

  const result = {
    sent: true,
    provider: cfg.provider,
    message_id: info && info.messageId ? info.messageId : null,
  };
  if (config.env !== 'production' && cfg.provider === 'ethereal') {
    const preview = nodemailer.getTestMessageUrl(info);
    if (preview) result.preview_url = preview;
  }
  return result;
}

module.exports = {
  EMAIL_SETTINGS_KEY,
  PROVIDERS,
  getConfig,
  saveConfig,
  setEnabled,
  verifyConnection,
  sendTestEmail,
  sendPasswordResetOtp,
  invalidateTransporter,
  toPublicView,
};
