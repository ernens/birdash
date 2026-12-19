'use strict';
/**
 * Photo routes — photo resolution/caching, species-names, species-info
 */
const path = require('path');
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

// Fetch HTTPS avec redirect (max 3 sauts) — retourne Buffer ou null
function fetchBuffer(url, hops = 3) {
  return new Promise((resolve) => {
    if (hops <= 0) return resolve(null);
    const lib = url.startsWith('https') ? https : require('http');
    lib.get(url, { headers: { 'User-Agent': 'BIRDASH/1.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchBuffer(res.headers.location, hops - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', () => resolve(null));
    }).on('error', () => resolve(null));
  });
}

// Fetch JSON depuis une URL HTTPS
function fetchJson(url, extraHeaders = {}) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https') ? https : require('http');
    const headers = { 'User-Agent': 'BIRDASH/1.0', 'Accept': 'application/json', ...extraHeaders };
    lib.get(url, { headers }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch(e) { resolve(null); } });
      res.on('error', () => resolve(null));
    }).on('error', () => resolve(null));
  });
}

// Résoudre l'URL de photo pour un nom scientifique (iNat → Wikipedia)
async function resolvePhotoUrl(sciName) {
  // 1. iNaturalist
  const tn   = encodeURIComponent(sciName);
  const data = await fetchJson(
    `https://api.inaturalist.org/v1/taxa?taxon_name=${tn}&rank=species&per_page=3`
  );
  if (data?.results) {
    const taxon = data.results.find(t => t.name.toLowerCase() === sciName.toLowerCase());
    const url   = taxon?.default_photo?.medium_url
               || taxon?.default_photo?.square_url
               || taxon?.default_photo?.url;
    if (url) return { url, src: 'iNaturalist' };
  }
  // 2. Wikipedia
  const title = sciName.replace(/ /g, '_');
  const wiki  = await fetchJson(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`
  );
  const wUrl  = wiki?.thumbnail?.source || wiki?.originalimage?.source;
  if (wUrl) return { url: wUrl, src: 'Wikipedia' };

  return null;
}

// Cache a photo from external URL to disk, returns local path or null
// Carousel photos (species page) are stored as <key>_<i>.jpg for every
// index, 0 included: index 0 no longer borrows the small main photo used
// for thumbnails, so the carousel always shows the image its credit line
// refers to. Version bump of the URL (v=2) so browsers and the service
// worker do not keep the old, low-resolution copies.
const CAROUSEL_URL_V = 2;
function carouselUrl(sciName, index) {
  return `/birds/api/photo-idx?sci=${encodeURIComponent(sciName)}&idx=${index}&v=${CAROUSEL_URL_V}`;
}
function carouselPaths(sciName, index) {
  const base = path.join(PHOTO_CACHE_DIR, `${photoCacheKey(sciName)}_${index}`);
  return { jpg: base + '.jpg', meta: base + '.json' };
}
// iNaturalist serves the same photo in square/small/medium/large/original.
// medium (500 px) looked blurry in the large carousel; large is 1024 px.
function inatLarge(url) {
  return url ? url.replace(/\/(square|small|medium)\.(jpe?g|png)/i, '/large.$2') : url;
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
  } catch(e) { console.error(`[photo-cache] Failed to cache ${sciName}#${index}:`, e.message); }
  return null;
}


// Make sure the main photo of a species is on disk, without serving it.
// Used by the background prefetch (lib/photo-prefetch.js) so a species is
// photographed right after its first detection instead of on first view.
// Same files as the /api/photo route: <key>.jpg + <key>.json, or a
// <key>.notfound marker (honoured for 7 days). Atomic write (tmp+rename)
// so a page never streams a half-written file.
const PHOTO_NEG_TTL_MS = 7 * 24 * 60 * 60 * 1000;
async function ensurePhotoCached(sciName) {
  if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) return 'invalid';
  const key = photoCacheKey(sciName);
  const jpgPath  = path.join(PHOTO_CACHE_DIR, key + '.jpg');
  const metaPath = path.join(PHOTO_CACHE_DIR, key + '.json');
  const missPath = path.join(PHOTO_CACHE_DIR, key + '.notfound');
  try { await fsp.access(jpgPath); return 'cached'; } catch {}
  try {
    const st = await fsp.stat(missPath);
    if (Date.now() - st.mtimeMs < PHOTO_NEG_TTL_MS) return 'notfound';
  } catch {}
  const resolved = await resolvePhotoUrl(sciName);
  if (!resolved) {
    await fsp.writeFile(missPath, String(Date.now())).catch(() => {});
    return 'notfound';
  }
  const buf = await fetchBuffer(resolved.url);
  if (!buf || buf.length < 512) return 'error';
  const tmp = jpgPath + '.tmp';
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, jpgPath);
  await fsp.writeFile(metaPath, JSON.stringify({ src: resolved.src, original: resolved.url }));
  fsp.unlink(missPath).catch(() => {});
  console.log(`[photo-prefetch] ${sciName} → ${resolved.src} (${buf.length} bytes)`);
  return 'fetched';
}

