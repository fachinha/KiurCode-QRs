// ==========================================================================
// Login y roles (admin / revendedor) con Cloudflare Access
// --------------------------------------------------------------------------
// Cloudflare Access pide el login (código por mail o Google) y le pasa a la
// app un token firmado (JWT). Acá lo verificamos nosotros con WebCrypto, sin
// dependencias, y decidimos el rol:
//   - admin:      el mail está en la variable ADMIN_EMAILS (separados por coma)
//   - revendedor: el mail está activo en la tabla `users`
//   - cualquier otro: sin acceso (403)
//
// Variables de entorno (Cloudflare Pages > Settings > Variables):
//   ACCESS_TEAM_DOMAIN  ej: kiurcode.cloudflareaccess.com
//   ACCESS_AUD          el "Application Audience (AUD) Tag" de la app de Access
//   ADMIN_EMAILS        ej: tu@mail.com,otro@mail.com
//   DEV_AUTH_EMAIL      SOLO para correr local (server.js). Nunca en Cloudflare.
//
// Si ACCESS_TEAM_DOMAIN o ACCESS_AUD faltan, nadie entra (falla cerrado).
// ==========================================================================

import { ensureD1Initialized } from './db.js';
import { ADMIN_VENDOR_CODE } from './legacy.js';

const CERTS_CACHE_MS = 60 * 60 * 1000;
let certsCache = { url: '', fetchedAt: 0, keys: {} };

function b64urlToBytes(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function b64urlToJson(str) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(str)));
}

export function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function teamBaseUrl(env) {
  let domain = String(env.ACCESS_TEAM_DOMAIN || '').trim().replace(/\/+$/, '');
  if (!domain) return '';
  if (!/^https:\/\//.test(domain)) domain = 'https://' + domain.replace(/^http:\/\//, '');
  return domain;
}

async function getSigningKey(env, kid, forceRefresh = false) {
  const certsUrl = teamBaseUrl(env) + '/cdn-cgi/access/certs';
  const fresh = certsCache.url === certsUrl && Date.now() - certsCache.fetchedAt < CERTS_CACHE_MS;
  if (!fresh || forceRefresh || !certsCache.keys[kid]) {
    const res = await fetch(certsUrl);
    if (!res.ok) throw new Error('No se pudieron leer las llaves de Access');
    const body = await res.json();
    const keys = {};
    for (const jwk of body.keys || []) {
      if (!jwk.kid) continue;
      keys[jwk.kid] = await crypto.subtle.importKey(
        'jwk',
        { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
      );
    }
    certsCache = { url: certsUrl, fetchedAt: Date.now(), keys };
  }
  return certsCache.keys[kid] || null;
}

export async function verifyAccessJwt(token, env) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;

  let header;
  let payload;
  try {
    header = b64urlToJson(parts[0]);
    payload = b64urlToJson(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;

  let key = await getSigningKey(env, header.kid);
  if (!key) key = await getSigningKey(env, header.kid, true);
  if (!key) return null;

  const data = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), data);
  if (!ok) return null;

  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(String(env.ACCESS_AUD).trim())) return null;
  if (payload.iss !== teamBaseUrl(env)) return null;
  if (typeof payload.exp !== 'number' || payload.exp < now) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > now + 60) return null;

  const email = normalizeEmail(payload.email);
  return email ? { email } : null;
}

function adminList(env) {
  return String(env.ADMIN_EMAILS || '')
    .split(',')
    .map(normalizeEmail)
    .filter(Boolean);
}

// Devuelve { email, role: 'admin' | 'reseller', name } o null si no hay acceso.
export async function getIdentity(request, env) {
  let email = '';

  const accessConfigured = Boolean(String(env.ACCESS_TEAM_DOMAIN || '').trim() && String(env.ACCESS_AUD || '').trim());
  if (accessConfigured) {
    const token =
      request.headers.get('Cf-Access-Jwt-Assertion') ||
      parseCookies(request.headers.get('Cookie')).CF_Authorization ||
      '';
    if (!token) return null;
    try {
      const verified = await verifyAccessJwt(token, env);
      if (!verified) return null;
      email = verified.email;
    } catch {
      return null;
    }
  } else if (env.DEV_AUTH_EMAIL) {
    // Modo local: server.js simula el login con este mail.
    email = normalizeEmail(env.DEV_AUTH_EMAIL);
  } else {
    return null;
  }

  if (adminList(env).includes(email)) {
    return { email, role: 'admin', name: '', vendor_code: ADMIN_VENDOR_CODE };
  }

  const db = env.DB;
  if (!db) return null;
  await ensureD1Initialized(db);
  const row = await db.prepare(`SELECT email, name, active, vendor_code FROM users WHERE email = ?`).bind(email).first();
  if (row && Number(row.active) === 1) {
    return { email, role: 'reseller', name: row.name || '', vendor_code: row.vendor_code || '' };
  }
  return null;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};

export function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

// Uso en cada endpoint:
//   const auth = await requireRole(context, 'admin');
//   if (auth.response) return auth.response;
export async function requireRole(context, ...roles) {
  const identity = context.data?.identity !== undefined
    ? context.data.identity
    : await getIdentity(context.request, context.env);

  if (!identity) {
    return { response: jsonResponse({ ok: false, error: 'Necesitás iniciar sesión con un mail habilitado.' }, 401) };
  }
  if (roles.length > 0 && !roles.includes(identity.role)) {
    return { response: jsonResponse({ ok: false, error: 'No tenés permiso para hacer esto.' }, 403) };
  }
  return { identity };
}

// Evita que otra página use la sesión del usuario para mandar cambios.
export function rejectNonJsonWrite(request) {
  if (['POST', 'PUT', 'DELETE'].includes(request.method)) {
    const type = request.headers.get('Content-Type') || '';
    if (!type.toLowerCase().includes('application/json')) {
      return jsonResponse({ ok: false, error: 'Formato inválido.' }, 415);
    }
  }
  return null;
}
