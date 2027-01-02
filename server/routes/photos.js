'use strict';
/**
 * Photo routes — photo resolution/caching, species-names, species-info
 */
const path = require('path');
const { logSafe } = require('../lib/log-safe');
const { isPhotoUrl } = require('../lib/photo-hosts');
const fs = require('fs');
const fsp = fs.promises;
const https = require('https');

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const PHOTO_CACHE_DIR = path.join(process.env.HOME, 'birdash', 'photo-cache');

// Create photo cache dir if missing
if (!fs.existsSync(PHOTO_CACHE_DIR)) {
  fs.mkdirSync(PHOTO_CACHE_DIR, { recursive: true });
  console.log(`[BIRDASH] Dossier photo-cache créé : ${PHOTO_CACHE_DIR}`);
}

// ── Photo cache helpers ─────────────────────────────────────────────────────

// Nom de fichier sûr : "Pica pica" → "Pica_pica"
function photoCacheKey(sciName) {
  return sciName.replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/__+/g, '_');
}

// Wikimedia asks for a way to reach the author, and answers 429 sooner without it.
const UA = 'BIRDASH/1.0 (https://github.com/ernens/birdash)';

// Fetch HTTPS avec redirect (max 3 sauts) — retourne Buffer ou null.
// Only photo hosts, redirects included.
function fetchBuffer(url, hops = 3) {
  return new Promise((resolve) => {
    if (hops <= 0 || !isPhotoUrl(url)) return resolve(null);
    https.get(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, url).href; } catch { return resolve(null); }
        return resolve(fetchBuffer(next, hops - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', () => resolve(null));
    }).on('error', () => resolve(null));
  });
}

// Fetch JSON depuis une URL HTTPS. Null after 10 s: an answer that never came
// kept the species waiting until the next restart.
function fetchJson(url, extraHeaders = {}, ms = 10000) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https') ? https : require('http');
    const headers = { 'User-Agent': UA, 'Accept': 'application/json', ...extraHeaders };
    lib.get(url, { headers, signal: AbortSignal.timeout(ms) }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch(e) { resolve(null); } });
      res.on('error', () => resolve(null));
    }).on('error', () => resolve(null));
  });
}

// ── Photo sources ───────────────────────────────────────────────────────────
// A species photo exists in two sizes on disk:
//   <key>.jpg    small (about 500 px)  — lists, thumbnails, cards
//   <key>_L.jpg  large (about 1000 px) — kiosk, liveboard, big displays
// <key>.json holds { v, src, original, large, attr, chosen }.
// iNaturalist serves square/small/medium/large/original variants of the
// same photo; Wikimedia only serves standard thumbnail widths (500, 960…).
const PHOTO_META_VERSION = 2;

function inatSize(url, size) {
  return url ? url.replace(/\/(square|small|medium|large|original)\.(jpe?g|png)/i, `/${size}.$2`) : url;
}
function inatLarge(url) { return inatSize(url, 'large'); }
function wikiSized(url, width) {
  if (!url) return null;
  const clean = url.replace(/\?.*$/, '');
  return /\/\d+px-/.test(clean) ? clean.replace(/\/\d+px-/, `/${width}px-`) : clean;
}
function photoSmallOf(url) {
  if (!url) return url;
  if (/inaturalist/.test(url)) return inatSize(url, 'medium');
  if (/wikimedia\.org/.test(url)) return wikiSized(url, 500);
  return url;
}
// Stable identity of a photo whatever its size variant, used to compare
// a banned photo with the current main photo or a carousel entry.
function photoId(url) {
  if (!url) return '';
  const inat = url.match(/inaturalist[^/]*\/photos\/(\d+)\//);
  if (inat) return 'inat:' + inat[1];
  const wiki = url.replace(/\?.*$/, '').match(/\/(?:\d+px-)?([^/]+)$/);
  if (/wikimedia\.org/.test(url) && wiki) return 'wiki:' + decodeURIComponent(wiki[1]);
  return url;
}

// Candidate main photos, best first: iNaturalist default photo, then the
// Wikipedia page image. (The iNaturalist query used `taxon_name`, which
// the API ignores: it never matched and every species fell back to a
// 330 px Wikipedia thumbnail. `q` is the right parameter.)
async function photoCandidates(sciName) {
  const out = [];
  const tn = encodeURIComponent(sciName);
  const data = await fetchJson(`https://api.inaturalist.org/v1/taxa?q=${tn}&rank=species&per_page=10`);
  const taxon = data?.results?.find(t => t.name && t.name.toLowerCase() === sciName.toLowerCase());
  const dp = taxon?.default_photo;
  const base = dp && (dp.medium_url || dp.url);
  if (base) {
    out.push({ src: 'iNaturalist', small: inatSize(base, 'medium'), large: inatSize(base, 'large'),
               attr: dp.attribution || 'iNaturalist' });
  }
  const wiki = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(sciName.replace(/ /g, '_'))}`);
  const th = wiki?.thumbnail?.source;
  if (th) {
    out.push({ src: 'Wikipedia', small: wikiSized(th, 500), large: wikiSized(th, 960),
               fallback: th.replace(/\?.*$/, ''), attr: 'Wikipedia / Wikimedia Commons' });
  }
  return out;
}

// Kept for callers that only need one URL (first candidate, small size).
async function resolvePhotoUrl(sciName) {
  const c = (await photoCandidates(sciName))[0];
  return c ? { url: c.small, src: c.src } : null;
}

async function writeAtomic(file, buf) {
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, file);
}
function mainPaths(sciName) {
  const key = photoCacheKey(sciName);
  return {
    jpg:   path.join(PHOTO_CACHE_DIR, key + '.jpg'),
    large: path.join(PHOTO_CACHE_DIR, key + '_L.jpg'),
    meta:  path.join(PHOTO_CACHE_DIR, key + '.json'),
    miss:  path.join(PHOTO_CACHE_DIR, key + '.notfound'),
  };
}
async function readMeta(sciName) {
  try { return JSON.parse(await fsp.readFile(mainPaths(sciName).meta, 'utf8')); } catch { return null; }
}
// Download one candidate as the main photo (small + large). Returns true
// on success; on failure nothing on disk is touched.
async function installMainPhoto(sciName, c, extra = {}) {
  const P = mainPaths(sciName);
  let small = await fetchBuffer(c.small);
  if ((!small || small.length < 512) && c.fallback) small = await fetchBuffer(c.fallback);
  if (!small || small.length < 512) return false;
  let large = c.large ? await fetchBuffer(c.large) : null;
  if (!large || large.length < 512) large = small;
  await writeAtomic(P.large, large);
  await writeAtomic(P.jpg, small);
  await fsp.writeFile(P.meta, JSON.stringify({
    v: PHOTO_META_VERSION, src: c.src, original: c.small, large: c.large || c.small,
    attr: c.attr || c.src || '', chosen: !!extra.chosen, ts: Date.now(),
  }));
  fsp.unlink(P.miss).catch(() => {});
  return true;
}

// Banned photos (hidden by the user on the species page), as photo ids.
function getBanned(db, sciName) {
  if (!db) return [];
  try {
    const row = db.prepare('SELECT banned_urls FROM photo_preferences WHERE sci_name=?').get(sciName);
    return JSON.parse(row?.banned_urls || '[]').map(photoId);
  } catch { return []; }
}

// Cache a photo from external URL to disk, returns local path or null
// Carousel photos (species page) are stored as <key>_<i>.jpg for every
// index, 0 included: index 0 no longer borrows the small main photo used
// for thumbnails, so the carousel always shows the image its credit line
// refers to. Version bump of the URL (v=2, so browsers and the service
// worker do not keep the old, low-resolution copies; v=3, other photos).
const CAROUSEL_URL_V = 3;
function carouselUrl(sciName, index) {
  return `/birds/api/photo-idx?sci=${encodeURIComponent(sciName)}&idx=${index}&v=${CAROUSEL_URL_V}`;
}
function carouselPaths(sciName, index) {
  const base = path.join(PHOTO_CACHE_DIR, `${photoCacheKey(sciName)}_${index}`);
  return { jpg: base + '.jpg', meta: base + '.json' };
}
async function cacheExternalPhoto(sciName, externalUrl, index) {
  if (!externalUrl) return null;
  const { jpg: jpgPath, meta: metaPath } = carouselPaths(sciName, index);
  // Already cached with this exact source? (a different source, e.g. the
  // old medium-size URL, is downloaded again)
  try {
    await fsp.access(jpgPath);
    const meta = JSON.parse(await fsp.readFile(metaPath, 'utf8'));
    if (meta.original === externalUrl) return carouselUrl(sciName, index);
  } catch {}
  try {
    const buf = await fetchBuffer(externalUrl);
    if (buf && buf.length >= 512) {
      const tmp = jpgPath + '.tmp';
      await fsp.writeFile(tmp, buf);
      await fsp.rename(tmp, jpgPath);
      await fsp.writeFile(metaPath, JSON.stringify({ src: externalUrl.includes('inaturalist') ? 'iNaturalist' : 'Wikipedia', original: externalUrl }));
      return carouselUrl(sciName, index);
    }
  } catch(e) { console.error(`[photo-cache] Failed to cache ${logSafe(sciName)}#${index}: ${logSafe(e.message)}`); }
  return null;
}


