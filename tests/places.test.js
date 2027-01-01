'use strict';
// Recorders left elsewhere (server/lib/places.js, recordings.js, card-readers.js,
// public/recorders.html): what a card says of itself, and nothing mixed with the
// detections of the station. The analysis is tested in engine/test_places.py.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const R = require('../server/lib/recordings');
const readers = require('../server/lib/card-readers');
const { startStation } = require('./helpers/station');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const chunk = (id, b) => { const h = Buffer.alloc(8); h.write(id, 0, 'latin1'); h.writeUInt32LE(b.length, 4); return Buffer.concat([h, b, Buffer.alloc(b.length & 1)]); };
/** A WAV of `seconds`, with what comes before and after its sound. */
function wav({ seconds = 55, rate = 48000, before = [], after = [], tag = 1, said } = {}) {
  const f = Buffer.alloc(16); f.writeUInt16LE(tag, 0); f.writeUInt16LE(1, 2); f.writeUInt32LE(rate, 4); f.writeUInt32LE(rate * 2, 8); f.writeUInt16LE(2, 12); f.writeUInt16LE(16, 14);
  const d = chunk('data', Buffer.alloc(seconds * rate * 2)); if (said !== undefined) d.writeUInt32LE(said, 4);
  const body = Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', f), ...before, d, ...after]), head = Buffer.alloc(8); head.write('RIFF'); head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
const moth = text => chunk('LIST', Buffer.concat([Buffer.from('INFO'), chunk('ICMT', Buffer.from(text.padEnd(300, '\0')))]));
const comment = (at, zone = 'UTC', v = '4.1V') => `Recorded at ${at} (${zone}) by AudioMoth 248D9B045EC9EE79 at medium gain while battery was ${v} and temperature was 14.0C.`;
const ends = b => ({ size: b.length, head: b.subarray(0, R.HEAD), tail: b.subarray(Math.max(0, b.length - R.TAIL)) });
const see = (name, b, now) => R.describe({ name, ...ends(b) }, now);

test('the date in a name, whoever wrote it', () => {
  const at = n => (R.fromName(n) || {}).start;
  for (const n of ['20261015_163000.WAV', '248D9B045EC9EE79_20261015_163000.WAV', 'BOIS1_20261015_163000.wav', '2026-10-15-birdnet-16:30:00.wav', '2026-10-15T16.30.00.wav', '2026-10-15 16-30-00.wav']) assert.equal(at(n), '2026-10-15 16:30:00', n);
  assert.deepEqual(R.fromName('5BBF6F0E.WAV'), { start: '2018-10-11 15:41:02', offset: 0 });
  for (const n of ['merle.wav', '20261315_163000.wav', 'ZOOM0001.wav', '99920261015_163000.wav']) assert.equal(R.fromName(n), null, n);
});

test('an AudioMoth: its comment says more than its name, and its hour is that of the clock it was given', () => {
  const d = see('20211112_193000.WAV', wav({ before: [moth(comment('19:30:00 12/11/2021'))] }));
  assert.deepEqual([d.start, d.offset, d.make, d.id, d.volts, d.gain, d.temp, d.seconds, d.rate, d.skip], ['2021-11-12 19:30:00', 0, 'AudioMoth', '248D9B045EC9EE79', 4.1, 'medium', 14, 55, 48000, '']);
  assert.equal(see('20211112_193000.WAV', wav({ before: [moth(comment('19:30:00 12/11/2021', 'UTC+5:30'))] })).offset, 330);
  assert.equal(see('20211112_193000.WAV', wav({ before: [moth(comment('19:30:00 12/11/2021', 'UTC-3'))] })).offset, -180);
  assert.equal(see('20180406_191730.WAV', wav({ before: [moth('Recorded at 19:17:30 06/04/2018 (UTC) by AudioMoth 0FE081F80FE081F0 at gain setting 2 while battery state was less than 3.6V')] })).low, true);
  // 19 h 30 in universal time is an hour later here in November, two in May.
  const local = (s, o, c) => R.localStamp(R.epochOf(s, o, c));
  assert.equal(R.epochOf('2021-11-12 19:30:00', 0), Date.parse('2021-11-12T19:30:00Z')); assert.equal(R.epochOf('2021-11-12 19:30:00', 60), Date.parse('2021-11-12T18:30:00Z'));
  assert.equal(R.epochOf('2021-11-12 19:30:00', null, 'utc'), Date.parse('2021-11-12T19:30:00Z')); assert.equal(local('2021-11-12 19:30:00', null, 'station'), '2021-11-12 19:30:00');
});

test('a Song Meter: after the sound, its hour with its offset, its number and its place', () => {
  const g = chunk('guan', Buffer.from('GUANO|Version: 1.0\nMake: Wildlife Acoustics, Inc.\nModel: Song Meter Micro 2\nSerial: SMU09999\nTimestamp: 2026-05-12 05:00:00+02:00\nLoc Position: 49.71230 5.75430\n'));
  const d = see('BOIS_20260512_050000.wav', wav({ seconds: 20, after: [g] }));
  assert.deepEqual([d.start, d.offset, d.id, d.pos, d.skip], ['2026-05-12 05:00:00', 120, 'SMU09999', { lat: 49.7123, lon: 5.7543 }, '']); assert.match(d.make, /Song Meter Micro 2/);
});

test('what cannot be analysed says why', () => {
  const skip = (n, o, now) => see(n, wav(o), now).skip;
  assert.equal(skip('20260512_050000.WAV', { seconds: 1 }), 'empty'); assert.equal(see('20260512_050000.WAV', Buffer.alloc(0)).skip, 'empty');
  assert.equal(skip('20260512_050000.WAV', { tag: 2 }), 'format'); assert.equal(see('20260512_050000.WAV', Buffer.alloc(5000, 1)).skip, 'format');
  assert.equal(skip('20260512_050000T.WAV', {}), 'triggered'); assert.equal(skip('merle.wav', {}), 'no_date');
  const now = Date.parse('2026-06-01T00:00:00Z');
  assert.equal(skip('20310512_050000.WAV', {}, now), 'bad_date'); assert.equal(see('x.WAV', wav({ before: [moth(comment('00:00:00 01/01/1970'))] }), now).skip, 'bad_date');
  // Power lost while writing: the length is not the one the file says.
  assert.equal(see('20260512_050000.WAV', wav({ seconds: 30, said: 0 })).seconds, 30); assert.equal(see('20260512_050000.WAV', wav({ seconds: 30, said: 4e9 })).seconds, 30);
});

test('the rhythm of a recorder', () => {
  const every = (step, len, n = 20) => Array.from({ length: n }, (_, i) => ({ epoch: 1e9 + i * step, seconds: len }));
  assert.deepEqual(R.rhythm(every(600, 60)), { length: 60, every: 600 }); assert.deepEqual(R.rhythm(every(3600, 3595)), { length: 3595, every: null });
  assert.deepEqual(R.rhythm([...every(600, 60, 10), ...every(600, 60, 10).map(f => ({ ...f, epoch: f.epoch + 86400 }))]), { length: 60, every: 600 }, 'nights off do not break it');
  assert.deepEqual(R.rhythm(every(600, 60, 2)), { length: null, every: null });
});

test('the cards plugged into the Pi: never a disk it runs on, mounted to be read only', async () => {
  const usb = (children, o = {}) => ({ type: 'disk', hotplug: true, tran: 'usb', path: '/dev/sda', mountpoints: [null], children, ...o });
  const part = (o = {}) => ({ type: 'part', path: '/dev/sda1', fstype: 'exfat', uuid: '1234-ABCD', label: 'MOTH', size: 64e9, mountpoints: [null], hotplug: true, ...o });
  const ids = d => readers.choose({ blockdevices: d }).map(c => c.uuid);
  assert.deepEqual(ids([usb([part()])]), ['1234-ABCD']);
  assert.deepEqual(ids([usb([part(), part({ uuid: 'x', mountpoints: ['/'] })])]), [], 'a station that runs on a USB disk');
  assert.deepEqual(ids([usb([part({ fstype: 'ext4' })])]), []); assert.deepEqual(ids([usb([part({ label: 'bootfs' })])]), []); assert.deepEqual(ids([usb([part()], { hotplug: false, tran: 'nvme' })]), []);
  const calls = [], ask = async (c, a) => { calls.push([c, ...a].join(' ')); return c === 'lsblk' ? JSON.stringify({ blockdevices: [usb([part()])] }) : ''; };
  assert.equal(await readers.open('1234-ABCD', { ask }), '/media/birdash/1234-ABCD'); assert.match(calls[1], /systemd-mount .*--options=ro,/);
  await assert.rejects(readers.open('none', { ask }), { code: 'card_gone' });
  assert.equal(await readers.release('/media/someone/MOTH', { ask }), false); assert.equal(calls.length, 3);
});

// ── With a server ─────────────────────────────────────────────────────────
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16';
/** What the engine would have written of a card. */
function analysed(station, id, card, rows) {
  const db = new Database(path.join(station.home, 'BirdSongs', 'Places', id, 'birds.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS detections (Date DATE, Time TIME, Sci_Name TEXT NOT NULL, Com_Name TEXT NOT NULL, Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name TEXT NOT NULL, Model TEXT, Source TEXT, Audio_Purged_At INTEGER, Audio_Missing TEXT);
    CREATE TABLE IF NOT EXISTS listening_hours (Date TEXT, Hour INTEGER, Source TEXT DEFAULT '', seconds REAL DEFAULT 0, dropped REAL DEFAULT 0, files INTEGER DEFAULT 0, noise_sum REAL DEFAULT 0, hum_sum REAL DEFAULT 0, PRIMARY KEY (Date, Hour, Source));
    CREATE TABLE IF NOT EXISTS card_files (Card TEXT, File INTEGER, Seconds REAL DEFAULT 0, Done INTEGER DEFAULT 0, Error TEXT DEFAULT '', At TEXT, PRIMARY KEY (Card, File));`);
  for (const r of rows) {
    db.prepare('INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model, Source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(r.date, r.time, r.sci, r.com, .9, r.file, BN, 'AudioMoth 248D9B045EC9EE79');
    db.prepare('INSERT OR IGNORE INTO listening_hours (Date, Hour, Source, seconds) VALUES (?, ?, ?, 360)').run(r.date, +r.time.slice(0, 2), 'AudioMoth 248D9B045EC9EE79');
  }
  const own = new Database(path.join(station.home, 'BirdSongs', 'Places', id, 'place.db'), { readonly: true });
  for (const f of own.prepare("SELECT n, seconds FROM files WHERE card = ? AND skip = ''").all(card)) db.prepare("INSERT OR REPLACE INTO card_files VALUES (?, ?, ?, 1, '', '2026-06-01 10:00:00')").run(card, f.n, f.seconds);
  own.close(); db.close();
}

test('a place from its creation to its report, apart from the station', async t => {
  const port = 17565, station = await startStation(port, { before: s => { const c = path.join(s.home, 'birdnet.conf'); fs.writeFileSync(c, fs.readFileSync(c, 'utf8').replace(/^LATITUDE=.*$/m, 'LATITUDE=49.71').replace(/^LONGITUDE=.*$/m, 'LONGITUDE=5.75')); } });
  t.after(() => station.stop());
  const api = async (method, p, body, raw) => { const r = await fetch(`http://127.0.0.1:${port}/api${p}`, { method, ...(body !== undefined ? { body: raw ? body : JSON.stringify(body) } : {}) }); return [r.status, await r.json().catch(() => null), r]; };
  const b64 = (name, b) => { const e = ends(b); return { name, size: e.size, head: e.head.toString('base64'), tail: e.tail.toString('base64') }; };

  assert.deepEqual((await api('GET', '/places'))[1].places, []);
  for (const bad of [{ name: '', lat: 49, lon: 5 }, { name: 'x', lat: '', lon: 5 }, { name: 'x', lat: 91, lon: 5 }, { name: 'x', lat: 0, lon: 0 }]) assert.equal((await api('POST', '/places', bad))[0], 400, JSON.stringify(bad));
  const id = (await api('POST', '/places', { name: '  Bois   du haut ', lat: 49.8, lon: '5.9' }))[1].id; assert.match(id, /^[0-9a-f]{12}$/);

  // Looked at before anything is sent: three minutes of a card, one file without a date, one already there.
  const sound = m => wav({ seconds: 55, before: [moth(comment(`03:${m}:00 12/05/2026`, 'UTC', m === '20' ? '3.5V' : '4.1V'))] }), files = { '20260512_030000.WAV': sound('00'), '20260512_031000.WAV': sound('10'), '20260514_032000.WAV': wav({ seconds: 55, before: [moth(comment('03:20:00 14/05/2026', 'UTC', '3.5V'))] }) };
  const card = (await api('POST', `/places/${id}/cards`, {}))[1].card, at = `/places/${id}/cards/${card}`;
  assert.equal((await api('POST', at, { files: [...Object.entries(files).map(([n, b]) => b64(n, b)), b64('merle.wav', wav())], last: true }))[0], 200);
  let c = (await api('GET', at))[1];
  assert.deepEqual([c.state, c.total, c.good, c.left, c.seconds, c.asks], ['draft', 4, 3, { no_date: 1 }, 165, false]);
  assert.equal(c.devices[0].name, 'AudioMoth 248D9B045EC9EE79'); assert.equal(c.from, R.localStamp(Date.parse('2026-05-12T03:00:00Z')));
  assert.deepEqual(c.alerts.map(a => a.code), ['days', 'battery']); assert.equal(c.alerts[0].n, 1); assert.equal(c.room.ok, true);
  assert.equal((await api('PUT', at + '/1', files['20260512_030000.WAV'], true))[0], 404, 'nothing is sent before the go');

  c = (await api('POST', at, { state: 'go' }))[1]; assert.equal(c.state, 'go');
  const todo = (await api('GET', at + '?files=1'))[1].files; assert.deepEqual(todo.map(f => f.name), Object.keys(files));
  assert.equal((await api('PUT', `${at}/${todo[0].n}`, Buffer.alloc(99), true))[0], 400, 'not the size it said');
  for (const f of todo) assert.equal((await api('PUT', `${at}/${f.n}`, files[f.name], true))[0], 200);
  const dir = path.join(station.home, 'BirdSongs', 'Places', id);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'cards', card)).sort(), ['1.wav', '2.wav', '3.wav']); assert.ok(fs.readFileSync(path.join(dir, 'cards', card, '1.wav')).equals(files[todo[0].name]));
  assert.equal((await api('GET', at))[1].sent.files, 3); assert.equal((await api('DELETE', `/places/${id}`))[0], 409, 'at work');
  assert.ok((await api('GET', '/tasks'))[1].running.some(x => x.kind === 'places'));
  assert.equal((await api('GET', `/places/${id}/report`))[0], 404, 'nothing analysed yet');

  const day = '2026-05-12', file = `Merle_noir-90-${day}-birdnet-05:00:00.mp3`;
  fs.mkdirSync(path.join(dir, 'By_Date', day, 'Merle_noir'), { recursive: true }); fs.writeFileSync(path.join(dir, 'By_Date', day, 'Merle_noir', file), 'ID3 a sound of the wood');
  analysed(station, id, card, [{ date: day, time: '05:00:03', sci: 'Turdus merula', com: 'Merle noir', file }, { date: day, time: '05:10:09', sci: 'Pica pica', com: 'Pie bavarde', file: `Pie_bavarde-90-${day}-birdnet-05:10:00.mp3` }]);
  const p = (await api('GET', '/places'))[1].places[0];
  assert.deepEqual([p.name, p.found.species, p.found.n, p.found.hours, p.found.first, p.fixed], ['Bois du haut', 2, 2, 0.1, day, true]); assert.ok(p.cards[0].over);

  // Its report: its own birds, its own hours, and the recorder instead of the settings of the station.
  const report = async () => (await api('GET', `/places/${id}/report?from=${day}&to=2026-05-14`))[1];
  let r = await report();
  assert.deepEqual([r.name, r.station, r.reported.length + r.left.length, r.confirmed.length, r.first, r.last], ['Bois du haut', null, 2, 0, day, day]); assert.equal(r.effort.sum.listened, 0.1, 'six minutes of an hour count'); assert.equal(r.recorders[0].name, 'AudioMoth 248D9B045EC9EE79'); assert.equal(r.place.accuracy, 1000); assert.equal(r.method.now, null);
  const s = await fetch(`http://127.0.0.1:${port}/api/places/${id}/sound?file=${encodeURIComponent(file)}`, { headers: { Range: 'bytes=0-2' } }); assert.equal(s.status, 206); assert.equal(await s.text(), 'ID3');
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/places/${id}/sound?file=${encodeURIComponent('../../../birds.db')}`)).status, 404);

  // An answer stays with the place.
  const merle = { date: day, time: '05:00:03', sci_name: 'Turdus merula' };
  assert.equal((await api('POST', `/places/${id}/bulk-validate`, { detections: [merle], status: 'confirmed', page: 'report', played: [file] }))[0], 200);
  r = await report(); assert.deepEqual(r.confirmed.map(x => x.sci), ['Turdus merula']);
  assert.equal((await api('GET', `/places/${id}/answers?date=${day}&time=05:00:03&sci=Turdus%20merula`))[1].answers[0].played, true);
  assert.deepEqual((await api('GET', '/validations'))[1], []); assert.equal((await api('POST', '/bulk-validate', { detections: [merle], status: 'confirmed' }))[0], 404, 'unknown to the station');
  const main = new Database(station.env.BIRDASH_DB, { readonly: true }); assert.equal(main.prepare('SELECT COUNT(*) FROM detections').pluck().get(), 0); main.close();
  assert.equal((await api('GET', `/places/${id}/calendar`))[0], 404, 'only what was made for it');

  // The same card again brings nothing twice; the position no longer moves, the name does.
  const again = (await api('POST', `/places/${id}/cards`, {}))[1].card; await api('POST', `/places/${id}/cards/${again}`, { files: Object.entries(files).map(([n, b]) => b64(n, b)), last: true });
  c = (await api('GET', `/places/${id}/cards/${again}`))[1]; assert.deepEqual([c.good, c.left], [0, { known: 3 }]); assert.equal((await api('POST', `/places/${id}/cards/${again}`, { state: 'go' }))[1].error, 'nothing');
  assert.equal((await api('DELETE', `/places/${id}/cards/${again}`))[0], 200);
  assert.equal((await api('POST', `/places/${id}`, { name: 'Bois', lat: 49.8, lon: 5.91 }))[0], 409); assert.equal((await api('POST', `/places/${id}`, { name: 'Bois', lat: 49.8, lon: 5.9 }))[0], 200);
  // Both databases of a place are among those a backup copies.
  const names = require('child_process').execFileSync(process.execPath, ['-e', "console.log(JSON.stringify(require('./server/lib/backup/engine').databases().map(d => d.name)))"], { cwd: station.repo, env: station.env, encoding: 'utf8' }).trim().split('\n').pop();
  assert.deepEqual(JSON.parse(names).filter(n => n.startsWith('place-')), [`place-${id}-place.db`, `place-${id}-birds.db`]);
  assert.equal(require('../server/lib/backup/engine').placeDb(`place-${id}-birds.db`).endsWith(path.join('BirdSongs', 'Places', id, 'birds.db')), true); assert.equal(require('../server/lib/backup/engine').placeDb('place-../x-birds.db'), null);
  for (const odd of ['constructor', '..%2F..']) assert.ok((await api('GET', `/places/${id}/${odd}`))[0] >= 400); assert.equal((await api('GET', '/places/0123456789ab/cards/x'))[0], 404);
  assert.equal((await api('DELETE', `/places/${id}`))[0], 200); assert.equal(fs.existsSync(dir), false); assert.deepEqual((await api('GET', '/places'))[1].places, []);
});

test('a recorder that does not say its hour: the page asks, and the dates follow', async t => {
  const port = 17566, station = await startStation(port); t.after(() => station.stop());
  const api = async (method, p, body) => (await fetch(`http://127.0.0.1:${port}/api${p}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
  const { id } = await api('POST', '/places', { name: 'Mare', lat: 49.8, lon: 5.9 }), { card } = await api('POST', `/places/${id}/cards`, {}), e = ends(wav());
  await api('POST', `/places/${id}/cards/${card}`, { files: [{ name: 'ZOOM_20260512_050000.wav', size: e.size, head: e.head.toString('base64'), tail: e.tail.toString('base64') }], last: true });
  let c = await api('GET', `/places/${id}/cards/${card}`); assert.deepEqual([c.asks, c.clock, c.from], [true, 'station', '2026-05-12 05:00:00']);
  c = await api('POST', `/places/${id}/cards/${card}`, { clock: 'utc' }); assert.deepEqual([c.clock, c.from], ['utc', R.localStamp(Date.parse('2026-05-12T05:00:00Z'))]);
});

