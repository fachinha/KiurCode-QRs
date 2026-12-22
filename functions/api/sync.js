import { syncFromSheet } from '../_shared/sheet-sync.js';
import { requireRole } from '../_shared/auth.js';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

// "Sincronizar ahora": hace lo mismo que el Worker programado.
// Solo lee el Sheet y suma lo que falte, así que repetirlo no duplica nada.
export async function onRequestPost(context) {
  const auth = await requireRole(context, 'admin');
  if (auth.response) return auth.response;
  const result = await syncFromSheet(context.env);
  const status = result.ok ? 200 : (result.code === 'not_configured' ? 501 : 502);
  return new Response(JSON.stringify(result), { status, headers: JSON_HEADERS });
}
