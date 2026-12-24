// Service-to-service client for inventory-service purchase receipts.
const config = require('../config/config');
const HttpError = require('../utils/http-error');

// Books a received purchase into store stock. Inventory posts each receipt id once.
async function postPurchaseReceipt(storeId, receiptId, items, { note, receivedBy } = {}) {
  const url = `${config.services.inventory}/api/inventory/purchase-receipts`;

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-internal-key': config.internalApiKey,
      },
      body: JSON.stringify({
        store_id: storeId,
        receipt_id: receiptId,
        items: items.map((item) => ({ product_id: item.product_id, quantity: item.quantity })),
        note: note || null,
        received_by: receivedBy || null,
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    throw new HttpError(502, 'INVENTORY_UNAVAILABLE', 'The inventory service is not reachable.');
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.success === false) {
    const error = payload && payload.error ? payload.error : {};
    if (response.status >= 500) {
      throw new HttpError(502, 'INVENTORY_UNAVAILABLE', 'The inventory service is not reachable.');
    }
    const code = error.code || 'INVENTORY_ERROR';
    const message = error.message || 'The inventory request failed.';
    throw new HttpError(response.status, code, message, error.details);
  }
  return payload.data;
}

module.exports = { postPurchaseReceipt };
