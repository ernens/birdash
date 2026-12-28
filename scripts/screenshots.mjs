/**
 * screenshots.mjs: the pictures of the README, taken on a real station.
 *
 *   node scripts/screenshots.mjs [http://station] [--only overview,today]
 *        [--lang en,fr] [--theme forest] [--out screenshots] [--hide "word,word"]
 *
 * Every page in English, and the pages marked `story` (_pages.mjs) in French,
 * German and Dutch, as screenshots/<lang>/<name>.webp ; then two montages,
 * phone.webp and themes.webp.
 *
 * Nothing private in a picture. The name and the position of the station, its
 * addresses and its accounts are replaced before the page sees them, then in
 * every text the page writes. A page that still shows one of them is not saved.
 * --hide adds words of your own (a town, the name of a disk).
 *
 * The photos of birds keep their owner's licence: one with all rights reserved
 * gives way to a free one of the same species (CHOSEN), and every author is named in
 * screenshots/CREDITS.md.
 *
 * Nothing is written on the station: only the requests that read are let through.
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { hostname, userInfo } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { pages } from './_pages.mjs';

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : def; };
const list = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
const BASE = (/^https?:/.test(process.argv[2] || '') ? process.argv[2] : 'http://localhost').replace(/\/$/, '') + '/birds/';
const ONLY = list(arg('only')), LANGS = list(arg('lang', 'en,fr,de,nl')), THEME = arg('theme', 'forest');
const OUT = arg('out', join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots'));
const GARDEN = { SITE_NAME: 'My garden', LATITUDE: '50.8000', LONGITUDE: '4.4500', ELEVATION: '100' };
const READS = /\/api\/(query|detections\/groups)$/;      // POST requests that only read
const SPECIES = ['Cyanistes caeruleus', 'Phylloscopus collybita', 'Parus major'];

const api = async (path, body) => (await fetch(BASE + 'api/' + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();

/** What must not be seen: [regular expression, what is shown instead]. */
async function secrets() {
  const conf = await api('settings'), words = new Set(list(arg('hide')));
  for (const w of String(conf.SITE_NAME || '').split(/[\s,;()/-]+/)) if (w.length > 3 && !/^(bird|station|garden|jardin|garten|tuin)/i.test(w)) words.add(w);
  // The server already sends the keys and the passwords as dots.
  for (const k of ['AUTH_USERNAME', 'BIRDWEATHER_ID', 'BIRDWEATHER_NUMBER', 'EBIRD_API_KEY', 'MQTT_BROKER', 'MQTT_USERNAME']) {
    const v = String(conf[k] || '');
    if (v.length > 2 && !/^([*•]+|localhost|admin)$/.test(v)) words.add(v);
  }
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), out = [];
  for (const k of ['LATITUDE', 'LONGITUDE']) {
    const n = Math.abs(parseFloat(conf[k])); if (!n) continue;
    out.push([`\\b${esc(n.toFixed(6).slice(0, String(Math.trunc(n)).length + 3))}\\d+`, GARDEN[k]]);
  }
  out.push(['/home/' + esc(userInfo().username), '/home/pi'], [`\\b${esc(userInfo().username)}(@|\\b(?=:))`, 'pi$1'], [esc(hostname()) + '\\.local', 'birdstation.local']);
  out.push(['\\b(192\\.168|10\\.\\d{1,3}|172\\.(1[6-9]|2\\d|3[01]))\\.\\d{1,3}(\\.\\d{1,3})?\\b', '192.168.1.20'], ['\\b([0-9a-f]{2}:){5}[0-9a-f]{2}\\b', '00:00:00:00:00:00'], ['[\\w.+-]+@[\\w-]+\\.[a-z]{2,}', 'you@example.com']);
  out.push(['•+#[0-9a-f]{6}\\b', '••••••••']);      // the fingerprint of an address of notification
  for (const w of words) out.push([`(?<!\\w)${esc(w)}(?!\\w)`, /^\d+$/.test(w) ? '1234' : 'garden']);
  return out;
}

