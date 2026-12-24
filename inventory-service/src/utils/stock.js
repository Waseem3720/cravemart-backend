const HttpError = require('./http-error');

// Stock is not enough for the request. The details name the product and the free quantity.
function insufficientStock(productId, requested, available) {
  const free = Math.max(0, Number(available) || 0);
  return new HttpError(
    409,
    'INSUFFICIENT_STOCK',
    `Not enough stock for product ${productId}. Requested ${requested}, available ${free}.`,
    [{ product_id: productId, requested, available: free }]
  );
}

module.exports = { insufficientStock };
