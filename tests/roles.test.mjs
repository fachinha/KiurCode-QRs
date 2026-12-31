// Pruebas de la rama roles-revendedores, con D1 de mentira y JWT de Access firmados acá.
import assert from 'node:assert/strict';
const REPO = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const { LocalD1 } = await import(REPO + '/scripts/local-d1.mjs');
const { handle } = await import(REPO + '/scripts/local-pages.mjs');
const db = await import(REPO + '/functions/_shared/db.js');

const TEAM = 'https://kiurtest.cloudflareaccess.com';
const AUD = 'aud-test-123';
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', publicKey);
const other = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (String(url) === TEAM + '/cdn-cgi/access/certs') {
    return new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256' }] }), { status: 200 });
  }
  return realFetch(url, opts);
};

const b64u = buf => Buffer.from(buf).toString('base64url');
async function token(email, { aud = AUD, iss = TEAM, exp = Math.floor(Date.now() / 1000) + 3600, key = privateKey } = {}) {
  const h = b64u(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }));
  const p = b64u(JSON.stringify({ email, aud: [aud], iss, exp, iat: Math.floor(Date.now() / 1000) }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(h + '.' + p));
  return h + '.' + p + '.' + b64u(sig);
}

db._resetInitForTests();
const env = { DB: new LocalD1(':memory:'), ACCESS_TEAM_DOMAIN: 'kiurtest.cloudflareaccess.com', ACCESS_AUD: AUD, ADMIN_EMAILS: 'Lucas@Test.com' };
const base = 'https://qrs.test';

async function call(method, path, { as, cookie, body, headers = {} } = {}) {
  const h = { ...headers };
  if (as) h['Cf-Access-Jwt-Assertion'] = await token(as);
  if (cookie) h['Cookie'] = 'CF_Authorization=' + cookie;
  if (body !== undefined && !h['Content-Type']) h['Content-Type'] = 'application/json';
  const res = await handle(new Request(base + path, { method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)), redirect: 'manual' }), env);
  let json = null;
  const ct = res.headers.get('Content-Type') || '';
  if (ct.includes('json')) json = await res.json();
  return { status: res.status, location: res.headers.get('Location'), json, res };
}

let passed = 0;
async function t(name, fn) {
  await fn();
  passed++;
  console.log('ok -', name);
}

const ADMIN = 'lucas@test.com';
const SOFI = 'sofi@test.com';
const JUAN = 'juan@test.com';

await t('sin login la API responde 401', async () => {
  for (const [m, p, body] of [['GET', '/api/data'], ['PUT', '/api/qrs', { key: 'QR0001000', url: 'https://x.com' }], ['POST', '/api/qrs', { action: 'batch' }], ['PUT', '/api/settings', { basePage: 'x' }], ['GET', '/api/users'], ['DELETE', '/api/qrs?key=QR000001', {}]]) {
    const r = await call(m, p, { body });
    assert.equal(r.status, 401, m + ' ' + p);
  }
});

await t('token falso, vencido, de otra app u otra llave: 401', async () => {
  const bad = [
    'abc.def.ghi',
    await token(ADMIN, { exp: Math.floor(Date.now() / 1000) - 10 }),
    await token(ADMIN, { aud: 'otra-app' }),
    await token(ADMIN, { iss: 'https://otro.cloudflareaccess.com' }),
    await token(ADMIN, { key: other.privateKey })
  ];
  for (const tok of bad) {
    const r = await call('GET', '/api/data', { headers: { 'Cf-Access-Jwt-Assertion': tok } });
    assert.equal(r.status, 401);
  }
});

await t('mail con login pero no habilitado: 401', async () => {
  const r = await call('GET', '/api/data', { as: 'cualquiera@test.com' });
  assert.equal(r.status, 401);
});

await t('admin entra (mail sin importar mayúsculas), ve las 80 viejas marcadas legado', async () => {
  const r = await call('GET', '/api/data', { as: ADMIN });
  assert.equal(r.status, 200);
  assert.equal(r.json.me.role, 'admin');
  assert.equal(r.json.qrs.length, 80);
  assert.ok(r.json.qrs.every(q => Number(q.legacy) === 1));
  assert.ok(Array.isArray(r.json.users));
});

await t('admin con cookie CF_Authorization también entra', async () => {
  const r = await call('GET', '/api/me', { cookie: await token(ADMIN) });
  assert.equal(r.status, 200);
  assert.equal(r.json.me.role, 'admin');
});

