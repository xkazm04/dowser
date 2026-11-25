'use strict';
const http = require('node:http');
const { PORT } = require('./config');
const { listProducts } = require('./routes/products');
const { searchProducts } = require('./routes/search');
const { orderHistory, orderDetail } = require('./routes/orders');
const { addToCart } = require('./checkout/cart');
const { submitPayment } = require('./checkout/payment');
const { saveAddress } = require('./checkout/address');
const { subscribe, cancelSubscription } = require('./account/subscription');
const { saveForLater, listSaved } = require('./account/wishlist');
const { listAddresses } = require('./account/addresses');
const { checkResetLink, resetPassword } = require('./account/reset');
const { orderInvoice } = require('./orders/invoice');
const { redeemCoupon } = require('./checkout/coupon');
const { reserveBeforePay } = require('./checkout/stock');
const { listReviews, addReviewPhoto } = require('./routes/reviews');
const { retryAfter } = require('./ratelimit');
const { session, jsonBody, withJson, serveStatic } = require('./http');

const routes = [
  ['GET', /^\/products$/, listProducts],
  ['GET', /^\/search$/, searchProducts],
  ['GET', /^\/orders$/, orderHistory],
  ['GET', /^\/orders\/(\d+)$/, orderDetail],
  ['GET', /^\/orders\/(\d+)\/invoice\.pdf$/, orderInvoice],
  ['POST', /^\/cart$/, addToCart],
  ['POST', /^\/cart\/coupon$/, redeemCoupon],
  ['POST', /^\/checkout\/reserve$/, reserveBeforePay],
  ['POST', /^\/checkout\/address$/, saveAddress],
  ['POST', /^\/checkout\/payment$/, submitPayment],
  ['POST', /^\/box\/subscribe$/, subscribe],
  ['POST', /^\/box\/cancel$/, cancelSubscription],
  ['GET', /^\/wishlist$/, listSaved],
  ['POST', /^\/wishlist$/, saveForLater],
  ['GET', /^\/account\/addresses$/, listAddresses],
  ['GET', /^\/account\/reset\/check$/, checkResetLink],
  ['POST', /^\/account\/reset$/, resetPassword],
  ['GET', /^\/products\/(\d+)\/reviews$/, listReviews],
  ['POST', /^\/reviews\/(\d+)\/photo$/, addReviewPhoto],
];

const server = http.createServer(async (req, res) => {
  withJson(res);
  const wait = retryAfter(req.socket.remoteAddress);
  if (wait) {
    res.setHeader('Retry-After', String(wait));
    return res.status(429).json({ error: 'slow-down', message: 'Too many requests. Try again in a moment.' });
  }
  session(req, res);
  const path = new URL(req.url, 'http://localhost').pathname;
  for (const [method, re, handler] of routes) {
    const m = req.method === method && path.match(re);
    if (m) {
      if (method === 'POST') req.body = await jsonBody(req);
      return handler(req, res, ...m.slice(1));
    }
  }
  if (req.method === 'GET' && serveStatic(req, res)) return;
  res.status(404).json({ error: 'not-found', message: 'This page does not exist.', actions: [{ label: 'Go to the shop', href: '/' }] });
});

if (require.main === module) server.listen(PORT, () => console.log(`Pebble Shop on http://localhost:${PORT}`));

module.exports = { server };
