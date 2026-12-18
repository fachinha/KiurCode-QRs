import { updateSettings } from '../_shared/db.js';
import { requireRole, jsonResponse } from '../_shared/auth.js';

const ALLOWED_KEYS = ['basePage', 'commissionPerCard', 'pricePerCard'];

export async function onRequestPut(context) {
  const auth = await requireRole(context, 'admin');
  if (auth.response) return auth.response;
  try {
    const body = await context.request.json();
    const clean = {};
    for (const k of ALLOWED_KEYS) {
      if (body[k] !== undefined) clean[k] = body[k];
    }
    const settings = await updateSettings(context.env, clean);
    return jsonResponse({ ok: true, settings });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message }, 400);
  }
}