/** In the page: the same rules on every text, as soon as it is written. */
function hideInPage({ rules, lang, theme }) {
  localStorage.setItem('birdash_lang', lang); localStorage.setItem('birdash_theme', theme);
  sessionStorage.setItem('birdash_wizard_dismissed', '1');
  const R = rules.map(([re, to]) => [new RegExp(re, 'gi'), to]), clean = s => R.reduce((x, [re, to]) => x.replace(re, to), s);
  const SKIP = new Set(['192.168.1.20', '00:00:00:00:00:00', 'you@example.com']);
  const one = n => { if (n.nodeType === 3) { const v = clean(n.data); if (v !== n.data) n.data = v; } else if (n.nodeType === 1) {
    for (const a of ['title', 'placeholder', 'aria-label']) if (n.hasAttribute(a)) { const v = clean(n.getAttribute(a)); if (v !== n.getAttribute(a)) n.setAttribute(a, v); }
    if ((n.tagName === 'INPUT' || n.tagName === 'TEXTAREA') && clean(n.value) !== n.value) n.value = clean(n.value);
    n.childNodes.forEach(one);
  } };
  window.__clean = () => one(document.body);
  /** What is still there, '' when nothing. */
  window.__left = () => {
    const text = document.body.innerText + ' ' + [...document.querySelectorAll('input,textarea')].map(e => e.value).join(' ');
    for (const [re] of R) for (const m of text.matchAll(re)) if (!SKIP.has(m[0].toLowerCase())) return m[0];
    return '';
  };
  new MutationObserver(l => { for (const m of l) { if (m.type === 'characterData') one(m.target); else m.addedNodes.forEach(one); } })
    .observe(document, { childList: true, subtree: true, characterData: true });
}

const POSITION = /^(lat|lon|lng|latitude|longitude)$/i;
/** The same rules on an answer of the station. */
function cleanJson(x, rules, key = '') {
  if (Array.isArray(x)) return x.map(v => cleanJson(v, rules, key));
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k in GARDEN ? GARDEN[k] : cleanJson(v, rules, k)]));
  if (POSITION.test(key) && x != null) return /^(lat)/i.test(key) ? +GARDEN.LATITUDE : +GARDEN.LONGITUDE;
  // The names of the files lead to the sounds: they stay as they are.
  return typeof x === 'string' && !/\.(mp3|wav|png|jpe?g|webp)$/i.test(x) ? rules.reduce((s, [re, to]) => s.replace(new RegExp(re, 'gi'), to), x) : x;
}

// Photos of birds: what may be published, and by whom it was taken.
const FREE = a => /CC0|CC[ -]BY(?!-NC-ND|-ND)|public domain|no rights reserved/i.test(a || ''), COMMONS = /Wikimedia/;
// Chosen by eye among the free ones (iNaturalist numbers): left to itself the
// list also gives hands, nests and passers-by. Not here: no photo at all.
const CHOSEN = {
  'Acrocephalus arundinaceus': 38495212, 'Anas crecca': 75311712, 'Branta bernicla': 178070669, 'Branta canadensis': 123908868,
  'Carduelis carduelis': 246244377, 'Cettia cetti': 390380632, 'Charadrius hiaticula': 626945174, 'Coccothraustes coccothraustes': 333141646,
  'Corvus frugilegus': 110638949, 'Curruca communis': 656795980, 'Cygnus olor': 253529360, 'Dryobates minor': 507274561,
  'Erithacus rubecula': 30476103, 'Lanius collurio': 668954219, 'Lullula arborea': 2421482, 'Luscinia svecica': 294753090,
  'Muscicapa striata': 304587206, 'Numenius arquata': 149829117, 'Pluvialis apricaria': 179487458, 'Pluvialis squatarola': 161523357,
  'Sturnus vulgaris': 118675313, 'Sylvia borin': 119147945, 'Thalasseus sandvicensis': 4202336, 'Turdus pilaris': 169266180,
  'Vanellus vanellus': 302094346,
};
const photos = new Map(), credits = new Map();
/** { attr, url } of the photo to show; url only when it replaces the station's; null when none is free. */
function freePhoto(sci) {
  if (!photos.has(sci)) photos.set(sci, (async () => {
    const q = encodeURIComponent(sci), own = (await api('photo-meta?sci=' + q).catch(() => ({}))).attr;
    if (FREE(own)) return { attr: own };
    if (COMMONS.test(own)) return { attr: own };
    const other = CHOSEN[sci] && ((await api('species-info?lang=en&sci=' + q).catch(() => ({}))).photos || [])
      .find(p => String(p.orig).includes(`/photos/${CHOSEN[sci]}/`) && FREE(p.attr));
    return other ? { attr: other.attr, url: other.url } : null;
  })());
  return photos.get(sci);
}

