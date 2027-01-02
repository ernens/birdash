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
const ask = (lang, sci = 'Pica pica', more = '') => new Promise(done => handle({ method: 'GET', url: '/api/species-info?sci=' + encodeURIComponent(sci) + '&lang=' + lang + more, headers: {} },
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
  assert.equal(first.more, true, 'the answer says that others are coming');
  await later(); const d = await ask('en', 'Sitta europaea');
  assert.equal(d.more, undefined);
  assert.deepEqual(d.photos.map(p => [p.orig, p.attr]), [1, 2, 3].map(i => [photo(i, 'large'), 'by ' + i]), 'the default one is not repeated');
  assert.ok(asked.includes('/v1/taxa/7') && !asked.some(p => /observations/.test(p)));
});

test('species-info: asked again at once, the page gets the photos without another visit', async () => {
  const old = { photos: [{ url: 'a', orig: photo(1, 'large') }], weight: '24 g', summaryFr: '' };
  _speciesInfoCache.delete('v6|Sitta europaea|en'); _speciesInfoCache.delete('v6|Sitta europaea|fr');
  _speciesInfoCache.set('v5|Sitta europaea|en', { ts: Date.now(), json: JSON.stringify(old) });
  chosen = [1, 2, 3]; asked = [];
  const [first, fresh] = await Promise.all([ask('en', 'Sitta europaea'), ask('en', 'Sitta europaea', '&fresh=1')]);
  assert.deepEqual([first.photos.length, first.more, fresh.photos.length, fresh.more], [1, true, 3, undefined]);
  assert.equal(asked.filter(p => p === '/v1/taxa/7').length, 1, 'iNaturalist is asked once for both');
  // The sources refuse: what is known, and no promise.
  _speciesInfoCache.get('v6|Sitta europaea|en').ts = 0;
  const again = await ask('en', 'Sitta europaea', '&fresh=1');
  assert.ok(again.photos.length >= 1 && !again.more);
});

test('the sheets are fetched ahead: one at a time, the most recent species first, a failure not in a loop', async () => {
  const { infoDue, refreshInfo } = require('../server/routes/photos'), prefetch = require('../server/lib/photo-prefetch'), week = 7 * 24 * 3600e3;
  _speciesInfoCache.clear();
  _speciesInfoCache.set('v5|Pica pica|de', { ts: Date.now(), json: '{}' }); _speciesInfoCache.set('v5|Pica pica|fr', { ts: Date.now(), json: '{}' });
  _speciesInfoCache.set('v6|Parus major|fr', { ts: Date.now(), json: '{}' });
  const key = l => l.map(x => x.sci + ' ' + x.lang);
  assert.deepEqual(key(infoDue(['Strix aluco', 'Pica pica', 'Parus major'], 'nl')), ['Strix aluco nl', 'Pica pica de', 'Pica pica fr'], 'the languages already read, else that of the station');
  assert.deepEqual(key(infoDue(['Parus major'], 'nl', Date.now() + week)), ['Parus major fr'], 'a week later');
  await refreshInfo(null, 'Pica pica', 'de');
  assert.ok(_speciesInfoCache.has('v6|Pica pica|de'));
  const Database = require('better-sqlite3'), db = new Database(':memory:');
  db.exec("CREATE TABLE detections (Date TEXT, Sci_Name TEXT, Confidence REAL); INSERT INTO detections VALUES ('2026-01-01','Picus viridis',.9),('2026-05-01','Sitta europaea',.9),('2026-06-01','Apus apus',.1)");
  _speciesInfoCache.clear();
  const t0 = Date.now(), done = [];
  for (let i = 0; i < 4; i++) { const x = await prefetch.infoTick(db, t0 + i * 30000); done.push(x && x.sci); _speciesInfoCache.clear(); }
  assert.deepEqual(done, ['Sitta europaea', 'Picus viridis', null, null], 'never below the threshold, never twice in a row');
});
