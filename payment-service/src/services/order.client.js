// Service-to-service client for order-service orders, deliveries and payment status.
const config = require('../config/config');
const HttpError = require('../utils/http-error');

async function orderRequest(method, path, body) {
  const url = `${config.services.order}${path}`;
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
    throw new HttpError(502, 'ORDER_UNAVAILABLE', 'The order service is not reachable.');
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || payload.success === false) {
    const error = payload && payload.error ? payload.error : {};
    if (response.status === 404) {
      throw new HttpError(404, error.code || 'NOT_FOUND', error.message || 'Order not found.');
    }
    if (response.status >= 500) {
      throw new HttpError(502, 'ORDER_UNAVAILABLE', 'The order service is not reachable.');
    }
    throw new HttpError(
      response.status,
      error.code || 'ORDER_ERROR',
      error.message || 'The order request failed.',
      error.details
    );
  }
  return payload.data;
}

function getOrder(storeId, orderId) {
  return orderRequest(
    'GET',
    `/api/orders/${encodeURIComponent(orderId)}?store_id=${encodeURIComponent(storeId)}`
  );
}

function setOrderPaymentStatus(storeId, orderId, paymentStatus, paymentMethod) {
  const body = { store_id: storeId, payment_status: paymentStatus };
  if (paymentMethod) body.payment_method = paymentMethod;
  return orderRequest('POST', `/api/orders/${encodeURIComponent(orderId)}/payment`, body);
}

// Delivered deliveries for one rider between two dates. Used to count work for a payout.
async function countDeliveredDeliveries(storeId, riderId, from, to) {
  const params = new URLSearchParams({
    store_id: storeId,
    rider_id: riderId,
    status: 'delivered',
    limit: '1',
    page: '1',
  });
  if (from) params.set('from', `${from}T00:00:00.000Z`);
  if (to) params.set('to', `${to}T23:59:59.999Z`);
  const data = await orderRequest('GET', `/api/deliveries?${params.toString()}`);
  return data && data.pagination ? Number(data.pagination.total || 0) : 0;
}

module.exports = { getOrder, setOrderPaymentStatus, countDeliveredDeliveries };