async function context(browser, rules, { lang, theme = THEME, width = 1440, height = 900, scale = 1 }) {
  const c = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height }, deviceScaleFactor: scale, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await c.addInitScript(hideInPage, { rules, lang, theme });
  await c.route('**/js/birdash-local.js', r => r.fulfill({ contentType: 'text/javascript',
    body: `const BIRDASH_LOCAL = { location: { name: '${GARDEN.SITE_NAME}', lat: ${GARDEN.LATITUDE}, lon: ${GARDEN.LONGITUDE} } };` }));
  await c.route('**/birds/api/**', async r => {
    const q = r.request(), url = new URL(q.url()), path = url.pathname, sci = url.searchParams.get('sci') || '';
    if (q.method() !== 'GET' && !READS.test(path)) return r.abort();
    if (/\/api\/photo(-meta)?$/.test(path)) {
      const p = await freePhoto(sci);
      if (p) credits.set(sci, p.attr);
      if (path.endsWith('-meta')) return r.fulfill({ json: { attr: p?.attr || '', src: '', chosen: false } });
      if (!p) return r.fulfill({ status: 404, body: '' });
      if (!p.url) return r.continue();
      const w = url.searchParams.get('w');
      return r.fulfill({ response: await r.fetch({ url: new URL(p.url, BASE).href + (w ? '&w=' + w : '') }) }).catch(() => {});
    }
    if (/photo-idx|audio|stream|live|logs|monitor/.test(path)) return r.continue();
    try {
      const a = await r.fetch({ timeout: 60000 });
      if (!/json/.test(a.headers()['content-type'] || '')) return await r.fulfill({ response: a });
      const json = cleanJson(await a.json(), rules);
      if (path.endsWith('/species-info') && json.photos) {
        json.photos = json.photos.filter(p => FREE(p.attr));
        if (json.photos[0]) credits.set(sci + ' (page of the species)', json.photos[0].attr);
      }
      await r.fulfill({ response: a, json });
    } catch { await r.abort().catch(() => {}); }
  });
  return c;
}

async function open(c, p, names) {
  const page = await c.newPage(), url = p.path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(names[k] || ''));
  await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('[v-cloak]', { state: 'detached', timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(p.wait || 4000);
  if (p.action) await p.action(page);
  // Pictures of birds still on their way.
  await page.evaluate(() => Promise.all([...document.images].filter(i => i.offsetParent && !i.complete).map(i => new Promise(r => { i.onload = i.onerror = r; setTimeout(r, 6000); }))));
  await page.evaluate(() => window.__clean());
  await page.waitForTimeout(300);
  return page;
}

/** PNG in, WebP out: the browser converts, no other tool needed. */
async function save(tool, png, file, quality = 0.84) {
  const b64 = await tool.evaluate(async ({ src, quality }) => {
    const i = new Image(); i.src = src; await i.decode();
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0);
    return c.toDataURL('image/webp', quality).split(',')[1];
  }, { src: 'data:image/png;base64,' + png.toString('base64'), quality });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(b64, 'base64'));
  return Math.round(b64.length * 0.75 / 1024);
}

let bad = 0;
async function shoot(c, tool, p, names, file) {
  for (let i = 0; i < 2; i++) {
    let page;
    try {
      page = await open(c, p, names);
      const left = await page.evaluate(() => window.__left());
      if (left) { bad++; console.log(`  ${file} NOT SAVED: private text still visible (${left.length} characters)`); return null; }
      const png = await page.screenshot();
      if (file) console.log(`  ${file} ${await save(tool, png, join(OUT, file))} kB`);
      return png;
    } catch (e) {
      if (i) { bad++; console.log(`  ${file || p.name} FAILED: ${e.message.slice(0, 120)}`); }
    } finally { await page?.close(); }
  }
  return null;
}

