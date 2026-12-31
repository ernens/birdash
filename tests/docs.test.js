'use strict';
/**
 * The documents say what the code does: links lead somewhere, pictures exist
 * and are used, every page and every file of the server is told, the four
 * READMEs have the same sections, figures match, and nothing private is in them.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const list = (d, re) => fs.readdirSync(path.join(ROOT, d)).filter(f => re.test(f));
const LANGS = { en: 'README.md', fr: 'README.fr.md', de: 'README.de.md', nl: 'README.nl.md' };
const READMES = Object.values(LANGS);
const DOCS = [...list('.', /\.md$/), ...list('docs', /\.md$/).map(f => 'docs/' + f), 'engine/ENGINE.md', 'scripts/migrations/README.md', 'tests/README.md', 'screenshots/CREDITS.md', '.github/SECURITY.md'];
const LIVING = DOCS.filter(f => f !== 'CHANGELOG.md');

/** The address GitHub gives to a title. */
const anchor = t => t.trim().toLowerCase().replace(/[`*]/g, '').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
const noCode = s => s.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
const titles = s => [...s.replace(/```[\s\S]*?```/g, '').matchAll(/^(#+) (.+)$/gm)];

test('every link and every picture leads somewhere', () => {
  const missing = [];
  for (const doc of LIVING) {
    const s = noCode(read(doc));
    for (const m of [...s.matchAll(/\]\(([^)\s]+)\)/g), ...s.matchAll(/(?:src|href)="([^"]+)"/g)]) {
      if (/^(https?:|mailto:)/.test(m[1])) continue;
      const [file, hash] = decodeURI(m[1]).split('#');
      const target = file ? path.join(path.dirname(doc), file) : doc;
      if (!fs.existsSync(path.join(ROOT, target))) missing.push(`${doc}: ${m[1]}`);
      else if (hash && /\.md$/.test(target) && !titles(read(target)).some(t => anchor(t[2]) === hash)) missing.push(`${doc}: ${m[1]} (no such title)`);
    }
  }
  assert.deepEqual(missing, []);
});

test('the four READMEs have the same shape and show the same pictures', () => {
  const shape = f => titles(read(f)).map(t => t[1].length).join('');
  const shots = (f, l) => [...read(f).matchAll(/src="(screenshots\/[^"]+)"/g)].map(m => m[1].replace(`/${l}/`, '/en/'));
  for (const [l, f] of Object.entries(LANGS)) {
    assert.equal(shape(f), shape('README.md'), `sections of ${f}`);
    assert.deepEqual(shots(f, l), shots('README.md', 'en'), `pictures of ${f}`);
    assert.equal((read(f).match(/^\|/gm) || []).length, (read('README.md').match(/^\|/gm) || []).length, `tables of ${f}`);
  }
});

test('pictures: every page has one, none is left unused, none is heavy', async () => {
  const { pages } = await import(path.join(ROOT, 'scripts/_pages.mjs'));
  const used = new Set(READMES.flatMap(f => [...read(f).matchAll(/src="screenshots\/([^"]+)"/g)].map(m => m[1])));
  const have = Object.keys(LANGS).flatMap(l => list('screenshots/' + l, /./).map(f => `${l}/${f}`)).concat(list('screenshots', /\.(webp|png)$/));
  assert.deepEqual(have.filter(f => !used.has(f)), [], 'on disk, in no README');
  for (const p of pages) {
    if (p.shot === false) continue;
    for (const l of p.story ? Object.keys(LANGS) : ['en']) assert.ok(have.includes(`${l}/${p.name}.webp`), `${l}/${p.name}.webp`);
  }
  for (const f of have) assert.ok(fs.statSync(path.join(ROOT, 'screenshots', f)).size < 300 * 1024, `${f} under 300 kB`);
  // A page of the site cannot be forgotten: neither here nor by smoke.mjs.
  const visited = new Set(pages.map(p => p.path.split(/[?#]/)[0]));
  const away = ['index.html', 'gallery.html', 'recent.html', 'login.html'];
  assert.deepEqual(list('public', /\.html$/).filter(f => !visited.has(f) && !away.includes(f)), []);
});

test('each photo has its author on one line', () => {
  const lines = read('screenshots/CREDITS.md').split('\n').slice(6).filter(Boolean);
  assert.ok(lines.length > 50);
  assert.deepEqual(lines.filter(l => !/^- \*[^*]+\*: \S/.test(l)), []);
});

test('ARCHITECTURE.md tells every page, route and library', () => {
  const s = read('ARCHITECTURE.md');
  const tell = (files, how) => files.filter(f => !s.includes(how(f)));
  assert.deepEqual(tell(list('server/routes', /\.js$/), f => `\`${f}\``), [], 'server/routes');
  assert.deepEqual(tell(list('server/lib', /\.js$/), f => `\`${f.slice(0, -3)}\``), [], 'server/lib');
  assert.deepEqual(tell(list('public', /\.html$/), f => `\`${f}\``), [], 'public');
  assert.deepEqual(tell(list('public/js', /\.js$/).filter(f => f !== 'birdash-local.js'), f => `\`${f}\``), [], 'public/js');
  assert.deepEqual(tell(list('engine', /\.py$/).filter(f => !f.startsWith('test_')), f => f), [], 'engine');
  // And nothing that is gone.
  for (const m of s.matchAll(/`((?:server|public|engine|scripts|config|docs|tests)\/[\w./-]+\.(?:js|mjs|py|sh|html|css|json|md|toml|db))`/g)) {
    if (/^config\/(audio_config|backup|backup-test|backup-count|restore-status|sounds-missing|alert-state|digest|update-state|station(-count)?|setup-completed|sound_level|review-quiet|set-aside|apprise)\.json|config\.toml$|birdash-local\.js$/.test(m[1])) continue; // made on the station
    assert.ok(fs.existsSync(path.join(ROOT, m[1])), `${m[1]} named in ARCHITECTURE.md`);
  }
  for (const m of s.matchAll(/\/api\/[a-z-]+(?:\/[a-z-]+)?/g)) {
    const word = m[0].split('/')[2];
    assert.ok(list('server/routes', /\.js$/).some(f => read('server/routes/' + f).includes('/api/' + word)) || read('server/routes/audio.js').includes(word), m[0]);
  }
});

