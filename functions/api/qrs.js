import {
  upsertQR,
  makeCards,
  markPrinted,
  deleteQR,
  bulkImportQRs,
  seedD1Database,
  assignQRs,
  setCommissionPaid,
  resellerUpdateQR,
  getQR
} from '../_shared/db.js';
import { requireRole, jsonResponse } from '../_shared/auth.js';
import { isLegacyKey } from '../_shared/legacy.js';

const LEGACY_MSG = 'Los QR viejos (QR000001 a QR000080) se editan en el Google Sheet y se sincronizan solos.';

function legacyError() {
  const err = new Error(LEGACY_MSG);
  err.status = 403;
  return err;
}

function errorResponse(err) {
  return jsonResponse({ ok: false, error: err.message }, err.status || 400);
}

// Guardar una tarjeta.
// Admin: puede cambiar cualquier tarjeta.
// Revendedor: solo las suyas, y solo link, comercio, contacto y forma de pago.
export async function onRequestPut(context) {
  const auth = await requireRole(context, 'admin', 'reseller');
  if (auth.response) return auth.response;
  try {
    const body = await context.request.json();
    if (isLegacyKey(body.key)) throw legacyError();
    if (auth.identity.role === 'reseller') {
      const qr = await resellerUpdateQR(context.env, auth.identity, body);
      return jsonResponse({ ok: true, qr });
    }
    await upsertQR(context.env, body);
    const qr = context.env?.DB ? await getQR(context.env, body.key) : body;
    return jsonResponse({ ok: true, qr });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function onRequestPost(context) {
  const auth = await requireRole(context, 'admin', 'reseller');
  if (auth.response) return auth.response;
  try {
    const body = await context.request.json();
    const action = body.action || 'add';
    const isAdmin = auth.identity.role === 'admin';

    // Lo único que puede hacer un revendedor acá: fabricar tarjetas para él y
    // anotar que las imprimió. El resto es solo del admin.
    if (action === 'make') {
      const created = await makeCards(context.env, {
        count: body.count,
        resellerEmail: isAdmin ? body.reseller_email : auth.identity.email,
        max: 50
      });
      return jsonResponse({ ok: true, created });
    }

    if (action === 'printed') {
      return jsonResponse({ ok: true, ...(await markPrinted(context.env, auth.identity, body.keys)) });
    }

    if (!isAdmin) return jsonResponse({ ok: false, error: 'No tenés permiso para hacer esto.' }, 403);

    if (action === 'batch') {
      const created = await makeCards(context.env, { count: body.count || 10 });
      return jsonResponse({ ok: true, created });
    }

    if (action === 'import') {
      const res = await bulkImportQRs(context.env, body.qrs || []);
      return jsonResponse({ ok: true, ...res });
    }

    if (action === 'assign') {
      const res = await assignQRs(context.env, body.keys || [], body.reseller_email || '');
      return jsonResponse({ ok: true, ...res });
    }

    if (action === 'commission') {
      const res = await setCommissionPaid(context.env, body.keys || [], body.paid !== false);
      return jsonResponse({ ok: true, ...res });
    }

    if (action === 'reset_seed') {
      // Pisa la base con los datos de ejemplo. Pide confirmación explícita.
      if (body.confirm !== 'BORRAR') throw new Error('Para restaurar la base mandá confirm: "BORRAR".');
      if (context.env?.DB) {
        await seedD1Database(context.env.DB);
      }
      return jsonResponse({ ok: true });
    }

    if (isLegacyKey(body.key)) throw legacyError();
    await upsertQR(context.env, body);
    const qr = context.env?.DB ? await getQR(context.env, body.key) : body;
    return jsonResponse({ ok: true, qr });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function onRequestDelete(context) {
  const auth = await requireRole(context, 'admin');
  if (auth.response) return auth.response;
  try {
    const url = new URL(context.request.url);
    let key = url.searchParams.get('key');
    if (!key) {
      const body = await context.request.json().catch(() => ({}));
      key = body.key;
    }
    if (!key) throw new Error('Falta la clave del QR a eliminar');
    if (isLegacyKey(key)) throw legacyError();
    const res = await deleteQR(context.env, key);
    return jsonResponse({ ok: true, ...res });
  } catch (err) {
    return errorResponse(err);
  }
}
