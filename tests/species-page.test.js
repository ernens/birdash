'use strict';
// Species page (1.94.0): one confidence threshold, no dead delete code,
// texts in every language, icons instead of emoji, Wikidata units.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'species.html'), 'utf8');
const template = html.slice(0, html.indexOf('<script>\nconst {'));
const script = html.slice(html.indexOf('<script>\nconst {'));

test('every text key exists in every language', () => {
  const keys = new Set([...html.matchAll(/\bt\('([a-z0-9_]+)'/g)].map(m => m[1]).filter(k => !k.endsWith('_')));
  assert.ok(keys.size > 40);
  for (const lang of require('./helpers/langs')) {
    const dict = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n', lang + '.json'), 'utf8'));
    assert.deepEqual([...keys].filter(k => !(k in dict)), [], lang);
  }
});

test('no emoji or symbol glyphs as icons in the page; no French written in the script', () => {
  assert.doesNotMatch(template, /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u, 'emoji in the page');
  assert.doesNotMatch(template, />\s*[★☆⤓‹›▶⏹✕←→]\s*</, 'symbol used as a button');
  assert.doesNotMatch(script, /\|\| '(Partager|✓ Copié|Partage natif)/, 'French fallbacks');
});

test('one threshold: every detection count reads the display threshold, the confidence chart excepted', () => {
  // Every query on this species' rows, with what comes before FROM.
  const queries = [...script.matchAll(/`SELECT[^`]*FROM active_detections\s+WHERE Com_Name = \?[^`]*`/g)].map(m => m[0]);
  assert.ok(queries.length >= 5, queries.length);
  const without = queries.filter(q => !/Confidence >= \?/.test(q));
  assert.equal(without.length, 1, 'only the confidence distribution reads every detection');
  assert.match(without[0], /GROUP BY b/);
  assert.match(script, /SUM\(Confidence >= \?\) AS total, COUNT\(\*\) AS everything/, 'the count below the threshold is shown');
  assert.match(script, /Q\.speciesWithCounts\(C\(\)\)/, 'the list holds species with a detection at the threshold');
});

test('the delete code that no button opened is gone; history and back link are there', () => {
  for (const dead of ['executeBulkDelete', 'openManageDets', 'confirmDeleteOne', 'manageDeleteSelected', 'deleteToast', 'method: \'DELETE\', headers: authHeaders(),\n            body: JSON.stringify({ date']) {
    assert.ok(!html.includes(dead), dead);
  }
  assert.match(script, /history\.pushState/);
  assert.match(script, /addEventListener\('popstate'/);
  assert.match(template, /data-testid="species-back"/);
});

test('Wikidata lengths and masses use their unit', () => {
  process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-'));
  const { wikidataMeasure } = require('../server/routes/photos');
  const q = (amount, unit, lowerBound, upperBound) => ({ mainsnak: { datavalue: { value: { amount, unit: 'http://www.wikidata.org/entity/' + unit, lowerBound, upperBound } } } });
  assert.equal(wikidataMeasure({ P2050: [q('+239', 'Q174789')] }, ['P2050'], 'cm'), '24 cm', 'millimetres (the 239 cm sparrow)');
  assert.equal(wikidataMeasure({ P2050: [q('+0.92', 'Q11573')] }, ['P2050'], 'cm'), '92 cm', 'metres');
  assert.equal(wikidataMeasure({ P2043: [q('+6', 'Q218593')] }, ['P2043'], 'cm'), '15 cm', 'inches');
  assert.equal(wikidataMeasure({ P2043: [q('+14', 'Q174728'), q('+16', 'Q174728')] }, ['P2043', 'P2048'], 'cm'), '14–16 cm', 'a range');
  assert.equal(wikidataMeasure({ P2043: [q('+15', 'Q174728', '+14', '+16')] }, ['P2043'], 'cm'), '14–16 cm', 'bounds');
  assert.equal(wikidataMeasure({ P2048: [q('+9', 'Q174728')] }, ['P2043', 'P2048'], 'cm'), '9 cm', 'height when there is no length');
  assert.equal(wikidataMeasure({ P2067: [q('+0.03', 'Q11570')] }, ['P2067'], 'g'), '30 g');
  assert.equal(wikidataMeasure({ P2067: [q('+1500', 'Q41803')] }, ['P2067'], 'g'), '1.5 kg');
  assert.equal(wikidataMeasure({ P2050: [q('+2', 'Q999')] }, ['P2050'], 'cm'), '', 'unknown unit left out');
  assert.equal(wikidataMeasure({}, ['P2050'], 'cm'), '');
  const as = (c, role) => ({ ...c, qualifiers: { P3831: [{ datavalue: { value: { id: role } } }] } }), g = 'Q41803', birth = 'Q4128476', adult = 'Q78101716';
  assert.equal(wikidataMeasure({ P2067: [as(q('+9.9', g), birth), as(q('+221', g), adult), as(q('+191', g), adult)] }, ['P2067'], 'g'), '191–221 g', 'the weight at birth left out (magpie)');
  assert.equal(wikidataMeasure({ P2067: [as(q('+60', g), birth), q('+925', g)] }, ['P2067'], 'g'), '925 g');
  assert.equal(wikidataMeasure({ P2067: [q('+1041', g), { ...q('+25', g), qualifiers: { P518: [{}] } }] }, ['P2067'], 'g'), '1 kg', 'an egg is not a raven');
  assert.equal(wikidataMeasure({ P2067: [q('+689', g), q('+1.6', 'Q11570')] }, ['P2067'], 'g'), '0.69–1.6 kg', 'one unit for both ends');
});

test('weather chips fill in when their weather arrives after the rows', () => {
  const chip = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bird-weather-chip.js'), 'utf8');
  assert.match(chip, /cacheVersion\.value\+\+/);
  assert.match(chip, /computed\(\(\) => \(cacheVersion\.value, lookup\(/);
});

test('species-info cache on disk keeps the older copies a newer one does not replace', () => {
  const { speciesInfoEntries, _speciesInfoCache: c } = require('../server/routes/photos');
  c.clear();
  c.set('v4|Passer domesticus|fr', { json: '{}', ts: 1 });
  c.set('v5|Passer domesticus|fr', { json: '{}', ts: 2 });
  c.set('v4|Turdus merula|fr', { json: '{}', ts: 1 });
  c.set('v5|Parus major|fr', { json: '{}', ts: 1 }); c.set('v6|Parus major|fr', { json: '{}', ts: 2 });
  assert.deepEqual(speciesInfoEntries().map(([k]) => k).sort(), ['v4|Turdus merula|fr', 'v5|Passer domesticus|fr', 'v6|Parus major|fr']);
  c.clear();
});

test('a site that never answers does not keep a species waiting', async () => {
  const { fetchJson } = require('../server/routes/photos');
  const srv = require('http').createServer((req, res) => { if (req.url === '/half') { res.writeHead(200); res.write('{"a":'); } });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  assert.equal(await fetchJson(base + '/none', {}, 150), null);
  assert.equal(await fetchJson(base + '/half', {}, 150), null, 'an answer cut half way');
  srv.closeAllConnections(); srv.close();
});

test('the photos: nothing to reload, and as large as the window on a click', () => {
  const p = require('fs').readFileSync(require('path').join(__dirname, '..', 'public/species.html'), 'utf8');
  assert.match(p, /if \(more\) loadMore\(sciName, epoch\);/);
  assert.match(p, /species-info\?fresh=1&sci=/);
  assert.match(p, /data-testid="species-photo-open"/);
  assert.match(p, /class="sp-thumb" :class="\{active:i===photoIdx\}" @click="openPhoto\(i\)"/, 'a thumbnail opens it too');
  const view = p.slice(p.indexOf('v-if="photoOpen && photos.length"'), p.indexOf('── Share ──'));
  assert.match(view, /v-dialog="closePhoto" role="dialog" aria-modal="true"/);
  assert.match(view, /class="sp-view-attr">\{\{photos\[photoIdx\]\.attr\}\}/, 'always with its author');
  for (const l of require('./helpers/langs')) assert.ok(JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'public/i18n', l + '.json'), 'utf8')).sp_photo_open, l);
});
