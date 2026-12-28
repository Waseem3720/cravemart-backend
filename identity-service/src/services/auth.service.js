const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config/config');
const userModel = require('../models/user.model');
const customerModel = require('../models/customer.model');
const storeModel = require('../models/store.model');
const tokenModel = require('../models/token.model');
const storeService = require('./store.service');
const tokenService = require('./token.service');
const platformClient = require('./platform.client');
const securityAuditModel = require('../models/security-audit.model');
const { signAccessToken, verifyAccessToken, expiresInSeconds } = require('../utils/jwt');
const { normalizeEmail, normalizePhone, isUuid } = require('../utils/normalize');
const { parsePagination, paginated } = require('../utils/pagination');
const { storeSummary, actorView } = require('../utils/views');
const HttpError = require('../utils/http-error');

const DUMMY_HASH = bcrypt.hashSync('cravemart-dummy-password', 10);
const OTP_TTL_MINUTES = 5;

function requestMeta(req) {
  return { ip: req.ip || null, userAgent: req.headers['user-agent'] || null };
}

// ---------- Staff and platform admin auth ----------

// Store signup: creates the store and its owner, then signs the owner in.
async function registerStore(payload, meta) {
  const { store, owner } = await storeService.createStoreWithOwner(payload, {
    defaultStatus: 'active',
    requireOwner: true,
  });
  return tokenService.issueTokens('user', owner, store, meta);
}

async function loginUser({ email, password, scope }, meta) {
  const user = await userModel.findByEmailWithPassword(normalizeEmail(email));
  const matches = await bcrypt.compare(
    String(password || ''),
    user && user.password_hash ? user.password_hash : DUMMY_HASH
  );
  if (!user || !user.password_hash || !matches) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (user.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is not active.');
  }
  if (scope === 'branch' && !user.branch_id) {
    throw new HttpError(403, 'NOT_BRANCH_ACCOUNT', 'This login is not assigned to a branch. Use Store Admin login.');
  }
  if (scope === 'store' && user.role === 'platform_admin') {
    throw new HttpError(403, 'WRONG_PORTAL', 'Use the Platform Admin tab to sign in with this account.');
  }

  let store = null;
  if (user.store_id) {
    store = await storeModel.findById(user.store_id);
    tokenService.assertStoreUsable(store);
  }

  if (user.mfa_enabled && user.mfa_secret) {
    const mfaToken = signAccessToken(
      {
        sub: user.id,
        actor_type: 'user',
        purpose: 'mfa_challenge',
        tv: user.token_version ?? 0,
      },
      { expiresIn: '5m' }
    );
    return {
      mfa_required: true,
      mfa_token: mfaToken,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
      },
    };
  }

  await userModel.updateLastLogin(user.id);
  return tokenService.issueTokens('user', user, store, meta);
}

async function refresh(refreshToken, meta) {
  return tokenService.rotateRefreshToken(refreshToken, meta);
}

async function logout(refreshToken) {
  const revoked = await tokenService.revokeRefreshToken(refreshToken);
  return { logged_out: true, revoked };
}

async function getSession(auth) {
  if (auth.impersonating && auth.storeId) {
    const store = await storeModel.findById(auth.storeId);
    if (!store) throw HttpError.unauthorized('Impersonated store not found.');
    return {
      actor_type: 'user',
      impersonating: true,
      user: {
        id: auth.id,
        email: auth.email,
        full_name: auth.fullName,
        role: 'store_owner',
        store_id: store.id,
        impersonating: true,
        impersonator_id: auth.impersonatorId,
      },
      store: storeSummary(store),
    };
  }
  const { actor, store } = await tokenService.resolveActor(auth.actorType, auth.id);
  return { actor_type: auth.actorType, impersonating: false, user: actorView(actor), store: storeSummary(store) };
}

// Updates the signed-in user's own profile and optional password.
async function updateMe(auth, payload) {
  if (auth.actorType !== 'user') {
    throw HttpError.forbidden('Use the customer or rider profile route for this account.');
  }
  const user = await userModel.findByIdWithPassword(auth.id);
  if (!user) throw HttpError.unauthorized('Account not found.');

  const patch = {};
  if (payload.full_name !== undefined) {
    if (String(payload.full_name).trim().length < 2) throw HttpError.badRequest('full_name must be at least 2 characters.');
    patch.full_name = String(payload.full_name).trim();
  }
  if (payload.phone !== undefined) patch.phone = normalizePhone(payload.phone);

  if (payload.new_password) {
    if (!payload.current_password) {
      throw HttpError.badRequest('current_password is required to set a new password.');
    }
    const matches = await bcrypt.compare(String(payload.current_password), user.password_hash);
    if (!matches) throw new HttpError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is not correct.');
    await userModel.update(user.id, patch);
    const passwordHash = await bcrypt.hash(String(payload.new_password), 10);
    await userModel.updatePassword(user.id, passwordHash);
    await tokenService.revokeAllForActor('user', user.id);
  } else {
    await userModel.update(user.id, patch);
  }

  const fresh = await userModel.findById(user.id);
  const store = fresh.store_id ? await storeModel.findById(fresh.store_id) : null;
  return { user: actorView(fresh), store: storeSummary(store) };
}

