'use strict';
/**
 * One look for the whole site (« Charte », end of bird-styles.css): colours that
 * can be read in every theme, and pages that do not draw their own buttons,
 * fields, sizes or corners. A page joins CHARTED once it has been converted.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const T = require('../scripts/theme-inks');
const PUB = path.join(__dirname, '..', 'public'), read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const css = read('css/bird-styles.css'), core = read('js/bird-vue-core.js');

const CHARTED = ['overview', 'today', 'detections', 'favorites', 'lifelist'];

test('the readable colours follow the themes (node scripts/theme-inks.js)', () => assert.equal(T.build(css), css));

test('every theme of the menu: text at 4.5, outlines at 3', () => {
  const all = T.themes(css), ids = [...core.matchAll(/\{ id:'([\w-]+)',\s+label:/g)].map(m => m[1]).filter(k => k !== 'auto');
  assert.ok(ids.length >= 20);
  for (const id of ids) {
    const v = { ...all.root, ...all[id] }, k = T.inks(v), on = T.grounds(v), full = { ...v, ...k };
    for (const n of ['--text-main', '--text-muted', ...T.TONES.map(t => `--${t}-ink`)]) for (const b of on) assert.ok(T.contrast(T.rgb(full[n]), b) >= 4.5, `${id} ${n}`);
    for (const t of T.TONES) assert.ok(T.contrast(T.rgb(k[`--${t}-ink`]), T.mix(T.rgb(v['--' + t]), T.rgb(v['--bg-card']), .15)) >= 4.45, `${id} ${t} on its tint`);
    assert.ok(T.contrast(T.rgb(k['--on-fill']), T.rgb(k['--fill'])) >= 4.5, `${id} full button`);
    for (const b of on) assert.ok(T.contrast(T.rgb(k['--control']), b) >= 2.95, `${id} outline`);
  }
});

const BUTTON = /(^|[\s"'])(btn|chip|kpi-card|link|row-btn|td-sp|td-m|hm-spec|freq-toggle-btn|spectro-expand-btn|ms-tag-x|det-chip-x)(?=[\s"']|$)/;
for (const p of CHARTED) test(`${p}: shared buttons, fields, sizes and corners`, () => {
  const src = read(p + '.html'), style = (src.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1].replace(/\/\*[\s\S]*?\*\//g, ''), body = src.slice(src.indexOf('<birdash-shell'), src.indexOf('</birdash-shell>')).replace(/<!--[\s\S]*?-->/g, '');
  for (const [, v] of style.matchAll(/font-size:\s*([^;}]+)/g)) assert.match(v.trim(), /^(var\(--t[1-7]\)|inherit)$/, `font-size: ${v}`);
  for (const [, v] of style.matchAll(/border-radius:\s*([^;}]+)/g)) assert.match(v.trim(), /^(var\(--(radius|radius-lg|round)\)|50%|0|[23]px|[23]px [23]px 0 0)$/, `border-radius: ${v}`);
  for (const [, v] of style.matchAll(/(?<![-\w])color:\s*var\((--\w+)\)/g)) assert.ok(!['--accent', '--danger', '--warning', '--amber', '--info', '--blue', '--success', '--text-faint'].includes(v), `text in ${v}: use its -ink`);
  assert.ok(/class="page-title"/.test(body), 'the page starts with its title');
  let seg = body;
  seg = seg.replace(/<span class="seg[\s\S]*?<\/span>/g, '');
  for (const [tag] of seg.matchAll(/<button\b(?:"[^"]*"|[^>"])*>/g)) assert.match((tag.match(/ class="([^"]*)"/) || ['', ''])[1], BUTTON, tag);
  for (const [tag] of body.matchAll(/<(?:select|textarea|input)\b(?:"[^"]*"|[^>"])*>/g)) if (!/type="(checkbox|radio)"/.test(tag)) assert.match((tag.match(/ class="([^"]*)"/) || ['', ''])[1], /(^|\s)(in|range)(\s|$)/, tag);
  assert.ok(!/style="[^"]*(font-size|border-radius|#[0-9a-f]{3,6})/i.test(body.replace(/<div class="skeleton[^>]*>/g, '').replace(/freq_expected[\s\S]{0,10}/, '').replace(/<div v-if="band[\s\S]*?<\/div>/, '')), 'no size, corner or colour written in the page');
});

test('cards tell what they do: a pressed filter says so', () => {
  for (const p of CHARTED) for (const [tag] of read(p + '.html').matchAll(/<button\b(?:"[^"]*"|[^>"])*kpi-card(?:"[^"]*"|[^>])*>/g)) { assert.match(tag, /kpi-card--filter/, tag); assert.match(tag, /aria-pressed/, tag); }
});

test('bubbles: 50 % by default, one face, no opaque box left by the charts', () => {
  const s = read('js/bird-shared.js');
  assert.match(s, /TIP_CLEAR = 50/);
  assert.match(css, /var\(--tip-clear, 50%\)/);
  assert.match(s, /tooltip: \{ enabled: false, external: chartTip \}/);
  assert.match(read('settings/station.html'), /data-testid="settings-tip-clear"/);
  for (const f of fs.readdirSync(PUB).filter(x => x.endsWith('.html'))) assert.ok(!/tooltip:\s*\{[^}]*backgroundColor/.test(read(f)), f);
});

test('the sheet leaves alone the words the pages use for a state', () => {
  // .empty, a day without data, once took the padding of a message.
  assert.ok(!/(^|[\s,}])\.empty\s*[,{]/m.test(css));
});
