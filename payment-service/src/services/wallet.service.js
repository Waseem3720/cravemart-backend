const db = require('../config/db');
const HttpError = require('../utils/http-error');
const { storeIdFor } = require('../utils/store-scope');
const { customerOf } = require('../utils/actors');
const { isUuid } = require('../utils/normalize');
const { cleanText, intOr } = require('../utils/values');
const { parsePagination, paginated } = require('../utils/pagination');
const walletModel = require('../models/wallet.model');
const { enrichCustomers, enrichOne } = require('./enrich');

const CREDIT_TYPES = ['topup', 'refund', 'adjustment'];
const DEBIT_TYPES = ['payment', 'adjustment'];

function walletView(row, storeId, customerId) {
  if (!row) {
    return { store_id: storeId, customer_id: customerId, balance_pence: 0, updated_at: null };
  }
  return { ...row, balance_pence: Number(row.balance_pence) };
}

// Adds money to a wallet inside an open database transaction.
async function creditWithClient(client, storeId, customerId, amountPence, meta = {}) {
  const amount = intOr(amountPence, 0);
  if (amount < 1) throw HttpError.badRequest('amount_pence must be 1 or more.');
  const wallet = await walletModel.creditBalance(storeId, customerId, amount, client);
  const transaction = await walletModel.addTransaction(
    {
      store_id: storeId,
      customer_id: customerId,
      type: meta.type || 'topup',
      amount_pence: amount,
      balance_after_pence: Number(wallet.balance_pence),
      reference_type: meta.referenceType || null,
      reference_id: meta.referenceId || null,
      note: cleanText(meta.note, 300),
      created_by: meta.createdBy || null,
    },
    client
  );
  return { wallet: walletView(wallet, storeId, customerId), transaction };
}

// Takes money from a wallet inside an open database transaction.
async function debitWithClient(client, storeId, customerId, amountPence, meta = {}) {
  const amount = intOr(amountPence, 0);
  if (amount < 1) throw HttpError.badRequest('amount_pence must be 1 or more.');
  const wallet = await walletModel.findWallet(storeId, customerId, client, { forUpdate: true });
  const balance = wallet ? Number(wallet.balance_pence) : 0;
  if (!wallet || balance < amount) {
    throw new HttpError(
      400,
      'INSUFFICIENT_WALLET_BALANCE',
      `The wallet has ${balance} pence. ${amount} pence is needed.`,
      [{ balance_pence: balance, needed_pence: amount }]
    );
  }
  const updated = await walletModel.setBalance(storeId, customerId, balance - amount, client);
  const transaction = await walletModel.addTransaction(
    {
      store_id: storeId,
      customer_id: customerId,
      type: meta.type || 'payment',
      amount_pence: -amount,
      balance_after_pence: balance - amount,
      reference_type: meta.referenceType || null,
      reference_id: meta.referenceId || null,
      note: cleanText(meta.note, 300),
      created_by: meta.createdBy || null,
    },
    client
  );
  return { wallet: walletView(updated, storeId, customerId), transaction };
}

// ---------- Customer ----------

async function getMyWallet(auth) {
  const { storeId, customerId } = customerOf(auth);
  const wallet = await walletModel.findWallet(storeId, customerId);
  return walletView(wallet, storeId, customerId);
}

async function myTransactions(auth, query = {}) {
  const { storeId, customerId } = customerOf(auth);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await walletModel.listTransactions(storeId, customerId, { limit, offset });
  return paginated(rows, total, page, limit);
}

// ---------- Staff ----------

async function listWallets(auth, query = {}) {
  const storeId = storeIdFor(auth, query);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 200 });
  const { rows, total } = await walletModel.listWallets({ storeId, limit, offset });
  const mapped = rows.map((row) => ({ ...row, balance_pence: Number(row.balance_pence) }));
  return paginated(await enrichCustomers(mapped), total, page, limit);
}

async function getWallet(auth, customerId, query = {}) {
  const storeId = storeIdFor(auth, query);
  if (!isUuid(customerId)) throw HttpError.badRequest('customerId must be a valid id.');
  const wallet = await walletModel.findWallet(storeId, customerId);
  const { page, limit, offset } = parsePagination(query, { maxLimit: 100 });
  const { rows, total } = await walletModel.listTransactions(storeId, customerId, { limit, offset });
  const view = await enrichOne(enrichCustomers, walletView(wallet, storeId, customerId));
  return {
    ...view,
    transactions: paginated(rows, total, page, limit).items,
    pagination: paginated(rows, total, page, limit).pagination,
  };
}

async function creditWallet(auth, customerId, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(customerId)) throw HttpError.badRequest('customerId must be a valid id.');
  const type = payload.type || 'topup';
  if (!CREDIT_TYPES.includes(type)) {
    throw HttpError.badRequest(`type must be one of: ${CREDIT_TYPES.join(', ')}.`);
  }
  const amount = intOr(payload.amount_pence, -1);
  if (amount < 1) throw HttpError.badRequest('amount_pence must be 1 or more.');

  return db.withTransaction(async (client) => {
    const result = await creditWithClient(client, storeId, customerId, amount, {
      type,
      referenceType: 'manual',
      note: payload.note || 'Wallet credit',
      createdBy: auth.id || null,
    });
    return result;
  });
}

async function debitWallet(auth, customerId, payload = {}) {
  const storeId = storeIdFor(auth, payload);
  if (!isUuid(customerId)) throw HttpError.badRequest('customerId must be a valid id.');
  const type = payload.type || 'adjustment';
  if (!DEBIT_TYPES.includes(type)) {
    throw HttpError.badRequest(`type must be one of: ${DEBIT_TYPES.join(', ')}.`);
  }
  const amount = intOr(payload.amount_pence, -1);
  if (amount < 1) throw HttpError.badRequest('amount_pence must be 1 or more.');

  return db.withTransaction(async (client) => {
    return debitWithClient(client, storeId, customerId, amount, {
      type,
      referenceType: 'manual',
      note: payload.note || 'Wallet debit',
      createdBy: auth.id || null,
    });
  });
}

module.exports = {
  creditWithClient,
  debitWithClient,
  getMyWallet,
  myTransactions,
  listWallets,
  getWallet,
  creditWallet,
  debitWallet,
};
