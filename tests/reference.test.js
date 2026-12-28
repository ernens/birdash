'use strict';
/** Recordings to compare a clip with: server/lib/reference-sounds.js, routes/reference.js. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.BIRDASH_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-ref-'));
const lib = require('../server/lib/reference-sounds');
const { startStation } = require('./helpers/station');
const { SETTINGS_VALIDATORS } = require('../server/lib/config');

const URL1 = 'https://xeno-canto.org/sounds/uploaded/ABC/XC1-merle.mp3';
const record = (n, o = {}, m = {}) => ({ speciesKey: 7, taxonKey: 7, behavior: 'song', countryCode: 'BE', eventDate: '2025-04-21T05:00', references: 'https://data.biodiversitydata.nl/xeno-canto/observation/XC' + n,
  ...o, media: [{ type: 'Sound', format: 'audio/mpeg', description: '20 s', rightsHolder: 'A. Person', license: 'http://creativecommons.org/licenses/by-nc-sa/4.0/', identifier: URL1.replace('XC1', 'XC' + n), ...m }] });
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(3000)]);

test('one kind of sound, or none', () => {
  assert.deepEqual(lib.kindOf('song'), { kind: 'song', type: 'song' });
  assert.deepEqual(lib.kindOf('call, flight call, nocturnal flight call'), { kind: 'call', type: 'nocturnal flight call' });
  assert.equal(lib.kindOf('drumming').kind, 'drumming');
  for (const b of ['call, song', 'imitation', 'uncertain', '', null, 'call, wings']) assert.equal(lib.kindOf(b), null, String(b));
});

test('a sound only comes from the folder of Xeno-canto, over https', () => {
  assert.equal(lib.soundUrl(URL1), URL1);
  for (const u of ['http://xeno-canto.org/sounds/uploaded/a.mp3', 'https://xeno-canto.org.evil.com/sounds/uploaded/a.mp3', 'https://a@xeno-canto.org/sounds/uploaded/a.mp3', 'https://xeno-canto.org:8443/sounds/uploaded/a.mp3',
    'https://xeno-canto.org/other/a.mp3', 'https://xeno-canto.org/sounds/uploaded/../../a.mp3', 'https://127.0.0.1/sounds/uploaded/a.mp3', 'https://xeno-canto.org/sounds/uploaded/a.wav', 'nothing', null]) assert.equal(lib.soundUrl(u), null, String(u));
});

test('kept only with an author, a licence that allows sharing, and the right species', () => {
  const s = lib.soundOf(record(12), 7);
  assert.deepEqual([s.xc, s.by, s.licence.name, s.seconds, s.date], ['XC12', 'A. Person', 'CC BY-NC-SA 4.0', 20, '2025-04-21']);
  assert.equal(lib.licenceOf('http://creativecommons.org/publicdomain/zero/1.0/').name, 'CC0');
  for (const m of [{ license: 'All rights reserved' }, { license: undefined }, { rightsHolder: 'someone@example.org' }, { description: '3 s' }, { description: '90 s' }, { format: 'audio/vnd.wave' }, { type: 'StillImage' }]) assert.equal(lib.soundOf(record(12, {}, m), 7), null, JSON.stringify(m));
  assert.equal(lib.soundOf(record(12, { recordedBy: undefined }, { rightsHolder: '' }), 7), null);
  assert.equal(lib.soundOf(record(12, { speciesKey: 8, taxonKey: 8 }), 7), null, 'another species');
});

test('authors and kinds of call take turns', () => {
  const s = (xc, by, type, seconds) => ({ xc, by, type, seconds });
  const out = lib.choose([s('XC1', 'a', 'call', 20), s('XC2', 'a', 'call', 20), s('XC3', 'b', 'alarm call', 30), s('XC3', 'b', 'alarm call', 30), s('XC4', 'c', 'flight call', 9)], 3);
  assert.deepEqual(out.map(x => x.xc), ['XC1', 'XC3', 'XC4']);
});

test('the place of the station is rounded to the degree', () => {
  assert.deepEqual(lib.boxAround(49.6837, 5.8166, 8), [['decimalLatitude', '42,58'], ['decimalLongitude', '-6,18']]);
  assert.deepEqual(lib.boxAround(NaN, 5, 8), []);
  assert.ok(lib.songMonths(50).includes(5) && lib.songMonths(-33).includes(11));
});

test('a name GBIF does not know gives no other bird', async () => {
  const asked = [], get = m => async u => { asked.push(u); return u.includes('species/match') ? m : { results: [record(1), record(2), record(3), record(4, { behavior: 'call' }), record(5, { behavior: 'call' }), record(6, { behavior: 'call' })] }; };
  const ok = { usageKey: 7, rank: 'SPECIES', matchType: 'EXACT', class: 'Aves', canonicalName: 'Chloris chloris' };
  const r = await lib.search('Chloris chloris', 49.68, 5.81, get(ok));
  assert.deepEqual([r.song.length, r.call.length], [3, 3]);
  assert.match(asked[0], /kingdom=Animalia/);
  assert.ok(!asked.join().match(/49\.68|5\.81/), 'the exact place is never sent');
  for (const m of [{ ...ok, rank: 'GENUS', canonicalName: 'Chloris' }, { ...ok, canonicalName: 'Chloris sinica' }, { ...ok, class: 'Liliopsida' }, { matchType: 'NONE' }]) assert.equal(await lib.search('Chloris chloris', 49, 5, get(m)), null);
  assert.ok(await lib.search('Phylloscopus sibilatrix', 49, 5, get({ ...ok, matchType: 'FUZZY', canonicalName: 'Phylloscopus sibillatrix' })), 'a doubled letter is the same bird');
});

test('fetched once, one at a time, and only an mp3', async () => {
  let n = 0, now = 0, most = 0;
  const get = async () => { n++; most = Math.max(most, ++now); await new Promise(r => setTimeout(r, 15)); now--; return MP3; }, find = async () => ({ start: 4.5, heard: 0.9 });
  const a = lib.prepare({ xc: 'XC1', url: URL1 }, 'Turdus merula', { get, find }), b = lib.prepare({ xc: 'XC1', url: URL1 }, 'Turdus merula', { get, find }), c = lib.prepare({ xc: 'XC2', url: URL1 }, 'Turdus merula', { get, find });
  assert.deepEqual(await a, { start: 4.5, heard: 0.9 }); assert.equal((await b).start, 4.5); await c;
  assert.deepEqual([n, most], [2, 1]);
  assert.equal((await lib.prepare({ xc: 'XC1', url: URL1 }, 'Turdus merula', { get, find: () => assert.fail('already known') })).start, 4.5);
  assert.equal(n, 2);
  await assert.rejects(lib.prepare({ xc: 'XC3', url: URL1 }, 'Turdus merula', { get: async () => Buffer.alloc(5000, '<html>'), find }));
  assert.equal(lib.isHere('XC3'), false);
  assert.deepEqual(await lib.prepare({ xc: 'XC4', url: URL1 }, 'Turdus merula', { get, find: async () => null }), { start: 0, heard: null });
  assert.equal(await lib.startOf('XC4'), null, 'the model is asked again later');
});

test('the list is kept, and the old one serves when GBIF does not answer', async () => {
  let n = 0;
  const get = async u => { n++; if (u.includes('species/match')) return { usageKey: 7, rank: 'SPECIES', class: 'Aves', canonicalName: 'Pica pica' }; return { results: [1, 2, 3].flatMap(i => [record(i), record(i + 3, { behavior: 'call' })]) }; };
  assert.equal((await lib.listOf('Pica pica', 49, 5, { get })).kinds.song.length, 3);
  const before = n; await lib.listOf('Pica pica', 49, 5, { get }); assert.equal(n, before);
  const f = path.join(lib.DIR, 'Pica_pica.json'), old = JSON.parse(fs.readFileSync(f, 'utf8')); old.at = 0; fs.writeFileSync(f, JSON.stringify(old));
  assert.equal((await lib.listOf('Pica pica', 49, 5, { get: async () => { throw new Error('down'); } })).kinds.song.length, 3);
  await assert.rejects(lib.listOf('Turdus pilaris', 49, 5, { get: async () => { throw new Error('down'); } }));
  assert.equal(await lib.listOf('../../etc/passwd', 49, 5, { get }), null);
});

// ── The route ─────────────────────────────────────────────────────────────
let station, base;
before(async () => {
  const port = 7900 + Math.floor(Math.random() * 90);
  base = `http://127.0.0.1:${port}`;
  station = await startStation(port, { before: s => {
    const Database = require('better-sqlite3'), db = new Database(path.join(s.home, 'birds.db'));
    db.exec(`CREATE TABLE IF NOT EXISTS detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL)`);
    const add = db.prepare("INSERT INTO detections VALUES ('2026-05-01', ?, ?, ?, 0.9, 0, 0, 0.7, 18, 1, 0, '')");
    add.run('08:00:00', 'Sylvia atricapilla', 'Eurasian Blackcap'); add.run('08:01:00', 'Sylvia borin', 'Garden Warbler'); db.close();
    const dir = path.join(s.env.BIRDASH_STATE_DIR, 'reference-sounds'); fs.mkdirSync(dir, { recursive: true });
    const sound = (xc, kind) => ({ kind, type: kind, xc, url: URL1, seconds: 20, by: 'A. Person', country: 'BE', date: '2025-04-21', licence: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' } });
    fs.writeFileSync(path.join(dir, 'Sylvia_atricapilla.json'), JSON.stringify({ at: Date.now(), kinds: { song: [sound('XC10', 'song'), sound('XC11', 'song')], call: [], drumming: [] } }));
    fs.writeFileSync(path.join(dir, 'XC10.mp3'), MP3); fs.writeFileSync(path.join(dir, 'XC10.json'), '{"start":3,"heard":0.98}');
  } });
});
after(async () => { if (station) await station.stop(); fs.rmSync(process.env.BIRDASH_STATE_DIR, { recursive: true, force: true }); });
const post = b => fetch(base + '/api/reference/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

test('the list, with the species close by ear', async () => {
  const d = await (await fetch(base + '/api/reference?sci=Sylvia+atricapilla')).json();
  assert.deepEqual(d.kinds.song.map(s => [s.xc, s.kind, s.here, s.start]), [['XC10', 'song', true, 3], ['XC11', 'song', false, null]]);
  assert.ok(!JSON.stringify(d).includes('sounds/uploaded'), 'no address for the page');
  assert.deepEqual(d.like[0], { sci: 'Sylvia borin', com: 'Garden Warbler', how: 'song' });
  assert.equal((await fetch(base + '/api/reference?sci=Struthio+camelus')).status, 404);
  assert.equal((await fetch(base + '/api/reference?sci=../../x')).status, 404);
});

test('only a sound of the list, under its number', async () => {
  const r = await fetch(base + '/api/reference/sound?xc=XC10');
  assert.equal(r.status, 200); assert.equal((await r.arrayBuffer()).byteLength, MP3.length);
  for (const x of ['XC11', '../XC10', 'XC10.mp3', '']) assert.equal((await fetch(base + '/api/reference/sound?xc=' + encodeURIComponent(x))).status, 404, x);
  assert.equal((await post({ sci: 'Sylvia atricapilla', xc: 'XC99' })).status, 404);
  for (const b of [{}, { sci: 'Sylvia atricapilla', xc: 'https://x' }, { sci: 'Nobody here', xc: 'XC10' }, null]) assert.equal((await post(b)).status, 400);
  assert.deepEqual(await (await post({ sci: 'Sylvia atricapilla', xc: 'XC10' })).json(), { start: 3, heard: 0.98 });
});

test('turned off, nothing is offered nor fetched', async () => {
  const { handle } = require('../server/routes/reference'), { Readable } = require('stream');
  const ask = (method, url, body) => new Promise(resolve => {
    const req = Object.assign(Readable.from(body ? [body] : []), { method, url }), res = { writeHead(c) { this.code = c; }, end(x) { resolve([this.code, JSON.parse(x)]); } };
    handle(req, res, url.split('?')[0], { db: { prepare: () => assert.fail('nothing is read') }, requireAuth: () => true, parseBirdnetConf: async () => ({ REFERENCE_SOUNDS: '0', LATITUDE: '49', LONGITUDE: '5' }) });
  });
  assert.deepEqual(await ask('GET', '/api/reference?sci=Sylvia+atricapilla'), [200, { on: false }]);
  assert.deepEqual(await ask('POST', '/api/reference/prepare', '{"sci":"Sylvia atricapilla","xc":"XC10"}'), [403, { error: 'off' }]);
  for (const [v, ok] of [['0', true], ['1', true], ['2', false]]) assert.equal(!!SETTINGS_VALIDATORS.REFERENCE_SOUNDS(v), ok);
});

test('a listen with a reference still counts, and is counted apart', () => {
  const Database = require('better-sqlite3'), { references, measures, checksOf } = require('../server/lib/listens');
  const db = new Database(':memory:'); db.exec("ATTACH ':memory:' AS vdb; CREATE TABLE detections (Date, Time, Sci_Name, Confidence); CREATE TABLE vdb.validations (date, time, sci_name, status, notes, updated_at)");
  const add = (t, st, notes) => { db.prepare("INSERT INTO detections VALUES ('2026-05-01', ?, 'Pica pica', .9)").run(t); db.prepare("INSERT INTO vdb.validations VALUES ('2026-05-01', ?, 'Pica pica', ?, ?, '2026-05-02')").run(t, st, notes); };
  add('08:00:00', 'confirmed', 'calibration-species-ref'); add('08:10:00', 'rejected', 'calibration-ref'); add('08:20:00', 'confirmed', 'calibration'); add('08:30:00', 'doubtful', 'calibration-ref'); add('08:40:00', 'confirmed', '');
  assert.deepEqual(references(db, 0.7, null), { with: { ok: 1, n: 2 }, without: { ok: 1, n: 1 } });
  assert.equal(measures(db, 0.7, null).get('Pica pica').n, 3);
  assert.equal(checksOf(db).get('Pica pica').randomRight, 2);
});

test('the pages: on request, with its author, and marked in the listens', () => {
  const pub = f => fs.readFileSync(path.join(__dirname, '../public', f), 'utf8'), js = pub('js/bird-reference.js');
  assert.match(pub('js/bird-spectro-modal.js'), /<reference-sound v-if="modal\.sciName/);
  assert.match(pub('js/bird-blind.js'), /<reference-sound /);
  assert.match(pub('species.html'), /<reference-list /);
  assert.match(js, /const open = ref\(false\)/);
  assert.equal((js.match(/<rf-credit /g) || []).length, 2, 'the author, wherever a sound can be played');
  assert.match(pub('review.html'), /referenceHeard\.has\(dets\[0\]\.file_name\) \? '-ref' : ''/);
  for (const f of fs.readdirSync(path.join(__dirname, '../public')).filter(x => x.endsWith('.html'))) assert.equal(/bird-spectro-modal\.js/.test(pub(f)), /bird-reference\.js/.test(pub(f)), f);
});
