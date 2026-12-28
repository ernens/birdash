'use strict';
/**
 * The languages: the same texts in each file, with the same variables and tags,
 * for the site, the help of the settings and what the server sends.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const LANGS = require('./helpers/langs');
const { texts, fill, LANGS: SERVER } = require('../server/lib/texts');
const core = fs.readFileSync(path.join(ROOT, 'public/js/bird-vue-core.js'), 'utf8');

const flat = (d, p = '') => Object.entries(d).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? flat(v, p + k + '.') : [[p + k, v]]));
const parts = s => (String(s).match(/\{\w+\}|§|<[^>]+>/g) || []).sort().join(' ');
const balanced = s => ['strong', 'em', 'a', 'code'].every(t => s.split(`<${t}`).length === s.split(`</${t}>`).length || t === 'a');
const read = (dir, l) => Object.fromEntries(flat(JSON.parse(fs.readFileSync(path.join(ROOT, dir, l + '.json'), 'utf8'))).filter(([k]) => !/^(_meta|families)\./.test(k)));

test('the menu, the site, the help and the server know the same languages', () => {
  const menu = [...core.match(/const LANGS = \{([^}]+)\}/)[1].matchAll(/(\w+):/g)].map(m => m[1]).sort();
  const help = fs.readdirSync(path.join(ROOT, 'public/i18n/help')).map(f => f.slice(0, -5)).sort();
  assert.deepEqual([[...LANGS].sort(), help, [...SERVER].sort()], [menu, menu, menu]);
  for (const l of core.match(/const LANGS_DRAFT = \[([^\]]*)\]/)[1].match(/\w+/g) || []) assert.ok(menu.includes(l), l);
});

for (const dir of ['public/i18n', 'public/i18n/help', 'server/i18n']) {
  test(`${dir}: same keys, none empty, same variables and tags`, () => {
    const en = read(dir, 'en'), fr = read(dir, 'fr');
    for (const l of LANGS) {
      const d = read(dir, l);
      assert.deepEqual(Object.keys(d).sort(), Object.keys(en).sort(), l);
      const bad = Object.keys(d).filter(k => (Array.isArray(d[k]) ? d[k].length !== en[k].length : !d[k] || (dir.endsWith('help') ? !balanced(d[k]) : ![parts(en[k]), parts(fr[k])].includes(parts(d[k])))));
      assert.deepEqual(bad, [], l);
    }
  });
}

test('the server: English for a language it does not know, variables filled in', () => {
  assert.equal(texts('xx', 'birds'), texts('en', 'birds'));
  assert.equal(texts(undefined, 'alerts'), texts('en', 'alerts'));
  assert.equal(texts('constructor', 'birds'), texts('en', 'birds'));
  assert.equal(fill(texts('es', 'birds').rare, { n: 4 }), 'Rara aquí (4 detecciones en un año)');
  assert.equal(fill('{dest}: {why}', { dest: '$& $1', why: undefined }), '$& $1: ');
});

test('a language that no page of the taxonomy has names every family that the others have', () => {
  const all = Object.keys(texts('es', 'families')).sort();
  for (const l of ['es', 'it']) assert.deepEqual(Object.keys(texts(l, 'families')).sort(), all);
  for (const l of ['fr', 'de', 'nl']) for (const f of Object.keys(texts(l, 'families'))) assert.ok(all.includes(f), `${l} ${f}`);
});

test('what each language writes its own way', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/js/bird-shared.js'), 'utf8');
  const { percentSign, monthInText } = new Function(src.match(/const percentSign = [^\n]+\n/)[0] + src.match(/const monthInText = [^\n]+\n/)[0] + 'return { percentSign, monthInText };')();
  assert.deepEqual(['en', 'it', 'es', 'fr', 'de', 'nl'].map(percentSign), ['%', '%', '\u00a0%', '\u00a0%', '\u00a0%', '\u00a0%']);
  assert.deepEqual(['en', 'de', 'fr', 'nl', 'es', 'it'].map(l => monthInText('May', l)), ['May', 'May', 'may', 'may', 'may', 'may']);
  assert.match(src, /buildSpeciesLinks: buildSpeciesLinks,/);
});