// Make sure the main photo of a species is on disk (both sizes), without
// serving it. Used by the /api/photo route, the background prefetch
// (lib/photo-prefetch.js) and the "hide" action.
//  - a photo chosen by the user is never replaced automatically;
//  - an old-format photo (before v2: a single 330 px Wikipedia thumbnail)
//    is upgraded once; if that fails it is kept and retried after 7 days;
//  - "no photo" is remembered 7 days (<key>.notfound).
const PHOTO_NEG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const _ensureInFlight = new Map();
function ensurePhotoCached(sciName, opts = {}) {
  if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) return Promise.resolve('invalid');
  const k = sciName + (opts.force ? '|force' : '');
  if (_ensureInFlight.has(k)) return _ensureInFlight.get(k);
  const pr = _ensurePhotoCached(sciName, opts).finally(() => _ensureInFlight.delete(k));
  _ensureInFlight.set(k, pr);
  return pr;
}
async function _ensurePhotoCached(sciName, { force = false, db = null } = {}) {
  const P = mainPaths(sciName);
  const meta = await readMeta(sciName);
  let exists = false;
  try { await fsp.access(P.jpg); exists = true; } catch {}
  if (exists && !force) {
    if (meta?.chosen || (meta?.v || 0) >= PHOTO_META_VERSION) return 'cached';
    if (meta?.upgradeTried && Date.now() - meta.upgradeTried < PHOTO_NEG_TTL_MS) return 'cached';
  }
  if (!exists && !force) {
    try {
      const st = await fsp.stat(P.miss);
      if (Date.now() - st.mtimeMs < PHOTO_NEG_TTL_MS) return 'notfound';
    } catch {}
  }
  const banned = getBanned(db || _ctxDb, sciName);
  const candidates = (await photoCandidates(sciName))
    .filter(c => !banned.includes(photoId(c.large)) && !banned.includes(photoId(c.small)));
  for (const c of candidates) {
    if (await installMainPhoto(sciName, c)) {
      console.log(`[photo] ${sciName} → ${c.src}${exists ? ' (replaced)' : ''}`);
      return exists ? 'upgraded' : 'fetched';
    }
  }
  if (exists) {
    // Keep the old photo; remember the attempt so we do not retry every tick.
    try { await fsp.writeFile(P.meta, JSON.stringify({ ...(meta || {}), upgradeTried: Date.now() })); } catch {}
    return candidates.length ? 'error' : 'cached';
  }
  await fsp.writeFile(P.miss, String(Date.now())).catch(() => {});
  return candidates.length ? 'error' : 'notfound';
}
let _ctxDb = null;