await t('escritura sin JSON se rechaza (415)', async () => {
  const r = await call('POST', '/api/qrs', { as: ADMIN, body: '{"action":"batch"}', headers: { 'Content-Type': 'text/plain' } });
  assert.equal(r.status, 415);
});

await t('admin crea 10 tarjetas nuevas y 2 revendedores', async () => {
  const b = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'batch', count: 10 } });
  assert.equal(b.json.created[0].key, 'QR0001000');
  assert.equal((await call('POST', '/api/users', { as: ADMIN, body: { email: 'Sofi@Test.com', name: 'Sofi' } })).json.ok, true);
  assert.equal((await call('POST', '/api/users', { as: ADMIN, body: { email: JUAN, name: 'Juan' } })).json.ok, true);
  const bad = await call('POST', '/api/users', { as: ADMIN, body: { email: 'no-es-mail', name: 'x' } });
  assert.equal(bad.status, 400);
});

await t('asignar: no deja dar tarjetas viejas ni a alguien que no existe', async () => {
  const r = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'assign', keys: ['QR0001000', 'QR0002000', 'QR0003000', 'QR000005', 'QR999999'], reseller_email: SOFI } });
  assert.deepEqual(r.json.assigned, ['QR0001000', 'QR0002000', 'QR0003000']);
  assert.equal(r.json.skipped.length, 2);
  const r2 = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'assign', keys: ['QR0004000'], reseller_email: JUAN } });
  assert.deepEqual(r2.json.assigned, ['QR0004000']);
  const r3 = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'assign', keys: ['QR0005000'], reseller_email: 'nadie@test.com' } });
  assert.equal(r3.status, 400);
});

await t('revendedora ve solo sus 3 tarjetas, sin datos de otros ni lista de usuarios', async () => {
  const r = await call('GET', '/api/data', { as: SOFI });
  assert.equal(r.json.me.role, 'reseller');
  assert.deepEqual(r.json.qrs.map(q => q.key), ['QR0001000', 'QR0002000', 'QR0003000']);
  assert.equal(r.json.users, undefined);
  assert.deepEqual(Object.keys(r.json.settings).sort(), ['basePage']);
  assert.deepEqual(r.json.prices, { 1: 20000, 2: 35000, 3: 50000, 4: 65000 });
  assert.equal(r.json.hits.length, 0);
});

await t('revendedora no puede hacer cosas de admin (403)', async () => {
  for (const [m, p, body] of [
    ['POST', '/api/qrs', { action: 'batch' }],
    ['POST', '/api/qrs', { action: 'assign', keys: ['QR0005000'], reseller_email: SOFI }],
    ['POST', '/api/qrs', { action: 'commission', keys: ['QR0001000'] }],
    ['POST', '/api/qrs', { action: 'reset_seed', confirm: 'BORRAR' }],
    ['DELETE', '/api/qrs?key=QR0001000', {}],
    ['DELETE', '/api/hits?id=1', {}],
    ['PUT', '/api/settings', { basePage: 'https://malo.com/' }],
    ['GET', '/api/users'],
    ['POST', '/api/users', { email: 'amigo@test.com', name: 'x' }]
  ]) {
    const r = await call(m, p, { as: SOFI, body });
    assert.equal(r.status, 403, m + ' ' + p + ' ' + JSON.stringify(body));
  }
});

