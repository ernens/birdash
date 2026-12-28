'use strict';
/**
 * Live processing (1.111.0): the journal of the engine read recording by
 * recording, the state of the analysis, the level of the microphone, the page.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Tracker, startOf, incoming, judge } = require('../server/lib/live-engine');
const { measure } = require('../server/lib/mic-level');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BN = 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', PERCH = 'perch_v2_original';
const T0 = new Date(2026, 11, 23, 10, 0, 45).getTime(), F = s => `2026-12-23-birdnet-10:0${s}.wav`;

/** Lines as the engine writes them, one second apart. */
function feed(t, lines, at = T0) { let out = []; lines.forEach((l, i) => { out = t.line(`[10:00:00][birdengine][INFO] ${l}`, at + i * 1000); }); return out; }
const by = r => Object.fromEntries(r.items.map(i => [i.sci, i]));

test('one recording: what was kept, set aside, excluded, and why', () => {
  const t = new Tracker();
  feed(t, [
    `Analyzing: ${F('0:00')}`,
    `  [${BN}] Bernache du Canada — Branta canadensis (15.5%) DROPPED by exclude list`,
    `  [${BN}] Merle noir — Turdus merula (86.9%)`,
    `[${BN}] Done: 1 detections in 2.7s [total: 9 files, 4 det] [echo pool: 2]`,
    '  [perch] Merle noir — Turdus merula (0.91) ACCEPTED standalone (≥ 0.85)',
    '  [perch] Grive litorne — Turdus pilaris (0.62) CONFIRMED by BirdNET (echo 0.21, overlap 2.0s)',
    '  [perch] Foulque macroule — Fulica atra (0.52) REJECTED no_echo (no BirdNET candidate for this species)',
    '  [perch] Pie bavarde — Pica pica (0.55) REJECTED no_echo (no temporal overlap)',
    '  [perch] Geai des chênes — Garrulus glandarius (0.95) ACCEPTED standalone (≥ 0.85)',
    `  [${PERCH}] Merle noir — Turdus merula (91.0%)`,
    `  [${PERCH}] Grive litorne — Turdus pilaris (62.0%)`,
  ]);
  const r = t.list[0];
  assert.deepEqual([r.stage, r.first, r.start, r.secondAt], ['second', 2.7, new Date(2026, 11, 23, 10, 0, 0).getTime(), T0 + 3000]);
  assert.deepEqual(feed(t, [`[${PERCH}] ${F('0:00')}: 2 detections in 5.8s`]), [r]);
  const i = by(r);
  assert.deepEqual([i['Turdus merula'].v, i['Turdus merula'].why, i['Turdus merula'].first, i['Turdus merula'].second], ['kept', 'both', 0.8690000000000001, 0.91]);
  assert.deepEqual([i['Turdus pilaris'].v, i['Turdus pilaris'].why, i['Turdus pilaris'].echo, i['Turdus pilaris'].first], ['kept', 'echo', 0.21, null]);
  assert.deepEqual([i['Fulica atra'].v, i['Fulica atra'].why, i['Pica pica'].why], ['aside', 'alone', 'apart']);
  assert.deepEqual([i['Branta canadensis'].v, i['Branta canadensis'].why], ['excluded', 'exclude'], 'an excluded species is never one that was heard');
  assert.equal(i['Garrulus glandarius'].v, 'again', 'heard, but no row: just stored a moment before');
  assert.deepEqual([t.day.done, t.day.birds, t.day.kept, t.day.species], [1, 1, 2, 2]);
  assert.deepEqual(t.day.why, { alone: 1, apart: 1, faint: 0, excluded: 1 });
});

test('Perch runs behind: its lines go to the recording it is on, not to the latest', () => {
  const t = new Tracker();
  feed(t, [`Analyzing: ${F('0:00')}`, `[${BN}] Done: 0 detections in 2.7s`, `Analyzing: ${F('1:00')}`,
    '  [perch] Pie bavarde — Pica pica (0.99) ACCEPTED standalone (≥ 0.85)', `  [${BN}] Merle noir — Turdus merula (80.0%)`, `  [${PERCH}] Pie bavarde — Pica pica (99.0%)`,
    `[${BN}] Done: 1 detections in 2.7s`]);
  assert.deepEqual(t.list.map(r => r.items.map(i => i.sci)), [['Pica pica'], ['Turdus merula']]);
  const out = feed(t, [`[${PERCH}] ${F('0:00')}: 1 detections in 6.0s`], T0 + 60000);
  assert.equal(out.length, 2); assert.equal(t.list[1].secondAt, T0 + 60000, 'the next one starts only now');
  assert.deepEqual(by(t.list[0])['Pica pica'].why, 'sure');
});

