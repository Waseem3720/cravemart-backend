// Service-to-service client for inventory-service stock holds and sale movements.
const config = require('../config/config');
const HttpError = require('../utils/http-error');

async function inventoryRequest(method, path, body) {
  const url = `${config.services.inventory}${path}`;
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-internal-key': config.internalApiKey,
      },
      body: body ? JSON.stringify(body) : undefined,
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

// Holds stock for all lines of an order. Fails with INSUFFICIENT_STOCK when stock is short.
function reserveOrderStock(storeId, orderId, items) {
  return inventoryRequest('POST', '/api/reservations', {
    store_id: storeId,
    order_id: orderId,
    items: items.map((item) => ({ product_id: item.product_id, quantity: item.quantity })),
  });
}

// Turns the held stock of an order into a sale. Safe to call again.
function consumeOrderStock(storeId, orderId) {
  return inventoryRequest('POST', `/api/reservations/order/${encodeURIComponent(orderId)}/consume`, {
    store_id: storeId,
  });
}

// Drops the held stock of an order. Safe to call again.
function releaseOrderStock(storeId, orderId) {
  return inventoryRequest('POST', `/api/reservations/order/${encodeURIComponent(orderId)}/release`, {
    store_id: storeId,
  });
}

module.exports = { reserveOrderStock, consumeOrderStock, releaseOrderStock };