// Serve a photo. Two things keep pages fast without a service worker (which
// browsers allow only over HTTPS or on localhost, so never on the LAN
// address of the station):
//  - Cache-Control lets the browser show its copy without asking for 5
//    minutes, then show it at once while it asks "changed?" in the
//    background (stale-while-revalidate); a changed photo costs one load.
//    Before, "no-cache" made every visit wait for one round trip per photo,
//    queued behind the page's other requests.
//  - ?w=160 or ?w=320 serves a small copy, made once with ffmpeg and kept
//    next to the original: the 52 px thumbnails of the species page were
//    sent at full size (up to 0.7 MB each, 2.3 MB for the Robin).
const THUMB_WIDTHS = [160, 320];
const _thumbInFlight = new Map();
function thumbOf(file, w) {
  const out = file.replace(/\.jpg$/, '') + `.w${w}.jpg`;
  if (_thumbInFlight.has(out)) return _thumbInFlight.get(out);
  const pr = (async () => {
    const src = await fsp.stat(file);
    try { if ((await fsp.stat(out)).mtimeMs >= src.mtimeMs) return out; } catch {}
    // The smaller side becomes w, so a square crop stays sharp.
    const side = `'if(gt(iw,ih),-2,${w})':'if(gt(iw,ih),${w},-2)'`;
    await new Promise((ok, ko) => {
      const p = require('child_process').spawn('ffmpeg',
        ['-v', 'error', '-y', '-i', file, '-vf', `scale=${side}`, '-q:v', '4', '-f', 'mjpeg', out + '.tmp'],
        { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = ''; p.stderr.on('data', d => { err += d; });
      p.on('error', ko);
      p.on('close', code => code === 0 ? ok() : ko(new Error(err.trim().slice(0, 200) || 'ffmpeg ' + code)));
    });
    await fsp.rename(out + '.tmp', out);
    return out;
  })().finally(() => _thumbInFlight.delete(out));
  _thumbInFlight.set(out, pr);
  return pr;
}

async function serveJpeg(req, res, file, extraHeaders = {}) {
  const w = parseInt(new URL(req.url, 'http://localhost').searchParams.get('w') || '', 10);
  if (THUMB_WIDTHS.includes(w)) {
    try { file = await thumbOf(file, w); }
    catch (e) { console.warn('[photo] thumbnail:', e.message); }   // the original then
  }
  const st = await fsp.stat(file);
  const etag = `"${Math.round(st.mtimeMs).toString(36)}-${st.size.toString(36)}"`;
  const headers = { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=300, stale-while-revalidate=604800', 'ETag': etag, ...extraHeaders };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  fs.createReadStream(file).pipe(res);
}

// ── species-info result cache — persisted to disk, survives restarts ──────
const _speciesInfoCache = new Map(); // key: "v6|sciName|lang" → { json, ts }
const INFO_LANGS = require('../lib/texts').LANGS;   // those of the site
const _refreshing = new Map();         // key → promise of the fetch in progress
const SPECIES_INFO_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days (photos rarely change)
const SPECIES_INFO_DISK = path.join(PHOTO_CACHE_DIR, '_species-info-cache.json');

// Load cache from disk at startup
try {
  const raw = fs.readFileSync(SPECIES_INFO_DISK, 'utf8');
  const entries = JSON.parse(raw);
  for (const [k, v] of entries) _speciesInfoCache.set(k, v);
  console.log(`[BIRDASH] Species-info cache loaded: ${_speciesInfoCache.size} entries`);
} catch(e) { /* no cache file yet */ }

// What is written to disk. Expired entries are kept: they are served while
// a fresh copy is fetched. Older ones (v5 before 1.166.0, v4 before 1.118.0) go
// once a newer one exists for them.
function speciesInfoEntries() {
  const has = (v, k) => _speciesInfoCache.has(v + k.slice(2));
  return [..._speciesInfoCache.entries()].filter(([k]) => k.startsWith('v6|') || (k.startsWith('v5|') && !has('v6', k)) || (k.startsWith('v4|') && !has('v6', k) && !has('v5', k)));
}

// Persist cache to disk periodically (every 5 min)
const _saveEvery = setInterval(() => {
  try {
    fs.writeFileSync(SPECIES_INFO_DISK, JSON.stringify(speciesInfoEntries()));
  } catch(e) {}
}, 5 * 60 * 1000);
if (_saveEvery.unref) _saveEvery.unref();   // never the only thing keeping the process alive
// Written again a few seconds after a change too: a restart within the
// 5 minutes lost what had just been fetched.
let _saveTimer = null;
function saveSpeciesInfoSoon() {
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(SPECIES_INFO_DISK, JSON.stringify(speciesInfoEntries()));
    } catch {}
  }, 5000);
  if (_saveTimer.unref) _saveTimer.unref();
}

/**
 * A length or a mass from Wikidata claims, in cm or g, as text ("14 cm",
 * "14–16 cm"). The amount comes with its unit (mm, cm, m, inch, g, kg…):
 * the unit was ignored and a sparrow got a 239 cm wingspan (239 mm).
 * Unknown units are left out, and so are the weight at birth and the measures
 * of a part (an egg, a feather): a magpie weighed "9.9–221 g". Where the
 * weight of the adult is told apart, it alone counts.
 */
const WD_BIRTH = 'Q4128476', WD_ADULT = 'Q78101716';   // roles (P3831) of a weight
function wikidataAdult(claims) {
  const role = (c, id) => ((c.qualifiers && c.qualifiers.P3831) || []).some(q => q && q.datavalue && q.datavalue.value && q.datavalue.value.id === id);
  const whole = claims.filter(c => c && !(c.qualifiers && c.qualifiers.P518) && !role(c, WD_BIRTH));   // P518: applies to part
  const adult = whole.filter(c => role(c, WD_ADULT));
  return adult.length ? adult : whole;
}
const WD_UNITS = {
  Q174789: ['cm', 0.1], Q174728: ['cm', 1], Q11573: ['cm', 100], Q218593: ['cm', 2.54], Q3710: ['cm', 30.48],
  Q41803: ['g', 1], Q11570: ['g', 1000], Q100995: ['g', 453.592], Q48013: ['g', 28.3495],
};
function wikidataMeasure(claims, props, kind) {
  for (const prop of props) {
    const vals = [];
    for (const c of wikidataAdult((claims && claims[prop]) || [])) {
      const v = c && c.mainsnak && c.mainsnak.datavalue && c.mainsnak.datavalue.value;
      if (!v || v.amount == null) continue;
      const u = WD_UNITS[String(v.unit || '').split('/').pop()];
      if (!u || u[0] !== kind) continue;
      for (const a of [v.amount, v.lowerBound, v.upperBound]) {
        const n = parseFloat(a) * u[1];
        if (Number.isFinite(n) && n > 0) vals.push(n);
      }
    }
    if (!vals.length) continue;
    const fmt = n => kind === 'g' && n >= 1000 ? `${Math.round(n / 100) / 10} kg`
      : `${n < 10 ? Math.round(n * 10) / 10 : Math.round(n)}${kind === 'g' ? ' g' : ' cm'}`;
    const lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi / lo < 1.05) return fmt((lo + hi) / 2);
    if (kind === 'g' && lo < 1000 && hi >= 1000) return `${Math.round(lo / 10) / 100}–${fmt(hi)}`;   // one unit for both: "689–1.6 kg"
    return `${fmt(lo).replace(/ (cm|g|kg)$/, '')}–${fmt(hi)}`;
  }
  return '';
}