// ── species-info result cache — persisted to disk, survives restarts ──────
const _speciesInfoCache = new Map(); // key: "sciName|lang" → { json, ts }
const SPECIES_INFO_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days (photos rarely change)
const SPECIES_INFO_DISK = path.join(PHOTO_CACHE_DIR, '_species-info-cache.json');

// Load cache from disk at startup
try {
  const raw = fs.readFileSync(SPECIES_INFO_DISK, 'utf8');
  const entries = JSON.parse(raw);
  for (const [k, v] of entries) _speciesInfoCache.set(k, v);
  console.log(`[BIRDASH] Species-info cache loaded: ${_speciesInfoCache.size} entries`);
} catch(e) { /* no cache file yet */ }

// Persist cache to disk periodically (every 5 min)
setInterval(() => {
  try {
    const entries = [..._speciesInfoCache.entries()].filter(([, v]) => Date.now() - v.ts < SPECIES_INFO_TTL);
    fs.writeFileSync(SPECIES_INFO_DISK, JSON.stringify(entries));
  } catch(e) {}
}, 5 * 60 * 1000);

const _speciesNamesCache = {}; // lang → { sci: comName }
let _detectedSpeciesCache = null;
let _detectedSpeciesCacheTs = 0;

function handle(req, res, pathname, ctx) {
  const { requireAuth, db, taxonomyDb, JSON_CT, BIRDNET_DIR, parseBirdnetConf, readJsonFile } = ctx;

  // ── Route : GET /api/photo?sci=Pica+pica ────────────────────────────────────
  // Cache disque → iNaturalist → Wikipedia
  if (req.method === 'GET' && pathname === '/api/photo') {
    const sciName = new URL(req.url, 'http://localhost').searchParams.get('sci');

    if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) {
      res.writeHead(400); res.end('sci param required'); return true;
    }

    const key      = photoCacheKey(sciName);
    const jpgPath  = path.join(PHOTO_CACHE_DIR, key + '.jpg');
    const metaPath = path.join(PHOTO_CACHE_DIR, key + '.json');
    // Negative-cache marker. Without this, every visit to a page that
    // shows an un-photographable species re-triggered the iNaturalist +
    // Wikipedia cascade (2–5 s of HTTPS round-trips each time).
    const missPath = path.join(PHOTO_CACHE_DIR, key + '.notfound');
    const NEG_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

    // Route photo entièrement async
    (async () => {
      try {
        // ── Cas 1 : image en cache disque ────────────────────────────────
        try {
          await fsp.access(jpgPath);
          // Le fichier existe
          let meta = { src: 'cache' };
          try { meta = JSON.parse(await fsp.readFile(metaPath, 'utf8')); } catch(e) {}
          res.writeHead(200, {
            'Content-Type':  'image/jpeg',
            'Cache-Control': 'public, max-age=2592000',
            'X-Photo-Source': meta.src || 'cache',
          });
          fs.createReadStream(jpgPath).pipe(res);
          return;
        } catch(e) { /* pas en cache, on résout */ }

        // ── Cas 1b : negative cache (no photo found within last 7 days) ──
        try {
          const st = await fsp.stat(missPath);
          if (Date.now() - st.mtimeMs < NEG_TTL_MS) {
            res.writeHead(404, {
              'Cache-Control': 'public, max-age=86400',
              'X-Photo-Source': 'cache-miss',
            });
            res.end('no photo found');
            return;
          }
          // Marker is stale — fall through to re-resolve (maybe the
          // species got photographed since).
        } catch(e) { /* no marker, resolve normally */ }

        // ── Cas 2 : résoudre + télécharger + mettre en cache ─────────────
        const resolved = await resolvePhotoUrl(sciName);
        if (!resolved) {
          // Write the negative-cache marker so subsequent requests skip
          // the cascade. fire-and-forget; failure isn't worth crashing the
          // request over.
          fsp.writeFile(missPath, String(Date.now())).catch(() => {});
          res.writeHead(404, {
            'Cache-Control': 'public, max-age=86400',
            'X-Photo-Source': 'cache-miss-new',
          });
          res.end('no photo found');
          return;
        }

        const imgBuf = await fetchBuffer(resolved.url);
        if (!imgBuf || imgBuf.length < 512) {
          res.writeHead(502); res.end('image fetch failed'); return true;
        }

        // Sauvegarder sur disque (async)
        await fsp.writeFile(jpgPath, imgBuf);
        await fsp.writeFile(metaPath, JSON.stringify({ src: resolved.src, original: resolved.url }));
        // Clear any stale negative-cache marker now that we have a photo.
        fsp.unlink(missPath).catch(() => {});
        console.log(`[photo-cache] ${sciName} → ${resolved.src} (${imgBuf.length} bytes)`);

        res.writeHead(200, {
          'Content-Type':   'image/jpeg',
          'Content-Length': imgBuf.length,
          'Cache-Control':  'public, max-age=2592000',
          'X-Photo-Source': resolved.src,
        });
        res.end(imgBuf);
      } catch(e) {
        console.error('[photo]', e.message);
        if (!res.headersSent) { res.writeHead(500); res.end(); }
      }
    })();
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
        res.writeHead(200, {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=2592000',
        });
        fs.createReadStream(jpgPath).pipe(res);
      } catch {
        const fallback = path.join(PHOTO_CACHE_DIR, `${key}.jpg`);
        try {
          await fsp.access(fallback);
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=2592000' });
          fs.createReadStream(fallback).pipe(res);
        } catch {
          res.writeHead(404); res.end('photo not found');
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
        console.log(`[photo-cache] Deleted: ${sciName} (${deleted ? 'found' : 'not cached'})`);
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
              https.get(url, { headers: { 'User-Agent': 'birdash' } }, r => {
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
        res.end(JSON.stringify(_speciesNamesCache[lang]));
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
    let infoLang = spParams.get('lang') || 'fr';
    if (!/^[a-z]{2}$/.test(infoLang)) infoLang = 'en'; // SSRF guard
    if (!sciName || !/^[a-zA-Z ]+$/.test(sciName)) {
      res.writeHead(400); res.end(JSON.stringify({ error: 'sci param required' })); return true;
    }

    (async () => {
      try {
        // Check cache first — use sciName only (photos/taxonomy are lang-independent)
        // v2: carousel photos moved to large size + own file for index 0
        const infoCacheKey = `v2|${sciName}|${infoLang}`;
        const infoCached = _speciesInfoCache.get(infoCacheKey);
        if (infoCached && (Date.now() - infoCached.ts) < SPECIES_INFO_TTL) {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' });
          res.end(infoCached.json);
          return;
        }
        // Also check other lang variant — reuse photos/taxonomy, just fetch missing summary
        const altLang = infoLang === 'en' ? 'fr' : 'en';
        const altCached = _speciesInfoCache.get(`${sciName}|${altLang}`);

        const result = { photos: [], summary: '', summaryFr: '', habitat: '', range: '', conservation: '', family: '', order: '', wingspan: '', size: '', diet: '' };
        const tn = encodeURIComponent(sciName);
        const wikiTitle = sciName.replace(/ /g, '_');

        // If we have a cached result for another lang, reuse photos/taxonomy
        if (altCached) {
          try {
            const alt = JSON.parse(altCached.json);
            result.photos = alt.photos;
            result.conservation = alt.conservation;
            result.family = alt.family;
            result.order = alt.order;
            result.wingspan = alt.wingspan;
            result.size = alt.size;
            result.diet = alt.diet;
            result.summary = alt.summary;
            result.summaryFr = alt.summaryFr;
            // Just fetch the missing localized Wikipedia summary
            if (infoLang !== 'en' && !result.summaryFr) {
              const wl = await fetchJson(`https://${infoLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`);
              if (wl?.extract) result.summaryFr = wl.extract;
            } else if (infoLang === 'en' && !result.summary) {
              const we = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`);
              if (we?.extract) result.summary = we.extract;
            }
            const jsonStr = JSON.stringify(result);
            _speciesInfoCache.set(infoCacheKey, { json: jsonStr, ts: Date.now() });
            res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' });
            res.end(jsonStr);
            return;
          } catch(e) { /* fallthrough to full fetch */ }
        }

        // ── Fetch from external APIs (sequential, reliable) ──────────────
        // 1. iNaturalist — taxon info + observation photos
        const inatData = await fetchJson(
          `https://api.inaturalist.org/v1/taxa?q=${tn}&rank=species&per_page=5`
        );
        const taxon = inatData?.results?.find(t => t.name.toLowerCase() === sciName.toLowerCase());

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

          const obsData = await fetchJson(
            `https://api.inaturalist.org/v1/observations?taxon_id=${taxon.id}&quality_grade=research&photos=true&per_page=10&order=desc&order_by=votes`
          );
          if (obsData?.results) {
            for (const obs of obsData.results) {
              if (result.photos.length >= 10) break;
              for (const p of (obs.photos || [])) {
                if (result.photos.length >= 10) break;
                const url = inatLarge(p.url);
                if (url && !result.photos.some(x => x.url === url)) {
                  result.photos.push({ url, attr: p.attribution || '', src: 'iNaturalist' });
                }
              }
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
          if (wiki.originalimage?.source && result.photos.length < 10) {
            result.photos.push({ url: wiki.originalimage.source, attr: 'Wikipedia', src: 'Wikipedia' });
          }
        }

        // 3. Localized Wikipedia
        if (infoLang !== 'en') {
          const wikiLocal = await fetchJson(
            `https://${infoLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(wikiTitle)}`
          );
          if (wikiLocal?.extract) result.summaryFr = wikiLocal.extract;
        }

        // 4. Wikidata for structured data
        try {
          const wdSearch = await fetchJson(
            `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${tn}&language=en&format=json&limit=1`
          );
          const wdId = wdSearch?.search?.[0]?.id;
          if (wdId) {
            const wdEntity = await fetchJson(
              `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${wdId}&props=claims&format=json`
            );
            const claims = wdEntity?.entities?.[wdId]?.claims;
            if (claims) {
              const getAmount = (prop) => {
                const c = claims[prop]?.[0]?.mainsnak?.datavalue?.value;
                return c?.amount ? parseFloat(c.amount) : null;
              };
              const ws = getAmount('P2050');
              if (ws) result.wingspan = ws > 10 ? `${Math.round(ws)} cm` : `${Math.round(ws*100)} cm`;
              const sz = getAmount('P2048');
              if (sz) result.size = sz > 10 ? `${Math.round(sz)} cm` : `${Math.round(sz*100)} cm`;
              if (!result.conservation && claims['P141']?.[0]?.mainsnak?.datavalue?.value?.id) {
                const csId = claims['P141'][0].mainsnak.datavalue.value.id;
                const csMap = { Q211005:'Least Concern', Q719675:'Near Threatened', Q278113:'Vulnerable',
                                Q11394:'Endangered', Q219127:'Critically Endangered', Q3245245:'Data Deficient' };
                result.conservation = csMap[csId] || '';
              }
            }
          }
        } catch(e) { /* Wikidata optional */ }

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
              return { url: carouselUrl(sciName, i), attr: p.attr, src: p.src };
            }
          } catch {}
          // Not yet cached — use external URL now, cache in background
          return { url: p.url, attr: p.attr, src: p.src };
        });
        const jsonStr = JSON.stringify(result);
        // Only cache if we got meaningful data (at least 1 photo or a summary)
        if (result.photos.length > 0 || result.summary || result.summaryFr) {
          _speciesInfoCache.set(infoCacheKey, { json: jsonStr, ts: Date.now() });
        }

        // Fire-and-forget: download uncached photos in background
        Promise.all(photosToCache.map(p => cacheExternalPhoto(sciName, p.url, p.idx).catch(() => null)))
          .then(() => {
            // Update cache with local URLs once all photos are downloaded
            const updated = photosToCache.map((p, i) => ({
              url: carouselUrl(sciName, i),
              attr: p.attr, src: p.src
            }));
            const updatedResult = JSON.parse(jsonStr);
            updatedResult.photos = updated;
            _speciesInfoCache.set(infoCacheKey, { json: JSON.stringify(updatedResult), ts: Date.now() });
          }).catch(() => {});
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=86400',
        });
        res.end(jsonStr);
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

module.exports = { handle, photoCacheKey, PHOTO_CACHE_DIR, ensurePhotoCached };
