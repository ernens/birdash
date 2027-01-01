'use strict';
// The species page takes its text and measures from Wikipedia and Wikidata.
// Both refuse at times (429): what is missing is asked again soon, and what
// was known is kept. No request leaves the machine here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-info-'));   // never the cache of the station
let wikidataUp = false;
const photo = (id, size) => `https://inaturalist-open-data.s3.amazonaws.com/photos/${id}/${size}.jpg`;
let chosen = [], asked = [];
const answerOf = url => {
  const u = new URL(url), lang = /^([a-z]{2})\.wikipedia\.org$/.exec(u.hostname);
  if (u.hostname === 'api.inaturalist.org') {
    asked.push(u.pathname);
    if (u.pathname === '/v1/taxa/7') return { results: [{ id: 7, taxon_photos: chosen.map(id => ({ photo: { url: photo(id, 'square'), attribution: 'by ' + id } })) }] };
    return { results: u.searchParams.get('q') === 'Sitta europaea' ? [{ id: 7, name: 'Sitta europaea', default_photo: { medium_url: photo(1, 'medium'), attribution: 'by 1' } }] : [] };
  }
  if (u.hostname === 'en.wikipedia.org' && u.searchParams.get('lllang') === 'nl') return { query: { pages: [{ langlinks: [{ title: 'Raaf (vogel)' }] }] } };
  if (lang && lang[1] === 'nl' && /Corvus_corax$/.test(u.pathname)) return { type: 'disambiguation', extract: 'Corvus corax kan verwijzen naar' };
  if (lang && /Raaf/.test(u.pathname)) return { type: 'standard', extract: 'De raaf' };
  if (lang) return { extract: lang[1] + ' text' };
  if (u.hostname !== 'www.wikidata.org' || !wikidataUp) return null;
  if (u.searchParams.get('action') === 'wbsearchentities') return { search: [{ id: 'Q1' }] };
  return { entities: { Q1: { claims: { P2067: [{ mainsnak: { datavalue: { value: { amount: '+200', unit: 'x/Q41803' } } } }] } } } };
};
const realGet = https.get;
https.get = (url, opts, cb) => {
  setImmediate(() => {
    const body = answerOf(url), res = new EventEmitter();
    Object.assign(res, { resume() {}, headers: {}, statusCode: body ? 200 : 429 });
    cb(res);
    if (body) { res.emit('data', JSON.stringify(body)); res.emit('end'); }
  });
  return new EventEmitter();
};
const { handle, _speciesInfoCache } = require('../server/routes/photos');
const ask = (lang, sci = 'Pica pica') => new Promise(done => handle({ method: 'GET', url: '/api/species-info?sci=' + encodeURIComponent(sci) + '&lang=' + lang, headers: {} },
  { writeHead() {}, end: s => done(JSON.parse(s)) }, '/api/species-info', { db: null }));
const copy = lang => _speciesInfoCache.get('v6|Pica pica|' + lang);
const hours = lang => Math.round((Date.now() - copy(lang).ts) / 3600000);
const later = () => new Promise(r => setTimeout(r, 60));

test.after(() => { https.get = realGet; fs.rmSync(process.env.HOME, { recursive: true, force: true }); });

test('species-info: each language its text, and a refusal is asked again after an hour', async () => {
  let d = await ask('de');
  assert.deepEqual([d.weight, d.summaryFr, hours('de')], ['', 'de text', 167], 'Wikidata refused: one hour left out of 168');
  wikidataUp = true; copy('de').ts = 0;
  await ask('de'); await later(); d = await ask('de');
  assert.deepEqual([d.weight, hours('de')], ['200 g', 0]);
  await ask('en'); d = await ask('nl');
  assert.deepEqual([d.weight, d.summary, d.summaryFr], ['200 g', 'en text', 'nl text'], 'the text of the page, not that of the copy it reuses');
  wikidataUp = false; copy('de').ts = 0; copy('en').ts = 0;
  await ask('de'); await later(); d = await ask('de');
  assert.deepEqual([d.weight, hours('de')], ['200 g', 167], 'refused again: the weight known is kept');
});

test('species-info: a list of homonyms is not the text of a species', async () => {
  assert.equal((await ask('nl', 'Corvus corax')).summaryFr, 'De raaf');
});

test('species-info: a language the site does not have is answered in English', async () => {
  assert.equal((await ask('xx', 'Parus major')).summary, 'en text');
  assert.ok(_speciesInfoCache.has('v6|Parus major|en') && !_speciesInfoCache.has('v6|Parus major|xx'));
});

test('species-info: the photos are those chosen for the species, never its most voted observations', async () => {
  chosen = [1, 2, 3]; asked = [];
  _speciesInfoCache.set('v5|Sitta europaea|en', { ts: Date.now(), json: JSON.stringify({ photos: [{ url: 'a', orig: photo(1, 'large') }, { url: 'dinosaur' }], weight: '24 g', summaryFr: '' }) });
  const first = await ask('en', 'Sitta europaea');
  assert.deepEqual([first.photos.length, first.weight], [1, '24 g'], 'a copy made before: its first photo only, while the others are fetched');
  await later(); const d = await ask('en', 'Sitta europaea');
  assert.deepEqual(d.photos.map(p => [p.orig, p.attr]), [1, 2, 3].map(i => [photo(i, 'large'), 'by ' + i]), 'the default one is not repeated');
  assert.ok(asked.includes('/v1/taxa/7') && !asked.some(p => /observations/.test(p)));
});