test('a refused window does not hide a later one that was kept', () => {
  const t = new Tracker();
  feed(t, [`Analyzing: ${F('0:00')}`, `[${BN}] Done: 0 detections in 2.7s`, '  [perch] Pie bavarde — Pica pica (0.84) REJECTED no_echo (no BirdNET candidate for this species)',
    '  [perch] Pie bavarde — Pica pica (0.60) CONFIRMED by BirdNET (echo 0.30, overlap 1.0s)', `  [${PERCH}] Pie bavarde — Pica pica (60.0%)`, `[${PERCH}] ${F('0:00')}: 1 detections in 6.0s`]);
  const i = by(t.list[0])['Pica pica'];
  assert.deepEqual([i.v, i.why, i.second], ['kept', 'echo', 0.6]); assert.equal(t.day.why.alone, 0);
});

test('voices, dogs, one model, a restart, midnight', () => {
  const t = new Tracker();
  feed(t, [`Analyzing: ${F('0:00')}`, `[privacy] DROP ${F('0:00')} — voice=0.80 (top=Speech 0.80)`, `[privacy] deleted ${F('0:00')} (RGPD)`]);
  assert.deepEqual([t.list[0].stage, t.list[0].why, t.day.privacy, t.day.empty], ['done', 'privacy', 1, 0]);
  feed(t, [`Analyzing: ${F('1:00')}`, `[${BN}] Done: 0 detections in 2.7s`]);
  assert.equal(t.list[1].stage, 'second'); t.single(T0); assert.deepEqual([t.list[1].stage, t.day.empty], ['done', 1]);
  feed(t, [`Analyzing: ${F('2:00')}`, `Loading primary model: ${BN} (sens=1.30, sf=0.030)`]);
  assert.equal(t.list[2].why, 'cut');
  feed(t, [`Analyzing: ${F('2:00')}`]); assert.equal(t.list.length, 3, 'taken up again: the same recording');
  t.line('birdengine.service: Deactivated successfully.', T0); t.line('[10:00:00][birdengine][ERROR] Error processing x', T0); assert.equal(t.day.errors, 1);
  feed(t, ['[wal] checkpoint OK: 0 frames, 0 checkpointed'], T0 + 86400000);
  assert.deepEqual([t.day.date, t.day.done, t.list.length], ['2026-12-24', 0, 3], 'the figures start again, the last hour stays');
  assert.equal(startOf('2026-02-30.wav'), null);
});

test('the delay is the age of the oldest recording that waits', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'incoming-')), now = Date.now();
  const put = (n, age) => { fs.writeFileSync(path.join(dir, n), 'x'); fs.utimesSync(path.join(dir, n), new Date(now - age * 1000), new Date(now - age * 1000)); };
  put('2026-12-23-birdnet-10:30:00.wav', 1);
  assert.deepEqual((({ waiting, lag }) => [waiting, lag])(await incoming(dir, now)), [0, 0], 'the one being written does not wait');
  for (let i = 0; i < 40; i++) put(`2026-12-23-birdnet-10:${String(i % 30).padStart(2, '0')}:${i < 30 ? '00' : '30'}.wav`, 1800 - i * 40);
  put('2026-12-23-birdnet-10:30:00.wav', 1);
  const inc = await incoming(dir, now);
  assert.deepEqual([inc.waiting, inc.lag], [40, 1800]);
  assert.equal(await incoming(path.join(dir, 'none')), null);
  const j = (o) => judge({ running: true, inc, length: 45, now, ...o }), at = (lag, age) => ({ waiting: 1, lag, current: { written: now - age * 1000 } });
  assert.deepEqual([j({ running: false }), j({}), j({ inc: at(120, 1) }), j({ inc: at(5, 1) }), j({ inc: at(5, 200) }), j({ inc: null })], ['engine', 'late', 'catching', 'ok', 'recorder', 'unknown']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the level: ten slices for each half second', () => {
  const b = Buffer.alloc(48000 * 2);              // 0.5 s, 2 channels, 16 bits
  for (let f = 0; f < 12000; f++) b.writeInt16LE(f % 2 ? 16384 : -16384, f * 4);
  const e = measure(b, 2);
  assert.deepEqual([e.lv.length, e.lv[0], e.lv[9]], [10, -6, -60]); assert.deepEqual([e.ch0_peak_db, e.ch1_rms_db, e.clipping_ch0], [-6, -60, false]);
});

