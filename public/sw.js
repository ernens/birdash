/**
 * BIRDASH — Service Worker
 * Cache les assets statiques (JS, CSS, SVG, polices) pour un chargement instantané.
 * Stratégie : network-first pour les assets locaux et les pages, cache-first
 * pour les CDN versionnés et les photos, network-only pour l'API live.
 *
 * Rien de vide n'est jamais mis en cache : voir isUsable() plus bas.
 */

const CACHE_NAME = 'birdash-v290';

// Assets statiques à pré-cacher à l'installation
const PRECACHE = [
  'css/bird-styles.css',
  'css/bird-pages.css',
  'js/bird-config.js',
  'js/bird-icons.js',
  'js/bird-shared.js',
  'js/bird-queries.js',
  'js/bird-vue-core.js',
  'js/bird-setup-wizard.js',
  'img/robin-logo.svg',
  'img/favicon.svg',
  'i18n/fr.json',
  'i18n/en.json',
  'i18n/de.json',
  'i18n/nl.json',
];

// Patterns d'assets à cacher au vol (cache-first)
const CACHEABLE_ASSET = /\.(css|js|svg|woff2?|ttf|eot)(\?|$)/;

// Patterns CDN à cacher (longue durée)
const CACHEABLE_CDN = /^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com)\//;

// Installation : pré-cache des assets locaux
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // Pas d'addAll : il accepte les corps vides et annule tout le pré-cache
      // dès qu'un seul asset échoue. On valide chaque réponse, et un asset
      // manquant n'empêche plus l'installation.
      .then(async cache => {
        await Promise.all(PRECACHE.map(async path => {
          try {
            const response = await fetch(path, { cache: 'reload' });
            if (await isUsable(response)) await cache.put(path, response);
          } catch (e) { /* asset ignoré, il sera repris au premier fetch */ }
        }));
      })
      .then(() => self.skipWaiting())
  );
});

// Activation : nettoyer les anciens caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Fetch : stratégie selon le type de requête
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Ignorer les requêtes non-GET
  if (event.request.method !== 'GET') return;

  // Photos d'oiseaux : stale-while-revalidate. The cached copy shows at
  // once; in the background the browser asks the server "changed?" (ETag,
  // usually a 304), so a photo chosen or upgraded on the station reaches
  // every page on the next load instead of after 30 days.
  // Exact paths only: /api/photo-meta and /api/photo-pref are not images.
  // Doit passer AVANT le early-return /birds/api/.
  if (url.pathname === '/birds/api/photo' || url.pathname === '/birds/api/photo-idx') {
    event.respondWith(staleWhileRevalidate(event.request));
    return;
  }

  // Species-info: Wikipedia summary + photo list. Cached server-side for
  // 7 days; effectively static within a session. SWR returns the cached
  // copy instantly and refreshes the cache in the background — so a
  // species page revisit feels like opening from local disk while still
  // picking up any upstream change on the next visit.
  if (url.pathname.startsWith('/birds/api/species-info')) {
    event.respondWith(staleWhileRevalidate(event.request));
    return;
  }

  // Past-date queries that the engine never rewrites: timeline events,
  // calendar month aggregates. The url has a `date=YYYY-MM-DD` (or
  // `from=…&to=…`) param. If the latest date in the URL is strictly
  // before today, the data is immutable for the client — SWR makes
  // prev/next navigation feel local while still revalidating in the
  // background. Today's date keeps the network-only behaviour.
  if (url.pathname.startsWith('/birds/api/timeline') ||
      url.pathname.startsWith('/birds/api/calendar/month')) {
    const today = new Date().toISOString().slice(0, 10);
    const params = url.searchParams;
    const latest = params.get('to') || params.get('date') || '';
    if (latest && latest < today) {
      event.respondWith(staleWhileRevalidate(event.request));
      return;
    }
  }

  // API : network-only (données live)
  if (url.pathname.startsWith('/birds/api/')) return;

  // CDN : cache-first (libs versionnées, immuables)
  if (CACHEABLE_CDN.test(event.request.url)) {
    event.respondWith(cacheFirst(event.request));
    return;
  }

  // Assets locaux (JS, CSS, SVG) : network-first (toujours à jour, cache fallback)
  if (CACHEABLE_ASSET.test(url.pathname) && url.origin === self.location.origin) {
    event.respondWith(networkFirst(event.request));
    return;
  }

  // Partials HTML (settings/*.html chargés via fetch()) : network-first.
  // Sans ça, le navigateur sert un cache HTTP stale après une mise à jour.
  if (url.pathname.endsWith('.html') && url.origin === self.location.origin) {
    event.respondWith(networkFirst(event.request));
    return;
  }

  // Pages HTML : network-first (toujours fraîches)
  if (event.request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(networkFirst(event.request));
    return;
  }
});

// ── Stratégies de cache ────────────────────────────────────────────────────

// Un HTTP 200 au corps vide est `ok`. Le mettre en cache transforme une
// réponse tronquée passagère — un premier contact qui échoue à moitié — en
// repli hors-ligne permanent. Un bird-config.js vide servi de cette façon
// laisse BIRD_CONFIG indéfini, Vue ne monte pas, et la page affiche ses
// moustaches {{ }} brutes. On refuse donc de cacher un corps vide.
async function isUsable(response) {
  if (!response || !response.ok) return false;
  const len = response.headers.get('content-length');
  if (len !== null) return Number(len) > 0;
  // Pas de Content-Length (réponse chunked) : mesurer le corps réel.
  try {
    return (await response.clone().arrayBuffer()).byteLength > 0;
  } catch (e) {
    return false;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (await isUsable(response)) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch (e) {
    return new Response('Offline', { status: 503 });
  }
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (await isUsable(response)) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
      return response;
    }
    // Réponse vide ou en erreur : préférer une copie saine déjà en cache
    // plutôt que de livrer un asset tronqué qui cassera le montage de Vue.
    const cached = await caches.match(request);
    return cached || response;
  } catch (e) {
    const cached = await caches.match(request);
    return cached || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

// Stale-while-revalidate: serve from cache instantly (if present) and
// kick off a background fetch that refreshes the cache for next time.
// First visit still pays the network cost; every subsequent visit is
// near-instant. Only safe for endpoints whose past values are
// effectively immutable.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request).then(async response => {
    if (await isUsable(response)) cache.put(request, response.clone());
    return response;
  }).catch(() => null);
  return cached || network || new Response('Offline', { status: 503 });
}