await t('revendedora no puede tocar tarjetas ajenas ni viejas', async () => {
  assert.equal((await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0004000', url: 'https://x.com', place: 'X' } })).status, 403);
  assert.equal((await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR000010', url: 'https://x.com', place: 'X' } })).status, 403);
  assert.equal((await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0005000', url: 'https://x.com', place: 'X' } })).status, 403);
});

await t('tarjeta sin activar: el público ve la página pública, no el panel', async () => {
  const r = await call('GET', '/r/QR0001000');
  assert.equal(r.status, 302);
  assert.equal(r.location, base + '/sin-activar.html?k=QR0001000&status=unassigned');
  const r2 = await call('GET', '/?k=QR777777');
  assert.equal(r2.location, base + '/sin-activar.html?k=QR777777&status=notfound');
});

await t('tarjeta sin activar escaneada por la revendedora logueada: va al panel', async () => {
  const r = await call('GET', '/r/QR0001000', { cookie: await token(SOFI) });
  assert.equal(r.location, base + '/panel/?scanned=QR0001000&status=unassigned');
});

await t('revendedora activa: valida datos y registra la venta', async () => {
  const noPlace = await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0001000', url: 'https://g.page/r/abc' } });
  assert.equal(noPlace.status, 400);
  const badUrl = await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0001000', url: 'javascript:alert(1)', place: 'Pollería' } });
  assert.equal(badUrl.status, 400);
  const ok = await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0001000', url: 'https://g.page/r/abc', place: 'Pollería Belgrano', client_contact: 'Ana 294', payment_method: 'Transferencia a Kiur Code', reseller_email: 'otro@test.com', legacy: 1 } });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.qr.sold_at);
  assert.equal(ok.json.qr.reseller_email, SOFI);
  assert.equal(Number(ok.json.qr.legacy), 0);
});

await t('la tarjeta activada redirige con 302 y anota el escaneo', async () => {
  const r = await call('GET', '/r/QR0001000');
  assert.equal(r.status, 302);
  assert.equal(r.location, 'https://g.page/r/abc');
  const d = await call('GET', '/api/data', { as: SOFI });
  assert.equal(d.json.hits.length, 3); // 2 escaneos sin activar + 1 activada
});

await t('corregir el link no cambia la fecha de venta', async () => {
  const before = (await call('GET', '/api/data', { as: SOFI })).json.qrs.find(q => q.key === 'QR0001000').sold_at;
  await new Promise(r => setTimeout(r, 5));
  const r = await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0001000', url: 'https://wa.me/5492940000000', place: 'Pollería Belgrano' } });
  assert.equal(r.json.qr.sold_at, before);
});

await t('admin ve la venta, la comisión a pagar y la marca pagada', async () => {
  let d = await call('GET', '/api/data', { as: ADMIN });
  const sofi = d.json.users.find(u => u.email === SOFI);
  assert.equal(Number(sofi.assigned), 3);
  assert.equal(Number(sofi.sold), 1);
  assert.equal(Number(sofi.unpaid), 1);
  const pay = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'commission', keys: ['QR0001000', 'QR0002000'], paid: true } });
  assert.deepEqual(pay.json.updated, ['QR0001000']);
  d = await call('GET', '/api/data', { as: ADMIN });
  assert.equal(Number(d.json.users.find(u => u.email === SOFI).unpaid), 0);
});

await t('una tarjeta vendida no se puede reasignar', async () => {
  const r = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'assign', keys: ['QR0001000'], reseller_email: JUAN } });
  assert.equal(r.json.assigned.length, 0);
});

await t('tarjeta pausada por el admin muestra la página de pausada', async () => {
  await call('PUT', '/api/qrs', { as: ADMIN, body: { key: 'QR0001000', url: 'https://wa.me/5492940000000', place: 'Pollería Belgrano', active: 0 } });
  const r = await call('GET', '/r/QR0001000');
  assert.equal(r.location, base + '/sin-activar.html?k=QR0001000&status=paused');
  const adminView = await call('GET', '/api/data', { as: ADMIN });
  assert.equal(adminView.json.qrs.find(q => q.key === 'QR0001000').reseller_email, SOFI);
});

await t('revendedor pausado no entra más', async () => {
  await call('POST', '/api/users', { as: ADMIN, body: { email: JUAN, name: 'Juan', active: 0 } });
  assert.equal((await call('GET', '/api/data', { as: JUAN })).status, 401);
});

await t('admin pasa una tarjeta de un vendedor a su stock y a otro', async () => {
  let r = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'assign', keys: ['QR0003000'], reseller_email: '' } });
  assert.deepEqual(r.json.assigned, ['QR0003000']);
  let d = await call('GET', '/api/data', { as: ADMIN });
  assert.equal(d.json.qrs.find(q => q.key === 'QR0003000').reseller_email, '');
  r = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'assign', keys: ['QR0003000'], reseller_email: SOFI } });
  assert.deepEqual(r.json.assigned, ['QR0003000']);
});

await t('reset_seed pide confirmación', async () => {
  assert.equal((await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'reset_seed' } })).status, 400);
});

await t('settings: solo guarda claves permitidas', async () => {
  await call('PUT', '/api/settings', { as: ADMIN, body: { migration_legacy_done: '0', evil: 'x' } });
  const d = await call('GET', '/api/data', { as: ADMIN });
  assert.equal(d.json.settings.evil, undefined);
  assert.equal(d.json.settings.migration_legacy_done, '1');
});

