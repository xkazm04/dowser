# Order webhooks

The shop can tell your accounting or fulfilment system about each paid order. Set
`PEBBLE_WEBHOOK_URL` and `PEBBLE_WEBHOOK_SECRET`; the shop then POSTs the order as JSON to that URL
within a minute of payment.

## Checking the signature

Every request carries an `X-Pebble-Signature` header: the hex HMAC-SHA1 of the raw request body,
keyed with your secret. Check it before you trust the body:

```js
const crypto = require('node:crypto');

const expected = crypto.createHmac('sha1', process.env.PEBBLE_WEBHOOK_SECRET).update(rawBody).digest('hex');
if (req.headers['x-pebble-signature'] !== expected) return res.status(401).end();
```

Answer `2xx` within 10 seconds. Any other answer is retried three times, one minute apart.
