'use strict';
// Password reset: an e-mailed link with a one-time token, valid for one hour.
const crypto = require('node:crypto');
const { query, run } = require('../db');

const RESET_TTL_MS = 60 * 60 * 1000;

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

/** A new reset token for a user; only its hash is stored. */
function makeResetToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO password_resets (user_id, token_hash, created_at) VALUES (?, ?, ?)', [userId, hash(token), new Date().toISOString()]);
  return token;
}

/** The stored reset for a token, when it exists and is younger than an hour. */
function liveReset(token) {
  const [row] = query('SELECT user_id, created_at FROM password_resets WHERE token_hash = ?', [hash(String(token))]);
  return row && Date.now() - Date.parse(row.created_at) <= RESET_TTL_MS ? row : undefined;
}

/** GET /account/reset/check?token= - whether a reset link can still be used. */
function checkResetLink(req, res) {
  const token = new URL(req.url, 'http://localhost').searchParams.get('token');
  if (!liveReset(token)) return res.status(410).json({ error: 'expired' });
  res.json({ ok: true });
}

/** POST /account/reset {token, password} - sets the new password and uses up the link. */
function resetPassword(req, res) {
  const row = liveReset(req.body.token);
  if (!row) return res.status(410).json({ error: 'expired' });
  run('UPDATE users SET password_hash = ? WHERE id = ?', [hash(String(req.body.password)), row.user_id]);
  run('DELETE FROM password_resets WHERE user_id = ?', [row.user_id]);
  res.json({ ok: true });
}

module.exports = { makeResetToken, checkResetLink, resetPassword };
