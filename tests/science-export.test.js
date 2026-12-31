'use strict';
// The archives of the page Detections (server/lib/science-export.js): table and
// method, sounds for Raven and Audacity; the one setting that says how precisely
// the place leaves the station.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync, spawnSync } = require('child_process');
const Database = require('better-sqlite3');
const X = require('../server/lib/science-export');
const { ZipStream, crc32 } = require('../server/lib/zip');
const { startStation } = require('./helpers/station');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

/** name -> Buffer, read by the index; every sum and size checked. */
function unzip(b) {
  const out = new Map(), end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let i = b.readUInt32LE(end + 16);
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    const method = b.readUInt16LE(i + 10), sum = b.readUInt32LE(i + 16), packed = b.readUInt32LE(i + 20), size = b.readUInt32LE(i + 24), nl = b.readUInt16LE(i + 28), at = b.readUInt32LE(i + 42);
    const name = b.toString('utf8', i + 46, i + 46 + nl), from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(from, from + packed), data = method ? zlib.inflateRawSync(raw) : raw;
    assert.equal(b.toString('latin1', at, at + 4), 'PK\x03\x04'); assert.equal(data.length, size, name); assert.equal(crc32(data), sum, name);
    out.set(name, data); i += 46 + nl;
  }
  return out;
}
const rowsOf = b => { const [h, ...l] = b.toString('utf8').replace(/^\ufeff/, '').trim().split('\r\n').map(x => x.split(',')); return l.map(r => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
/** A silent MP3 frame by frame: 48 kHz, 128 kb/s, 24 ms each. */
const mp3 = (seconds, win) => {
  const tag = win ? Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 40]), Buffer.from(`TXXX\0\0\0\x1e\0\0\x03birdash_window\0${win}`.padEnd(40, '\0'), 'latin1')]) : Buffer.alloc(0);
  const frame = Buffer.alloc(384); frame.set([0xff, 0xfb, 0x94, 0xc0]);
  return Buffer.concat([tag, ...Array(Math.round(seconds / 0.024)).fill(frame)]);
};

test('an archive written as it goes: what is packed and what is not, accents, a long text', async t => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-zip-')), 'a.zip'), out = fs.createWriteStream(f), z = new ZipStream(out);
  t.after(() => fs.rmSync(path.dirname(f), { recursive: true, force: true }));
  const long = 'Mésange,0.9\r\n'.repeat(60000);
  await z.pack('d.csv', (function* () { for (let i = 0; i < long.length; i += 9999) yield long.slice(i, i + 9999); })()); await z.add('sons/Mésange.mp3', Buffer.from([1, 2, 3])); await z.end();
  await new Promise(r => out.on('close', r));
  const u = unzip(fs.readFileSync(f)); assert.equal(u.get('d.csv').toString(), long); assert.deepEqual([...u.get('sons/Mésange.mp3')], [1, 2, 3]);
  if (!spawnSync('unzip', ['-v']).error) assert.match(execFileSync('unzip', ['-t', f], { encoding: 'utf8' }), /No errors detected/);
});

test('a clip: its length by its frames, the window written in it or told by its length', () => {
  const i = X.clipInfo(mp3(15, '3.000-8.000')); assert.ok(Math.abs(i.duration - 15) < 0.03); assert.deepEqual(i.heard, { start: 3, end: 8 });
  assert.deepEqual(X.windowOf(i, 5, 10), { start: 3, end: 8 });
  assert.deepEqual(X.windowOf({ duration: 8, heard: null }, 5, 12), { start: 1.5, end: 6.5 }); assert.deepEqual(X.windowOf({ duration: 6.5, heard: null }, 5, 0), { start: 0, end: 5 });
  assert.deepEqual(X.windowOf({ duration: 2, heard: null }, 3, null), { start: 0, end: 2 });
  assert.equal(X.clipInfo(Buffer.from('nothing here')).duration, 0);
  assert.equal(X.safeName('Merle_noir-91-2026-12-30-birdnet-12:44:58.mp3'), 'Merle_noir-91-2026-12-30-birdnet-12-44-58.mp3');
});

