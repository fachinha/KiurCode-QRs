import { requireRole, jsonResponse } from '../_shared/auth.js';

export async function onRequestGet(context) {
  const auth = await requireRole(context, 'admin', 'reseller');
  if (auth.response) return auth.response;
  const { email, role, name } = auth.identity;
  return jsonResponse({ ok: true, me: { email, role, name } });
}