test('where a recorder hangs is not for a visitor; the copies of a card are not backed up', () => {
  const r = read('server', 'routes', 'places.js'); assert.ok(r.indexOf('if (!mayName(req))') < r.indexOf('Object.hasOwn(SAME, what)'), 'asked before anything is answered');
  assert.match(read('server', 'lib', 'backup', 'engine.js'), /'Places\/\*\/cards\/\*\*', 'Places\/\*\/\*\.db\*'/);
  const h = read('public', 'recorders.html'); assert.match(h, /webkitdirectory/); assert.doesNotMatch(h, /confirm\(/); assert.match(h, /beforeunload/);
});

test('detections of another device are told by the report of the station', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Com_Name TEXT, Confidence REAL, File_Name TEXT, Model TEXT, Audio_Purged_At INTEGER, Source TEXT);
    CREATE TEMP TABLE rejected_rows (id INTEGER PRIMARY KEY); CREATE TEMP TABLE aside_rows (id INTEGER PRIMARY KEY); CREATE TEMP VIEW active_detections AS SELECT * FROM main.detections;
    ATTACH ':memory:' AS vdb; CREATE TABLE vdb.validations (date TEXT, time TEXT, sci_name TEXT, status TEXT, notes TEXT, updated_at TEXT, heard TEXT); CREATE TABLE vdb.answers (date TEXT, time TEXT, sci_name TEXT, status TEXT, played INTEGER);`);
  for (const [d, s] of [['2026-07-01', null], ['2026-07-08', 'second-pi'], ['2026-07-20', 'second-pi']]) db.prepare("INSERT INTO detections VALUES (?, '08:00:00', 'Pica pica', 'Pie bavarde', .9, '', ?, NULL, ?)").run(d, BN, s);
  const r = require('../server/lib/report').build(db, { from: '2026-07-01', to: '2026-07-31', conf: .7, span: { since: null, now: '2026-08-10 12', length: 45 }, since: null, rules: {}, lat: 50, lon: 5, calendar: null });
  assert.deepEqual(r.devices, [{ name: 'second-pi', n: 2, from: '2026-07-08', to: '2026-07-20' }]);
});