test('the routes: answers, hours, method and place in the table; clips, Raven and Audacity', async t => {
  const port = 17497, D = '2026-07-01', S = 'Turdus merula', clip = h => `Merle-90-${D}-birdnet-${h}.mp3`;
  const station = await startStation(port, { before: s => {
    const c = path.join(s.home, 'birdnet.conf'); fs.writeFileSync(c, fs.readFileSync(c, 'utf8').replace(/^LATITUDE=.*$/m, 'LATITUDE=49.712345').replace(/^LONGITUDE=.*$/m, 'LONGITUDE=5.754321'));
  } });
  t.after(() => station.stop());
  const db = new Database(station.env.BIRDASH_DB, { timeout: 5000 });
  db.exec('CREATE TABLE IF NOT EXISTS quality_events (Date TEXT, Hour INTEGER, files_processed INTEGER DEFAULT 0)');
  db.prepare('INSERT INTO quality_events (Date, Hour, files_processed) VALUES (?, 6, 80)').run(D);
  const ins = db.prepare('INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, Lat, Lon, File_Name, Model) VALUES (?, ?, ?, ?, ?, 49.712345, 5.754321, ?, ?)'), add = (h, conf, file, model = 'perch_v2_original') => ins.run(D, h, S, 'Merle, noir', conf, file, model);
  add('06:00:00', 0.91234, clip('06:00:00')); add('06:10:00', 0.8, clip('06:09:50'), 'BirdNET_GLOBAL_6K_V2.4_Model_FP16'); add('06:20:00', 0.95, clip('06:20:00')); add('06:30:00', 0.99, ''); add('06:40:00', 0.2, clip('06:40:00'));
  db.close();
  const dir = path.join(station.env.BIRDASH_SONGS_DIR, D, 'Merle'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, clip('06:00:00')), mp3(15, '3.000-8.000')); fs.writeFileSync(path.join(dir, clip('06:09:50')), mp3(6)); fs.writeFileSync(path.join(dir, clip('06:20:00')), mp3(8));
  const B = `http://127.0.0.1:${port}/api`, post = (p, b) => fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  const song = h => ({ date: D, time: h, sci_name: S });
  await post('/bulk-validate', { detections: [song('06:00:00')], status: 'confirmed', page: 'today', played: [clip('06:00:00')] }); await post('/bulk-validate', { detections: [song('06:20:00')], status: 'rejected', heard: '?' });
  const get = async (kind, b = {}) => { const r = await post('/export/' + kind, { conf: 0.7, lang: 'fr', ...b }); assert.equal(r.status, 200); return unzip(Buffer.from(await r.arrayBuffer())); };

  const u = await get('table'); assert.deepEqual([...u.keys()], ['detections.csv', 'listening.csv', 'method.csv', 'README.txt']);
  const text = u.get('detections.csv').toString().replace('"Merle, noir"', 'Merle').replaceAll('"Merle, noir"', 'Merle'), l = rowsOf(Buffer.from(text));
  assert.deepEqual(l.map(r => [r.time, r.answer, r.audio_file !== '']), [['06:00:00', 'confirmed', true], ['06:10:00', '', true], ['06:30:00', '', false]], 'the rejected one is left out, the unsure one is under the threshold');
  assert.deepEqual([l[0].confidence, l[0].latitude, l[0].longitude, l[0].accuracy_m, l[0].sound_played, l[0].songs_answered_at_once, l[0].random_draw, l[0].utc_offset], ['0.9123', '49.71', '5.75', '1000', 'yes', '1', 'no', X.offsetAt(D, '06:00:00')]);
  assert.match(l[0].id, /^[0-9a-f]{12}\/2026-07-01T06:00:00\/perch_v2_original\/Turdus_merula$/);
  assert.doesNotMatch([...u.values()].join(''), /49\.712|5\.754/, 'the address is nowhere');
  assert.deepEqual(rowsOf(u.get('listening.csv')).map(r => [r.date, r.hour, r.basis]), [[D, '6', 'counted']]);
  assert.match(u.get('method.csv').toString(), /at,setting,before,after/); assert.match(u.get('README.txt').toString(), /Sans les détections rejetées/); assert.match(u.get('README.txt').toString(), /arrondi, au kilomètre/);

  const all = rowsOf(Buffer.from((await get('table', { all: true, lang: 'xx' })).get('detections.csv').toString().replaceAll('"Merle, noir"', 'Merle')));
  assert.deepEqual(all.filter(r => r.left_out).map(r => [r.left_out, r.answer, r.heard_instead]), [['rejected', 'rejected', '?']]);

  const s = await get('sounds', { most: 200, pick: 'conf' }), names = [...s.keys()];
  assert.deepEqual(names.filter(n => n.startsWith('sounds/')), ['001_|06-00-00', '002_|06-09-50'].map(x => x.split('|')).map(([n, h]) => `sounds/${n}Merle-90-${D}-birdnet-${h}.mp3`)); assert.ok(names.every(n => !n.includes(':')));
  const raven = s.get('raven/all-selections.txt').toString().trim().split('\n').map(x => x.split('\t'));
  assert.deepEqual(raven[0].slice(0, 7), ['Selection', 'View', 'Channel', 'Begin Time (s)', 'End Time (s)', 'Low Freq (Hz)', 'High Freq (Hz)']);
  assert.deepEqual(raven[1].slice(0, 9), ['1', 'Spectrogram 1', '1', '3.000', '8.000', '0.0', '15000.0', `001_Merle-90-${D}-birdnet-06-00-00.mp3`, '3.000']);
  assert.equal(raven[2][8], '1.500', 'from the start of its clip'); assert.equal(raven[2][3], '16.500', 'and of the sequence'); assert.equal(raven[1][12], 'confirmed');
  assert.equal(s.get(`audacity/001_Merle-90-${D}-birdnet-06-00-00.txt`).toString(), '3.000000\t8.000000\tMerle, noir 91%\n');
  assert.deepEqual(s.get(`raven/002_Merle-90-${D}-birdnet-06-09-50.txt`).toString().split('\n')[1].split('\t').slice(0, 5), ['1', 'Spectrogram 1', '1', '1.500', '4.500'], 'a clip on its own');
  assert.equal((await get('sounds', { most: 1 })).size, 6);

  // The stand-in for sudo copies nothing: the file is written here, the route reads it again.
  fs.appendFileSync(station.env.BIRDNET_CONF, '\nSHARE_EXACT=1\n');
  assert.equal((await post('/settings', { updates: { SHARE_EXACT: '2' } })).status, 400); assert.equal((await post('/settings', { updates: { SHARE_EXACT: '1' } })).status, 200);
  const e = await get('table'); assert.match(e.get('detections.csv').toString(), /,49\.7123,5\.7543,100,/); assert.match(e.get('README.txt').toString(), /quatre décimales/);
  assert.equal((await (await fetch(B + '/export')).json()).exact, true);
  assert.equal((await (await fetch(B + '/share?month=2026-07')).json()).exact, true, 'the same for the page Share');
});

test('one setting for the place, one name for the site, every text in every language', () => {
  const share = read('public', 'share.html'), det = read('public', 'detections.html');
  assert.doesNotMatch(share, /birdash_share_exact|exact: /); assert.doesNotMatch(read('server', 'routes', 'share.js'), /b\.exact/); assert.match(read('public', 'settings', 'station.html'), /v-model="conf\.SHARE_EXACT"/);
  assert.match(det, /postJson\(plain \? '\/export\/detections' : '\/export\/' \+ ex\.kind/);
  const en = JSON.parse(read('server', 'i18n', 'en.json')).export;
  for (const c of X.COLUMNS) assert.ok(en['col_' + c], c);
  for (const l of ['fr', 'de', 'nl', 'es', 'it', 'en']) {
    assert.deepEqual(Object.keys(JSON.parse(read('server', 'i18n', l + '.json')).export), Object.keys(en), l);
    const p = JSON.parse(read('public', 'i18n', l + '.json')); assert.deepEqual([p.sh_site, p.sh_url], ['Observation.org', 'https://observation.org/'], l);
  }
});