// ---------- OTP helpers ----------

function otpTarget(storeId, value) {
  return `${storeId}:${value}`;
}

function userOtpTarget(email) {
  return `user:${email}`;
}

function hashOtp(purpose, target, code) {
  return crypto.createHash('sha256').update(`${purpose}:${target}:${code}`).digest('hex');
}

function generateOtpCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

async function issueOtpForTarget(target, purpose) {
  const code = generateOtpCode();
  await tokenModel.invalidateActiveOtps(target, purpose);
  await tokenModel.createOtp({
    target,
    purpose,
    code_hash: hashOtp(purpose, target, code),
    expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000),
  });
  return code;
}

async function issueOtp(store, purpose, value) {
  return issueOtpForTarget(otpTarget(store.id, value), purpose);
}

async function checkOtpForTarget(target, purpose, code) {
  const otp = await tokenModel.findLatestOtp(target, purpose);
  if (!otp) throw new HttpError(401, 'OTP_INVALID', 'Code is not valid. Request a new code.');
  if (new Date(otp.expires_at).getTime() <= Date.now()) {
    await tokenModel.markOtpUsed(otp.id);
    throw new HttpError(401, 'OTP_EXPIRED', 'Code has expired. Request a new code.');
  }
  const expected = Buffer.from(hashOtp(purpose, target, String(code)), 'hex');
  const actual = Buffer.from(otp.code_hash || '', 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    throw new HttpError(401, 'OTP_INVALID', 'Code is not valid.');
  }
  await tokenModel.markOtpUsed(otp.id);
}

async function checkOtp(store, purpose, value, code) {
  return checkOtpForTarget(otpTarget(store.id, value), purpose, code);
}

// Staff and platform admin self-service password reset.
async function forgotUserPassword(payload) {
  const email = normalizeEmail(payload.email);
  const user = await userModel.findByEmailWithPassword(email);

  // Always respond identically so callers cannot enumerate valid staff/admin emails.
  if (!user || user.status !== 'active') {
    return { sent: true, expires_in: OTP_TTL_MINUTES * 60 };
  }
  if (user.store_id) {
    const store = await storeModel.findById(user.store_id);
    if (!store || store.status === 'suspended' || store.status === 'closed') {
      return { sent: true, expires_in: OTP_TTL_MINUTES * 60 };
    }
  }

  const target = userOtpTarget(email);
  const code = await issueOtpForTarget(target, 'reset_password');
  try {
    await platformClient.sendPasswordResetOtp({
      to: email,
      recipientName: user.full_name || '',
      code,
      expiresInMinutes: OTP_TTL_MINUTES,
    });
  } catch (err) {
    // Delivery failed: invalidate the unsent OTP immediately so it cannot be used.
    await tokenModel.invalidateActiveOtps(target, 'reset_password').catch(() => {});
    console.error(`[identity-service] Password reset email delivery failed (${err.code || 'UNKNOWN'}).`);
  }
  // Never reveal OTPs, preview URLs, or whether the account exists.
  return { sent: true, expires_in: OTP_TTL_MINUTES * 60 };
}

async function resetUserPassword(payload) {
  const email = normalizeEmail(payload.email);
  const target = userOtpTarget(email);
  await checkOtpForTarget(target, 'reset_password', payload.code);

  const user = await userModel.findByEmailWithPassword(email);
  if (!user) throw new HttpError(401, 'ACCOUNT_NOT_FOUND', 'Account not found.');
  if (user.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_INACTIVE', 'This account is not active.');
  }
  if (user.store_id) {
    const store = await storeModel.findById(user.store_id);
    tokenService.assertStoreUsable(store);
  }

  const passwordHash = await bcrypt.hash(String(payload.new_password), 10);
  await userModel.updatePassword(user.id, passwordHash);
  await tokenService.revokeAllForActor('user', user.id);
  return { reset: true };
}

