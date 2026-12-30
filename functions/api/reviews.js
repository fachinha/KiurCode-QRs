import { requireRole, jsonResponse } from '../_shared/auth.js';
import { buildReviewLink } from '../_shared/reviews.js';

// Convierte un link de Google Maps en el link para dejar una reseña.
export async function onRequestPost(context) {
  const auth = await requireRole(context, 'admin', 'reseller');
  if (auth.response) return auth.response;
  try {
    const body = await context.request.json();
    return jsonResponse({ ok: true, ...(await buildReviewLink(body.link)) });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message }, 400);
  }
}
