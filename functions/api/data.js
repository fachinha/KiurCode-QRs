import { getAllData } from '../_shared/db.js';
import { requireRole, jsonResponse } from '../_shared/auth.js';

export async function onRequestGet(context) {
  const auth = await requireRole(context, 'admin', 'reseller');
  if (auth.response) return auth.response;
  try {
    const data = await getAllData(context.env, auth.identity);
    return jsonResponse(data);
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  }
}
