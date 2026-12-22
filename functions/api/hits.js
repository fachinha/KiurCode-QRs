import { deleteHit, importHits, resolveAndRecordHit } from '../_shared/db.js';
import { requireRole, jsonResponse } from '../_shared/auth.js';

export async function onRequestPost(context) {
  const auth = await requireRole(context, 'admin');
  if (auth.response) return auth.response;
  try {
    const body = await context.request.json();
    if (body.action === 'import') {
      const imported = await importHits(context.env, body.hits);
      return jsonResponse({ ok: true, ...imported });
    }
    const res = await resolveAndRecordHit(context.env, body.key, context.waitUntil);
    return jsonResponse({ ok: true, ...res });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message }, 400);
  }
}

export async function onRequestDelete(context) {
  const auth = await requireRole(context, 'admin');
  if (auth.response) return auth.response;
  try {
    const url = new URL(context.request.url);
    let id = url.searchParams.get('id');
    if (!id) {
      const body = await context.request.json().catch(() => ({}));
      id = body.id;
    }
    if (!id) throw new Error('Falta el ID del hit a eliminar');
    const res = await deleteHit(context.env, id);
    return jsonResponse({ ok: true, ...res });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message }, 400);
  }
}
