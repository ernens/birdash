#!/usr/bin/env node
'use strict';
/**
 * Readable colours for every theme, written into public/css/bird-styles.css.
 *
 *   node scripts/theme-inks.js           rewrites the block between its marks
 *   node scripts/theme-inks.js --check   fails when the block is out of date
 *
 * A theme chooses its colours for the look. Some are too pale to be read as
 * text on its own cards. For each theme this keeps the colour and adds:
 *   --accent-ink, --danger-ink, --warning-ink, --info-ink, --success-ink
 *                     the same hue, darkened or lightened just enough
 *   --fill, --on-fill a full button and the text on it
 *   --control         the outline of what can be pressed or filled in
 *   color-scheme      what the browser draws itself (lists, dates, scrollbars)
 * and corrects --text-main and --text-muted where they fall short.
 * Ratios are those of WCAG 2: 4.5 for text, 3 for an outline.
 * Run it after adding a theme or changing its colours.
 */
const fs = require('fs'), path = require('path');
const FILE = path.join(__dirname, '..', 'public', 'css', 'bird-styles.css');
const START = '/* theme-inks: start (scripts/theme-inks.js, do not edit) */', END = '/* theme-inks: end */';

const rgb = h => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const hex = c => '#' + c.map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
const lum = c => { const [r, g, b] = c.map(x => x / 255).map(x => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
const mix = (a, b, p) => a.map((x, i) => x * p + b[i] * (1 - p));
const TONES = ['accent', 'danger', 'warning', 'info', 'success'];

/** theme -> its variables, from the [data-theme] blocks. "root" holds the defaults. */
function themes(css) {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, ''), start = css.indexOf(START), text = start < 0 ? bare : css.slice(0, start).replace(/\/\*[\s\S]*?\*\//g, '');
  const out = {};
  for (const [, sel, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const s of sel.split(',')) {
    const m = /^\s*(?:\[data-theme="([a-z-]+)"\]|(:root))\s*$/.exec(s);
    if (m) for (const [, n, v] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) (out[m[1] || 'root'] ||= {})[n] = v.trim().replace(/\s+/g, ' ');
  }
  return out;
}

/** Grounds a text of the theme may sit on. */
const grounds = v => ['--bg-card', '--bg-page', '--bg-card2', '--bg-input', '--bg-deep'].map(n => v[n]).filter(x => /^#/.test(x || '')).map(rgb);

function inks(v) {
  const g = n => rgb(v[n]), card = g('--bg-card'), bgs = grounds(v), end = lum(card) < .2 ? [255, 255, 255] : [0, 0, 0];
  const ink = (c, need, more = []) => { for (let p = 100; p >= 0; p -= 2) { const x = rgb(hex(mix(c, end, p / 100))); if ([...bgs, ...more].every(b => contrast(x, b) >= need)) return x; } return end; };
  const out = { 'color-scheme': lum(card) < .2 ? 'dark' : 'light' }, main = hex(ink(g('--text-main'), 7)), muted = hex(ink(g('--text-muted'), 4.6));
  if (main !== hex(g('--text-main'))) out['--text-main'] = main;
  if (muted !== hex(g('--text-muted'))) out['--text-muted'] = muted;
  // Also readable on its own tint (a tag) and on that of the accent (a chosen filter).
  for (const t of TONES) out[`--${t}-ink`] = hex(ink(g('--' + t), 4.5, [mix(g('--' + t), card, .15), mix(g('--accent'), card, .15)]));
  const accent = g('--accent'), on = g('--on-accent'), away = lum(on) > .4 ? [0, 0, 0] : [255, 255, 255];
  let fill = accent;
  for (let p = 100; p > 0 && contrast(on, fill) < 4.5; p -= 2) fill = rgb(hex(mix(accent, away, p / 100)));
  out['--fill'] = hex(fill); out['--on-fill'] = hex(on);
  let line = g('--border');
  const quiet = rgb(muted);
  for (let p = 0; p <= 100 && !bgs.every(b => contrast(line, b) >= 3); p += 2) line = rgb(hex(mix(quiet, g('--border'), p / 100)));
  out['--control'] = hex(line);
  return out;
}

function block(css) {
  const all = themes(css), rule = (sel, v, pad = '') => `${pad}${sel} { ${Object.entries(v).map(([n, x]) => `${n}: ${x};`).join(' ')} }`;
  const of = k => inks({ ...all.root, ...all[k] }), names = Object.keys(all).filter(k => !['root', 'auto', 'forest'].includes(k));
  return [START, rule(':root, [data-theme="forest"], [data-theme="auto"]', of('forest')), ...names.map(k => rule(`[data-theme="${k}"]`, of(k))),
    '@media (prefers-color-scheme: light) {', rule('[data-theme="auto"]', of('paper'), '  '), '}', END].join('\n');
}

function build(css) {
  const a = css.indexOf(START), b = css.indexOf(END);
  if (a < 0 || b < 0) throw new Error('marks not found in bird-styles.css');
  return css.slice(0, a) + block(css) + css.slice(b + END.length);
}

if (require.main === module) {
  const css = fs.readFileSync(FILE, 'utf8'), next = build(css);
  if (process.argv.includes('--check')) { if (next !== css) { console.error('theme inks out of date: node scripts/theme-inks.js'); process.exit(1); } } else fs.writeFileSync(FILE, next);
}

module.exports = { themes, inks, grounds, build, contrast, rgb, mix, TONES };