// In development the code is logged and returned in the response.
// In production an SMS or email provider must send the code.
function otpResponse(result, code) {
  if (config.env !== 'production') {
    console.log(`[identity-service] OTP ${result.purpose} for ${result.target}: ${code}`);
    return { sent: true, expires_in: OTP_TTL_MINUTES * 60, dev_code: code };
  }
  return { sent: true, expires_in: OTP_TTL_MINUTES * 60 };
}

// ---------- Customer auth ----------

async function registerCustomer(payload, meta) {
  const store = await storeService.resolveStoreRef(payload);
  tokenService.assertStoreUsable(store);

  const email = normalizeEmail(payload.email);
  const phone = normalizePhone(payload.phone);
  const fullName = String(payload.full_name || '').trim().slice(0, 120);

  if (await customerModel.findByStoreAndEmail(store.id, email)) {
    throw new HttpError(409, 'EMAIL_IN_USE', 'An account with this email already exists.');
  }
  if (phone && (await customerModel.findByStoreAndPhone(store.id, phone))) {
    throw new HttpError(409, 'PHONE_IN_USE', 'An account with this phone number already exists.');
  }

  const passwordHash = await bcrypt.hash(String(payload.password), 10);
  const customer = await customerModel.create({
    store_id: store.id,
    full_name: fullName,
    email,
    phone,
    password_hash: passwordHash,
    marketing_opt_in: payload.marketing_opt_in === true,
  });
  await customerModel.updateLastLogin(customer.id);
  return tokenService.issueTokens('customer', customer, store, meta);
}

async function loginCustomer(payload, meta) {
  const store = await storeService.resolveStoreRef(payload);
  tokenService.assertStoreUsable(store);

  const email = normalizeEmail(payload.email);
  const customer = await customerModel.findByStoreAndEmail(store.id, email);
  const matches = await bcrypt.compare(
    String(payload.password || ''),
    customer && customer.password_hash ? customer.password_hash : DUMMY_HASH
  );
  if (!customer || !customer.password_hash || !matches) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }
  if (customer.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_BLOCKED', 'This account is blocked.');
  }
  await customerModel.updateLastLogin(customer.id);
  return tokenService.issueTokens('customer', customer, store, meta);
}

async function requestCustomerOtp(payload) {
  const store = await storeService.resolveStoreRef(payload);
  tokenService.assertStoreUsable(store);
  const phone = normalizePhone(payload.phone);
  const code = await issueOtp(store, 'login', phone);
  return otpResponse({ purpose: 'login', target: otpTarget(store.id, phone) }, code);
}

async function verifyCustomerOtp(payload, meta) {
  const store = await storeService.resolveStoreRef(payload);
  tokenService.assertStoreUsable(store);
  const phone = normalizePhone(payload.phone);

  await checkOtp(store, 'login', phone, payload.code);

  let customer = await customerModel.findByStoreAndPhone(store.id, phone);
  if (!customer) {
    const name = payload.full_name
      ? String(payload.full_name).trim().slice(0, 120)
      : `Customer ${phone.slice(-4)}`;
    customer = await customerModel.create({
      store_id: store.id,
      full_name: name,
      phone,
      email: null,
      password_hash: null,
    });
  }
  if (customer.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_BLOCKED', 'This account is blocked.');
  }
  await customerModel.updateLastLogin(customer.id);
  return tokenService.issueTokens('customer', customer, store, meta);
}

async function forgotCustomerPassword(payload) {
  const store = await storeService.resolveStoreRef(payload);
  const email = normalizeEmail(payload.email);
  const customer = await customerModel.findByStoreAndEmail(store.id, email);

  // Always reply the same way, so the reply does not show if the email exists.
  if (!customer || customer.status !== 'active') {
    return { sent: true, expires_in: OTP_TTL_MINUTES * 60 };
  }
  const code = await issueOtp(store, 'reset_password', email);
  return otpResponse({ purpose: 'reset_password', target: otpTarget(store.id, email) }, code);
}

async function resetCustomerPassword(payload) {
  const store = await storeService.resolveStoreRef(payload);
  const email = normalizeEmail(payload.email);
  const customer = await customerModel.findByStoreAndEmail(store.id, email);

  await checkOtp(store, 'reset_password', email, payload.code);

  if (!customer) throw new HttpError(401, 'ACCOUNT_NOT_FOUND', 'Account not found.');
  if (customer.status !== 'active') {
    throw new HttpError(403, 'ACCOUNT_BLOCKED', 'This account is blocked.');
  }

  const passwordHash = await bcrypt.hash(String(payload.new_password), 10);
  await customerModel.updatePassword(customer.id, passwordHash);
  await tokenService.revokeAllForActor('customer', customer.id);
  return { reset: true };
}

