'use strict';
/** The choice of the theme, the colours a theme lends to the charts, and the
 *  Glasshouse theme (docs/THEMES.md). */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const T = require('../scripts/theme-inks');
const PUB = path.join(__dirname, '..', 'public'), read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const css = read('css/bird-styles.css'), core = read('js/bird-vue-core.js'), shared = read('js/bird-shared.js');
const list = [...core.slice(core.indexOf('const THEMES = ['), core.indexOf('];', core.indexOf('const THEMES = ['))).matchAll(/\{ id:'([\w-]+)',\s+label:'([^']+)'(, dark:true)? \}/g)].map(m => ({ id: m[1], label: m[2], dark: !!m[3] }));
const all = T.themes(css), GH = 'botanical-garden', DRAWN = [GH, 'noordzee', 'waddenzee', 'colonial', 'jungle', 'arctic-frost'];

test('the window: every theme has its words in the four languages, and stands on the right side', () => {
  assert.ok(list.length >= 22);
  for (const l of ['fr', 'en', 'nl', 'de']) { const d = JSON.parse(read(`i18n/${l}.json`)); for (const x of list) { const s = d['th_d_' + x.id.replace(/-/g, '_')]; assert.ok(s && s.length <= 90, `${l} ${x.id}`); } }
  for (const x of list) if (x.id !== 'auto') assert.equal(T.inks({ ...all.root, ...all[x.id] })['color-scheme'], x.dark ? 'dark' : 'light', x.id);
});

test('the window: a dialog, one group of choices, a way back, the focus kept and given back', () => {
  const w = core.slice(core.indexOf('const ThemeWindow = {'), core.indexOf('// ── SpectroModal'));
  for (const x of ['role="dialog"', 'aria-modal="true"', 'role="radiogroup"', 'type="radio"', 'data-testid="theme-back"', "e.key === 'Escape'", 'opener.focus()']) assert.ok(w.includes(x), x);
  assert.match(w, /class="th-pic" :data-theme="d"/, 'a picture takes the colours of its theme');
  assert.ok(!core.includes('header-theme-menu'));
});

test('tone: the colour of the theme when it has one, the colour given otherwise', () => {
  const run = own => new Function('getComputedStyle', 'document', shared.slice(shared.indexOf('  function tone('), shared.indexOf('  function chartDefaults()')) + '; return tone;')(() => ({ getPropertyValue: n => (n === '--viz-1' ? own : '') }), {});
  assert.equal(run('')(1, '#5a9e3a'), '#5a9e3a');
  assert.equal(run('')(1, '#5a9e3a', .55), 'rgba(90,158,58,0.55)');
  assert.equal(run(' #157a58')(1, '#5a9e3a'), '#157a58');
  assert.equal(run('#157a58')(1, '#5a9e3a', .5), 'rgba(21,122,88,0.5)');
  assert.equal(run('red')(1, '#5a9e3a'), '#5a9e3a', 'only a #rrggbb');
});

for (const [id, name, n] of [[GH, 'glasshouse', 4], ['noordzee', 'noordzee', 4], ['waddenzee', 'waddenzee', 5], ['colonial', 'colonial', 4], ['jungle', 'jungle', 4], ['arctic-frost', 'arctic', 4]]) {
  test(`${name}: the drawings are there, light, and hold nothing from elsewhere`, () => {
    const used = [...new Set([...css.matchAll(new RegExp(`\\.\\./img/(${name}-[a-z]+\\.svg)`, 'g'))].map(m => m[1]))];
    assert.equal(used.length, n);
    for (const f of used) { const s = read('img/' + f); assert.ok(s.length < 42000, f); assert.ok(!/<image|<script|href="(?!#)|url\((?!#)/.test(s), f); }
  });
  test(`${name}: its colours for the charts read on its cards, and come after the shared ones`, () => {
    const v = all[id];
    for (let i = 1; i <= 8; i++) assert.ok(T.contrast(T.rgb(v['--data-cat-' + i]), T.rgb(v['--bg-card'])) >= 2.95, `data-cat-${i}`);
    assert.ok(css.search(new RegExp(`\\[data-theme="${id}"\\] \\{[^{}]*--data-night`)) > css.lastIndexOf(':root {\n  --font-display'));
  });
}

test('no other theme lends colours to the charts', () => {
  for (const [k, x] of Object.entries(all)) if (!DRAWN.includes(k)) assert.ok(!Object.keys(x).some(n => n.startsWith('--viz-')), k);
});

test('Noordzee: text on the sea wall of the header', () => {
  const on = css.match(/--bg-page: #1b3c4b;[^}]*\}/)[0], g = n => T.rgb(on.match(new RegExp(`${n}: (#[0-9a-f]{6})`))[1]);
  for (const n of ['--text-main', '--text-muted', '--accent-ink', '--danger-ink', '--warning-ink']) for (const b of ['--bg-page', '--bg-card']) assert.ok(T.contrast(g(n), g(b)) >= 4.5, `${n} on ${b}`);
});

test('the header of Noordzee, Colonial, Jungle, Arctic Frost: one faint drawing, from side to side', () => {
  const block = css.slice(css.indexOf('The landscape of the header'), css.indexOf('GLASSHOUSE — the frames'));
  for (const id of ['noordzee', 'colonial', 'jungle', 'arctic-frost']) {
    assert.ok(block.includes(`[data-theme="${id}"]`), id);
    assert.ok(!css.includes(`[data-theme="${id}"] .app-header::after`), `${id}: no second drawing`);
    const file = all[id]['--nt-header'].match(/img\/([a-z-]+\.svg)/)[1];
    assert.match(read('img/' + file), /viewBox="0 0 2560 100"/, file);
  }
  assert.match(block, /z-index: -1; pointer-events: none; opacity: \.2;/);
  assert.match(block, /--dim: rgb\(0 0 0 \/ \.36\); opacity: \.55;/);   // .55 x .36 = .2 behind the words
});

test('Colonial, Jungle, Arctic Frost: text on the dark band of the header', () => {
  for (const [id, band] of [['colonial', '#3d2614'], ['jungle', '#0a1c17'], ['arctic-frost', '#12283f']]) {
    assert.equal(all[id]['--nt-band'], band, id);
    const on = css.match(new RegExp(`--bg-page: ${band};[^}]*\\}`))[0], g = n => T.rgb(on.match(new RegExp(`${n}: (#[0-9a-f]{6})`))[1]);
    for (const n of ['--text-main', '--text-muted', '--accent-ink', '--danger-ink', '--warning-ink']) for (const b of ['--bg-page', '--bg-card']) assert.ok(T.contrast(g(n), g(b)) >= 4.5, `${id}: ${n} on ${b}`);
    assert.ok(T.contrast([255, 255, 255], T.rgb(all[id]['--badge'])) >= 4.5, `${id}: the count of the bell`);
    for (const top of all[id]['--nt-sky'].match(/#[0-9a-f]{6}/g)) assert.ok(T.contrast(g('--text-muted'), T.rgb(top)) >= 4.5, `${id}: small text on ${top}`);
  }
});

test('Waddenzee: text on the sand of the navigation and on the sky of the header', () => {
  const on = css.match(/--bg-page: #dccaa2;[^}]*\}/)[0], g = n => T.rgb(on.match(new RegExp(`${n}: (#[0-9a-f]{6})`))[1]);
  for (const n of ['--text-main', '--text-muted', '--accent-ink', '--danger-ink', '--warning-ink']) for (const b of ['#dccaa2', '#e3d3b0', '#dfe5e3', '#fbf7ec']) assert.ok(T.contrast(g(n), T.rgb(b)) >= 4.5, `${n} on ${b}`);
});

test('Glasshouse: text on the green of the header', () => {
  const on = css.match(/--bg-page: #123a30;[^}]*\}/)[0], g = n => T.rgb(on.match(new RegExp(`${n}: (#[0-9a-f]{6})`))[1]);
  for (const n of ['--text-main', '--text-muted', '--accent-ink', '--danger-ink', '--warning-ink']) for (const b of ['--bg-page', '--bg-card']) assert.ok(T.contrast(g(n), g(b)) >= 4.5, `${n} on ${b}`);
});

/** How far apart two colours look, about 2 being the least one can see (OKLab x 100). */
function gap(a, b) {
  const lab = h => { const [r, g, u] = T.rgb(h).map(x => x / 255).map(x => (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4));
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * u), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * u), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * u);
    return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .808675766 * s]; };
  const x = lab(a), y = lab(b); return 100 * Math.hypot(...x.map((v, i) => v - y[i]));
}
test('abundance, every theme: never, few and many are told apart, and many shows the most', () => {
  for (const x of list.filter(t => t.id !== 'auto')) {
    const v = { ...all.root, ...all[x.id] }, r = [0, 1, 2, 3].map(i => v['--data-abundance-' + i]);
    assert.ok(gap(r[0], v['--border']) >= 10, `${x.id}: never and few`);
    assert.ok(gap(r[0], v['--bg-card']) >= 10, `${x.id}: few on the card`);
    for (let i = 0; i < 3; i++) {
      assert.ok(gap(r[i], r[i + 1]) >= 9.9, `${x.id}: step ${i + 1}`);
      assert.ok(T.contrast(T.rgb(r[i + 1]), T.rgb(v['--bg-card'])) > T.contrast(T.rgb(r[i]), T.rgb(v['--bg-card'])), `${x.id}: more birds, more visible`);
    }
  }
});

test('nothing a theme sets is undone by the shared constants that come after it', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, m => ' '.repeat(m.length)), at = bare.lastIndexOf(':root {\n  --font-display'), fixed = new Set([...bare.slice(at, bare.indexOf('}', at)).matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
  assert.ok(at > 0 && fixed.size > 10);
  for (const m of bare.slice(0, at).matchAll(/(\[data-theme="[\w-]+"\])\s*\{([^{}]*)\}/g)) for (const [, n] of m[2].matchAll(/(--[\w-]+)\s*:/g)) assert.ok(!fixed.has(n), `${m[1]} ${n}: write it after the constants`);
});