test('no file is watched twice, and the pages share one microphone', () => {
  const src = read('server/lib/live-engine.js') + read('server/lib/mic-level.js');
  assert.equal((src.match(/spawn\(/g) || []).length, 2);
  assert.doesNotMatch(read('server/routes/audio/monitor.js'), /spawn/);
});

// Caddy compresses the answers of the API and holds a compressed event back
// until more comes: one page in eight opened empty.
test('no event stream is ever compressed on the way', () => {
  const { openStream } = require('../server/lib/event-stream');
  openStream({ writeHead(code, h) { assert.equal(h['Content-Encoding'], 'identity'); assert.match(h['Cache-Control'], /no-transform/); } });
  for (const f of fs.readdirSync(path.join(ROOT, 'server/routes'), { recursive: true }).filter(x => String(x).endsWith('.js')))
    assert.doesNotMatch(read('server/routes/' + f), /'Content-Type': 'text\/event-stream'/, f + ': openStream()');
});

test('the page: every function and text given, nothing that turns for nothing', () => {
  const html = read('public/dashboard.html');
  assert.doesNotMatch(html, /birdQuery|SELECT |v-html|toISOString|api\/logs|setInterval\(fetch/);
  const tpl = html.slice(html.indexOf('<div id="app"'), html.indexOf('<script>\nBIRDASH.ready'));
  const ret = html.slice(html.lastIndexOf('return {'), html.lastIndexOf('};'));
  const called = new Set([...tpl.matchAll(/(?<![\w.'])([a-z][A-Za-z]+)\(/g)].map(m => m[1]));
  assert.deepEqual([...called].filter(f => f !== 'var' && !new RegExp('\\b' + f + '\\b').test(ret)), []);
  // Animations stop for those who ask, and run without a timer.
  assert.match(html, /prefers-reduced-motion: reduce/); assert.match(read('public/css/bird-styles.css'), /\.prog--run > i \{ animation-timing-function: steps/);
  assert.match(html, /visibilitychange/);
  const whys = [...read('server/lib/live-engine.js').matchAll(/'(alone|apart|faint|sure|echo|both|first|include|exclude)'/g)].map(m => m[1]);
  for (const l of require('./helpers/langs')) {
    const d = JSON.parse(read(`public/i18n/${l}.json`));
    for (const [, k] of html.matchAll(/'((?:lv|ph|gp|ll|rr|validation|nav|review)_[a-z0-9A-Z_]*[a-z0-9A-Z]|error|no_data)'/g)) assert.ok(d[k] !== undefined, `${l} ${k}`);
    for (const w of new Set(whys)) assert.ok(d['lv_w_' + w], w);
    for (const k of ['engine', 'recorder', 'late', 'catching', 'unknown', 'ok']) assert.ok(d['lv_h_' + k]);
    for (const k of ['privacy', 'dog', 'cut']) assert.ok(d['lv_x_' + k]);
    for (const k of ['alone', 'apart', 'faint', 'excluded']) assert.ok(d['lv_r_' + k]);
    for (const k of ['all', 'birds', 'aside', 'empty', 'off']) assert.ok(d['lv_f_' + k] && (k === 'all' || d['lv_d_' + k]));
  }
});

test('the last viewer leaves while the health is being read: nothing is said, and the server stays up', async () => {
  const live = require('../server/lib/live-engine'), realEvery = global.setInterval, bad = [];
  const onBad = e => bad.push(e.message);
  process.on('unhandledRejection', onBad);
  let tick = null, answer = null, n = 0;
  global.setInterval = f => { tick = f; return realEvery(() => {}, 1e6); };
  try {
    const leave = live.subscribe(() => (n++ ? new Promise(r => { answer = r; }) : Promise.resolve({})), () => {});
    global.setInterval = realEvery;
    while (!n) await new Promise(r => setTimeout(r, 20));   // the first reading, over within 2 s
    tick();                                                 // the one of every few seconds has begun
    leave(); live.stop();                                   // and nobody is left
    answer({});
    await new Promise(r => setTimeout(r, 1500));
    assert.deepEqual(bad, []);
  } finally { global.setInterval = realEvery; process.off('unhandledRejection', onBad); live.stop(); }
});
