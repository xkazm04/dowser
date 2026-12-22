'use strict';
// Coupon codes: a percentage off the cart, some limited to a category or a date range.
const { query, run } = require('../db');

/** POST /cart/coupon {code} - applies a coupon to the session's cart. */
function redeemCoupon(req, res) {
  const code = String(req.body.code ?? '').trim().toUpperCase();
  const [coupon] = query("SELECT code, percent FROM coupons WHERE code = ? AND date('now') BETWEEN valid_from AND valid_to", [code]);
  if (!coupon) {
    return res.status(422).json({ error: 'coupon-invalid', message: 'This code has expired or does not apply to the items in your cart.' });
  }
  run('UPDATE carts SET coupon = ? WHERE session = ?', [coupon.code, req.session.id]);
  res.json({ ok: true, percent: coupon.percent });
}

module.exports = { redeemCoupon };
