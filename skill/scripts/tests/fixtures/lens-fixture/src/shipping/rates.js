'use strict';
// Shipping prices, in cents.
const STANDARD_CENTS = 490;
const EXPRESS_CENTS = 990;
const FREE_STANDARD_OVER_CENTS = 5000;
// Express is free from 40 euros only in the December gift weeks.
const GIFT_WEEKS_FREE_EXPRESS_OVER_CENTS = 4000;

/** Whether `day` falls in the December gift weeks (1 to 20 December). */
const isGiftWeeks = (day) => day.getMonth() === 11 && day.getDate() <= 20;

/** The shipping price in cents for a cart total and a speed, on a given day. */
function shippingCents(totalCents, speed, day = new Date()) {
  if (speed === 'express') return isGiftWeeks(day) && totalCents > GIFT_WEEKS_FREE_EXPRESS_OVER_CENTS ? 0 : EXPRESS_CENTS;
  return totalCents > FREE_STANDARD_OVER_CENTS ? 0 : STANDARD_CENTS;
}

module.exports = { shippingCents };
