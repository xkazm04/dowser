'use strict';
// Gift notes: a short message printed on the packing slip of a parcel sent as a present.
const { run } = require('../db');

const GIFT_NOTE_MAX = 200;

/** Stores a gift note on an order; the packing slip prints it. Longer notes are cut at 200 characters. */
function setGiftNote(orderId, text) {
  const note = String(text).slice(0, GIFT_NOTE_MAX);
  return run('UPDATE orders SET gift_note = ? WHERE id = ?', [note, orderId]);
}

module.exports = { setGiftNote, GIFT_NOTE_MAX };
