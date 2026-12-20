'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { cardOf } = require('../server/lib/microphone');

const ROOT = path.join(__dirname, '..');

test('the card behind an ALSA device', () => {
  assert.deepEqual(cardOf('hw:CARD=AIMicro,DEV=0'), { id: 'AIMicro' });
  assert.deepEqual(cardOf('dsnoop:CARD=AIMicro,DEV=0'), { id: 'AIMicro' });
  assert.deepEqual(cardOf('plughw:1,0'), { num: 1 });
  for (const d of ['birdash', 'default', '', undefined]) assert.equal(cardOf(d), null);
});

test('migration 019 drops unused audio settings, keeps the others and a copy', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm019-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (...p) => path.join(dir, 'config', ...p);
  fs.mkdirSync(at('local'), { recursive: true });
  const before = { device_id: 'birdash', highpass_enabled: true, denoise_enabled: true, denoise_strength: 0.8, noise_profile_enabled: true, noise_profile_path: 'x', channel_strategy: 'vote', hop_size_s: 2.5, cal_date: null, profile_name: 'bord_de_route' };
  fs.writeFileSync(at('audio_config.json'), JSON.stringify(before));
  fs.writeFileSync(at('adaptive_gain.json'), '{}');
  fs.writeFileSync(at('noise_profile.wav'), 'x');
  const run = () => {
    const r = spawnSync('bash', [path.join(ROOT, 'scripts/migrations/019-audio-settings.sh')], { encoding: 'utf8', env: { ...process.env, REPO_DIR: dir } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.doesNotMatch(run(), /already applied/);
  assert.deepEqual(read(at('audio_config.json')), { device_id: 'birdash', highpass_enabled: true, denoise_enabled: false, denoise_strength: 0.8 });
  assert.deepEqual(read(at('local', 'before-019', 'audio_config.json')), before);
  assert.deepEqual(fs.readdirSync(at()).sort(), ['audio_config.json', 'local']);
  assert.match(run(), /already applied/);
});

test('migration 019 leaves a chosen noise reduction on', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm019-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'config'));
  const file = path.join(dir, 'config', 'audio_config.json');
  fs.writeFileSync(file, JSON.stringify({ denoise_enabled: true, noise_profile_enabled: false, profile_name: 'jardin' }));
  assert.equal(spawnSync('bash', [path.join(ROOT, 'scripts/migrations/019-audio-settings.sh')], { env: { ...process.env, REPO_DIR: dir } }).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { denoise_enabled: true });
});
