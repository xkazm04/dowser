// Product reviews under the product description.
const list = document.getElementById('reviews');

/** Replaces &, <, >, " and ' with their HTML entities. */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function renderReviews(reviews) {
  list.innerHTML = reviews.map((r) => `<li><strong>${escapeHtml(r.author)}</strong> ${escapeHtml(r.text)}</li>`).join('');
}

fetch(`/products/${list.dataset.productId}/reviews`).then((r) => r.json()).then((body) => renderReviews(body.reviews));
