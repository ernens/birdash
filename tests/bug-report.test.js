'use strict';
/** Bug report: a useful diagnostic, nothing secret in it, and a way out without a GitHub token. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startStation } = require('./helpers/station');
const D = require('../server/lib/diagnostics');

test('redact: stored secrets and the shapes secrets take', () => {
  const secrets = ['bw-station-token-123', 'tgram://123456:ABCDEF/987'];
  const coords = [{ raw: '49.69705', round: '49.7' }];
  const text = [
    'sending to tgram://123456:ABCDEF/987 failed',
    'BirdWeather id bw-station-token-123',
    'ntfy://ntfy.sh/my-topic-name and https://example.org/a?token=abc123&x=1',
    'rtsp://admin:hunter2@192.168.2.50/stream',
    'mail björn.test@example.com',
    'key 3f9a1c2b7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a',
    'nas password enc:v1:QUJDREVGRw==:xyz',
    '/home/bjorn/birdash/engine/audio/incoming/2026-12-21-birdnet-13:04:12.wav',
    'station at 49.69705 N',
    'Done: 0 detections in 3.8s, Model BirdNET_GLOBAL_6K_V2.4_Model_FP16',
  ].join('\n');
  const out = D.redact(text, secrets, coords);
  for (const s of ['bw-station-token-123', 'ABCDEF', 'my-topic-name', 'abc123', 'hunter2', 'example.com', '3f9a1c2b', 'QUJDREVG', 'bjorn', '49.69705']) {
    assert.ok(!out.includes(s), `${s} still in:\n${out}`);
  }
  // What helps debugging stays.
  for (const s of ['failed', 'https://example.org/a?token=[secret]&x=1', '/home/<user>/birdash/engine/audio/incoming/2026-12-21-birdnet-13:04:12.wav', '49.7', 'BirdNET_GLOBAL_6K_V2.4_Model_FP16', '192.168.2.50']) {
    assert.ok(out.includes(s), `${s} missing in:\n${out}`);
  }
});

const JOURNAL = [
  '2026-12-21T13:04:58+01:00 pi python[5]: [13:04:58][birdengine][INFO] Analyzing: 2026-12-21-birdnet-13:04:12.wav',
  '2026-12-21T13:05:12+01:00 pi python[5]: [13:05:12][birdengine][ERROR] Error processing /home/pi/birdash/engine/audio/incoming/2026-12-21-birdnet-13:04:12.wav',
  '2026-12-21T13:05:12+01:00 pi python[5]: Traceback (most recent call last):',
  '2026-12-21T13:05:12+01:00 pi python[5]:   File "/home/pi/birdash/engine/models.py", line 105, in predict',
  '2026-12-21T13:05:12+01:00 pi python[5]:     self.interpreter.invoke()',
  '2026-12-21T13:05:12+01:00 pi python[5]: RuntimeError: There is at least 1 reference to internal data',
  '2026-12-21T13:05:40+01:00 pi python[5]: [13:05:40][birdengine][INFO] Analyzing: 2026-12-21-birdnet-13:04:57.wav',
  '2026-12-21T13:09:12+01:00 pi python[5]: [13:09:12][birdengine][ERROR] Error processing /home/pi/birdash/engine/audio/incoming/2026-12-21-birdnet-13:08:30.wav',
  '2026-12-21T13:09:13+01:00 pi node[9]: [BIRDASH] GET /api/errors-page → pathname: /api/errors-page',
];

test('errors are grouped, the latest comes with its traceback', () => {
  const groups = D.groupErrors(JOURNAL);
  const proc = groups.find(g => /Error processing/.test(g.example));
  assert.equal(proc.count, 2);
  assert.equal(proc.first.slice(11, 16), '13:05');
  assert.equal(proc.last.slice(11, 16), '13:09');
  assert.ok(!groups.some(g => /GET \/api/.test(g.example)), 'routine request lines are not errors');
  const ctx = D.contextOf(JOURNAL.slice(0, 7));
  assert.match(ctx, /Traceback/);
  assert.match(ctx, /reference to internal data/);
  assert.match(ctx, /Analyzing: 2026-12-21-birdnet-13:04:12/);
});

test('preview and report without a GitHub token: a file, secrets masked', async t => {
  const station = await startStation(17503, { before: s => {
    fs.appendFileSync(path.join(s.home, 'birdnet.conf'), '\nBIRDWEATHER_ID=bw-secret-station-0042\n');
    fs.writeFileSync(path.join(s.repo, 'config', 'apprise.txt'), 'tgram://987654:SECRETBOT/111\n');
  } });
  t.after(() => station.stop());
  const api = 'http://127.0.0.1:17503/api/bug-report';
  const st = await fetch(api + '/status').then(r => r.json());
  assert.equal(st.github, false);

  const pv = await fetch(api + '/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client: { page: 'species.html', browser: 'test', screen: '1x1', lang: 'fr' }, withLogs: true }) }).then(r => r.json());
  assert.match(pv.text, /## Station/);
  assert.match(pv.text, /Birdash \d+\.\d+\.\d+/);
  assert.match(pv.text, /page species\.html/);
  assert.match(pv.text, /## Errors, last 24 hours/);

  const bad = await fetch(api, { method: 'POST', body: JSON.stringify({ title: '', description: 'x' }) });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'title_required');

  const r = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    title: 'Erreur du moteur', description: 'Vu à 13 h 05, jeton bw-secret-station-0042 et tgram://987654:SECRETBOT/111',
    diagnostic: pv.text + '\nextra tgram://987654:SECRETBOT/111' }) }).then(r => r.json());
  assert.equal(r.method, 'file');
  assert.match(r.filename, /^birdash-bug-\d{4}-\d{2}-\d{2}T[\d-]+-erreur-du-moteur\.txt$/);
  assert.match(r.text, /# Erreur du moteur/);
  assert.match(r.text, /## Station/);
  for (const s of ['bw-secret-station-0042', 'SECRETBOT']) assert.ok(!r.text.includes(s), s);
  const kept = path.join(station.repo, 'config', 'bug-reports', r.filename);
  assert.equal(fs.readFileSync(kept, 'utf8'), r.text);
  assert.equal(fs.statSync(kept).mode & 0o777, 0o600);
});
