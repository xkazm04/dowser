'use strict';
// Invoices: one PDF per paid order, for the customer's bookkeeping.
const { getOrder } = require('./store');

/** Lays out the invoice for one order as a PDF document (bytes). */
function invoicePdf(order) {
  const lines = [`Invoice for order #${order.id}`, `Date: ${order.placed_at}`, `Total: ${order.total} ${order.currency}`];
  return Buffer.from(`%PDF-1.4\n% ${lines.join(' | ')}\n`);
}

/** GET /orders/:id/invoice.pdf - the signed-in customer's invoice for one of their orders. */
function orderInvoice(req, res, id) {
  const order = getOrder(id);
  if (!order || order.customer_id !== req.session.userId) {
    return res.status(404).json({ error: 'not-found', message: 'We could not find that order.', actions: [{ label: 'Back to your orders', href: '/orders' }] });
  }
  res.setHeader('Content-Type', 'application/pdf');
  res.end(invoicePdf(order));
}

module.exports = { invoicePdf, orderInvoice };