/** Several pictures side by side on a plain ground. */
async function montage(browser, tool, pngs, file, { width, height, columns, w, radius = 14, labels = [] }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(`<body style="margin:0;background:#10161a;height:100vh;display:grid;grid-template-columns:repeat(${columns},auto);place-content:center;gap:28px;font:600 17px system-ui;color:#cfd8d4;text-align:center">`
    + pngs.map((b, i) => `<figure style="margin:0"><img src="data:image/png;base64,${b.toString('base64')}" style="display:block;width:${w}px;border-radius:${radius}px;box-shadow:0 6px 24px #0009">${labels[i] ? `<figcaption style="margin-top:9px">${labels[i]}</figcaption>` : ''}</figure>`).join(''));
  await page.waitForTimeout(500);
  console.log(`  ${file} ${await save(tool, await page.screenshot(), join(OUT, file))} kB`);
  await page.close();
}

const rules = await secrets(), names = {};
for (const [i, sci] of SPECIES.entries()) {
  const rows = await api('query', { sql: 'SELECT Com_Name AS c FROM detections WHERE Sci_Name = ? LIMIT 1', params: [sci] }).catch(() => ({}));
  names['sci' + (i ? i + 1 : '')] = sci; names['com' + (i ? i + 1 : '')] = rows.rows?.[0]?.[0] || rows.rows?.[0]?.c || '';
}
const browser = await chromium.launch(), tool = await browser.newPage(), wanted = n => !ONLY.length || ONLY.includes(n);
for (const lang of LANGS) {
  const c = await context(browser, rules, { lang });
  for (const p of pages) if (p.shot !== false && wanted(p.name) && (lang === 'en' || p.story)) await shoot(c, tool, p, names, `${lang}/${p.name}.webp`);
  await c.close();
}
const by = n => pages.find(p => p.name === n);
if (wanted('phone')) {
  const c = await context(browser, rules, { lang: 'en', width: 390, height: 844, scale: 2 }), l = [];
  for (const n of ['overview', 'today', 'review-sheet', 'migrations']) l.push(await shoot(c, tool, by(n), names));
  await c.close(); await montage(browser, tool, l.filter(Boolean), 'phone.webp', { width: 1440, height: 760, columns: 4, w: 310, radius: 26 });
}
if (wanted('themes')) {
  const l = [], T = [['paper', 'Paper'], ['forest', 'Forest'], ['ocean', 'Ocean'], ['colonial', 'Colonial'], ['lab', 'Lab'], ['midnight-galaxy', 'Midnight Galaxy']];
  for (const [theme] of T) { const c = await context(browser, rules, { lang: 'en', theme }); l.push(await shoot(c, tool, by('overview'), names)); await c.close(); }
  await montage(browser, tool, l.filter(Boolean), 'themes.webp', { width: 1440, height: 720, columns: 3, w: 440, labels: T.map(t => t[1]) });
}
await browser.close();

const file = join(OUT, 'CREDITS.md'), LINE = /^- \*(.+?)\*: (.+)$/gm;
// With --only, the authors of the pictures left alone stay on the list.
let before = '';
if (ONLY.length) try { before = readFileSync(file, 'utf8'); } catch { /* first time */ }
for (const [, sci, a] of before.matchAll(LINE)) if (!credits.has(sci)) credits.set(sci, a);
writeFileSync(file, `# Photos of birds in these pictures

BirdStation is under the MIT licence. The photos of birds that its pages show are not: they come from
iNaturalist and Wikimedia Commons, and each stays under the licence of its author. This list is written by
\`scripts/screenshots.mjs\`.

${[...credits].sort((a, b) => a[0].localeCompare(b[0])).map(([s, a]) => `- *${s}*: ${String(a).replace(/\s+/g, ' ').trim()}`).join('\n')}
`);
console.log(`  CREDITS.md ${credits.size} photos`);
console.log(bad ? `${bad} picture(s) missing` : 'All pictures taken');
process.exit(bad ? 1 : 0);
