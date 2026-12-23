'use strict';
/** Spectrogram pictures next to the sounds (1.112.0): deleted on request, never without their sound. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'images-state-'));
process.env.BIRDASH_STATE_DIR = state;
const images = require('../server/lib/spectro-images');
const { SETTINGS_VALIDATORS } = require('../server/lib/config');
const { startStation } = require('./helpers/station');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
test.after(() => fs.rmSync(state, { recursive: true, force: true }));

function make(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'images-')), songs = path.join(dir, 'Extracted', 'By_Date');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, n) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(n)); return f; };
  const all = () => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => e.name).sort();
  return { dir, songs, put, all };
}

test('a picture goes only when its sound is there and not empty', async t => {
  const s = make(t), D = 'Extracted/By_Date/2026-05-01/Merle_noir/';
  s.put(D + 'a.mp3', 100); s.put(D + 'a.mp3.png', 700);
  s.put(D + 'orphan.mp3.png', 700);
  s.put(D + 'empty.mp3', 0); s.put(D + 'empty.mp3.png', 700);
  s.put(D + 'other.png', 5);
  s.put('Extracted/By_Date/notes/x/b.mp3', 1); s.put('Extracted/By_Date/notes/x/b.mp3.png', 1);
  s.put('Trashed/By_Date/2026-05-02/Pie/c.mp3', 100); s.put('Trashed/By_Date/2026-05-02/Pie/c.mp3.png', 50);
  let ended = 0;
  const r = await images.clean(s.songs, () => ended++);
  assert.deepEqual([r.removed, r.bytes, r.kept, r.errors, r.stopped, ended], [2, 750, 2, 0, false, 1]);
  assert.deepEqual(s.all(), ['a.mp3', 'b.mp3', 'b.mp3.png', 'c.mp3', 'empty.mp3', 'empty.mp3.png', 'orphan.mp3.png', 'other.png']);
  assert.equal(images.status().last.removed, 2);
  assert.equal((await images.clean(s.songs)).removed, 0, 'again: nothing left to do');
});

test('a picture with another hard link gives no room back, and it is said', async t => {
  const s = make(t), D = 'Extracted/By_Date/2026-05-01/Pie/';
  s.put(D + 'a.mp3', 10); const png = s.put(D + 'a.mp3.png', 300);
  fs.linkSync(png, path.join(s.dir, 'copy.png'));
  const r = await images.clean(s.songs);
  assert.deepEqual([r.removed, r.bytes, r.linked], [1, 0, 300]);
});

test('stop, then take up again; one at a time', async t => {
  const s = make(t);
  for (let i = 0; i < 900; i++) { const f = `Extracted/By_Date/2026-05-0${1 + i % 3}/Pie/${i}.mp3`; s.put(f, 1); s.put(f + '.png', 2); }
  const p = images.clean(s.songs);
  assert.deepEqual(await images.clean(s.songs), { skipped: 'running' });
  while (images.status().now && images.status().now.removed < 100) await new Promise(r => setTimeout(r, 1));
  assert.equal(images.stop(), true);
  const r = await p;
  assert.ok(r.stopped && r.removed >= 100 && r.removed < 900, String(r.removed));
  assert.ok(r.day && r.share >= 0 && r.share < 1);
  assert.equal(r.removed + (await images.clean(s.songs)).removed, 900);
  assert.equal(images.stop(), false);
});

test('the route asks for a confirmation', async t => {
  const port = 17491, station = await startStation(port);
  t.after(() => station.stop());
  const post = (p, b) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await post('/api/storage/images', {})).status, 400);
  assert.equal((await post('/api/storage/images/stop', {})).status, 200);
  assert.equal((await post('/api/storage/images', { confirm: true })).status, 202);
});

test('the setting: off unless asked, read by the engine, shown by the page', () => {
  assert.ok(SETTINGS_VALIDATORS.SPECTRO_IMAGES('1') && SETTINGS_VALIDATORS.SPECTRO_IMAGES('0') && !SETTINGS_VALIDATORS.SPECTRO_IMAGES('2'));
  assert.match(read('engine', 'clips.py'), /if config\.get\("spectro_images"\):\s+try:\s+_generate_clip_spectrogram/);
  assert.match(read('engine', 'engine.py'), /conf\.get\("SPECTRO_IMAGES", "0"\)/);
  assert.match(read('public', 'settings.html'), /SPECTRO_IMAGES: '0'/);
  assert.match(read('install.sh'), /^SPECTRO_IMAGES=0$/m);
});