await t('/api/redirect sigue público y devuelve texto', async () => {
  await call('PUT', '/api/qrs', { as: ADMIN, body: { key: 'QR0001000', url: 'https://wa.me/5492940000000', place: 'Pollería Belgrano', active: 1 } });
  const r = await call('GET', '/api/redirect?k=QR0001000');
  assert.equal(r.status, 200);
  assert.equal(await r.res.text(), 'https://wa.me/5492940000000');
});

await t('la raíz lleva al panel; el panel y la página sin activar se sirven', async () => {
  assert.equal((await call('GET', '/')).location, base + '/panel/');
  const p = await call('GET', '/panel/');
  assert.equal(p.status, 200);
  assert.match(await p.res.text(), /roles\.js/);
  assert.equal((await call('GET', '/sin-activar.html')).status, 200);
});

await t('sin variables de Access ni modo local: nadie entra', async () => {
  const saved = { ...env };
  delete env.ACCESS_TEAM_DOMAIN;
  const r = await call('GET', '/api/data', { as: ADMIN });
  Object.assign(env, saved);
  assert.equal(r.status, 401);
});

await t('migración sobre una base vieja ya existente no rompe datos', async () => {
  db._resetInitForTests();
  const old = new LocalD1(':memory:');
  old.sqlite.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE qrs (key TEXT PRIMARY KEY, url TEXT DEFAULT '', place TEXT DEFAULT '', active INTEGER DEFAULT 1, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE hits (id INTEGER PRIMARY KEY AUTOINCREMENT, qr_key TEXT NOT NULL, url TEXT DEFAULT '', timestamp INTEGER NOT NULL, date TEXT NOT NULL, date_time TEXT NOT NULL);
    INSERT INTO qrs (key, url, place) VALUES ('QR000001', 'https://a.com', 'A'), ('QR0001000', '', '');
    INSERT INTO hits (qr_key, url, timestamp, date, date_time) VALUES ('QR000001', 'https://a.com', 1, '2026-01-01', '01/01/2026 10:00');`);
  const env2 = { ...env, DB: old };
  const res = await handle(new Request(base + '/api/data', { headers: { 'Cf-Access-Jwt-Assertion': await token(ADMIN) } }), env2);
  const d = await res.json();
  assert.equal(d.qrs.length, 2);
  assert.equal(d.hits.length, 1);
  assert.equal(Number(d.qrs.find(q => q.key === 'QR000001').legacy), 1);
  assert.equal(Number(d.qrs.find(q => q.key === 'QR0001000').legacy), 0);
  db._resetInitForTests();
  const again = await handle(new Request(base + '/api/data', { headers: { 'Cf-Access-Jwt-Assertion': await token(ADMIN) } }), env2);
  assert.equal(again.status, 200);
});

await t('lo nuevo de main: sincronizar e importar escaneos son solo del admin', async () => {
  assert.equal((await call('POST', '/api/sync', { body: {} })).status, 401);
  assert.equal((await call('POST', '/api/sync', { as: SOFI, body: {} })).status, 403);
  assert.equal((await call('POST', '/api/hits', { as: SOFI, body: { action: 'import', hits: [] } })).status, 403);
  const r = await call('POST', '/api/hits', { as: ADMIN, body: { action: 'import', hits: [{ key: 'QR000002', url: 'https://b.com', timestamp: 1766000000000 }] } });
  assert.equal(r.status, 200);
  assert.equal(r.json.added, 1);
});

await t('el admin tampoco edita QR viejos desde la página (van por el Sheet)', async () => {
  const r = await call('PUT', '/api/qrs', { as: ADMIN, body: { key: 'QR000010', url: 'https://x.com', place: 'X' } });
  assert.equal(r.status, 403);
  const a = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'assign', keys: ['QR000010'], reseller_email: SOFI } });
  assert.equal(a.json.skipped.length, 1);
});

await t('números de vendedor: correlativos, fijos y visibles en /api/me', async () => {
  const d = await call('GET', '/api/data', { as: ADMIN });
  assert.equal(d.json.me.vendor_code, '000');
  const by = Object.fromEntries(d.json.users.map(u => [u.email, u.vendor_code]));
  assert.equal(by[SOFI], '001');
  assert.equal(by[JUAN], '002');
  const again = await call('POST', '/api/users', { as: ADMIN, body: { email: SOFI, name: 'Sofía' } });
  assert.equal(again.json.user.vendor_code, '001');
  assert.equal((await call('GET', '/api/me', { as: SOFI })).json.me.vendor_code, '001');
});

await t('la revendedora fabrica sus tarjetas con su número y quedan a su nombre', async () => {
  const r = await call('POST', '/api/qrs', { as: SOFI, body: { action: 'make', count: 2, reseller_email: JUAN } });
  assert.deepEqual(r.json.created.map(c => c.key), ['QR0001001', 'QR0002001']);
  const d = await call('GET', '/api/data', { as: SOFI });
  assert.ok(d.json.qrs.some(q => q.key === 'QR0001001' && q.reseller_email === SOFI));
  const act = await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0001001', url: 'https://g.page/r/z', place: 'Kiosco' } });
  assert.ok(act.json.qr.sold_at);
  assert.equal((await call('GET', '/r/QR0001001')).location, 'https://g.page/r/z');
});

await t('un código borrado no se vuelve a usar y dos pedidos a la vez no se pisan', async () => {
  await call('DELETE', '/api/qrs?key=QR0002001', { as: ADMIN, body: {} });
  const [a, b] = await Promise.all([1, 2].map(() => call('POST', '/api/qrs', { as: SOFI, body: { action: 'make', count: 3 } })));
  const keys = [...a.json.created, ...b.json.created].map(c => c.key).sort();
  assert.deepEqual(keys, ['QR0003001', 'QR0004001', 'QR0005001', 'QR0006001', 'QR0007001', 'QR0008001']);
});

await t('fabricar: topes, cantidades inválidas y vendedor pausado', async () => {
  for (const count of [0, -1, 1.5, 51, 'x']) {
    assert.equal((await call('POST', '/api/qrs', { as: SOFI, body: { action: 'make', count } })).status, 400, String(count));
  }
  const over = await call('POST', '/api/qrs', { as: SOFI, body: { action: 'make', count: 50 } });
  assert.equal(over.status, 400);
  assert.match(over.json.error, /hasta 50/);
  assert.equal((await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'make', count: 1, reseller_email: JUAN } })).status, 400);
  assert.equal((await call('POST', '/api/qrs', { body: { action: 'make', count: 1 } })).status, 401);
});

await t('admin fabrica para él (000) y para una revendedora', async () => {
  const mine = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'make', count: 1 } });
  assert.match(mine.json.created[0].key, /^QR\d{4}000$/);
  const hers = await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'make', count: 1, reseller_email: SOFI } });
  assert.equal(hers.json.created[0].key, 'QR0009001');
});

await t('anotar impresas: cada una solo las suyas', async () => {
  await call('POST', '/api/qrs', { as: SOFI, body: { action: 'printed', keys: ['QR0003001', 'QR0005000'] } });
  const d = await call('GET', '/api/data', { as: ADMIN });
  assert.ok(d.json.qrs.find(q => q.key === 'QR0003001').printed_at);
  assert.equal(d.json.qrs.find(q => q.key === 'QR0005000').printed_at, '');
});

await t('combos: guardan tamaño y precio, y no se cambian una vez saldados', async () => {
  const put = body => call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0004001', url: 'https://wa.me/1', place: 'Bar', ...body } });
  for (const combo_size of [0, 5, 1.5, 'x']) assert.equal((await put({ combo_size })).status, 400, String(combo_size));
  let r = await put({ combo_size: 3, combo_price: 1 });
  assert.deepEqual([r.json.qr.combo_size, r.json.qr.combo_price], [3, 50000]);
  r = await put({ combo_size: 2 });
  assert.equal(r.json.qr.combo_price, 35000);
  assert.equal((await put({})).json.qr.combo_price, 35000);
  await call('POST', '/api/qrs', { as: ADMIN, body: { action: 'commission', keys: ['QR0004001'] } });
  assert.equal((await put({ combo_size: 4 })).status, 400);
  assert.equal((await put({ combo_size: 2, url: 'https://wa.me/2' })).json.qr.url, 'https://wa.me/2');
  const solo = await call('PUT', '/api/qrs', { as: SOFI, body: { key: 'QR0005001', url: 'https://wa.me/1', place: 'Bar' } });
  assert.deepEqual([solo.json.qr.combo_size, solo.json.qr.combo_price], [1, 20000]);
});

console.log(`\n${passed} pruebas OK`);
