import test from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_DATA } from '../functions/_shared/seed-data.js';
import { getAllData } from '../functions/_shared/db.js';
import { isLegacyKey } from '../functions/_shared/legacy.js';
import { sheetDateToMs, parseConfigRows, parseHitRows, syncFromSheet, getGoogleAccessToken } from '../functions/_shared/sheet-sync.js';

const AR = 3 * 3600 * 1000;

async function fakeServiceAccount() {
  const { privateKey } = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['sign', 'verify']);
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', privateKey)).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'sync@proyecto.iam.gserviceaccount.com', private_key: pem });
}

// Serial de Google Sheets en hora argentina para una fecha local.
function serialAr(y, mo, d, h, mi, s) {
  return (Date.UTC(y, mo - 1, d, h, mi, s) / 86400000) + 25569;
}

test('QR viejos son del 1 al 80 y las claves raras del Sheet', () => {
  assert.equal(isLegacyKey('QR000001'), true);
  assert.equal(isLegacyKey('QR000080'), true);
  assert.equal(isLegacyKey('QR000081'), false);
  assert.equal(isLegacyKey('casa comida'), true);
});

test('fechas del Sheet: número de serie y texto, en hora argentina', () => {
  const expected = Date.UTC(2026, 11, 20, 17, 24, 10) + AR;
  assert.equal(sheetDateToMs(serialAr(2026, 12, 20, 17, 24, 10)), expected);
  assert.equal(sheetDateToMs('20/12/2026 17:24:10'), expected);
  assert.equal(sheetDateToMs('6/8/2026 8:45:28'), Date.UTC(2026, 7, 6, 8, 45, 28) + AR);
  assert.equal(sheetDateToMs(''), null);
  assert.equal(sheetDateToMs('hola'), null);
});

test('lee la pestaña Config como está en el Sheet (A clave, C link, E local)', () => {
  const rows = [
    ['QR000042', '', 'https://search.google.com/local/writereview?placeid=X', '', 'Concept- Tienda tecnológica', 1],
    ['QR000056', '', 'https://wa.me/5492944586328\u2060', '', '', 1],
    ['QR000081', '', 'https://nuevo.com', '', 'Nuevo', 1],
    ['', '', '', '', '', '']
  ];
  const qrs = parseConfigRows(rows);
  assert.equal(qrs.length, 2);
  assert.equal(qrs[0].place, 'Concept- Tienda tecnológica');
  assert.equal(qrs[1].url, 'https://wa.me/5492944586328');
});

test('lee la pestaña Hits (A clave, B link, C fecha)', () => {
  const hits = parseHitRows([
    ['QR000042', 'https://a.com', serialAr(2026, 12, 20, 17, 24, 10)],
    ['casa comida', '', '13/7/2026 19:46:10'],
    ['QR000044', '', '']
  ]);
  assert.equal(hits.length, 2);
  assert.equal(hits[1].timestamp, INITIAL_DATA.hits[0].timestamp);
});

test('sin variables configuradas no hace nada y lo dice', async () => {
  const r = await syncFromSheet({});
  assert.equal(r.ok, false);
  assert.equal(r.code, 'not_configured');
});

test('la sincronización suma lo que falta, actualiza nombres y no duplica', async () => {
  const sa = await fakeServiceAccount();
  // El Sheet tiene la copia (231) + 160 escaneos nuevos.
  const hitRows = INITIAL_DATA.hits.map(h => {
    const local = new Date(h.timestamp - AR);
    return [h.key, h.url, serialAr(local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate(), local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds())];
  });
  for (let i = 0; i < 160; i++) {
    hitRows.push(['QR000042', 'https://x.com', serialAr(2026, 11, 22, 12, 0, 0) + i / 6]);
  }
  const configRows = [['QR000042', '', 'https://search.google.com/local/writereview?placeid=Concept', '', 'Concept- Tienda tecnológica', 1]];

  const calls = [];
  const fakeFetch = async (url, opts = {}) => {
    calls.push(String(url));
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) {
      assert.match(opts.body, /assertion=[\w-]+\.[\w-]+\.[\w-]+/);
      return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
    }
    assert.equal(opts.headers.Authorization, 'Bearer tok');
    assert.match(String(url), /spreadsheets\/SHEET123\/values:batchGet\?ranges=Config/);
    return new Response(JSON.stringify({ valueRanges: [{ values: configRows }, { values: hitRows }] }), { status: 200 });
  };
  const env = { GOOGLE_SERVICE_ACCOUNT: sa, SHEET_ID: 'SHEET123' };

  const first = await syncFromSheet(env, { fetchImpl: fakeFetch });
  assert.equal(first.ok, true, first.error);
  assert.equal(first.sheetHits, 391);
  assert.equal(first.added, 160);
  assert.equal(first.alreadyThere, 231);

  const data = await getAllData(env);
  assert.equal(data.hits.length, 391);
  assert.equal(data.qrs.find(q => q.key === 'QR000042').place, 'Concept- Tienda tecnológica');
  assert.equal(JSON.parse(data.settings.lastSheetSync).added, 160);

  const second = await syncFromSheet(env, { fetchImpl: fakeFetch });
  assert.equal(second.added, 0);
  assert.equal((await getAllData(env)).hits.length, 391);
});

test('si Google rechaza el acceso, avisa el motivo', async () => {
  const sa = await fakeServiceAccount();
  const fakeFetch = async () => new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid JWT' }), { status: 400 });
  await assert.rejects(() => getGoogleAccessToken(sa, fakeFetch), /Invalid JWT/);
  const r = await syncFromSheet({ GOOGLE_SERVICE_ACCOUNT: sa, SHEET_ID: 'x' }, { fetchImpl: fakeFetch });
  assert.equal(r.ok, false);
  assert.match(r.error, /Invalid JWT/);
});
