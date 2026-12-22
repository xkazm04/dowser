'use strict';
// The support desk's helpers: staff act for a customer who wrote in by e-mail or phoned.
const { copyOrderToCart } = require('../orders/reorder');

/** Builds a cart from a past order for a customer; staff then e-mail them the pay link. */
function repeatOrderForCustomer(orderId, customerSessionId) {
  const lines = copyOrderToCart(orderId, customerSessionId);
  return { lines, payLink: '/checkout' };
}

module.exports = { repeatOrderForCustomer };
