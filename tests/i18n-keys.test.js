'use strict';
// Every label used in the interface must exist in all four languages.
// Static keys only (t('some_key')); keys built at runtime (t('wn_quality_' + x))
// are not checked here.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const PUB = path.join(__dirname, '..', 'public');
const LANGS = require('./helpers/langs');
const dicts = Object.fromEntries(LANGS.map(l => [l, JSON.parse(fs.readFileSync(path.join(PUB, 'i18n', l + '.json'), 'utf8'))]));

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'i18n' || e.name === 'img' ? [] : files(p);
    return /\.(html|js)$/.test(e.name) && !/\.min\.js$/.test(e.name) ? [p] : [];
  });
}

const used = new Set();
for (const f of files(PUB)) {
  const src = fs.readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '');
  for (const m of src.matchAll(/\bt\(\s*'([a-z][a-z0-9_]*[a-z0-9])'/g)) used.add(m[1]);
}
// Menu labels come from NAV_KEYS, not from t('…') calls.
const core = fs.readFileSync(path.join(PUB, 'js', 'bird-vue-core.js'), 'utf8');
const nav = core.match(/const NAV_KEYS = \{([\s\S]*?)\};/);
for (const m of nav[1].matchAll(/:\s*'([a-z_]+)'/g)) used.add(m[1]);

for (const l of LANGS) {
  test(`every interface label exists in ${l}.json`, () => {
    const missing = [...used].filter(k => dicts[l][k] === undefined).sort();
    assert.deepStrictEqual(missing, [], `missing in ${l}: ${missing.join(', ')}`);
  });
}

test('the four language files have the same keys', () => {
  const all = new Set(LANGS.flatMap(l => Object.keys(dicts[l])));
  for (const l of LANGS) {
    const missing = [...all].filter(k => !(k in dicts[l]));
    assert.deepStrictEqual(missing, [], `keys missing in ${l}: ${missing.slice(0, 20).join(', ')}`);
  }
});
