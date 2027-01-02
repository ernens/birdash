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

const CHARTED = ['overview', 'today', 'detections', 'favorites', 'lifelist', 'rarities', 'recordings', 'species', 'calendar', 'timeline', 'stats', 'biodiversity', 'comparison', 'phenology', 'migrations', 'weather',
  'compare', 'analyses', 'quality', 'models', 'review', 'share', 'report', 'recorders', 'purge', 'dashboard', 'spectrogram', 'system', 'log', 'settings'];
// The tabs of Settings are files of their own, and two pieces are written in its script.
const SETTINGS = () => fs.readdirSync(path.join(PUB, 'settings')).map(f => read('settings/' + f)).join('\n') + [...read('settings.html').matchAll(/template: `([\s\S]*?)`/g)].map(m => m[1]).join('\n');

/** What is between two marks, removed. */
const without = (s, a, b) => s.split(a).map((p, i) => { if (!i) return p; const k = p.indexOf(b); return k < 0 ? '' : p.slice(k + b.length); }).join('');
/** The opening tags of these names, a > inside an attribute not ending one. */
function tags(html, ...names) {
  const out = [];
  for (let i = html.indexOf('<'); i >= 0; i = html.indexOf('<', i + 1)) {
    const name = names.find(n => html.startsWith(n, i + 1) && /[\s>]/.test(html[i + 1 + n.length] || ''));
    if (!name) continue;
    let q = false, j = i;
    while (j < html.length && (q || html[j] !== '>')) { if (html[j] === '"') q = !q; j++; }
    out.push(html.slice(i, j + 1));
  }
  return out;
}
const cls = tag => (/ class="([^"]*)"/.exec(tag) || ['', ''])[1];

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

const BUTTON = /(^|[\s"'])(btn|chip|kpi-card|link|row-btn|td-sp|td-h|td-m|hm-spec|rc-spectro|gallery-tab|info-btn|st-eye|pg-sp|lv-sp|lv-cell|det-feed-item|sp-thumb|sp-zoom|sp-video-poster|pb-c|freq-toggle-btn|spectro-expand-btn|ms-tag-x|det-chip-x)(?=[\s"']|$)/;
for (const p of CHARTED) test(`${p}: shared buttons, fields, sizes and corners`, () => {
  const src = read(p + '.html'), raw = (src.match(/<style>([\s\S]*?)<\/style>/) || ['', ''])[1], style = without(raw, '/*', '*/'), body = without(src.slice(src.indexOf('<birdash-shell'), src.indexOf('</birdash-shell>')) + (p === 'settings' ? SETTINGS() : ''), '<!--', '-->');
  for (const [, v] of style.matchAll(/font-size:\s*([^;}]+)/g)) assert.match(v.trim(), /^(var\(--t[1-7]\)|inherit)$/, `font-size: ${v}`);
  for (const [, v] of style.matchAll(/border-radius:\s*([^;}]+)/g)) assert.match(v.trim(), /^(var\(--(radius|radius-lg|round)\)|50%|0|[23]px|[23]px [23]px 0 0)$/, `border-radius: ${v}`);
  for (const [, v] of style.matchAll(/(?<![-\w])color:\s*var\((--\w+)\)/g)) assert.ok(!['--accent', '--danger', '--warning', '--amber', '--info', '--blue', '--success', '--text-faint'].includes(v), `text in ${v}: use its -ink`);
  assert.ok(/class="page-title[" ]/.test(body), 'the page starts with its title');
  for (const m of body.matchAll(/kpi-value (accent|amber|blue|red|green|muted|danger)"/g)) assert.fail(`a figure takes its colour from .kpi-tone--*, not from ${m[1]}`);
  for (const tag of tags(without(body, '<span class="seg', '</span>'), 'button')) assert.match(cls(tag), BUTTON, tag);
  for (const tag of tags(body, 'select', 'textarea', 'input')) if (!/type="(checkbox|radio|file)"/.test(tag)) assert.match(cls(tag), /(^|\s)(in|range)(\s|$)/, tag);   // a file is chosen with a label.btn
  assert.ok(!/style="[^"]*(font-size|border-radius|#[0-9a-f]{3,6})/i.test(body.replace(/<div class="skeleton[^>]*>/g, '').replace(/freq_expected[\s\S]{0,10}/, '').replace(/<div v-if="band[\s\S]*?<\/div>/, '')), 'no size, corner or colour written in the page');
});

// Windows and screens that no page holds: the large view, the wizard, the windows
// of the header, signing in, the two wall screens (sizes of their own, --w1 to --w7).
const between = (s, a, b) => { const i = s.indexOf(a); assert.ok(i >= 0, a); return s.slice(i, s.indexOf(b, i)); };
const tpl = f => between(read(f), 'template: `', '\n</div>`');
const PIECES = {
  'the large view': () => tpl('js/bird-spectro-modal.js'), 'the wizard': () => tpl('js/bird-setup-wizard.js'),
  'the windows of the header': () => between(core, '<!-- Sudo bootstrap banner', '<nav class="mobile-bottom-nav"') + between(core, '<!-- Power modal', '</transition>'),
  'signing in': () => between(read('login.html'), '<body', '<script>'), liveboard: () => between(read('liveboard.html'), '<body', '<script>'), mosaic: () => between(read('dashboard-kiosk.html'), '<body', '<script>'),
};
for (const [name, get] of Object.entries(PIECES)) test(`${name}: shared buttons, fields and sizes`, () => {
  const body = without(get(), '<!--', '-->');
  for (const tag of tags(without(body, '<span class="seg', '</span>'), 'button')) assert.match(cls(tag), /(^|\s)(btn|chip|link|pw-tile|rn-item|w-last|sh-sp)(\s|$)/, tag);
  for (const tag of tags(body, 'select', 'textarea', 'input')) if (!/type="(checkbox|radio)"/.test(tag)) assert.match(cls(tag), /(^|\s)(in|range)(\s|$)/, tag);
  assert.ok(!/ style="(?!--)/.test(body), 'no style written in the tag');
});
test('windows and wall screens: only the shared sizes', () => {
  const sheets = [between(css, '/* Windows: head', '/* Wall screens'), between(css, '.w-page {', '/* Bubbles:'), ...['login', 'liveboard', 'dashboard-kiosk'].map(p => between(read(p + '.html'), '<style>', '</style>'))];
  for (const s of sheets) {
    for (const [, v] of s.matchAll(/font-size:\s*([^;}]+)/g)) assert.match(v.trim(), /^(var\(--[tw][1-7]\)|1\.4em|inherit)$/, `font-size: ${v}`);
    for (const [, v] of s.matchAll(/(?<![-\w])color:\s*var\((--\w+)\)/g)) assert.ok(!['--accent', '--danger', '--warning', '--text-faint'].includes(v), `text in ${v}: use its -ink`);
  }
});

test('cards tell what they do: a pressed filter says so', () => {
  for (const p of CHARTED) for (const tag of tags(read(p + '.html'), 'button').filter(x => x.includes('kpi-card'))) { assert.match(tag, /kpi-card--filter/, tag); assert.match(tag, /aria-pressed/, tag); }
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

test('cards side by side end at the same height: no space of their own under them', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'bird-styles.css'), 'utf8');
  const rows = new Set([...css.matchAll(/^\.(grid-\d) \{/gm)].map(m => m[1]));
  assert.ok(rows.size >= 2);
  const rule = css.match(/^(.*) \{ margin-bottom: 0; min-width: 0; \}/m)[1];
  for (const g of rows) assert.ok(rule.includes(`.${g} > .card`), g);
});