test('the figures given match the code', () => {
  const themes = [...read('public/js/bird-vue-core.js').match(/const THEMES = \[([\s\S]*?)\n {2}\];/)[1].matchAll(/id:'([\w-]+)'/g)].map(m => m[1]);
  for (const f of READMES) assert.match(read(f), new RegExp(`\\b${themes.length} (themes|thèmes|Designs|thema's)`), f);
  const doc = read('docs/THEMES.md');
  assert.match(doc, new RegExp(`\\*\\*${themes.length} themes\\*\\*`));
  assert.deepEqual(themes.filter(t => !doc.includes(`| \`${t}\``)), []);
  const v3 = require('../server/lib/birdnet-v3.js');
  const mb = JSON.stringify(v3).match(/"(?:mb|MB|size_?mb)":(\d+)/i);
  if (mb) for (const f of READMES) assert.ok(read(f).includes(`${mb[1]} M`), `${f}: size of BirdNET V3`);
  assert.match(read('server/server.js'), /RATE_MAX\s*= 1200/); assert.match(read('ARCHITECTURE.md'), /1,200 requests/);
});

test('no document gives a real place, address or user', () => {
  for (const f of LIVING) {
    const s = read(f);
    for (const m of s.matchAll(/\b(?:[1-9]|\d\d)\.\d{4,}\b/g)) assert.ok(['50.8000', '4.4500'].includes(m[0]), `${f}: ${m[0]} looks like a position`);
    for (const m of s.matchAll(/\b192\.168\.\d+\.\d+\b/g)) assert.equal(m[0], '192.168.1.20', f);
    const home = s.match(/(?<!api)\/home\/(?!pi\b|<)[a-z]\w+/);
    assert.equal(home, null, `${f}: ${home && home[0]}`);
  }
});
