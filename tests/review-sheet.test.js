'use strict';
// The sheet of To check (1.125.0): the songs of one species side by side.
process.env.TZ = 'Europe/Brussels';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const Database = require('better-sqlite3');
const ROOT = path.join(__dirname, '..'), read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const B = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', P = 'perch_v2_original', D = '2026-12-18';

const sheet = (() => {
  const BIRDASH = {}, window = { BIRDASH_UTILS: { SPECIES_FREQ_RANGES: { 'Pica pica': { min: 1, max: 7 }, 'Strix aluco': { min: 0.4, max: 3.5 } } } };
  vm.runInNewContext(read('public', 'js', 'bird-review-sheet.js'), { Vue: {}, BIRDASH, BIRD_CONFIG: { apiUrl: '' }, window, console });
  return BIRDASH._sheet;
})();
const box = (a, b, lo = 2000, hi = 4000) => ({ t_min_s: a, t_max_s: b, f_min_hz: lo, f_max_hz: hi });
const plain = o => JSON.parse(JSON.stringify(o));

test('the band of a species with some room, everything for an unknown one', () => {
  assert.deepEqual(plain(sheet.bandOf('Pica pica')), [0.5, 8]);
  assert.deepEqual(plain(sheet.bandOf('Strix aluco')), [0, 4]);
  assert.deepEqual(plain(sheet.bandOf('Avis ignota')), [0, 12]);
});

test('every picture of a sheet has the same scale', () => {
  const clips = [{ duration: 6, box: box(3, 3.4), window: null }, { duration: 6, box: box(0.1, 0.2), window: null }, { duration: 6, box: box(5.8, 6), window: null }, { duration: 8, box: null, window: { start: 1.5, end: 6.5 } }];
  const spans = f => f.views.map(v => +(v.t1 - v.t0).toFixed(3));
  const call = sheet.framing(clips, 'call', { span: 1.5 }, [1, 7]);
  assert.deepEqual(plain(spans(call)), [1.5, 1.5, 1.5, 1.5]);
  assert.deepEqual(plain(call.band), [1, 7]);
  assert.ok(Math.abs(call.views[0].t0 - 2.45) < 1e-9, 'centred on the call');
  assert.equal(call.views[1].t0, 0, 'never before the clip'); assert.equal(call.views[2].t1, 6, 'nor past its end');
  assert.equal(call.views[3].t0, 3.25, 'no box: the middle of what the model listened to');
  assert.deepEqual(plain(spans(sheet.framing(clips, 'clip', { span: 1.5 }, [1, 7]))), [8, 8, 8, 8], 'the longest gives the scale');
  const only = sheet.framing(clips, 'box', { span: 1.5 }, [0, 12]);
  assert.equal(new Set(spans(only)).size, 1); assert.ok(spans(only)[0] < 1);
  assert.ok(only.band[0] > 1 && only.band[1] < 5, 'the band of the boxes');
});

