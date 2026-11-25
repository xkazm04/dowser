'use strict';
// The order confirmation e-mail (HTML), sent right after payment.
const { query } = require('../db');

/** The HTML body of the confirmation e-mail. */
function confirmationHtml(order) {
  return `<p>Hello ${order.name},</p><p>We received your order #${order.id}. We will write again when it ships.</p>`;
}

/** Sends the confirmation for one order through `mailer(to, subject, html)`. */
async function sendConfirmation(orderId, mailer) {
  const [order] = query('SELECT id, name, email FROM orders WHERE id = ?', [orderId]);
  if (order) await mailer(order.email, `Order #${order.id} received`, confirmationHtml(order));
}

module.exports = { confirmationHtml, sendConfirmation };