// Impersonation: platform_admin signs into a store as its owner with a signed restore_token proof.
async function impersonateStore(auth, storeId, meta = {}) {
  if (auth.role !== 'platform_admin' || auth.impersonating) {
    throw HttpError.forbidden('Only a non-impersonating platform admin can impersonate a store.');
  }
  if (!storeId || !isUuid(storeId)) throw HttpError.badRequest('store_id must be a valid id.');
  const store = await storeModel.findById(storeId);
  if (!store) throw HttpError.notFound('Store not found.');
  const admin = await userModel.findById(auth.id);
  if (!admin || admin.status !== 'active') throw HttpError.unauthorized('Admin account not active.');

  const restoreToken = signAccessToken({
    sub: admin.id,
    actor_type: 'user',
    role: 'platform_admin',
    email: admin.email,
    full_name: admin.full_name,
    admin_role: admin.admin_role || 'owner',
    permissions: admin.permissions ?? 'ALL',
    tv: admin.token_version ?? 0,
    purpose: 'impersonation_restore',
  });

  const impersonationToken = signAccessToken({
    sub: admin.id,
    actor_type: 'user',
    role: 'store_owner',
    store_id: store.id,
    branch_id: null,
    email: admin.email,
    full_name: admin.full_name,
    tv: admin.token_version ?? 0,
    impersonating: true,
    impersonator_id: admin.id,
    impersonator_email: admin.email,
    store_name: store.name,
  });

  await securityAuditModel.log({
    storeId: store.id,
    actorId: admin.id,
    actorRole: 'platform_admin',
    actorEmail: admin.email,
    event: 'impersonation.start',
    subject: store.slug,
    detail: { store_name: store.name },
    ip: meta.ip,
  });

  return {
    access_token: impersonationToken,
    restore_token: restoreToken,
    token_type: 'Bearer',
    expires_in: expiresInSeconds(),
    impersonating: true,
    user: {
      id: admin.id,
      email: admin.email,
      full_name: admin.full_name,
      role: 'store_owner',
      store_id: store.id,
      impersonating: true,
      impersonator_id: admin.id,
    },
    store: storeSummary(store),
  };
}

async function endImpersonation(auth, restoreToken, meta = {}) {
  if (!restoreToken || typeof restoreToken !== 'string') {
    throw HttpError.badRequest('restore_token is required to end impersonation.');
  }
  let decoded;
  try {
    decoded = verifyAccessToken(restoreToken);
  } catch {
    throw HttpError.unauthorized('Restore token is invalid or expired.');
  }
  if (
    decoded.purpose !== 'impersonation_restore' ||
    decoded.role !== 'platform_admin' ||
    (auth.impersonatorId && decoded.sub !== auth.impersonatorId)
  ) {
    throw HttpError.forbidden('Restore token does not match the impersonating admin.');
  }
  const admin = await userModel.findById(decoded.sub);
  if (!admin || admin.status !== 'active' || admin.role !== 'platform_admin') {
    throw HttpError.unauthorized('Admin account is no longer active.');
  }
  if ((admin.token_version ?? 0) !== (decoded.tv ?? 0)) {
    throw HttpError.unauthorized('Admin session has been invalidated. Sign in again.');
  }

  await securityAuditModel.log({
    storeId: auth.storeId || null,
    actorId: admin.id,
    actorRole: 'platform_admin',
    actorEmail: admin.email,
    event: 'impersonation.end',
    subject: auth.storeId || null,
    ip: meta.ip,
  });

  return tokenService.issueTokens('user', admin, null, meta);
}

async function listSecurityAudit(auth, query = {}) {
  const { page, limit, offset } = parsePagination(query);
  const storeId = auth.role === 'platform_admin' || auth.isService ? query.store_id || null : auth.storeId;
  if (auth.role !== 'platform_admin' && !auth.isService && auth.role !== 'store_owner') {
    throw HttpError.forbidden('Only a platform admin or store owner can view security audit logs.');
  }
  const { rows, total } = await securityAuditModel.list({
    storeId,
    event: query.event || undefined,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

module.exports = {
  requestMeta,
  registerStore,
  loginUser,
  refresh,
  logout,
  getSession,
  updateMe,
  forgotUserPassword,
  resetUserPassword,
  registerCustomer,
  loginCustomer,
  requestCustomerOtp,
  verifyCustomerOtp,
  forgotCustomerPassword,
  resetCustomerPassword,
  impersonateStore,
  endImpersonation,
  listSecurityAudit,
};
