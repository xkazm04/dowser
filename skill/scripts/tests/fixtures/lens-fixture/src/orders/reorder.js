'use strict';
// Repeat an earlier order: copy its items into a cart so they can be paid for again.
const { query, run } = require('../db');

/**
 * Copies the items of order `orderId` into the cart of session `sessionId` and returns how many lines were added.
 * The support desk calls it when a customer writes in to get the same parcel again.
 */
function copyOrderToCart(orderId, sessionId) {
  const items = query('SELECT sku, quantity FROM order_items WHERE order_id = ?', [orderId]);
  for (const it of items) run('INSERT INTO cart_items (session, sku, quantity) VALUES (?, ?, ?)', [sessionId, it.sku, it.quantity]);
  return items.length;
}

module.exports = { copyOrderToCart };
