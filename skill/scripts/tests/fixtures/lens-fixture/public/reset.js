// The password reset page: the link in the e-mail carries a one-time token.
const token = new URLSearchParams(location.search).get('token');
const form = document.getElementById('reset-form');
const expired = document.getElementById('reset-expired');

async function checkLink() {
  const res = await fetch(`/account/reset/check?token=${encodeURIComponent(token ?? '')}`);
  if (res.status === 410) {
    form.hidden = true;
    expired.hidden = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = document.getElementById('new-password').value;
  const res = await fetch('/account/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) });
  if (res.ok) location.href = '/login?reset=1';
});

checkLink();
