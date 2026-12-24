// Prices include tax. This is the tax part of the line totals (informational).
function includedTax(lines) {
  let tax = 0;
  for (const line of lines) {
    const rate = Number(line.tax_rate) || 0;
    if (rate <= 0) continue;
    const total = Number(line.line_total_pence) || 0;
    tax += Math.round(total - (total * 100) / (100 + rate));
  }
  return tax;
}

module.exports = { includedTax };
