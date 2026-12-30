import test from 'node:test';
import assert from 'node:assert/strict';
await import('../public/card-formats.js');
const { cardUrl, sheetLayout, FORMATS } = globalThis.KiurCards;

test('una tarjeta nueva nunca sale con GitHub, vista previa ni localhost', () => {
  for (const base of ['https://fachinha.github.io/QRdinamicos/', 'https://roles-revendedores.kiurcode-qrs.pages.dev/', 'http://localhost:8788/', '', 'cualquier cosa']) {
    assert.equal(cardUrl('QR0001001', base), 'https://kiurcode-qrs.pages.dev/r/QR0001001');
  }
  assert.equal(cardUrl('QR0001001', 'https://qr.ejemplo.com/x'), 'https://qr.ejemplo.com/r/QR0001001');
});

test('todo lo de cada formato entra en la tarjeta, y las tarjetas en la hoja', () => {
  for (const f of FORMATS) {
    assert.ok(f.qr.size >= 20 && f.qr.x >= 0 && f.qr.y >= 0 && f.qr.x + f.qr.size <= f.w && f.qr.y + f.qr.size <= f.h, f.id);
    for (const s of sheetLayout(f)) assert.ok(s.x >= 0 && s.y >= 0 && s.x + f.w <= 210 && s.y + f.h <= 297, f.id);
  }
});
