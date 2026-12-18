import { listUsers, upsertUser } from '../_shared/db.js';
import { requireRole, jsonResponse } from '../_shared/auth.js';

export async function onRequestGet(context) {
  const auth = await requireRole(context, 'admin');
  if (auth.response) return auth.response;
  try {
    return jsonResponse({ ok: true, users: await listUsers(context.env) });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message }, 400);
  }
}

// Alta, cambio de nombre o baja (active: 0) de un revendedor.
export async function onRequestPost(context) {
  const auth = await requireRole(context, 'admin');
  if (auth.response) return auth.response;
  try {
    const body = await context.request.json();
    const user = await upsertUser(context.env, {
      email: body.email,
      name: body.name,
      active: body.active === undefined ? 1 : Number(body.active)
    });
    return jsonResponse({ ok: true, user });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message }, 400);
  }
}
