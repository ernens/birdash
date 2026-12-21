'use strict';
/** Photos: small copies on request, and kept by the browser without asking. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { startStation } = require('./helpers/station');

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('photo-idx: browser keeps it 5 min, small copy with ?w=160', async t => {
  const station = await startStation(17501);
  t.after(() => station.stop());
  const dir = path.join(station.home, 'birdash', 'photo-cache');
  fs.mkdirSync(dir, { recursive: true });
  const big = path.join(dir, 'Erithacus_rubecula_3.jpg');
  if (hasFfmpeg) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=732x1024:rate=1', '-frames:v', '1', '-q:v', '2', big]);
  else fs.writeFileSync(big, Buffer.alloc(4096, 1));   // headers only: not decoded
  const url = 'http://127.0.0.1:17501/api/photo-idx?sci=Erithacus%20rubecula&idx=3&v=2';

  const full = await fetch(url);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('cache-control'), 'max-age=300, stale-while-revalidate=604800');
  const fullLen = (await full.arrayBuffer()).byteLength;
  const again = await fetch(url, { headers: { 'If-None-Match': full.headers.get('etag') } });
  assert.equal(again.status, 304);

  if (!hasFfmpeg) return t.skip('no ffmpeg here: the original is served instead');
  const small = await fetch(url + '&w=160');
  const smallLen = (await small.arrayBuffer()).byteLength;
  assert.ok(smallLen < fullLen / 4, `${smallLen} vs ${fullLen}`);
  const thumb = path.join(dir, 'Erithacus_rubecula_3.w160.jpg');
  assert.ok(fs.existsSync(thumb));
  const dims = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', thumb]).toString().trim();
  assert.equal(dims, '160,224');   // the smaller side is 160
  // Made once: asked again, the same file is served.
  const mtime = fs.statSync(thumb).mtimeMs;
  await (await fetch(url + '&w=160')).arrayBuffer();
  assert.equal(fs.statSync(thumb).mtimeMs, mtime);
  // A width not offered: the original.
  assert.equal((await (await fetch(url + '&w=999')).arrayBuffer()).byteLength, fullLen);
});
