'use strict';
/**
 * 1.151.0: searching a species, figures, colours of a confidence, links to a
 * species, listening and CSV files are written once, and no page has its own again.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PAGES = fs.readdirSync(path.join(ROOT, 'public')).filter(f => f.endsWith('.html')).map(f => 'public/' + f);
const SCRIPTS = fs.readdirSync(path.join(ROOT, 'public/js')).filter(f => /^bird-.*\.js$/.test(f)).map(f => 'public/js/' + f);
const SHARED = 'public/js/bird-shared.js', CORE = 'public/js/bird-vue-core.js';

/** A piece of a front end file, run alone. */
function piece(file, from, to, names, given = {}) {
  const src = read(file), i = src.indexOf(from), j = src.indexOf(to, i);
  assert.ok(i >= 0 && j > i, from);
  return new Function(...Object.keys(given), src.slice(i, j) + `\nreturn { ${names} };`)(...Object.values(given));
}

test('search: without accents nor capitals, by either name', () => {
  const { fold, finder } = piece(SHARED, '  const fold = x =>', '  /** Hands a file', 'fold, finder');
  const tit = finder('MESANGE');
  assert.ok(tit('Mésange charbonnière', 'Parus major')); assert.ok(finder('parus')('Mésange charbonnière', 'Parus major'));
  assert.ok(finder("garrot a oeil d or")("Garrot à œil d'or")); assert.ok(finder('queue-blanc')('Traquet à queue blanche'));
  assert.ok(!finder('merle')('Mésange charbonnière', 'Parus major')); assert.ok(finder('  ')('anything')); assert.ok(finder('')(null));
  assert.equal(fold('Großer Brachvogel'), 'grosser brachvogel');
  // The station folds as the pages do.
  const names = require('../server/lib/bird-names');
  for (const n of ['Garrot à œil d’or', 'Großer Brachvogel', 'Rouge-queue']) assert.equal(names.fold(n), fold(n), n);
});

test('figures: one way to write a share, the colour follows the figure shown', () => {
  const { percentSign } = piece(SHARED, '  const percentSign =', '  /** The name of a month', 'percentSign');
  const lang = { value: 'fr' };
  const c = piece(CORE, '  const fmtN = n =>', '  // ── useI18n ──', 'fmtN, fmtPct, confClass, speciesLink, speciesHref', { _lang: lang, U: { percentSign } });
  const plain = s => s.replace(/[\u00a0\u202f]/g, '_');
  assert.deepEqual([c.fmtPct(.7134), c.fmtPct(.7134, 1), c.fmtPct(null), c.fmtPct(''), c.fmtPct(0)].map(plain), ['71_%', '71,3_%', '—', '—', '0_%']);
  lang.value = 'en'; assert.deepEqual([c.fmtPct(.7134, 1), c.fmtN(12345)], ['71.3%', '12,345']);
  lang.value = 'nl'; assert.equal(c.fmtPct(.7134, 1), '71,3%');
  assert.deepEqual([1, .8, .796, .794, .6, .59].map(c.confClass), ['conf-high', 'conf-high', 'conf-high', 'conf-mid', 'conf-mid', 'conf-low']);
  assert.equal(c.speciesHref("Pic d'Amérique", 'Dryobates x'), "species.html?species=Pic%20d'Am%C3%A9rique&sci=Dryobates%20x");
  assert.equal(c.speciesHref('Merle noir'), 'species.html?species=Merle%20noir'); assert.equal(c.speciesLink('today.html', '', 'Pica pica'), 'today.html?species=Pica%20pica&sci=Pica%20pica');
});

test('CSV: accents readable by Excel, cells protected', async () => {
  let got; const a = { click() {} };
  const { saveCsv } = piece(SHARED, '  function saveAs(', '  function localDateStr(', 'saveCsv', {
    document: { createElement: () => a }, URL: { createObjectURL: b => { got = b; return 'x'; }, revokeObjectURL() {} }, setTimeout: () => 0 });
  saveCsv('x.csv', [['Species', 'N'], ['Mésange "bleue", ici', 3], [null, 0]]);
  assert.equal(a.download, 'x.csv');
  const bytes = Buffer.from(await got.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(bytes.subarray(3).toString(), 'Species,N\r\n"Mésange ""bleue"", ici",3\r\n,0\r\n');
});

test('no page has its own again', () => {
  const NOT = [
    [/normalize\('NFD'\)/, [SHARED, 'public/settings.html']],                    // settings: the identifier of a backup
    [/species\.html\?species=/, []],
    [/new Audio\(/, [SHARED, CORE]],
    [/text\/csv/, [SHARED]],
    [/style: 'percent'/, []],
    [/'conf-high' :/, [CORE]],
    [/const fmtN = [a-z] => Number\(/, [CORE]],
    [/toLowerCase\(\)\.includes\(q\)/, []],
  ];
  for (const f of [...PAGES, ...SCRIPTS]) for (const [bad, allowed] of NOT) if (!allowed.includes(f)) assert.doesNotMatch(read(f), bad, `${f}: ${bad}`);
  assert.equal((read('public/settings.html').match(/normalize\('NFD'\)/g) || []).length, 1);
});

test('every search field of species goes through the common one', () => {
  for (const p of ['analyses', 'compare', 'detections', 'favorites', 'lifelist', 'migrations', 'phenology', 'purge', 'today']) assert.match(read(`public/${p}.html`), /\bfinder\(/, p);
  assert.equal((read(CORE).match(/U\.finder\(/g) || []).length, 2, 'the header and the species filter');
});

test('a species page follows the scientific name of its address', () => {
  const html = read('public/species.html');
  assert.match(html, /known \? known\.com : getUrlParam\('species'\)/);
  assert.equal((html.match(/nameAsked\(\)/g) || []).length, 2);
});
