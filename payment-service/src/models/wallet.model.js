const db = require('../config/db');

function runner(client) {
  return client || db;
}

async function findWallet(storeId, customerId, client, { forUpdate = false } = {}) {
  const { rows } = await runner(client).query(
    `SELECT * FROM customer_wallets WHERE store_id = $1 AND customer_id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [storeId, customerId]
  );
  return rows[0] || null;
}

async function creditBalance(storeId, customerId, amountPence, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO customer_wallets (store_id, customer_id, balance_pence)
     VALUES ($1, $2, $3)
     ON CONFLICT (store_id, customer_id)
     DO UPDATE SET balance_pence = customer_wallets.balance_pence + EXCLUDED.balance_pence,
                   updated_at = NOW()
     RETURNING *`,
    [storeId, customerId, amountPence]
  );
  return rows[0];
}

async function setBalance(storeId, customerId, balancePence, client) {
  const { rows } = await runner(client).query(
    `UPDATE customer_wallets SET balance_pence = $3, updated_at = NOW()
      WHERE store_id = $1 AND customer_id = $2
      RETURNING *`,
    [storeId, customerId, balancePence]
  );
  return rows[0] || null;
}

async function addTransaction(data, client) {
  const { rows } = await runner(client).query(
    `INSERT INTO wallet_transactions
       (store_id, customer_id, type, amount_pence, balance_after_pence, reference_type, reference_id, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      data.store_id,
      data.customer_id,
      data.type,
      data.amount_pence,
      data.balance_after_pence,
      data.reference_type ?? null,
      data.reference_id ?? null,
      data.note ?? null,
      data.created_by ?? null,
    ]
  );
  return rows[0];
}

async function listTransactions(storeId, customerId, { limit, offset }, client) {
  const totalResult = await runner(client).query(
    'SELECT COUNT(*)::int AS total FROM wallet_transactions WHERE store_id = $1 AND customer_id = $2',
    [storeId, customerId]
  );
  const { rows } = await runner(client).query(
    `SELECT * FROM wallet_transactions
      WHERE store_id = $1 AND customer_id = $2
      ORDER BY created_at DESC, id DESC
      LIMIT $3 OFFSET $4`,
    [storeId, customerId, limit, offset]
  );
  return { rows, total: totalResult.rows[0].total };
}

async function listWallets({ storeId, limit, offset }) {
  const totalResult = await db.query(
    'SELECT COUNT(*)::int AS total FROM customer_wallets WHERE store_id = $1',
    [storeId]
  );
  const { rows } = await db.query(
    `SELECT * FROM customer_wallets
      WHERE store_id = $1
      ORDER BY balance_pence DESC, customer_id ASC
      LIMIT $2 OFFSET $3`,
    [storeId, limit, offset]
  );
  return { rows, total: totalResult.rows[0].total };
}

module.exports = {
  findWallet,
  creditBalance,
  setBalance,
  addTransaction,
  listTransactions,
  listWallets,
};
