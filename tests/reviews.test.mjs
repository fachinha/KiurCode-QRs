import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { buildReviewLink, placeIdFromFtid } = await import('../functions/_shared/reviews.js');

const FT = '0x6b12ae37b47f5b37:0x8eaddfcd1b32ca52';
const REVIEW = 'https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4';
const noFetch = () => { throw new Error('no debía salir a la red'); };
const redirects = map => async url => new Response(null, map[url] ? { status: 302, headers: { Location: map[url] } } : { status: 200 });

test('da el mismo Place ID que los links de reseñas reales ya cargados', () => {
  const ids = new Set([...readFileSync(new URL('../data/db.json', import.meta.url), 'utf8').matchAll(/placeid=([\w-]+)/g)].map(m => m[1]));
  assert.ok(ids.size >= 5);
  for (const id of ids) {
    const b = Buffer.from(id, 'base64url');
    assert.equal(placeIdFromFtid(b.readBigUInt64LE(3).toString(16), b.readBigUInt64LE(12).toString(16)), id);
  }
});

test('link largo de la compu', async () => {
  const r = await buildReviewLink(`https://www.google.com/maps/place/Poller%C3%ADa+Belgrano/@-41.1,-71.3,17z/data=!3m1!4b1!4m6!3m5!1s${FT}!8m2!3d-41.1!4d-71.3`, noFetch);
  assert.deepEqual(r, { url: REVIEW, name: 'Pollería Belgrano' });
});

test('texto compartido desde el celular con link corto', async () => {
  const r = await buildReviewLink('Bar Uno\nMitre 100, Bariloche\nhttps://maps.app.goo.gl/abc', redirects({
    'https://maps.app.goo.gl/abc': `https://maps.google.com?q=Bar+Uno,+Mitre+100&ftid=${FT}&entry=gps`
  }));
  assert.deepEqual(r, { url: REVIEW, name: 'Bar Uno' });
});

test('pasa por la pantalla de consentimiento y respeta links de reseñas ya hechos', async () => {
  const r = await buildReviewLink('https://goo.gl/maps/x', redirects({
    'https://goo.gl/maps/x': 'https://consent.google.com/m?continue=' + encodeURIComponent(`https://www.google.com/maps/place/X/data=!1s${encodeURIComponent(FT)}`)
  }));
  assert.equal(r.url, REVIEW);
  assert.equal((await buildReviewLink(REVIEW, noFetch)).url, REVIEW);
  assert.equal((await buildReviewLink('https://g.page/r/AbC/review', noFetch)).url, 'https://g.page/r/AbC/review');
});

test('rechaza lo que no sirve y no sigue links fuera de Google', async () => {
  for (const bad of ['', 'hola', 'https://malo.com/' + FT, 'https://google.com.malo.com/x', 'http://169.254.169.254/', 'https://maps.google.com:8443/x']) {
    await assert.rejects(buildReviewLink(bad, noFetch), /link/i, bad);
  }
  await assert.rejects(buildReviewLink('https://goo.gl/maps/y', redirects({ 'https://goo.gl/maps/y': 'https://malo.com/' })), /no es de Google/);
  await assert.rejects(buildReviewLink(`https://www.google.com/maps/dir/${FT}/0x1:0x2`, noFetch), /más de un lugar/);
  await assert.rejects(buildReviewLink('https://www.google.com/maps/search/pizza', redirects({})), /No pude reconocer/);
});
