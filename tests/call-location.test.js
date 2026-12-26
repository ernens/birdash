'use strict';
/** Where the call is (1.113.0): box from the sound, place asked of the model, stations with one model, old databases. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Database = require('better-sqlite3');
const { createStation } = require('./helpers/station');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const U = (() => {
  const window = { addEventListener() {}, location: { pathname: '/birds/' } };
  const ctx = { window, self: window, BIRD_CONFIG: { apiUrl: '' }, console, document: { addEventListener() {}, documentElement: {}, querySelector() { return null; } }, localStorage: { getItem() { return null; }, setItem() {} },
    navigator: {}, performance: { now: () => 0, getEntriesByType: () => [] }, PerformanceObserver: function () { return { observe() {} }; }, setTimeout, clearTimeout, fetch: async () => ({ ok: false }) };
  vm.createContext(ctx); vm.runInContext(read('public', 'js', 'bird-shared.js'), ctx);
  return window.BIRDASH_UTILS;
})();

const SR = 24000;
/** Low rumble that swells at 5 s, a little hiss, and a call of 0.2 s at 4 kHz. */
function clip({ callAt = 3.2, amp = 0.02 } = {}) {
  const x = new Float32Array(SR * 6.5); let r = 7, low = 0, l2 = 0, l3 = 0;
  const rnd = () => (r = (r * 16807) % 2147483647) / 1073741823.5 - 1;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; low += 0.05 * (rnd() - low); l2 += 0.05 * (low - l2); l3 += 0.05 * (l2 - l3);
    x[i] = 4 * l3 * (t > 4.9 && t < 5.4 ? 3 : 1) + 0.002 * rnd();
    if (callAt !== null && t >= callAt && t < callAt + 0.2) x[i] += amp * Math.sin(2 * Math.PI * 4000 * t);
  }
  return x;
}

test('the box is on the call, not on the louder rumble, with its real frequencies', () => {
  const b = U.locateCall(clip(), SR, { window: { start: 0, end: 5 }, band: { min: 2, max: 6 } });
  assert.ok(b.t_min_s > 3.1 && b.t_min_s < 3.25 && b.t_max_s > 3.35 && b.t_max_s < 3.5, JSON.stringify(b));
  assert.ok(b.f_min_hz > 3600 && b.f_max_hz < 4400 && b.db > 15);
});

test('outside the analysed window, or where the model said: only there', () => {
  assert.equal(U.locateCall(clip({ callAt: 5.6, amp: 0.05 }), SR, { window: { start: 0, end: 5 }, band: { min: 3, max: 6 } }), null, 'nothing stands out in the window');
  const two = clip({ callAt: 1.2, amp: 0.05 }), other = clip({ callAt: 3.6, amp: 0.02 });
  for (let i = 0; i < two.length; i++) two[i] += other[i];
  const at = r => U.locateCall(two, SR, { window: { start: 0, end: 5 }, band: { min: 3, max: 6 }, region: r }).peak_t_s;
  assert.ok(Math.abs(at(null) - 1.3) < 0.15);
  assert.ok(Math.abs(at({ t0: 3.2, t1: 4.2 }) - 3.7) < 0.15);
});

test('offset of a window in its recording', () => {
  const { offsetOf } = require('../server/lib/call-location');
  assert.equal(offsetOf('Merle_noir-88-2026-12-23-birdnet-14:28:18.mp3', '14:28:27'), 9);
  assert.equal(offsetOf('Merle_noir-88-2026-12-23-birdnet-RTSP_1-23:59:50_2.mp3', '00:00:05'), 15);
  assert.equal(offsetOf('Merle_noir-88-2026-12-23-birdnet-14:28:18.mp3', '09:00:00'), null);
  assert.equal(offsetOf('x.mp3', '09:00:00'), null);
});

