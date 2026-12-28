const express = require('express');

const planRoutes = require('./plan.routes');
const subscriptionRoutes = require('./subscription.routes');
const invoiceRoutes = require('./invoice.routes');
const settingRoutes = require('./setting.routes');
const ticketRoutes = require('./ticket.routes');
const announcementRoutes = require('./announcement.routes');
const publicRoutes = require('./public.routes');
const auditRoutes = require('./audit.routes');
const overviewRoutes = require('./overview.routes');
const revenueRoutes = require('./revenue.routes');
const dunningRoutes = require('./dunning.routes');
const remoteRoutes = require('./remote.routes');
const metaRoutes = require('./meta.routes');
const { internalEmailRouter } = require('./email.routes');
const { internalGroceryRouter } = require('./stripe-grocery.routes');
const billingRoutes = require('./billing.routes');
const stripeWebhookRoutes = require('./stripe-webhook.routes');

const router = express.Router();

// Gateway path is /api/platform. This router is mounted at /api, so every
// feature lives under /platform/... here.
router.use('/platform/overview', overviewRoutes);
router.use('/platform/revenue', revenueRoutes);
router.use('/platform/dunning', dunningRoutes);
router.use('/platform/remote', remoteRoutes);
router.use('/platform/meta', metaRoutes);
router.use('/platform/plans', planRoutes);
router.use('/platform/subscriptions', subscriptionRoutes);
router.use('/platform/invoices', invoiceRoutes);
router.use('/platform/settings', settingRoutes);
router.use('/platform/internal/email', internalEmailRouter);
router.use('/platform/internal/stripe/grocery', internalGroceryRouter);
router.use('/platform/billing', billingRoutes);
router.use('/platform/webhooks', stripeWebhookRoutes);
router.use('/platform/tickets', ticketRoutes);
router.use('/platform/announcements', announcementRoutes);
router.use('/platform/public', publicRoutes);
router.use('/platform/audit-logs', auditRoutes);

module.exports = router;
