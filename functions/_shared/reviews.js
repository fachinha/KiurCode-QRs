// Arma el link para dejar una reseña de Google a partir del link de Google Maps.
//
// El link de un local en Maps trae su identificador como 0xAAAA:0xBBBB, y el
// Place ID (ChIJ...) son esos mismos dos números en otro formato. Por eso no hace
// falta la herramienta de desarrolladores, ni una clave de Google, ni pagar nada.

const SHORT_HOSTS = ['maps.app.goo.gl', 'goo.gl', 'g.co', 'g.page', 'share.google'];
const REVIEW_BASE = 'https://search.google.com/local/writereview?placeid=';
const HOW_TO = 'Abrí el local en Google Maps, tocá Compartir > Copiar link y pegalo acá.';

function isGoogleHost(host) {
  return SHORT_HOSTS.includes(host) || /^([a-z0-9-]+\.)*google\.com(\.[a-z]{2})?$/.test(host);
}

export function placeIdFromFtid(cellHex, cidHex) {
  const bytes = new Uint8Array(20);
  const view = new DataView(bytes.buffer);
  bytes.set([0x0a, 0x12, 0x09]);
  view.setBigUint64(3, BigInt('0x' + cellHex), true);
  bytes[11] = 0x11;
  view.setBigUint64(12, BigInt('0x' + cidHex), true);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeAll(text) {
  let out = String(text);
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(out);
      if (next === out) break;
      out = next;
    } catch { break; }
  }
  return out;
}

function nameFrom(text) {
  const m = /\/maps\/place\/([^/@?]+)/.exec(text) || /[?&]q=([^&,]+)/.exec(text);
  const name = m ? decodeAll(m[1].replace(/\+/g, ' ')).trim() : '';
  return /^[-\d.\s]*$/.test(name) || /^(place_id|cid):/.test(name) ? '' : name.slice(0, 120);
}

// Devuelve { url, name } si el link ya trae lo necesario, o null.
export function reviewFromUrl(rawUrl) {
  const text = decodeAll(rawUrl);
  const u = new URL(rawUrl);

  if (u.hostname === 'g.page' && /^\/r\/[^/]+(\/review)?\/?$/.test(u.pathname)) {
    return { url: `https://g.page/r/${u.pathname.split('/')[2]}/review`, name: '' };
  }
  const direct = /(?:[?&](?:placeid|query_place_id)=|place_id:)([\w-]{20,})/.exec(text);
  if (direct) return { url: REVIEW_BASE + direct[1], name: nameFrom(rawUrl) };

  const ids = new Set([...text.matchAll(/0x([0-9a-f]{1,16}):0x([0-9a-f]{1,16})/gi)].map(m => `${m[1]}:${m[2]}`.toLowerCase()));
  if (ids.size > 1) throw new Error('Ese link tiene más de un lugar. ' + HOW_TO);
  if (ids.size === 0) return null;
  const [cell, cid] = [...ids][0].split(':');
  if (/^0+$/.test(cell) || /^0+$/.test(cid)) return null;
  return { url: REVIEW_BASE + placeIdFromFtid(cell, cid), name: nameFrom(rawUrl) };
}

// Acepta el link solo o el texto entero que copia el celular al compartir.
export async function buildReviewLink(input, fetchImpl = fetch) {
  const found = /https?:\/\/\S+/i.exec(String(input || '').slice(0, 5000));
  if (!found) throw new Error('No encontré un link. ' + HOW_TO);
  let current = found[0];

  for (let hop = 0; hop < 6; hop++) {
    let u;
    try { u = new URL(current); } catch { break; }
    // Solo se siguen links de Google: así nadie usa esto para pedir otras páginas.
    if (u.protocol !== 'https:' || u.port || !isGoogleHost(u.hostname)) {
      throw new Error('Ese link no es de Google Maps. ' + HOW_TO);
    }
    const result = reviewFromUrl(current);
    if (result) return result;

    let next;
    try {
      const res = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(6000) });
      next = res.status >= 300 && res.status < 400 ? res.headers.get('Location') : null;
    } catch {
      throw new Error('Google no respondió. Probá de nuevo en un momento.');
    }
    if (!next) break;
    current = new URL(next, current).toString();
  }
  throw new Error('No pude reconocer el local en ese link. ' + HOW_TO);
}
