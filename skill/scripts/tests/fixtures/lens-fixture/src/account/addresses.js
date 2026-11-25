'use strict';
// Saved delivery addresses. A customer may keep several and pick one at checkout.
const { query } = require('../db');

/** The address checkout fills in first: the one marked default, else the newest. */
function defaultAddress(userId) {
  const rows = query('SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC', [userId]);
  return rows[0];
}

/** GET /account/addresses - every address the customer saved, to pick one at checkout. */
function listAddresses(req, res) {
  if (!req.session.userId) return res.status(401).json({ error: 'sign-in-required', message: 'Sign in to see your addresses.', actions: [{ label: 'Sign in', href: '/login' }] });
  res.json({ addresses: query('SELECT * FROM addresses WHERE user_id = ? ORDER BY id DESC', [req.session.userId]) });
}

module.exports = { defaultAddress, listAddresses };
