'use strict';
// Signs outgoing order webhooks so the receiver can tell they came from this shop.
const crypto = require('node:crypto');

/** The signature header for one webhook body: an HMAC-SHA256 of the raw body, keyed with the shop's secret. */
function signPayload(body, secret) {
  const digest = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return { 'Pebble-Signature-256': `sha256=${digest}` };
}

module.exports = { signPayload };