test('the routes: a clip is described; the model is asked once, and its answer kept', async t => {
  const port = 17489, st = createStation();
  t.after(() => st.remove());
  // A stand-in for the engine's Python: says where, and counts how often it was asked.
  const venv = path.join(st.repo, 'engine', 'venv', 'bin'); fs.mkdirSync(venv, { recursive: true });
  fs.writeFileSync(path.join(venv, 'python'), `#!/bin/sh\necho "$@" >> "${st.home}/asked"\necho '{"found": true, "heard": 0.9, "share": 0.95, "t0": 2.5, "t1": 3.5}'\n`, { mode: 0o755 });
  const file = 'Merle_noir-88-2026-12-23-birdnet-14:28:18.mp3', dir = path.join(st.env.BIRDASH_SONGS_DIR, '2026-12-23', 'Merle_noir');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, file), 'x');
  const db = new Database(st.env.BIRDASH_DB);
  db.exec("CREATE TABLE detections (Date DATE, Time TIME, Sci_Name VARCHAR(100) NOT NULL, Com_Name VARCHAR(100) NOT NULL, Confidence FLOAT, Lat FLOAT, Lon FLOAT, Cutoff FLOAT, Week INT, Sens FLOAT, Overlap FLOAT, File_Name VARCHAR(100) NOT NULL)");
  db.prepare("INSERT INTO detections VALUES ('2026-12-23','14:28:27','Turdus merula','Merle noir',.88,0,0,.7,52,1,0,?)").run(file); db.close();
  const { spawn } = require('child_process');
  const srv = spawn(process.execPath, ['server/server.js'], { cwd: st.repo, env: { ...st.env, BIRDASH_PORT: String(port), BIRDENGINE_STATUS: path.join(st.home, 'no-engine.json') }, stdio: 'ignore' });
  t.after(() => srv.kill());
  const url = p => `http://127.0.0.1:${port}/api${p}`, get = p => fetch(url(p)).then(async r => [r.status, await r.json()]);
  for (let i = 0; i < 100; i++) { try { await fetch(url('/health?light=1')); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const c = `/detections/clip?file=${encodeURIComponent(file)}`;
  assert.deepEqual(await get(c), [200, { known: true, offset: 9, chunk: 3, call: null, ask: true, stability: null }]);
  assert.deepEqual((await get('/detections/clip?file=nope.mp3'))[1], { known: false, call: null, ask: false });
  assert.equal((await get('/detections/clip'))[0], 400);
  await new Promise(r => setTimeout(r, 7500));                       // the tables come after the start
  const post = f => fetch(url('/detections/locate'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file: f }) }).then(r => r.json());
  const call = { found: true, t0: 2.5, t1: 3.5, heard: 0.9, share: 0.95 };
  assert.deepEqual(await post(file), call); assert.deepEqual(await post(file), call);
  const asked = fs.readFileSync(path.join(st.home, 'asked'), 'utf8').trim().split('\n');
  assert.equal(asked.length, 1); assert.match(asked[0], /locate\.py .*Merle_noir-88.* Turdus merula BirdNET 9 /);
  assert.deepEqual((await get(c))[1].call, call);
  assert.deepEqual(await post('../../etc/passwd'), { error: 'not found' });
  // The same station: one model, and a database that had no Model column.
  assert.deepEqual((await get('/detectors'))[1], { birdnet: true, birdnet3: false, perch: false });
  for (const p of ['/today', '/quality', '/trends', '/groups', '/biodiversity', '/flagged-detections', '/models/compare', '/seasons/report']) assert.ok((await get(p))[0] < 500, p);
});

test('one model: every text that has a version for it has it in the four languages', () => {
  const D = Object.fromEntries(['fr', 'en', 'de', 'nl'].map(l => [l, JSON.parse(read('public', 'i18n', l + '.json'))]));
  const keys = Object.keys(D.fr).filter(k => k.endsWith('_one_model'));
  assert.ok(keys.length >= 8);
  for (const l in D) for (const k of keys) {
    assert.ok(D[l][k], `${l} ${k}`); assert.ok(D[l][k.slice(0, -'_one_model'.length)], `${l}: ${k} replaces nothing`);
    assert.doesNotMatch(D[l][k], /BirdNET|Perch/, `${l} ${k}`);
  }
});

test('the detailed view needs only the shared style sheet', () => {
  const css = read('public', 'css', 'bird-styles.css'), js = read('public', 'js', 'bird-spectro-modal.js');
  const classes = new Set([...js.matchAll(/ class="([^"]+)"/g)].flatMap(m => m[1].split(/\s+/)).filter(c => /^(sm-|stb-|play-|audio-|rstb-)/.test(c)));
  const missing = [...classes].filter(c => !new RegExp('\\.' + c + '(?![\\w-])').test(css));
  assert.deepEqual(missing.filter(c => !/^(sm-ico|sm-nowrap)$/.test(c)), []);
});
