// Sincronización con el Google Sheet viejo ("QRs DINAMICOS").
// Solo LEE el Sheet (permiso de lectura de una cuenta de servicio): no cambia
// nada allá, así que los QR impresos siguen redirigiendo igual que siempre.
//
// Trae:
//  - Config (A=clave, C=destino, E=local) de los QR viejos, para que la página
//    muestre los mismos nombres y links.
//  - Hits (A=clave, B=destino, C=fecha) y suma los escaneos que falten.
//
// Variables (en Cloudflare, nunca en el repo):
//  - GOOGLE_SERVICE_ACCOUNT: el JSON de la cuenta de servicio (secreto).
//  - SHEET_ID: el id del Sheet (lo que va entre /d/ y /edit en su link).
import { importHits, bulkImportQRs, updateSettings, sanitizeText, sanitizeUrl } from './db.js';
import { isLegacyKey } from './legacy.js';

const AR_OFFSET_MS = -3 * 60 * 60 * 1000;
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

function base64UrlFromBytes(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlFromText(text) {
  return base64UrlFromBytes(new TextEncoder().encode(text));
}

function pemToDer(pem) {
  const body = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export async function getGoogleAccessToken(serviceAccountJson, fetchImpl = fetch, nowMs = Date.now()) {
  const sa = typeof serviceAccountJson === 'string' ? JSON.parse(serviceAccountJson) : serviceAccountJson;
  if (!sa || !sa.client_email || !sa.private_key) {
    throw new Error('La cuenta de servicio no tiene client_email o private_key');
  }
  const iat = Math.floor(nowMs / 1000);
  const header = base64UrlFromText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64UrlFromText(JSON.stringify({
    iss: sa.client_email,
    scope: SHEETS_SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat,
    exp: iat + 3600
  }));
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`));
  const jwt = `${header}.${claims}.${base64UrlFromBytes(new Uint8Array(signature))}`;

  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${jwt}`
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`Google no dio acceso (${res.status}): ${data.error_description || data.error || 'sin detalle'}`);
  }
  return data.access_token;
}

// Fecha del Sheet -> timestamp. Con SERIAL_NUMBER, Google devuelve días desde
// 30/12/1899 en la hora del Sheet (Argentina). Si la celda es texto, se lee
// como d/m/aaaa h:mm:ss o aaaa-mm-dd hh:mm:ss.
export function sheetDateToMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const localAsUtc = Math.round((value - 25569) * 86400000);
    return localAsUtc - AR_OFFSET_MS;
  }
  const text = String(value ?? '').trim();
  let m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  let y, mo, d, h, mi, s;
  if (m) {
    [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  } else {
    m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!m) return null;
    [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  h = Number(m[4] || 0); mi = Number(m[5] || 0); s = Number(m[6] || 0);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  return Date.UTC(y, mo - 1, d, h, mi, s) - AR_OFFSET_MS;
}

export function parseConfigRows(rows, legacyMax) {
  const out = [];
  for (const row of rows || []) {
    const key = sanitizeText(row[0]);
    if (!/^QR\d+$/i.test(key) || !isLegacyKey(key, legacyMax)) continue;
    out.push({ key, url: sanitizeUrl(row[2]), place: sanitizeText(row[4]) });
  }
  return out;
}

export function parseHitRows(rows) {
  const out = [];
  for (const row of rows || []) {
    const key = sanitizeText(row[0]);
    const timestamp = sheetDateToMs(row[2]);
    if (!key || timestamp === null) continue;
    out.push({ key, url: sanitizeUrl(row[1]), timestamp });
  }
  return out;
}

export async function fetchSheetData(env, fetchImpl = fetch) {
  if (!env?.GOOGLE_SERVICE_ACCOUNT || !env?.SHEET_ID) {
    const err = new Error('Falta configurar GOOGLE_SERVICE_ACCOUNT y SHEET_ID en Cloudflare');
    err.code = 'not_configured';
    throw err;
  }
  const token = await getGoogleAccessToken(env.GOOGLE_SERVICE_ACCOUNT, fetchImpl);
  const params = new URLSearchParams();
  params.append('ranges', 'Config!A3:F');
  params.append('ranges', 'Hits!A1:C');
  params.set('valueRenderOption', 'UNFORMATTED_VALUE');
  params.set('dateTimeRenderOption', 'SERIAL_NUMBER');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.SHEET_ID)}/values:batchGet?${params}`;
  const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`No se pudo leer el Sheet (${res.status}): ${data?.error?.message || 'sin detalle'}`);
  }
  const ranges = data.valueRanges || [];
  return {
    configRows: (ranges[0] && ranges[0].values) || [],
    hitRows: (ranges[1] && ranges[1].values) || []
  };
}

export async function syncFromSheet(env, { fetchImpl = fetch, legacyMax } = {}) {
  const startedAt = Date.now();
  try {
    const { configRows, hitRows } = await fetchSheetData(env, fetchImpl);
    const qrs = parseConfigRows(configRows, legacyMax);
    const hits = parseHitRows(hitRows);
    if (qrs.length > 0) await bulkImportQRs(env, qrs);
    const imported = await importHits(env, hits);
    const result = {
      ok: true,
      at: startedAt,
      qrs: qrs.length,
      sheetHits: hits.length,
      added: imported.added,
      alreadyThere: imported.alreadyThere
    };
    await updateSettings(env, { lastSheetSync: JSON.stringify(result) });
    return result;
  } catch (err) {
    const result = { ok: false, at: startedAt, error: err.message, code: err.code || 'error' };
    if (err.code !== 'not_configured') {
      await updateSettings(env, { lastSheetSync: JSON.stringify(result) }).catch(() => {});
    }
    return result;
  }
}