/**
 * First lines of the Wikipedia article of a species in a language, or ''.
 * The scientific name may lead to a list of homonyms (« Corvus corax » in
 * Dutch: a bird, a film, a band): the article then comes from the links
 * between languages of the English one.
 */
async function wikipediaText(lang, sciName) {
  const page = title => fetchJson(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
  let w = await page(sciName);
  if (w && w.type === 'disambiguation' && lang !== 'en') {
    const l = await fetchJson(`https://en.wikipedia.org/w/api.php?action=query&prop=langlinks&titles=${encodeURIComponent(sciName)}&redirects=1&lllang=${lang}&format=json&formatversion=2`);
    const title = l?.query?.pages?.[0]?.langlinks?.[0]?.title;
    w = title ? await page(title) : null;
  }
  return w && w.type !== 'disambiguation' && w.extract || '';
}

const _speciesNamesCache = {}; // lang → { sci: comName }
let _detectedSpeciesCache = null;
let _detectedSpeciesCacheTs = 0;

function handle(req, res, pathname, ctx) {
  const { requireAuth, db, taxonomyDb, JSON_CT, BIRDNET_DIR, parseBirdnetConf, readJsonFile } = ctx;

  if (!_ctxDb && ctx.db) _ctxDb = ctx.db;

  // ── Route : GET /api/photo?sci=Pica+pica[&size=large] ─────────────────────
  // Disk cache → (first time) iNaturalist → Wikipedia
  if (req.method === 'GET' && pathname === '/api/photo') {
    const qs = new URL(req.url, 'http://localhost').searchParams;
    const sciName = qs.get('sci');
    const wantLarge = qs.get('size') === 'large';
    if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) {
      res.writeHead(400); res.end('sci param required'); return true;
    }
    (async () => {
      try {
        const P = mainPaths(sciName);
        let have = false;
        try { await fsp.access(P.jpg); have = true; } catch {}
        if (!have) {
          const r = await ensurePhotoCached(sciName, { db });
          if (r !== 'fetched') {
            res.writeHead(404, { 'Cache-Control': 'public, max-age=3600', 'X-Photo-Source': 'cache-miss' });
            res.end('no photo found');
            return;
          }
        } else {
          // Old-format photo: upgrade in the background, serve what we have now.
          ensurePhotoCached(sciName, { db }).catch(() => {});
        }
        let file = P.jpg;
        if (wantLarge) { try { await fsp.access(P.large); file = P.large; } catch {} }
        const meta = await readMeta(sciName);
        await serveJpeg(req, res, file, { 'X-Photo-Source': meta?.src || 'cache' });
      } catch(e) {
        console.error('[photo]', e.message);
        if (!res.headersSent) { res.writeHead(500); res.end(); }
      }
    })();
    return true;
  }

  // ── Route : GET /api/photo-meta?sci=Pica+pica ─────────────────────────────
  // Credit line of the main photo, for the large displays.
  if (req.method === 'GET' && pathname === '/api/photo-meta') {
    const sciName = new URL(req.url, 'http://localhost').searchParams.get('sci');
    if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) {
      res.writeHead(400, JSON_CT); res.end('{"error":"sci required"}'); return true;
    }
    (async () => {
      const meta = await readMeta(sciName);
      res.writeHead(200, { ...JSON_CT, 'Cache-Control': 'no-cache' });
      res.end(JSON.stringify({ attr: meta?.attr || (meta?.src === 'Wikipedia' ? 'Wikipedia / Wikimedia Commons' : meta?.src || ''),
                               src: meta?.src || '', chosen: !!meta?.chosen }));
    })();
    return true;
  }

  // ── Route : GET /api/photo-pref?sci=Pica+pica ─────────────────────────────
  if (req.method === 'GET' && pathname === '/api/photo-pref') {
    const sci = new URL(req.url, 'http://localhost').searchParams.get('sci');
    if (!sci) { res.writeHead(400, JSON_CT); res.end('{"error":"sci required"}'); return true; }
    (async () => {
      let banned = [];
      try { banned = JSON.parse(db.prepare('SELECT banned_urls FROM photo_preferences WHERE sci_name=?').get(sci)?.banned_urls || '[]'); } catch {}
      const meta = await readMeta(sci);
      res.writeHead(200, JSON_CT);
      res.end(JSON.stringify({ banned, chosen: meta?.chosen ? meta.large : null, main: meta?.large || null }));
    })();
    return true;
  }

  // ── Route : POST /api/photo-pref ──────────────────────────────────────────
  // The single place where the user manages photos (species page):
  //   { sci_name, action: 'use',   photo_url, attr } → becomes the main photo on every page
  //   { sci_name, action: 'ban',   photo_url }       → hidden for good; main photo replaced if it was this one
  //   { sci_name, action: 'reset' }                  → no hidden photo, automatic choice again
  // photo_url is the photo's source URL (iNaturalist / Wikimedia).
  if (req.method === 'POST' && pathname === '/api/photo-pref') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 1e5) req.destroy(); });
    req.on('end', async () => {
      try {
        const { sci_name, action, photo_url, attr } = JSON.parse(body || '{}');
        if (!sci_name || !/^[a-zA-Z ]+$/.test(sci_name)) { res.writeHead(400, JSON_CT); res.end('{"error":"sci_name required"}'); return; }
        if (photo_url && !isPhotoUrl(photo_url)) {
          res.writeHead(400, JSON_CT); res.end('{"error":"unsupported photo_url"}'); return;
        }
        let banned = [];
        try { banned = JSON.parse(db.prepare('SELECT banned_urls FROM photo_preferences WHERE sci_name=?').get(sci_name)?.banned_urls || '[]'); } catch {}
        const save = () => ctx.dbWrite.prepare(`INSERT OR REPLACE INTO photo_preferences (sci_name, preferred_idx, banned_urls, updated_at)
          VALUES (?, 0, ?, datetime('now'))`).run(sci_name, JSON.stringify(banned));
        let mainChanged = false;

        if (action === 'use' && photo_url) {
          banned = banned.filter(u => photoId(u) !== photoId(photo_url));
          save();
          mainChanged = await installMainPhoto(sci_name, {
            src: /inaturalist/.test(photo_url) ? 'iNaturalist' : 'Wikipedia',
            small: photoSmallOf(photo_url), large: photo_url, fallback: photo_url,
            attr: attr || '',
          }, { chosen: true });
          if (!mainChanged) { res.writeHead(502, JSON_CT); res.end('{"error":"download failed"}'); return; }
        } else if (action === 'ban' && photo_url) {
          if (!banned.some(u => photoId(u) === photoId(photo_url))) banned.push(photo_url);
          save();
          const meta = await readMeta(sci_name);
          if (meta && [meta.original, meta.large].some(u => photoId(u) === photoId(photo_url))) {
            const r = await ensurePhotoCached(sci_name, { force: true, db });
            mainChanged = r === 'fetched' || r === 'upgraded';
          }
        } else if (action === 'reset') {
          banned = [];
          save();
          const r = await ensurePhotoCached(sci_name, { force: true, db });
          mainChanged = r === 'fetched' || r === 'upgraded';
        } else {
          res.writeHead(400, JSON_CT); res.end('{"error":"unknown action"}'); return;
        }
        // Drop the cached species-info so the carousel reflects the change.
        for (const k of [..._speciesInfoCache.keys()]) if (k.includes(`|${sci_name}|`)) _speciesInfoCache.delete(k);
        res.writeHead(200, JSON_CT);
        res.end(JSON.stringify({ ok: true, banned, mainChanged }));
      } catch(e) {
        if (!res.headersSent) { res.writeHead(500, JSON_CT); res.end(JSON.stringify({ error: e.message })); }
      }
    });
    return true;
  }

  // ── Route : GET /api/photo-idx?sci=Pica+pica&idx=0 ──────────────────────────
  // Serves cached indexed photos (multiple photos per species)
  if (req.method === 'GET' && pathname === '/api/photo-idx') {
    const idxParams = new URL(req.url, 'http://localhost').searchParams;
    const sciName = idxParams.get('sci');
    const idx = parseInt(idxParams.get('idx') || '0', 10);
    if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) {
      res.writeHead(400); res.end('sci param required'); return true;
    }
    (async () => {
      const key = photoCacheKey(sciName);
      const jpgPath = carouselPaths(sciName, idx).jpg;
      try {
        await fsp.access(jpgPath);
        await serveJpeg(req, res, jpgPath);
      } catch {
        const fallback = path.join(PHOTO_CACHE_DIR, `${key}.jpg`);
        try {
          await fsp.access(fallback);
          await serveJpeg(req, res, fallback);
        } catch {
          if (!res.headersSent) { res.writeHead(404); res.end('photo not found'); }
        }
      }
    })();
    return true;
  }

  // ── Route : DELETE /api/photo?sci=Pica+pica ─────────────────────────────────
  // Delete cached photo so next GET re-fetches from iNaturalist/Wikipedia
  if (req.method === 'DELETE' && pathname === '/api/photo') {
    if (!requireAuth(req, res)) return true;
    const sciName = new URL(req.url, 'http://localhost').searchParams.get('sci');
    if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) {
      res.writeHead(400); res.end(JSON.stringify({ error: 'sci param required' })); return true;
    }
    (async () => {
      try {
        const key = photoCacheKey(sciName);
        const jpgPath = path.join(PHOTO_CACHE_DIR, key + '.jpg');
        const metaPath = path.join(PHOTO_CACHE_DIR, key + '.json');
        let deleted = false;
        try { await fsp.unlink(jpgPath); deleted = true; } catch(e) {}
        try { await fsp.unlink(metaPath); } catch(e) {}
        try { await fsp.unlink(path.join(PHOTO_CACHE_DIR, key + '_L.jpg')); } catch(e) {}
        console.log(`[photo-cache] Deleted: ${logSafe(sciName)} (${deleted ? 'found' : 'not cached'})`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, deleted }));
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // ── Route : GET /api/species-names?lang=de ──────────────────────────────
  // Returns { "Sci_Name": "Translated Com_Name" } from BirdNET label files
  if (req.method === 'GET' && pathname === '/api/species-names') {
    (async () => {
      try {
        const lang = new URL(req.url, 'http://localhost').searchParams.get('lang') || 'fr';
        if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(lang)) {
          res.writeHead(400); res.end(JSON.stringify({ error: 'invalid lang' })); return;
        }

        // Cache in memory (labels don't change at runtime)
        if (Object.keys(_speciesNamesCache).length > 6) {
          const oldest = Object.keys(_speciesNamesCache)[0];
          delete _speciesNamesCache[oldest];
        }
        if (!_speciesNamesCache[lang]) {
          const l18nDir = path.join(process.env.HOME, 'birdash', 'engine', 'models', 'l18n');
          const candidates = [
            path.join(l18nDir, `labels_${lang}.json`),
            path.join(process.env.HOME, 'birdengine', 'models', 'l18n', `labels_${lang}.json`),
          ];
          const labelFile = candidates.find(f => fs.existsSync(f));
          if (labelFile) {
            try {
              _speciesNamesCache[lang] = JSON.parse(fs.readFileSync(labelFile, 'utf8'));
              console.log(`[species-names] Loaded ${Object.keys(_speciesNamesCache[lang]).length} names for ${lang} (local)`);
            } catch(e) { /* fall through to auto-download */ }
          }
          // Auto-download from BirdNET-Analyzer GitHub if local file missing
          if (!_speciesNamesCache[lang]) {
            const https = require('https');
            const ghLang = lang.replace('-', '_');
            const url = `https://raw.githubusercontent.com/birdnet-team/BirdNET-Analyzer/main/birdnet_analyzer/labels/V2.4/BirdNET_GLOBAL_6K_V2.4_Labels_${ghLang}.txt`;
            const txt = await new Promise((resolve, reject) => {
              https.get(url, { headers: { 'User-Agent': UA } }, r => {
                if (r.statusCode !== 200) { reject(new Error(`HTTP ${r.statusCode}`)); return; }
                let d = ''; r.on('data', c => d += c); r.on('end', () => resolve(d));
              }).on('error', reject);
            });
            const map = {};
            for (const line of txt.trim().split('\n')) {
              const idx = line.indexOf('_');
              if (idx > 0) map[line.substring(0, idx)] = line.substring(idx + 1);
            }
            _speciesNamesCache[lang] = map;
            console.log(`[species-names] Auto-downloaded ${Object.keys(map).length} names for ${lang} from GitHub`);
            // Save locally for next time
            try {
              if (!fs.existsSync(l18nDir)) fs.mkdirSync(l18nDir, { recursive: true });
              fs.writeFileSync(path.join(l18nDir, `labels_${lang}.json`), JSON.stringify(map), 'utf8');
              console.log(`[species-names] Saved labels_${lang}.json locally`);
            } catch(e) { console.warn(`[species-names] Could not save locally:`, e.message); }
          }
        }

        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=86400',
        });
        // The birds only BirdNET V3 knows, when it is installed.
        res.end(JSON.stringify({ ...require('../lib/birdnet-v3').names(lang), ..._speciesNamesCache[lang] }));
      } catch(e) {
        console.error(`[species-names]`, e.message);
        if (!res.headersSent) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Labels not found and auto-download failed: ${e.message}` }));
        }
      }
    })();
    return true;
  }

  // ── Route : GET /api/species-info?sci=Pica+pica ───────────────────────────
  // Returns multiple photos + Wikipedia summary for species detail page
  if (req.method === 'GET' && pathname === '/api/species-info') {
    const spParams = new URL(req.url, 'http://localhost').searchParams;
    const sciName = spParams.get('sci');
    // Taken from the list, never from the address: it becomes a host name.
    const infoLang = INFO_LANGS.find(l => l === (spParams.get('lang') || 'fr')) || 'en';
    if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) {
      res.writeHead(400); res.end(JSON.stringify({ error: 'sci param required' })); return true;
    }

    (async () => {
      try {
        // Check cache first — use sciName only (photos/taxonomy are lang-independent)
        // v3: carousel photos large + own file for index 0 + source URL (orig)
        // v4: length, wingspan and weight with their Wikidata unit
        // v5: weight of the adult alone, summary in the language asked for
        // v6: the photos chosen for the species, no longer its oddest observations
        const infoCacheKey = `v6|${sciName}|${infoLang}`;
        const _banned = getBanned(db, sciName);
        // fresh=1: wait for what is being fetched (the page asks again with it
        // when an answer said `more`).
        const wait = new URL(req.url, 'http://localhost').searchParams.get('fresh') === '1';
        const sendInfo = (jsonStr, more) => {
          let out = jsonStr;
          if (_banned.length || more) {
            try { const o = JSON.parse(jsonStr); o.photos = (o.photos || []).filter(p => !_banned.includes(photoId(p.orig))); if (more) o.more = true; out = JSON.stringify(o); } catch {}
          }
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
          res.end(out);
        };
        // Answer once: a stale copy goes out at once and the fresh one is
        // fetched behind it (iNaturalist, Wikipedia and Wikidata take 3 to
        // 5 s). The answer says so (`more`), and the page asks again: until 1.169.0
        // it showed a single photo up to the next visit.
        let answered = false;
        const respond = (json) => { if (!answered) { answered = true; sendInfo(json); } };
        const meanwhile = (json) => { if (!answered && !wait) { answered = true; sendInfo(json, true); } };
        const infoCached = _speciesInfoCache.get(infoCacheKey);
        let known = null;
        try { known = infoCached ? JSON.parse(infoCached.json) : null; } catch {}
        if (infoCached && (Date.now() - infoCached.ts) < SPECIES_INFO_TTL) {
          respond(infoCached.json);
          return;
        }
        if (infoCached) meanwhile(infoCached.json);
        else {
          // A copy made before 1.166.0: its first photo, the only sure one. One
          // made before 1.118.0 goes without the weight, nor the text when it may
          // be in another language than the one asked for.
          const v5 = _speciesInfoCache.get(`v5|${sciName}|${infoLang}`), old = v5 || _speciesInfoCache.get(`v4|${sciName}|${infoLang}`);
          if (old) { try { const o = JSON.parse(old.json); o.photos = (o.photos || []).slice(0, 1); if (!v5) { o.weight = ''; if (infoLang !== 'fr') o.summaryFr = ''; } known = o; meanwhile(JSON.stringify(o)); } catch {} }
        }
        if (_refreshing.has(infoCacheKey)) { if (!answered) await _refreshing.get(infoCacheKey).catch(() => {}); const c = _speciesInfoCache.get(infoCacheKey); if (c) respond(c.json); if (answered) return; }
        let doneRefresh;
        _refreshing.set(infoCacheKey, new Promise(r => { doneRefresh = r; }));
        try {
        // Also check other lang variant — reuse photos/taxonomy, just fetch missing summary
        const altLang = infoLang === 'en' ? 'fr' : 'en';
        const altCached = _speciesInfoCache.get(`v6|${sciName}|${altLang}`);

        // Without the text in the language asked for, or when Wikidata did not
        // answer (429), the copy lasts an hour, not a week.
        let partial = false;
        const stamp = () => Date.now() - (partial || (infoLang !== 'en' && !result.summaryFr) ? SPECIES_INFO_TTL - 3600000 : 0);
        const result = { photos: [], summary: '', summaryFr: '', habitat: '', range: '', conservation: '', family: '', order: '', wingspan: '', size: '', weight: '', diet: '' };
        const tn = encodeURIComponent(sciName);
        const wikiTitle = sciName.replace(/ /g, '_');

        // If we have a cached result for another lang, reuse photos/taxonomy
        if (altCached && Date.now() - altCached.ts < SPECIES_INFO_TTL - 3600000) {   // complete and fresh
          try {
            const alt = JSON.parse(altCached.json);
            result.photos = alt.photos;
            result.conservation = alt.conservation;
            result.family = alt.family;
            result.order = alt.order;
            result.wingspan = alt.wingspan;
            result.size = alt.size;
            result.weight = alt.weight || '';
            result.diet = alt.diet;
            result.summary = alt.summary;
            // summaryFr is the text in the language asked for (old name). The one
            // of the other copy is in its own language: German and Dutch pages
            // showed French.
            if (infoLang !== 'en') {
              result.summaryFr = await wikipediaText(infoLang, sciName);
            } else if (infoLang === 'en' && !result.summary) {
              const we = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`);
              if (we?.extract) result.summary = we.extract;
            }
            const jsonStr = JSON.stringify(result);
            _speciesInfoCache.set(infoCacheKey, { json: jsonStr, ts: stamp() });
            saveSpeciesInfoSoon();
            respond(jsonStr);
            return;
          } catch(e) { /* fallthrough to full fetch */ }
        }

        // ── Fetch from external APIs (sequential, reliable) ──────────────
        // 1. iNaturalist — taxon info + the photos of the species
        const inatData = await fetchJson(
          `https://api.inaturalist.org/v1/taxa?q=${tn}&rank=species&per_page=5`
        );
        const taxon = inatData?.results?.find(t => t.name.toLowerCase() === sciName.toLowerCase());
        let noPhotos = !inatData;   // it did not answer: what was known stays

        if (taxon) {
          const dp = taxon.default_photo;
          if (dp) {
            const medUrl = inatLarge(dp.medium_url || dp.url);
            if (medUrl) result.photos.push({ url: medUrl, attr: dp.attribution || '', src: 'iNaturalist' });
          }
          if (taxon.iconic_taxon_name) result.order = taxon.iconic_taxon_name;
          if (taxon.ancestors) {
            const fam = taxon.ancestors.find(a => a.rank === 'family');
            if (fam) result.family = fam.name;
            const ord = taxon.ancestors.find(a => a.rank === 'order');
            if (ord) result.order = ord.name;
          }

          // The photos chosen for the page of the species. Until 1.165.0 they were
          // those of its most voted observations, the oddest ones: a blackbird
          // perched on a dinosaur, another eaten by otters, a sign, a grave.
          const full = (await fetchJson(`https://api.inaturalist.org/v1/taxa/${taxon.id}`))?.results?.[0];
          if (!full) noPhotos = true;
          for (const { photo: p } of full?.taxon_photos || []) {
            if (result.photos.length >= 10) break;
            const url = inatLarge(p && (p.medium_url || p.url));
            if (url && !result.photos.some(x => photoId(x.url) === photoId(url))) {
              result.photos.push({ url, attr: p.attribution || '', src: 'iNaturalist' });
            }
          }

          if (taxon.conservation_status) {
            result.conservation = taxon.conservation_status.status_name || taxon.conservation_status.status || '';
          } else if (taxon.conservation_statuses?.length) {
            const iucn = taxon.conservation_statuses.find(c => c.authority === 'IUCN Red List') || taxon.conservation_statuses[0];
            result.conservation = iucn.status_name || iucn.status || '';
          }
        }

        // 2. Wikipedia EN
        const wiki = await fetchJson(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`
        );
        if (wiki) {
          result.summary = wiki.extract || '';
          // 960 px Wikimedia thumbnail (the "original" can be a multi-MB file)
          // (often one of those above: of use only when they are few)
          if (wiki.thumbnail?.source && result.photos.length < 4) {
            result.photos.push({ url: wikiSized(wiki.thumbnail.source, 960), attr: 'Wikipedia / Wikimedia Commons', src: 'Wikipedia' });
          }
        }

        // 3. Localized Wikipedia
        if (infoLang !== 'en') {
          result.summaryFr = await wikipediaText(infoLang, sciName);
        }

        // 4. Wikidata for structured data
        try {
          const wdSearch = await fetchJson(
            `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${tn}&language=en&format=json&limit=1`
          );
          const wdId = wdSearch?.search?.[0]?.id;
          if (!wdSearch) partial = true;
          if (wdId) {
            const wdEntity = await fetchJson(
              `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${wdId}&props=claims&format=json`
            );
            const claims = wdEntity?.entities?.[wdId]?.claims;
            if (!claims) partial = true;
            if (claims) {
              result.wingspan = wikidataMeasure(claims, ['P2050'], 'cm');
              result.size = wikidataMeasure(claims, ['P2043', 'P2048'], 'cm');   // length, else height
              result.weight = wikidataMeasure(claims, ['P2067'], 'g');
              if (!result.conservation && claims['P141']?.[0]?.mainsnak?.datavalue?.value?.id) {
                const csId = claims['P141'][0].mainsnak.datavalue.value.id;
                const csMap = { Q211005:'Least Concern', Q719675:'Near Threatened', Q278113:'Vulnerable',
                                Q11394:'Endangered', Q219127:'Critically Endangered', Q3245245:'Data Deficient' };
                result.conservation = csMap[csId] || '';
              }
            }
          }
        } catch(e) { partial = true; /* Wikidata optional */ }
        // Refused this time: keep the measures already known.
        if (partial && known) for (const k of ['wingspan', 'size', 'weight', 'conservation']) result[k] = result[k] || known[k] || '';

        if (noPhotos) {
          partial = true;
          if ((known?.photos || []).length > result.photos.length) result.photos = known.photos.map(p => ({ url: p.orig || p.url, attr: p.attr, src: p.src }));
        }

        // Deduplicate photos by URL
        const seen = new Set();
        result.photos = result.photos.filter(p => {
          const key = p.url.replace(/\/\d+px-/, '/XXpx-');
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        // Replace external URLs with local cache URLs immediately
        // Download photos in background (don't block the response)
        const photosToCache = result.photos.map((p, i) => ({ ...p, idx: i }));
        result.photos = result.photos.map((p, i) => {
          const { jpg: jpgPath, meta: metaPath } = carouselPaths(sciName, i);
          // If already cached on disk from this same source, use local URL
          try {
            if (fs.existsSync(jpgPath) && JSON.parse(fs.readFileSync(metaPath, 'utf8')).original === p.url) {
              return { url: carouselUrl(sciName, i), attr: p.attr, src: p.src, orig: p.url };
            }
          } catch {}
          // Not yet cached — use external URL now, cache in background
          return { url: p.url, attr: p.attr, src: p.src, orig: p.url };
        });
        const jsonStr = JSON.stringify(result);
        // Only cache if we got meaningful data (at least 1 photo or a summary)
        if (result.photos.length > 0 || result.summary || result.summaryFr) {
          _speciesInfoCache.set(infoCacheKey, { json: jsonStr, ts: stamp() });
          saveSpeciesInfoSoon();
        }

        // Fire-and-forget: download uncached photos in background
        Promise.all(photosToCache.map(p => cacheExternalPhoto(sciName, p.url, p.idx).catch(() => null)))
          .then(got => {
            // Update cache with local URLs once all photos are downloaded. One that
            // did not come keeps its own address: here it would show the main photo
            // under the name of another author.
            const updated = photosToCache.map((p, i) => ({
              url: got[i] || p.url,
              attr: p.attr, src: p.src, orig: p.url
            }));
            const updatedResult = JSON.parse(jsonStr);
            updatedResult.photos = updated;
            _speciesInfoCache.set(infoCacheKey, { json: JSON.stringify(updatedResult), ts: stamp() });
            saveSpeciesInfoSoon();
            // Fewer photos than before: the files nobody asks for any more go.
            if (!partial && updated.length) for (let i = updated.length; i < 10; i++) {
              const f = carouselPaths(sciName, i);
              for (const x of [f.jpg, f.meta, f.jpg.replace(/\.jpg$/, '.w160.jpg'), f.jpg.replace(/\.jpg$/, '.w320.jpg')]) fsp.unlink(x).catch(() => {});
            }
          }).catch(() => {});
        respond(jsonStr);
        } finally { _refreshing.delete(infoCacheKey); doneRefresh(); }
      } catch(e) {
        console.error('[species-info]', e.message);
        if (!res.headersSent) {
          res.writeHead(500);
          res.end(JSON.stringify({ error: 'internal_error' }));
        }
      }
    })();
    return true;
  }

  // ── Route : GET /api/species-videos?sci=Pica+pica ───────────────────────────
  // Wikimedia Commons (search + imageinfo) — cache disque metadata 30j.
  // Réponse : { videos: [{ url, posterUrl, duration, size, mime, license, author, title, pageTitle }], cached_at }
  if (req.method === 'GET' && pathname === '/api/species-videos') {
    const sciName = new URL(req.url, 'http://localhost').searchParams.get('sci');
    if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'sci param required' })); return true;
    }
    const VIDEOS_TTL = 30 * 24 * 60 * 60 * 1000;
    const vKey = photoCacheKey(sciName);
    const vCachePath = path.join(PHOTO_CACHE_DIR, `_videos_${vKey}.json`);

    (async () => {
      try {
        // Cache disque
        try {
          const raw = await fsp.readFile(vCachePath, 'utf8');
          const entry = JSON.parse(raw);
          if (entry && Date.now() - entry.ts < VIDEOS_TTL) {
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' });
            res.end(JSON.stringify({ videos: entry.videos, cached_at: entry.ts }));
            return;
          }
        } catch {}

        // Fetch Wikimedia Commons
        const sn = encodeURIComponent(sciName + ' filetype:video');
        const searchData = await fetchJson(
          `https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=${sn}&srnamespace=6&srlimit=10&format=json`
        );
        const hits = searchData?.query?.search || [];
        let videos = [];
        if (hits.length) {
          const titles = hits.map(h => h.title).join('|');
          const infoData = await fetchJson(
            `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(titles)}&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=480&format=json`
          );
          const pages = Object.values(infoData?.query?.pages || {});
          videos = pages
            .filter(p => p.imageinfo?.[0]?.mime?.startsWith('video/'))
            .map(p => {
              const ii = p.imageinfo[0];
              const ext = ii.extmetadata || {};
              const rawAuthor = ext.Artist?.value || '';
              const author = rawAuthor.replace(/<[^>]+>/g, '').trim().slice(0, 80);
              return {
                title: p.title.replace(/^File:/, ''),
                pageTitle: p.title,
                url: ii.url,
                posterUrl: ii.thumburl || null,
                size: ii.size,
                mime: ii.mime,
                duration: ii.duration || null,
                license: ext.LicenseShortName?.value || '',
                author,
              };
            });
        }

        try {
          await fsp.writeFile(vCachePath, JSON.stringify({ ts: Date.now(), videos }));
        } catch (e) { console.warn('[species-videos] cache write failed:', e.message); }

        console.log(`[species-videos] ${sciName} → ${videos.length} videos`);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' });
        res.end(JSON.stringify({ videos, cached_at: Date.now() }));
      } catch (e) {
        console.error('[species-videos]', e.message);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: e.message }));
        }
      }
    })();
    return true;
  }


  return false;
}

/** Fetch the sheet of a species without a page: done when it is there, or when it cannot be. */
function refreshInfo(db, sci, lang) {
  return new Promise(done => handle({ method: 'GET', url: `/api/species-info?fresh=1&sci=${encodeURIComponent(sci)}&lang=${lang}`, headers: {} },
    { headersSent: false, writeHead() {}, end: done }, '/api/species-info', { db }));
}
/** The sheets missing or a week old: [{ sci, lang }], in the languages already read for each species, else in `lang`. */
function infoDue(species, lang, now = Date.now()) {
  const langs = new Map();
  for (const k of _speciesInfoCache.keys()) { const [, s, l] = k.split('|'); if (!langs.has(s)) langs.set(s, new Set()); langs.get(s).add(l); }
  const own = INFO_LANGS.includes(lang) ? lang : 'en';
  return species.flatMap(sci => [...(langs.get(sci) || [own])].map(l => ({ sci, lang: l })))
    .filter(x => { const c = _speciesInfoCache.get(`v6|${x.sci}|${x.lang}`); return !c || now - c.ts >= SPECIES_INFO_TTL; });
}

module.exports = { handle, refreshInfo, infoDue, wikidataMeasure, fetchJson, speciesInfoEntries, _speciesInfoCache, photoCacheKey, PHOTO_CACHE_DIR, ensurePhotoCached, photoId, inatSize, wikiSized, photoSmallOf };
