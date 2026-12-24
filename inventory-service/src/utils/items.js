const HttpError = require('./http-error');

// Input lists must name each product once.
function uniqueByProduct(items, label) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const productId = String(item.product_id);
    if (seen.has(productId)) {
      throw HttpError.validation('Validation failed.', [
        {
          field: label,
          message: `${label} repeats product_id ${productId}. Each product can appear only once.`,
        },
      ]);
    }
    seen.add(productId);
    out.push({ ...item, product_id: productId });
  }
  return out;
}

module.exports = { uniqueByProduct };
