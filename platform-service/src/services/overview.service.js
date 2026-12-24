const overviewModel = require('../models/overview.model');
const invoiceModel = require('../models/invoice.model');
const ticketModel = require('../models/ticket.model');

// Platform dashboard totals: plans, subscriptions, invoices and tickets.
async function getOverview() {
  const plans = await overviewModel.planCounts();
  const subscriptions = await overviewModel.subscriptionStats();
  const invoices = await invoiceModel.summary();
  const tickets = await ticketModel.summary();
  return {
    plans,
    subscriptions,
    invoices,
    tickets,
    generated_at: new Date().toISOString(),
  };
}

module.exports = { getOverview };
