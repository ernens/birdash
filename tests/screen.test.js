'use strict';
/** Settings > External display: nothing pretends to work when no screen is installed. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { startStation } = require('./helpers/station');

const PORT = 17496;
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'birdash' };

test('external display', async t => {
  const station = await startStation(PORT);
  t.after(() => station.stop());
  const url = p => `http://127.0.0.1:${PORT}${p}`;
  const status = () => fetch(url('/api/tft-display/status')).then(r => r.json());

  await t.test('without a screen, it says so and refuses to start', async () => {
    const s = await status();
    assert.equal(s.service.installed, false);
    assert.equal(s.install, null);
    const r = await fetch(url('/api/tft-display/service'), { method: 'POST', headers: H, body: JSON.stringify({ action: 'start' }) });
    assert.equal(r.status, 409);
    assert.equal(station.calls().some(c => /birdash-tft/.test(c) && /start/.test(c)), false);
  });

  await t.test('the end of the installation is followed', async () => {
    const r = await fetch(url('/api/tft-display/install'), { method: 'POST', headers: H });
    assert.equal(r.status, 202);
    let s;
    for (let i = 0; i < 20; i++) { s = await status(); if (s.install && s.install.state !== 'running') break; await new Promise(x => setTimeout(x, 100)); }
    assert.equal(s.install.state, 'done', JSON.stringify(s.install));
    assert.ok(station.calls().some(c => /^sudo -n \S+\/scripts\/tft-install\.sh$/.test(c)));
  });

  await t.test('the last detection shown is one shown everywhere else', async () => {
    const db = new Database(station.env.BIRDASH_DB);
    const add = db.prepare("INSERT INTO detections (Date, Time, Sci_Name, Com_Name, Confidence, File_Name) VALUES (date('now','localtime'), ?, ?, ?, ?, '')");
    add.run('00:00:01', 'Pica pica', 'Pie bavarde', 0.95);
    add.run('00:00:02', 'Corvus corone', 'Corneille noire', 0.2);
    db.close();
    const d = await fetch(url('/api/tft-display/frame-data')).then(r => r.json());
    assert.equal(d.latestDet.sciName, 'Pica pica');
  });
});
