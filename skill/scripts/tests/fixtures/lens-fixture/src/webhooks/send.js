'use strict';
// Posts each paid order to the owner's webhook URL, with up to three retries a minute apart.
const { signPayload } = require('./sign');

const RETRIES = 3;
const TIMEOUT_MS = 10_000;

/** Sends one order; resolves true once the receiver answered 2xx. */
async function sendOrderWebhook(order) {
  const url = process.env.PEBBLE_WEBHOOK_URL;
  const secret = process.env.PEBBLE_WEBHOOK_SECRET;
  if (!url || !secret) return false;
  const body = JSON.stringify({ type: 'order.paid', order });
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 60_000));
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...signPayload(body, secret) }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) return true;
    } catch { /* retried */ }
  }
  return false;
}

module.exports = { sendOrderWebhook };
