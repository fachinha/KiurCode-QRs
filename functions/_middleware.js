import { resolveAndRecordHit } from './_shared/db.js';
import { getIdentity, jsonResponse, rejectNonJsonWrite } from './_shared/auth.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

export async function onRequest(context) {
  const { request, env, next, waitUntil } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname;

  // Check if this is a QR redirection request:
  // Either /?k=QR000011 or /r/QR000011 or /api/redirect?k=QR000011
  let qrKey = null;

  if (path.startsWith('/r/')) {
    qrKey = decodeURIComponent(path.slice(3)).trim();
  } else if ((path === '/' || path === '/index.html' || path === '/api/redirect') && url.searchParams.has('k') && url.searchParams.get('dashboard') !== '1') {
    qrKey = url.searchParams.get('k').trim();
  }

  if (qrKey && request.method === 'GET') {
    const wantsText =
      url.searchParams.get('format') === 'text' ||
      path === '/api/redirect' ||
      request.headers.get('sec-fetch-mode') === 'cors' ||
      (request.headers.get('accept') || '').includes('text/plain');

    try {
      const result = await resolveAndRecordHit(env, qrKey, waitUntil);

      if (wantsText) {
        return new Response(result.url || '', {
          status: 200,
          headers: {
            ...CORS_HEADERS,
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store, no-cache, must-revalidate'
          }
        });
      }

      if (result.found && result.url && result.active !== 0) {
        return new Response(null, {
          status: 302,
          headers: {
            'Location': result.url,
            'Cache-Control': 'no-store, no-cache, must-revalidate'
          }
        });
      }

      // Tarjeta sin link (o pausada, o que no existe).
      // Si quien escanea es Lucas o un revendedor con sesión iniciada, va al panel
      // para activarla. Cualquier otra persona ve la página pública de "sin activar".
      const status = !result.found ? 'notfound' : (result.url ? 'paused' : 'unassigned');
      let identity = null;
      try {
        identity = await getIdentity(request, env);
      } catch {
        identity = null;
      }

      const target = identity
        ? new URL('/panel/', request.url)
        : new URL('/sin-activar.html', request.url);
      if (identity) {
        target.searchParams.set('scanned', qrKey);
        target.searchParams.set('status', status);
      } else {
        target.searchParams.set('k', qrKey);
        target.searchParams.set('status', status);
      }

      return new Response(null, {
        status: 302,
        headers: {
          'Location': target.toString(),
          'Cache-Control': 'no-store, no-cache, must-revalidate'
        }
      });
    } catch (err) {
      if (wantsText) {
        return new Response('', { status: 500, headers: CORS_HEADERS });
      }
    }
  }

  // La raíz sin código de tarjeta lleva al panel (que pide login).
  if ((path === '/' || path === '/index.html') && request.method === 'GET') {
    return Response.redirect(new URL('/panel/', request.url).toString(), 302);
  }

  // Toda la API (menos /api/redirect, que es pública) necesita login.
  if (path.startsWith('/api/') && path !== '/api/redirect') {
    const badWrite = rejectNonJsonWrite(request);
    if (badWrite) return badWrite;

    const identity = await getIdentity(request, env).catch(() => null);
    if (!identity) {
      return jsonResponse({ ok: false, error: 'Necesitás iniciar sesión con un mail habilitado.' }, 401);
    }
    context.data = context.data || {};
    context.data.identity = identity;
  }

  const response = await next();
  return response;
}
