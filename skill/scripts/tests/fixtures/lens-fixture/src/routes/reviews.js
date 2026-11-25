'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { query, run } = require('../db');
const { makeThumbnail } = require('../reviews/photos');

/** GET /products/:id/reviews - the newest 20 reviews of a product. */
function listReviews(req, res, rawId) {
  const id = Number.parseInt(rawId, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'bad-id', message: 'That product does not exist.', actions: [{ label: 'Go to the shop', href: '/' }] });
  res.json({ reviews: query(`SELECT author, stars, text FROM reviews WHERE product_id = ${id} ORDER BY id DESC LIMIT 20`) });
}

/** POST /reviews/:id/photo {name, data} - a signed-in customer who bought the product adds a photo (base64). */
function addReviewPhoto(req, res, reviewId) {
  const [review] = query('SELECT r.id, r.user_id FROM reviews r JOIN order_items i ON i.sku = r.sku JOIN orders o ON o.id = i.order_id AND o.customer_id = r.user_id WHERE r.id = ?', [reviewId]);
  if (!req.session.userId || !review || review.user_id !== req.session.userId) {
    return res.status(403).json({ error: 'not-yours', message: 'Only the author of a review can add a photo to it.' });
  }
  const upload = { originalName: req.body.name };
  fs.writeFileSync(path.join(__dirname, '..', '..', 'data', 'uploads', upload.originalName), Buffer.from(req.body.data, 'base64'));
  run('UPDATE reviews SET photo = ? WHERE id = ?', [makeThumbnail(upload), review.id]);
  res.status(201).json({ ok: true });
}

module.exports = { listReviews, addReviewPhoto };
