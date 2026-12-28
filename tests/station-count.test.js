'use strict';
/** Counting the stations (server/lib/station-count.js): never without a yes, once a month, and nothing about the station leaves. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const c = require('../server/lib/station-count');
const { SETTINGS_VALIDATORS } = require('../server/lib/config');

const NOW = new Date('2027-01-10T12:00:00Z');
const reply = (status, headers = {}, body = '') => ({ status, ok: status < 300, headers: new Map(Object.entries(headers)), arrayBuffer: async () => Buffer.from(body), json: async () => JSON.parse(body) });
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'count-')), 'state.json');

test('without a yes, no request at all', async () => {
  for (const v of [undefined, '', '0', 'yes', 'true']) {
    let n = 0;
    assert.equal(await c.round(async () => ({ STATION_COUNT: v }), { now: NOW, file: tmp(), get: async () => { n++; return reply(200); } }), false);
    assert.equal(n, 0, String(v));
  }
});

test('after a yes: once a month, the file of the month, and nothing of the station', async () => {
  const seen = [], file = tmp(), conf = async () => ({ STATION_COUNT: '1', SITE_NAME: 'Secret name', LATITUDE: '12.3456', LONGITUDE: '65.4321', BIRDWEATHER_ID: 'token' });
  const get = async (url, o) => { seen.push({ url, o }); return new URL(url).hostname === 'github.com' ? reply(302, { location: 'https://release-assets.githubusercontent.com/x' }) : reply(200); };
  assert.equal(await c.round(conf, { now: NOW, file, get }), true);
  assert.equal(await c.round(conf, { now: new Date('2027-01-31T23:59:00Z'), file, get }), false, 'same month');
  assert.deepEqual(seen.map(s => s.url), ['https://github.com/ernens/birdash/releases/download/census/2027-01.txt', 'https://release-assets.githubusercontent.com/x']);
  for (const { o } of seen) assert.deepEqual([o.method, o.body, o.headers], [undefined, undefined, { 'User-Agent': 'birdash' }]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))), ['month', 'at']);
  assert.equal(await c.round(conf, { now: new Date('2027-02-01T00:10:00Z'), file, get }), true, 'the month after');
});

test('no file or no network: not counted, tried again later; no other site is followed', async () => {
  const file = tmp(), conf = async () => ({ STATION_COUNT: '1' });
  assert.equal(await c.round(conf, { now: NOW, file, get: async () => reply(404) }), false);
  await assert.rejects(c.round(conf, { now: NOW, file, get: async () => { throw new Error('offline'); } }));
  const seen = [];
  assert.equal(await c.round(conf, { now: NOW, file, get: async u => { seen.push(u); return reply(302, { location: 'https://example.com/x' }); } }), false);
  assert.equal(seen.length, 1);
  assert.equal(fs.existsSync(file), false);
});

test('the question: after a week, and never again once answered', () => {
  assert.equal(c.toAsk(NOW, {}, '2027-01-03'), true);
  assert.equal(c.toAsk(NOW, { STATION_COUNT: '' }, '2020-01-01'), true);
  assert.equal(c.toAsk(NOW, {}, '2027-01-04'), false, 'six days');
  assert.equal(c.toAsk(NOW, {}, null), false, 'no detection');
  for (const v of ['0', '1', 0, 1]) assert.equal(c.toAsk(NOW, { STATION_COUNT: v }, '2020-01-01'), false);
  for (const [v, ok] of [['', true], ['0', true], ['1', true], ['2', false], ['yes', false]]) assert.equal(!!SETTINGS_VALIDATORS.STATION_COUNT(v), ok, v);
});

test('the figures: unknown is not zero, the latest month first, the months to come left out', async () => {
  assert.equal(await c.figures(async () => reply(403), +NOW), null);
  assert.equal(await c.figures(async () => { throw new Error('offline'); }, +NOW), null);
  const assets = [['2026-12.txt', 4], ['2027-01.txt', 7], ['2027-02.txt', 1], ['notes.txt', 9], ['2026-11.txt', 0]].map(([name, download_count]) => ({ name, download_count }));
  assert.deepEqual(await c.figures(async () => reply(200, {}, JSON.stringify({ assets })), +NOW), [{ month: '2027-01', stations: 7 }, { month: '2026-12', stations: 4 }]);
  assert.equal((await c.figures(async () => { throw new Error('not asked again'); }, +NOW + 3600e3)).length, 2);
});

test('the page: two buttons that weigh the same, nothing ticked ahead', () => {
  const home = fs.readFileSync(path.join(__dirname, '../public/overview.html'), 'utf8');
  const cls = id => new RegExp(`class="([^"]+)"[^>]*data-testid="${id}"`).exec(home)[1];
  assert.equal(cls('overview-count-yes'), cls('overview-count-no'));
  assert.match(fs.readFileSync(path.join(__dirname, '../public/settings.html'), 'utf8'), /STATION_COUNT: '',/);
});
