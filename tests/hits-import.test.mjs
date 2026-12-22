import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { INITIAL_DATA } from '../functions/_shared/seed-data.js';
import { planHitsImport, importHits } from '../functions/_shared/db.js';

const require = createRequire(import.meta.url);
const { parseSheetHits, parseSheetDate } = require('../public/hits-import.js');

const pad = n => String(n).padStart(2, '0');
function arText(ms, { seconds = true, iso = false } = {}) {
  const d = new Date(ms - 3 * 3600 * 1000);
  if (iso) return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const base = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return seconds ? `${base}:${pad(d.getUTCSeconds())}` : base;
}

// El Sheet tiene todo lo de la copia (231) más 160 escaneos posteriores al 20/11.
function fakeSheet() {
  const rows = INITIAL_DATA.hits.map(h => ({ key: h.key, url: h.url, ts: h.timestamp }));
  const start = Date.UTC(2026, 10, 22, 15, 0, 0); // 22/11 12:00 en Argentina
  const keys = ['QR000042', 'QR000044', 'QR000059', 'QR000016', 'QR000051'];
  for (let i = 0; i < 160; i++) rows.push({ key: keys[i % keys.length], url: 'https://ejemplo.com/x', ts: start + i * 4 * 3600 * 1000 + (i % 3) * 1000 });
  return rows;
}

test('lee fechas del Sheet como hora de Argentina', () => {
  assert.equal(parseSheetDate('20/12/2026 17:24:10'), Date.UTC(2026, 11, 20, 20, 24, 10));
  assert.equal(parseSheetDate('2026-12-20 17:24:10'), Date.UTC(2026, 11, 20, 20, 24, 10));
  assert.equal(parseSheetDate('20/12/2026 17:24'), Date.UTC(2026, 11, 20, 20, 24, 0));
  assert.equal(parseSheetDate('12/20/2026 17:24:10'), Date.UTC(2026, 11, 20, 20, 24, 10));
  assert.equal(parseSheetDate('2026-12-20T20:24:10.000Z'), Date.UTC(2026, 11, 20, 20, 24, 10));
  assert.equal(parseSheetDate('Fecha'), null);
  assert.equal(parseSheetDate('QR000042'), null);
});

test('lee CSV con encabezado, comillas y cualquier orden de columnas', () => {
  const csv = [
    'Key,URL,Fecha',
    'QR000042,"https://a.com/?x=1,2",20/12/2026 17:24:10',
    '20/12/2026 17:25:00,QR000044,https://b.com',
    'QR000059,,19/12/2026 12:30:05',
    ',,',
    'casa comida,https://maps.app.goo.gl/x,2026-07-13 19:46:10'
  ].join('\n');
  const { hits, skipped } = parseSheetHits(csv);
  assert.equal(hits.length, 4);
  assert.equal(skipped, 2); // el encabezado y la fila de comas vacías
  assert.equal(hits[0].key, 'QR000042');
  assert.equal(hits[0].url, 'https://a.com/?x=1,2');
  assert.equal(hits[0].dateTime, '20/12/2026 17:24');
  assert.equal(hits[0].date, '2026-12-20');
  assert.equal(hits[1].key, 'QR000044');
  assert.equal(hits[2].url, '');
  assert.equal(hits[3].key, 'casa comida');
});

test('lee filas copiadas del Sheet (con tabs)', () => {
  const { hits } = parseSheetHits('QR000042\thttps://a.com\t20/12/2026 17:24:10\nQR000044\t\t17/12/2026 12:21:00');
  assert.equal(hits.length, 2);
  assert.equal(hits[1].dateTime, '17/12/2026 12:21');
});

for (const [name, opts] of [['con segundos', {}], ['sin segundos', { seconds: false }], ['formato ISO', { iso: true }]]) {
  test(`importar el Sheet completo deja 391 escaneos y no duplica (${name})`, () => {
    const sheet = fakeSheet();
    const csv = 'Key,URL,Fecha\n' + sheet.map(r => `${r.key},${r.url},${arText(r.ts, opts)}`).join('\n');
    const { hits } = parseSheetHits(csv);
    assert.equal(hits.length, 391);

    const db = INITIAL_DATA.hits.map(h => ({ key: h.key, timestamp: h.timestamp }));
    const first = planHitsImport(db, hits);
    assert.equal(first.toInsert.length, 160);
    assert.equal(first.alreadyThere, 231);

    const after = db.concat(first.toInsert);
    assert.equal(after.length, 391);
    const second = planHitsImport(after, hits);
    assert.equal(second.toInsert.length, 0);
  });
}

test('escaneos repetidos en el mismo minuto se cuentan todos', () => {
  const ts = Date.UTC(2026, 11, 20, 20, 24, 0);
  const incoming = [0, 1, 2].map(i => ({ key: 'QR000042', timestamp: ts + i * 1000 }));
  const { toInsert, alreadyThere } = planHitsImport([{ key: 'QR000042', timestamp: ts }], incoming);
  assert.equal(alreadyThere, 1);
  assert.equal(toInsert.length, 2);
});

test('importHits sin D1 suma a la memoria y guarda fecha argentina', async () => {
  const res = await importHits({}, [{ key: 'QR000042', url: 'https://a.com', timestamp: Date.UTC(2026, 11, 20, 20, 24, 10) }]);
  assert.deepEqual(res, { added: 1, alreadyThere: 0 });
  const again = await importHits({}, [{ key: 'QR000042', url: 'https://a.com', timestamp: Date.UTC(2026, 11, 20, 20, 24, 10) }]);
  assert.deepEqual(again, { added: 0, alreadyThere: 1 });
});

test('rechaza datos que no son lista', async () => {
  await assert.rejects(() => importHits({}, 'hola'));
});