test('the queue beside the sheet, and the songs nobody judged', async t => {
  const { startStation } = require('./helpers/station');
  const RULES = { auto_flag: true, rules: { diurnal_night: { enabled: true, species: ['Pica pica', 'Corvus corone'] } } };
  const station = await startStation(17527, { before: s => fs.writeFileSync(path.join(s.repo, 'config', 'detection_rules.json'), JSON.stringify(RULES)) });
  t.after(() => station.stop());
  const db = new Database(path.join(station.home, 'birds.db'));
  const ins = db.prepare('INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name, Model) VALUES (?,?,?,?,?,?,?)');
  const add = (time, sci, com, conf, model = P, file = `${sci}${time}${model[0]}.mp3`) => ins.run(D, time, sci, com, conf, file, model);
  add('20:00:00', 'Pica pica', 'Pie bavarde', 0.9); add('21:00:00', 'Pica pica', 'Pie bavarde', 0.95); add('21:00:03', 'Pica pica', 'Pie bavarde', 0.4, B);
  add('12:00:00', 'Pica pica', 'Pie bavarde', 0.9); add('12:00:02', 'Pica pica', 'Pie bavarde', 0.8, B); add('13:00:00', 'Pica pica', 'Pie bavarde', 0.5);
  add('19:00:00', 'Corvus corone', 'Corneille noire', 0.8);
  add('10:00:00', 'Turdus merula', 'Merle noir', 0.9); add('10:05:00', 'Turdus merula', 'Merle noir', 0.9);
  db.prepare("UPDATE detections SET Audio_Purged_At = '2026-12-19' WHERE Sci_Name = 'Turdus merula' AND Time = '10:05:00'").run();
  db.close();
  const api = 'http://127.0.0.1:17527/api', get = async q => (await fetch(`${api}/flagged-detections?dateFrom=${D}&dateTo=${D}&conf=0.7&${q}`)).json();
  const judge = (time, sci, status) => fetch(`${api}/bulk-validate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ detections: [{ date: D, time, sci_name: sci }], status }) });
  const list = q => q.summary.queue.map(x => [x.sci_name, x.count]);

  let q = await get('species=-&limit=1&queue=1');
  assert.deepEqual(list(q), [['Pica pica', 2], ['Corvus corone', 1]], 'every species that waits, whatever the one asked for');
  assert.equal(q.total, 0);
  assert.equal((await get('species=Pica%20pica')).summary.queue, undefined, 'only when asked for');

  q = await get('source=unjudged&species=-&limit=1&queue=1');
  assert.deepEqual(list(q), [['Pica pica', 3], ['Corvus corone', 1], ['Turdus merula', 1]], 'songs, not rows; the one without sound left out');
  const pies = await get('source=unjudged&species=Pica%20pica');
  assert.deepEqual(pies.flagged.map(d => [d.time, d.models.length, d.reason_codes.length]), [['21:00:00', 2, 0], ['20:00:00', 1, 0], ['12:00:00', 2, 0]]);
  assert.deepEqual(pies.flagged[0].times, ['21:00:00', '21:00:03'], 'the weak half of a song gets the answer too');
  assert.equal(pies.total, 3, 'the number of the list is the number of the queue');
  await judge('12:00:00', 'Pica pica', 'confirmed'); await judge('20:00:00', 'Pica pica', 'doubtful');
  assert.equal((await get('source=unjudged&species=Pica%20pica&status=unreviewed')).total, 1);
  assert.equal((await get('source=unjudged&species=Pica%20pica&status=doubtful')).total, 1);
  assert.deepEqual(list(await get('source=unjudged&species=-&queue=1&status=unreviewed'))[0], ['Corvus corone', 1]);
});

test('at night: the calls of the clips to check, one process for all, each answer kept', async t => {
  const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'calls-')), song = (sci, d, time) => `${sci}-88-${d}-birdnet-${time}.mp3`;
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const db = new Database(':memory:');
  db.exec('CREATE TABLE detections (Date TEXT, Time TEXT, Sci_Name TEXT, Confidence REAL, File_Name TEXT, Model TEXT)');
  for (const s of require('../server/lib/call-location').SCHEMA) db.exec(s);
  const row = (com, time, start, model, sound = true) => {
    const f = song(com, D, start), dir = path.join(home, D, com);
    db.prepare('INSERT INTO detections VALUES (?,?,?,?,?,?)').run(D, time, com === 'Pie_bavarde' ? 'Pica pica' : 'Strix aluco', 0.9, f, model);
    if (sound) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, f), 'x'); }
    return { file_name: f };
  };
  const items = [row('Pie_bavarde', '20:00:09', '20:00:00', B), row('Pie_bavarde', '21:00:05', '21:00:00', P), row('Chouette', '22:00:05', '22:00:00', P), row('Chouette', '23:00:05', '23:00:00', P, false), { file_name: null }];
  const ahead = require('../server/lib/locate-ahead'), calls = require('../server/lib/call-location');
  let list = ahead.left(db, items, home);
  assert.deepEqual(list.map(x => [x.sci, x.model, x.offset]), [['Pica pica', P, 5], ['Strix aluco', P, 5], ['Pica pica', B, 9]], 'one model after the other; no sound, no question');
  calls.keep(db, items[1].file_name, { found: true, t0: 2, t1: 3, heard: .9, share: .9 }); calls.keep(db, items[2].file_name, { found: false, heard: .1, share: 0 });
  list = ahead.left(db, items, home);
  assert.deepEqual(list.map(x => x.file), [items[0].file_name], 'found or not, an answer is not asked twice');
  assert.equal(ahead.left(db, items, home, 0).length, 0);
  assert.match(read('engine', 'locate.py'), /"--batch"/);
});

test('the page: four languages, the sheet in the address, nothing ticked beforehand', () => {
  const js = read('public', 'js', 'bird-review-sheet.js'), html = read('public', 'review.html');
  const keys = new Set([...js.matchAll(/\bt\('([a-z0-9_]+)'/g)].map(m => m[1]).filter(k => !k.endsWith('_')));
  for (const m of js.matchAll(/'(sh_[a-z_]+)'/g)) if (!m[1].endsWith('_')) keys.add(m[1]);
  for (const c of ['clip', 'call', 'box']) { keys.add('sh_crop_' + c); keys.add('sh_crop_' + c + '_tip'); }
  for (const c of ['soft', 'normal', 'strong']) keys.add('sh_contrast_' + c);
  for (const lang of require('./helpers/langs')) { const d = JSON.parse(read('public', 'i18n', lang + '.json')); assert.deepEqual([...keys, 'task_calls'].filter(k => !(k in d)), [], lang); }
  assert.match(html, /\['groups', 'sheet'\]\.includes\(q\.get\('view'\)\)/);
  assert.match(js, /const marks = reactive\(new Set\(\)\)/, 'no mark to begin with');
  assert.match(js, /others = computed\(\(\) => songs\.value\.filter\(d => !marks\.has\(keyOf\(d\)\) && stateOf\(d\) === 'ok' && seen\.has\(keyOf\(d\)\)\)\)/, 'a song that could not be drawn is not answered with the others');
});

test('up to 200 songs on a sheet: few samples in memory, and an answer only for what was on the screen', () => {
  const js = read('public', 'js', 'bird-review-sheet.js'), html = read('public', 'review.html');
  assert.match(html, /SHEETS = \[24, 50, 100, 200\]/); assert.match(html, /limit: sheetSize\.value \}/); assert.match(html, /q\.set\('per', String\(sheetSize\.value\)\)/);
  assert.match(js, /if \(held\.size <= KEEP\) break;\s*if \(x === cur\.value\) continue;/, 'the one listened to keeps its samples');
  assert.match(js, /raw\.pcm = raw\.faded = raw\.plain = null/);
  assert.match(js, /if \(el\._as === as && onscreen\.has\(k\)\) seen\.add\(k\)/, 'seen: drawn, and on the screen');
});

test('the sheet and the page Share do not take the words of each other', () => {
  const words = f => new Set([...read('public', f).matchAll(/'(shr?_(?:mark|unmark|marked|failed))'/g)].map(m => m[1]));
  assert.deepEqual([...words('share.html')].filter(k => !k.startsWith('shr_')), []);
  assert.deepEqual([...words('js/bird-review-sheet.js')].filter(k => !k.startsWith('sh_')), []);
  assert.equal(JSON.parse(read('public', 'i18n', 'en.json')).sh_marked, 'Marked: {n}');
});
