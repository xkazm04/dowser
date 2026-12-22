// The coupon field on the cart page.
const couponForm = document.getElementById('coupon-form');
const couponInput = document.getElementById('coupon-code');

async function applyCoupon(event) {
  event.preventDefault();
  const res = await fetch('/cart/coupon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: couponInput.value }) });
  if (res.ok) {
    location.reload();
    return;
  }
  couponInput.value = '';
}

couponForm.addEventListener('submit', applyCoupon);
