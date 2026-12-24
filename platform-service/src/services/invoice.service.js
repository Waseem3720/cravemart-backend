const crypto = require('crypto');
const HttpError = require('../utils/http-error');
const { isUuid } = require('../utils/normalize');
const { isPlatformAdmin } = require('../utils/actors');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const invoiceModel = require('../models/invoice.model');
const subscriptionModel = require('../models/subscription.model');
const identityClient = require('./identity.client');

const INVOICE_STATUSES = ['draft', 'open', 'paid', 'overdue', 'void'];
const ALLOWED_TRANSITIONS = {
  draft: ['open', 'void'],
  open: ['paid', 'overdue', 'void'],
  overdue: ['paid', 'void'],
  paid: [],
  void: [],
};

function parseDate(value, field) {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw HttpError.badRequest(`${field} must be a valid date.`);
  return date;
}

function generateInvoiceNumber() {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  return `INV-${date}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function assertInvoiceAccess(auth, invoice) {
  if (isPlatformAdmin(auth)) return;
  if (auth && auth.actorType === 'user' && auth.storeId && invoice.store_id === auth.storeId) return;
  throw HttpError.notFound('Invoice not found.');
}

async function listInvoices(auth, query = {}) {
  const admin = isPlatformAdmin(auth);
  let storeId = admin ? query.store_id || null : null;
  if (!admin) {
    if (!auth || !auth.storeId) {
      throw new HttpError(403, 'STORE_REQUIRED', 'This route needs a store account.');
    }
    storeId = auth.storeId;
  }
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await invoiceModel.list({
    storeId,
    status: query.status || null,
    from: query.from || null,
    to: query.to || null,
    limit,
    offset,
  });
  return paginated(rows, total, page, limit);
}

async function getInvoice(auth, id, query = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const invoice = await invoiceModel.findById(id);
  if (!invoice) throw HttpError.notFound('Invoice not found.');
  assertInvoiceAccess(auth, invoice);
  return invoice;
}

async function createInvoice(auth, payload = {}) {
  if (!isUuid(payload.store_id)) throw HttpError.badRequest('store_id must be a valid id.');
  try {
    await identityClient.getStore(payload.store_id);
  } catch (err) {
    if (err.status === 404) throw new HttpError(400, 'STORE_NOT_FOUND', 'Store not found.');
    throw err;
  }

  let subscription = null;
  if (payload.subscription_id) {
    if (!isUuid(payload.subscription_id)) {
      throw HttpError.badRequest('subscription_id must be a valid id.');
    }
    subscription = await subscriptionModel.findById(payload.subscription_id);
    if (!subscription) throw HttpError.notFound('Subscription not found.');
    if (subscription.store_id !== payload.store_id) {
      throw new HttpError(
        400,
        'SUBSCRIPTION_MISMATCH',
        'The subscription belongs to another store.'
      );
    }
  }

  let amount;
  if (payload.amount_pence !== undefined) {
    amount = intOr(payload.amount_pence, -1);
    if (amount < 0) throw HttpError.badRequest('amount_pence must be 0 or more.');
  } else if (subscription) {
    amount =
      subscription.billing_cycle === 'yearly'
        ? intOr(subscription.yearly_price_pence, 0)
        : intOr(subscription.monthly_price_pence, 0);
  } else {
    throw new HttpError(400, 'AMOUNT_REQUIRED', 'amount_pence is required when there is no subscription.');
  }

  const tax = payload.tax_pence === undefined ? 0 : intOr(payload.tax_pence, -1);
  if (tax < 0) throw HttpError.badRequest('tax_pence must be 0 or more.');
  const status = payload.status || 'open';
  if (!['draft', 'open'].includes(status)) {
    throw HttpError.badRequest('A new invoice status must be draft or open.');
  }
  const issuedAt = parseDate(payload.issued_at, 'issued_at') || new Date();
  const dueAt = parseDate(payload.due_at, 'due_at') ?? null;
  if (dueAt && dueAt < issuedAt) {
    throw HttpError.badRequest('due_at must be on or after issued_at.');
  }

  return invoiceModel.create({
    store_id: payload.store_id,
    subscription_id: subscription ? subscription.id : null,
    invoice_number: generateInvoiceNumber(),
    amount_pence: amount,
    tax_pence: tax,
    total_pence: amount + tax,
    status,
    issued_at: issuedAt,
    due_at: dueAt,
    pdf_url: cleanText(payload.pdf_url, 500),
  });
}

async function updateInvoice(auth, id, payload = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const invoice = await invoiceModel.findById(id);
  if (!invoice) throw HttpError.notFound('Invoice not found.');

  const changesMoney =
    payload.amount_pence !== undefined || payload.tax_pence !== undefined;
  if (changesMoney && invoice.status !== 'draft') {
    throw new HttpError(
      409,
      'INVOICE_LOCKED',
      'Only a draft invoice can change its amount or tax.'
    );
  }

  const patch = {};
  if (payload.amount_pence !== undefined) {
    const amount = intOr(payload.amount_pence, -1);
    if (amount < 0) throw HttpError.badRequest('amount_pence must be 0 or more.');
    patch.amount_pence = amount;
  }
  if (payload.tax_pence !== undefined) {
    const tax = intOr(payload.tax_pence, -1);
    if (tax < 0) throw HttpError.badRequest('tax_pence must be 0 or more.');
    patch.tax_pence = tax;
  }
  if (patch.amount_pence !== undefined || patch.tax_pence !== undefined) {
    const amount = patch.amount_pence ?? invoice.amount_pence;
    const tax = patch.tax_pence ?? invoice.tax_pence;
    patch.total_pence = amount + tax;
  }
  if (payload.due_at !== undefined) patch.due_at = parseDate(payload.due_at, 'due_at');
  if (payload.pdf_url !== undefined) patch.pdf_url = cleanText(payload.pdf_url, 500);

  if (Object.keys(patch).length === 0) {
    throw HttpError.badRequest('Provide at least one invoice field to change.');
  }
  return invoiceModel.update(id, patch);
}

async function setInvoiceStatus(auth, id, payload = {}) {
  if (!isUuid(id)) throw HttpError.badRequest('id must be a valid id.');
  const target = payload.status;
  if (!INVOICE_STATUSES.includes(target)) {
    throw HttpError.badRequest(`status must be one of: ${INVOICE_STATUSES.join(', ')}.`);
  }
  const invoice = await invoiceModel.findById(id);
  if (!invoice) throw HttpError.notFound('Invoice not found.');
  if (!ALLOWED_TRANSITIONS[invoice.status].includes(target)) {
    throw new HttpError(
      409,
      'INVALID_STATUS',
      `An invoice in status "${invoice.status}" cannot change to "${target}".`
    );
  }
  const patch = { status: target };
  if (target === 'paid') patch.paid_at = new Date();
  return invoiceModel.update(id, patch);
}

module.exports = {
  INVOICE_STATUSES,
  listInvoices,
  getInvoice,
  createInvoice,
  updateInvoice,
  setInvoiceStatus,
};
