'use strict';
/** Long tasks: what the header icon is told (server/lib/tasks.js, GET /api/tasks). */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { startStation } = require('./helpers/station');
const ROOT = path.join(__dirname, '..');
const fresh = () => { delete require.cache[require.resolve('../server/lib/tasks')]; return require('../server/lib/tasks'); };

test('a task: progress, then its end, told once it is over', () => {
  const T = fresh(), t = T.begin('trash', { total: 200 });
  assert.deepStrictEqual({ ...T.list().running[0], startedAt: 0 }, { kind: 'trash', startedAt: 0, percent: 0, done: 0, total: 200 });
  t.progress(199); assert.equal(T.list().running[0].percent, 99);
  t.progress(200); assert.equal(T.list().running[0].percent, 99, '100 % only when it is over');
  t.end('partial'); t.end('failed');
  const l = T.list();
  assert.equal(l.running.length, 0);
  assert.deepStrictEqual(l.ended.map(e => [e.kind, e.outcome, e.quiet]), [['trash', 'partial', false]], 'the first end counts');
});

test('no total: no percentage; a share: no count', () => {
  const T = fresh();
  T.begin('dbcheck'); const s = T.begin('images', { total: 1, count: false }); s.progress(0.424);
  const [a, b] = T.list().running;
  assert.equal(a.percent, null);
  assert.equal(b.percent, 42); assert.ok(!('total' in b));
});

test('a task followed elsewhere, its old end is forgotten, a broken file is not a task', () => {
  const T = fresh();
  let s = { state: 'running', step: 'audio', percent: 41.6, startedAt: '2026-12-24T07:00:00Z', at: new Date().toISOString() };
  T.watch('backup', () => s); T.watch('update', () => { throw new Error('ENOENT'); }); T.watch('display', () => null);
  assert.deepStrictEqual(T.list().running, [{ kind: 'backup', startedAt: '2026-12-24T07:00:00Z', percent: 42, step: 'audio' }]);
  s = { state: 'failed', at: new Date().toISOString() };
  assert.deepStrictEqual(T.list(), { running: [], ended: [{ kind: 'backup', outcome: 'failed', quiet: false, at: s.at }] });
  s = { state: 'ok', at: new Date(Date.now() - 11 * 60000).toISOString() };
  assert.deepStrictEqual(T.list(), { running: [], ended: [] });
});

test('every kind of task has a name in the four languages, an icon and known outcomes', () => {
  const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const files = ['server/lib', 'server/routes'].flatMap(d => fs.readdirSync(path.join(ROOT, d)).filter(f => f.endsWith('.js')).map(f => read(`${d}/${f}`)));
  const kinds = new Set(['trash', 'restore', 'delete']);
  for (const s of files) for (const m of s.matchAll(/(?:\.begin|tasks\.watch)\('(\w+)'/g)) kinds.add(m[1]);
  assert.ok(kinds.size >= 12, [...kinds].join());
  const core = read('public/js/bird-vue-core.js'), icons = read('public/js/bird-icons.js');
  const table = name => Object.fromEntries([...core.match(new RegExp(`const ${name} = \\{(.*)\\};`))[1].matchAll(/(\w+): '([^']+)'/g)].map(m => [m[1], m[2]]));
  const icon = table('TASK_ICON'), page = table('TASK_PAGE');
  for (const k of kinds) assert.ok(icon[k] && icons.includes(`'${icon[k]}':`), `icon of ${k}`);
  for (const p of Object.values(page)) assert.ok(fs.existsSync(path.join(ROOT, 'public', p.split(/[?#]/)[0])), p);
  for (const l of ['fr', 'en', 'de', 'nl']) {
    const j = JSON.parse(read(`public/i18n/${l}.json`));
    for (const k of [...[...kinds].map(k => 'task_' + k), ...['ok', 'partial', 'stopped', 'failed'].map(o => 'task_end_' + o)]) assert.ok(j[k], `${l}: ${k}`);
  }
});

test('GET /api/tasks: reads the files of the backup and of the update, says nothing private', async () => {
  const now = () => new Date().toISOString(), ago = min => new Date(Date.now() - min * 60000).toISOString();
  const st = await startStation(17491), cfg = path.join(st.repo, 'config');
  const put = (f, o) => fs.writeFileSync(path.join(cfg, f), JSON.stringify(o));
  const get = async () => { const r = await fetch('http://127.0.0.1:17491/api/tasks'); assert.equal(r.status, 200); return r.json(); };
  try {
    assert.deepStrictEqual(await get(), { running: [], ended: [] });
    put('backup-status.json', { state: 'running', step: 'nas', detail: '/mnt/secret', percent: 12, startedAt: ago(3), updatedAt: now() });   // a script of the user's own
    put('update-progress.json', { state: 'running', step: 'Fetching origin/main', detail: 'private', updatedAt: now() });
    let d = await get();
    assert.deepStrictEqual(d.running.map(x => [x.kind, x.percent, x.step]), [['backup', 12, undefined], ['update', null, undefined]]);
    assert.ok(!/secret|private/.test(JSON.stringify(d)));
    put('backup-status.json', { state: 'completed', partial: true, updatedAt: now() });
    put('update-progress.json', { state: 'running', step: 'x', updatedAt: ago(12) });   // died twelve minutes ago
    d = await get();
    assert.deepStrictEqual(d.running, []);
    assert.deepStrictEqual(d.ended.map(x => [x.kind, x.outcome]), [['backup', 'partial'], ['update', 'failed']]);
    put('update-progress.json', { state: 'done', step: 'up-to-date', updatedAt: now() });
    assert.deepStrictEqual((await get()).ended.map(x => x.kind), ['backup']);
  } finally { await st.stop(); }
});
