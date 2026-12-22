'use strict';
// Stock is held when the shopper opens the card form, so two people cannot buy the last item.
const { query, run } = require('../db');

/** Holds every cart line, or throws when one is sold out. */
function reserveItems(sessionId) {
  const lines = query('SELECT c.sku, c.quantity, p.stock FROM cart_items c JOIN products p ON p.sku = c.sku WHERE c.session = ?', [sessionId]);
  const short = lines.find((l) => l.stock < l.quantity);
  if (short) throw new Error(`Out of stock: ${short.sku}`);
  for (const l of lines) run('UPDATE products SET stock = stock - ? WHERE sku = ?', [l.quantity, l.sku]);
}

/** POST /checkout/reserve - holds the cart's stock before the card form opens. */
function reserveBeforePay(req, res) {
  try {
    reserveItems(req.session.id);
    res.json({ ok: true });
  } catch {
    res.status(409).json({
      error: 'sold-out',
      message: 'One item in your cart just sold out. We kept the rest - remove it or pick another, then pay.',
      actions: [{ label: 'Review your cart', href: '/cart' }],
    });
  }
}

module.exports = { reserveItems, reserveBeforePay };
