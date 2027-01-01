/**
 * bird-vue-core.js — Vue 3 composables & components for BIRDASH
 *
 * Depends on: Vue 3 (CDN global), bird-config.js, bird-shared.js (BIRDASH_UTILS)
 *
 * Pure utility functions have been extracted to bird-shared.js.
 * This file contains only Vue-specific code: composables, components,
 * inline translations, and Service Worker registration.
 *
 * Expose via window.BIRDASH :
 *   useI18n(), useTheme(), useNav(), useChart(), useClip(), useSpeciesNames()
 *   PibirdShell, BirdImg, registerComponents()
 *   + re-exports of BIRDASH_UTILS for backward compatibility
 */

;(function (Vue, BIRD_CONFIG, U) {
  'use strict';

  // ── Service Worker ────────────────────────────────────────────────────────
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('[SW] registration failed:', e.message));
  }

  let _lookAtTasks = () => {};   // set by useTasks
  const TASK_STARTS = /\/(backup-run|apply-update|rollback-update|purge\/(trash|restore|delete)|database\/check|storage\/(clean|images)|download-birdnet|tft-display\/install)$/;

  // ── Global fetch interceptor: 401 → redirect to login ───────────────────
  // When AUTH_MODE is on, any API endpoint that requires auth answers 401.
  // Wrap fetch so the user lands on the login page instead of seeing an
  // empty card with a console error. Skip auth endpoints themselves
  // (status/login/logout) so the login form doesn't loop on itself.
  (function installAuthInterceptor() {
    if (window._birdashFetchWrapped) return;
    window._birdashFetchWrapped = true;
    const _origFetch = window.fetch.bind(window);
    const onLogin = /\/login\.html(\?|$)/.test(location.pathname);
    const onRescue = /\/rescue\.html$/.test(location.pathname);
    window.fetch = async function(input, init) {
      const asked = _origFetch(input, init);
      // A long task starts: its icon shows up without waiting for the next look.
      if (init && init.method === 'POST' && TASK_STARTS.test(String(input))) setTimeout(() => _lookAtTasks(), 700);
      const res = await asked;
      // The database does not open: one page says so and helps (server/lib/rescue.js).
      if (res.status === 503 && !onRescue && !onLogin && res.headers.get('X-Birdash-Rescue')) location.replace('rescue.html');
      // Open without a sign-in, it does not answer to just any name (server/lib/station-names.js).
      if (res.status === 403 && !onRescue && res.headers.get('X-Birdash-Unknown-Name')) location.replace('rescue.html');
      if (res.status === 401 && !onLogin) {
        const url = (typeof input === 'string') ? input : (input && input.url) || '';
        // Don't redirect on auth probe endpoints — they're allowed to return
        // 401 informationally without triggering navigation.
        if (!/\/api\/auth\/(login|logout|status)\b/.test(url)) {
          const here = location.pathname + location.search + location.hash;
          location.href = `login.html?redirect=${encodeURIComponent(here)}`;
        }
      }
      return res;
    };
  })();

  const { ref, computed, watch, onUnmounted, onMounted, nextTick, reactive } = Vue;

  // ── Spectrogram Modal — global reactive state ───────────────────────────
  const _spectroModal = Vue.reactive({
    open: false,
    fileName: '',
    speciesName: '',
    sciName: '',
    confidence: 0,
    date: '',
    time: '',
    initial: null,   // listening settings handed over by the page (filters, cleaning)
    audioUrl: '',    // a clip that is not at its usual address (the trash)
    marks: false,    // the answer will say that a reference was heard
  });
  /** Clips compared with a reference (bird-reference.js): File_Name. */
  const referenceHeard = new Set();
  /** Clips played since the page was opened: File_Name. Said with each answer (judge). */
  const clipsPlayed = new Set();
  const clipPlayed = file => { if (file) clipsPlayed.add(file); };

  let _spectroFocusTrap = null;
  // Every field is reset first, so nothing from the previous clip (a date,
  // the settings handed over) leaks into the next one.
  function openSpectroModal(opts) {
    Object.assign(_spectroModal, {
      fileName: '', speciesName: '', sciName: '', confidence: 0, date: '', time: '', initial: null, audioUrl: '', marks: false,
    }, opts || {}, { open: true });
  }
  function closeSpectroModal() {
    _spectroModal.open = false;
  }

  // ── Languages of the interface: one file each, public/i18n/<code>.json ──
  // A page loads its language and English, which stands in for a missing text;
  // the others when they are chosen. Pages wait for BIRDASH.ready before
  // mounting, so that no raw key is ever shown.
  const LANGS = { fr: 'Français', en: 'English', de: 'Deutsch', nl: 'Nederlands', es: 'Español', it: 'Italiano' };
  // Not read yet by somebody who speaks it: said in the menu.
  const LANGS_DRAFT = ['es', 'it'];
  const FALLBACK_LANG = 'en';
  const _TRANSLATIONS = { [FALLBACK_LANG]: {} };
  const _langAsked = {};
  function _loadLang(code) {
    const base = (window.BIRD_CONFIG && window.BIRD_CONFIG.baseUrl) || '/birds';
    // cache: 'no-cache' = always ask the server whether the file changed
    // (a cheap 304 when it did not). Without it the browser kept the
    // translations up to an hour after an update, while the new pages
    // already used new keys: the menu showed raw keys like "nav_trends".
    return _langAsked[code] || (_langAsked[code] = fetch(`${base}/i18n/${code}.json`, { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(d => { _TRANSLATIONS[code] = d; return true; })
      .catch(e => { console.warn(`[i18n] Failed to load ${code}:`, e.message); delete _langAsked[code]; return false; }));
  }
  const _i18nLoaded = Promise.all([...new Set([_detectInitialLang(), FALLBACK_LANG])].map(_loadLang));

  // ── Display threshold (Settings → Detection, DISPLAY_CONFIDENCE) ─────────
  // One value for every page, set once in the settings. Loaded before the
  // pages mount (part of BIRDASH.ready). Cached a minute in sessionStorage
  // so navigating does not wait for it; the settings page clears the cache
  // on save. Falls back to birdash-local.js (former per-station file).
  // One request per API answer for the pieces of a page that load together
  // (display threshold, station name, model badge, bell, review badge): the
  // same answer is shared while in flight and for 5 s after. `fresh` asks
  // again, after a change.
  const _shared = new Map();
  function sharedJson(path, { fresh = false } = {}) {
    const url = BIRD_CONFIG.apiUrl + path;
    const hit = _shared.get(url);
    if (hit && !fresh) return hit;
    const p = fetch(url, { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).catch(() => null);
    _shared.set(url, p);
    p.then(() => setTimeout(() => { if (_shared.get(url) === p) _shared.delete(url); }, 5000));
    return p;
  }

  const DISPLAY_CONF_KEY = 'shell:displayConf';
  function _applyDisplayConf(v) {
    const n = parseFloat(v);
    if (Number.isFinite(n) && n >= 0.05 && n <= 0.99) BIRD_CONFIG.defaultConfidence = n;
  }
  const _displayConfLoaded = (async () => {
    try {
      const o = JSON.parse(sessionStorage.getItem(DISPLAY_CONF_KEY) || 'null');
      if (o && Date.now() - o.ts < 60000) { _applyDisplayConf(o.v); return; }
    } catch {}
    try {
      const c = await sharedJson('/settings');
      if (!c) return;
      _applyDisplayConf(c.DISPLAY_CONFIDENCE);
      try { sessionStorage.setItem(DISPLAY_CONF_KEY, JSON.stringify({ v: c.DISPLAY_CONFIDENCE ?? '', ts: Date.now() })); } catch {}
    } catch {}
  })();
  // ── Detectors of the station ────────────────────────────────────────────
  // { birdnet, birdnet3, perch, both }: which it has, and whether it has more
  // than one. With one, t('key') gives 'key_one_model' when it exists (a text that does not speak
  // of the other), and the pages leave out what compares them. Loaded before
  // the pages mount; kept for the session, and asked again in the background.
  const detectors = Vue.reactive({ birdnet: true, birdnet3: false, perch: true, both: true });
  const DETECTORS = ['birdnet', 'birdnet3', 'perch'];
  const DETECTORS_KEY = 'shell:detectors';
  const _setDetectors = d => {
    const mine = DETECTORS.filter(k => d && d[k]);
    if (mine.length) Object.assign(detectors, Object.fromEntries(DETECTORS.map(k => [k, mine.includes(k)])), { both: mine.length > 1 });
  };
  /** Its name; « V2.4 » only where V3 is there too. */
  const detectorName = d => (d === 'perch' ? 'Perch' : d === 'birdnet3' ? 'BirdNET V3' : detectors.birdnet3 ? 'BirdNET V2.4' : 'BirdNET');
  /** 'birdnet+perch' → « BirdNET + Perch ». */
  const detectorsText = k => String(k).split('+').map(detectorName).join(' + ');
  /** What days recorded with other detectors look like in a chart: by what
   *  they had beside BirdNET V2.4 ('' = nothing). Colour (opacity), line dash. */
  const DETECTOR_MARKS = {
    '': { color: a => U.tone(1, '#5a9e3a', a), dash: undefined }, perch: { color: a => U.tone(4, '#4a7eb5', a), dash: [5, 4] },
    birdnet3: { color: a => U.tone(3, '#b0609a', a), dash: [2, 3] }, 'birdnet3+perch': { color: a => U.tone(7, '#7a58be', a), dash: [8, 3, 2, 3] },
  };
  /** The names a page needs, in its language: « Perch seul », « avec Perch »,
   *  and how the lines of a chart are drawn. */
  function detectorTexts(t) {
    const kindName = k => (String(k).includes('+') ? detectorsText(k) : t('st_only', { m: detectorName(k) }));
    const withName = sig => (sig ? t('st_with', { m: detectorsText(sig) }) : t('st_only', { m: detectorName('birdnet') }));
    /** sigs: those present in the chart. '' when every line is plain. */
    const dashText = sigs => {
      const l = Object.keys(DETECTOR_MARKS).filter(s => s && sigs.includes(s)).map(s => t('st_dash_' + s.replace('+', '_'), { m: detectorsText(s) })).join(t('st_dash_sep'));
      return l && l.charAt(0).toUpperCase() + l.slice(1) + '. ' + t('st_dash_why');
    };
    return { kindName, withName, dashText };
  }
  const _detectorsLoaded = (() => {
    let cached = null;
    try { cached = JSON.parse(sessionStorage.getItem(DETECTORS_KEY) || 'null'); } catch {}
    _setDetectors(cached);
    const fresh = sharedJson('/detectors').then(d => { _setDetectors(d); try { if (d) sessionStorage.setItem(DETECTORS_KEY, JSON.stringify(d)); } catch {} });
    return cached ? null : fresh;
  })();

  function forgetDisplayConf() { try { sessionStorage.removeItem(DISPLAY_CONF_KEY); } catch {} }

  // ── Singletons réactifs (partagés dans toute l'app) ───────────────────────
  // Un seul ref par page — Vue garantit que tous les composables qui y accèdent
  // voient le même changement et réagissent de façon coordonnée.
  // Migrate old keys (birdash-theme → birdash_theme)
  if (localStorage.getItem('birdash-theme') && !localStorage.getItem('birdash_theme')) {
    localStorage.setItem('birdash_theme', localStorage.getItem('birdash-theme'));
    localStorage.removeItem('birdash-theme');
  }

  // First visit: the first language of the browser that the site speaks, else
  // English. A choice made in the menu always wins.
  function _detectInitialLang() {
    const stored = localStorage.getItem('birdash_lang');
    if (stored && Object.hasOwn(LANGS, stored)) return stored;
    const langs = (navigator.languages && navigator.languages.length)
      ? navigator.languages : [navigator.language || ''];
    for (const l of langs) {
      const code = (l || '').toLowerCase().split('-')[0];
      if (Object.hasOwn(LANGS, code)) return code;
    }
    return FALLBACK_LANG;
  }
  const _lang  = ref(_detectInitialLang());
  const _theme = ref(localStorage.getItem('birdash_theme') || 'forest');

  // Appliquer le thème et la langue immédiatement au chargement
  document.documentElement.setAttribute('data-theme', _theme.value);
  document.documentElement.lang = _lang.value;

  /** Italian: « dal 8 marzo » is « dall'8 marzo », « il 80% » is « l'80% » (otto…, undici). */
  const ELISION = { il: "l'", dal: "dall'", al: "all'", del: "dell'", nel: "nell'", sul: "sull'" };
  const elideIt = s => s.replace(/(^|[^\p{L}])(il|dal|al|del|nel|sul) (?=8|11(?!\d))/giu, (m, before, w) => { const e = ELISION[w.toLowerCase()]; return before + (w[0] === w[0].toUpperCase() ? e[0].toUpperCase() + e.slice(1) : e); });

  // ── Figures and links, written one way on every page ──────────────────────
  // They follow the language by themselves: _lang is read at each call.
  const fmtN = n => Number(n || 0).toLocaleString(_lang.value);
  /** 0.713 → « 71 % ». No decimal in a list, one (d = 1) where the figure is the subject. */
  const fmtPct = (v, d = 0) => (v == null || v === '' || isNaN(v) ? '—'
    : (Number(v) * 100).toLocaleString(_lang.value, { maximumFractionDigits: d }) + U.percentSign(_lang.value));
  /** The colour of a confidence follows the figure shown: green from 80 %, amber from 60 %. */
  const confClass = v => { const p = Math.round(v * 100); return p >= 80 ? 'conf-high' : p >= 60 ? 'conf-mid' : 'conf-low'; };
  /** A page about one species. The scientific name decides; the other one is for older links. */
  const speciesLink = (page, com, sci) => `${page}?species=${encodeURIComponent(com || sci || '')}${sci ? '&sci=' + encodeURIComponent(sci) : ''}`;
  const speciesHref = (com, sci) => speciesLink('species.html', com, sci);

  // ── useI18n ───────────────────────────────────────────────────────────────
  function useI18n() {
    /**
     * t(key, vars) — traduit une clé.
     * C'est une fonction régulière qui lit `_lang.value` — Vue détecte cette
     * dépendance dans tout `computed()` ou expression de template qui l'appelle.
     * Aucun addEventListener('langchange') nécessaire.
     */
    function t(key, vars = {}) {
      const fb   = _TRANSLATIONS[FALLBACK_LANG];
      const dict = _TRANSLATIONS[_lang.value] || fb;
      if (!detectors.both && (dict[key + '_one_model'] || fb[key + '_one_model']) !== undefined) key += '_one_model';
      let val = dict[key] !== undefined ? dict[key]
              : fb[key]   !== undefined ? fb[key]
              : key;
      if (Array.isArray(val)) return val;
      if (typeof val === 'string' && Object.keys(vars).length) {
        Object.entries(vars).forEach(([k, v]) => {
          val = val.replace(new RegExp('\\{' + k + '\\}', 'g'), v);
        });
        if (_lang.value === 'it') val = elideIt(val);
      }
      return val;
    }

    async function setLang(code) {
      if (!Object.hasOwn(LANGS, code) || !(await _loadLang(code))) return;
      _lang.value = code;
      localStorage.setItem('birdash_lang', code);
      document.documentElement.lang = code;
      _applyPageTitle();
    }

    const langs = Object.entries(LANGS).map(([code, label]) => ({ code, label }));

    return { lang: _lang, t, setLang, langs };
  }

  // ── useTheme ──────────────────────────────────────────────────────────────
  const THEMES = [
    { id:'auto',        label:'Auto' },
    { id:'forest',      label:'Forest', dark:true },
    { id:'night',       label:'Night', dark:true },
    { id:'paper',       label:'Paper' },
    { id:'ocean',       label:'Ocean', dark:true },
    { id:'dusk',        label:'Dusk', dark:true },
    { id:'sepia',       label:'Sepia' },
    { id:'waddenzee',   label:'Waddenzee' },
    { id:'noordzee',    label:'Noordzee' },
    { id:'colonial',    label:'Colonial' },
    { id:'jungle',      label:'Jungle', dark:true },
    { id:'lab',         label:'Lab' },
    { id:'solar-light', label:'Solar Light' },
    { id:'solar-dark',  label:'Solar Dark', dark:true },
    { id:'nord',        label:'Nord', dark:true },
    { id:'midnight-galaxy',   label:'Midnight Galaxy', dark:true },
    { id:'golden-hour',       label:'Golden Hour', dark:true },
    { id:'modern-minimalist', label:'Modern Minimalist', dark:true },
    { id:'arctic-frost',      label:'Arctic Frost' },
    { id:'desert-rose',       label:'Desert Rose' },
    { id:'botanical-garden',  label:'Royal Glasshouse' },
    { id:'hicontrast',  label:'High Contrast', dark:true },
  ];

  function useTheme() {
    function setTheme(id) {
      _theme.value = id;
      localStorage.setItem('birdash_theme', id);
      document.documentElement.setAttribute('data-theme', id);
    }
    return { theme: _theme, themes: THEMES, setTheme };
  }

  // ── Format / locale / units preferences ───────────────────────────────────
  // Reactive prefs — changes flow through templates via Vue's Proxy tracking.
  // "auto" = derive from navigator.language.
  const _units      = ref(localStorage.getItem('birdash_units')       || 'auto'); // auto|metric|imperial
  const _timeFormat = ref(localStorage.getItem('birdash_time_format') || 'auto'); // auto|24h|12h
  const _dateFormat = ref(localStorage.getItem('birdash_date_format') || 'auto'); // auto|dmy|mdy|iso
  const _weekStart  = ref(localStorage.getItem('birdash_week_start')  || 'auto'); // auto|monday|sunday

  // Countries that still use US customary units day-to-day.
  const _IMPERIAL_REGIONS = new Set(['US', 'LR', 'MM']);

  function _region() {
    try { return new Intl.Locale(navigator.language || 'en-US').region || ''; } catch { return ''; }
  }
  function autoUnits()      { return _IMPERIAL_REGIONS.has(_region()) ? 'imperial' : 'metric'; }
  function autoTimeFormat() {
    try {
      const cycles = new Intl.Locale(navigator.language || 'en-US').hourCycles || [];
      if (cycles[0]) return cycles[0].startsWith('h1') && cycles[0] !== 'h23' ? '12h' : '24h';
    } catch {}
    return autoUnits() === 'imperial' ? '12h' : '24h';
  }
  function autoDateFormat() {
    const r = _region();
    if (r === 'US') return 'mdy';
    if (['CA','CN','JP','KR','TW','HK','SE'].includes(r)) return 'iso';
    return 'dmy';
  }
  function autoWeekStart() {
    const r = _region();
    return (r === 'US' || r === 'CA' || r === 'JP' || r === 'IL') ? 'sunday' : 'monday';
  }

  const effUnits      = computed(() => _units.value      === 'auto' ? autoUnits()      : _units.value);
  const effTimeFormat = computed(() => _timeFormat.value === 'auto' ? autoTimeFormat() : _timeFormat.value);
  const effDateFormat = computed(() => _dateFormat.value === 'auto' ? autoDateFormat() : _dateFormat.value);
  const effWeekStart  = computed(() => _weekStart.value  === 'auto' ? autoWeekStart()  : _weekStart.value);

  function _activeLang() {
    return localStorage.getItem('birdash_lang') || (navigator.language || 'en').slice(0, 2);
  }

  // Formatters — tolerant to null / NaN / strings-that-parse.
  function fmtTemp(celsius) {
    const c = Number(celsius);
    if (!Number.isFinite(c)) return '—';
    return effUnits.value === 'imperial'
      ? Math.round(c * 9 / 5 + 32) + '°F'
      : Math.round(c) + '°C';
  }
  function fmtWind(kmh) {
    const v = Number(kmh);
    if (!Number.isFinite(v)) return '—';
    return effUnits.value === 'imperial'
      ? Math.round(v / 1.60934) + ' mph'
      : Math.round(v) + ' km/h';
  }
  function fmtPressure(hpa) {
    const v = Number(hpa);
    if (!Number.isFinite(v)) return '—';
    return effUnits.value === 'imperial'
      ? (v * 0.02953).toFixed(2) + ' inHg'
      : Math.round(v) + ' hPa';
  }
  function fmtSize(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '—';
    const lang = _activeLang();
    const units = (lang === 'fr')
      ? ['o', 'Ko', 'Mo', 'Go', 'To']
      : ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0, val = n;
    while (val >= 1024 && i < units.length - 1) { val /= 1024; i++; }
    const digits = i === 0 ? 0 : (val < 10 ? 1 : 0);
    return new Intl.NumberFormat(lang, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(val) + ' ' + units[i];
  }
  // Backward-compatible: accepts Date, ISO "YYYY-MM-DD...", or "HH:MM[:SS]" string.
  function fmtTime(val) {
    if (val == null || val === '') return '\u2014';
    let h, m;
    if (val instanceof Date) {
      h = val.getHours(); m = val.getMinutes();
    } else if (typeof val === 'string' && /^\d{1,2}:\d{2}/.test(val)) {
      [h, m] = val.split(':').map(Number);
    } else {
      const d = new Date(val);
      if (isNaN(d)) return '\u2014';
      h = d.getHours(); m = d.getMinutes();
    }
    if (!Number.isFinite(h) || !Number.isFinite(m)) return '\u2014';
    if (effTimeFormat.value === '12h') {
      const ampm = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 || 12;
      return `${h12}:${String(m).padStart(2,'0')} ${ampm}`;
    }
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}`;
  }

  // Backward-compatible: accepts Date, plain "YYYY-MM-DD" string, or timestamp.
  // Default short form honours the user's date-format preference (dmy/mdy/iso).
  // Pass { style:'long' } or { style:'medium' } for the localised word form.
  function fmtDate(val, opts) {
    opts = opts || {};
    if (val == null || val === '') return '\u2014';
    let d;
    if (val instanceof Date) {
      d = val;
    } else if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
      const [y, m, day] = val.slice(0, 10).split('-').map(Number);
      d = new Date(y, m - 1, day);
    } else {
      d = new Date(val);
    }
    if (isNaN(d)) return '\u2014';
    const lang = _activeLang();
    if (opts.style === 'long') {
      return U.dateWords(d, lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    }
    if (opts.style === 'medium') {
      return U.dateWords(d, lang, { day: 'numeric', month: 'long', year: 'numeric' });
    }
    const y   = d.getFullYear();
    const mm  = String(d.getMonth() + 1).padStart(2, '0');
    const dd  = String(d.getDate()).padStart(2, '0');
    const f   = effDateFormat.value;
    if (f === 'iso') return `${y}-${mm}-${dd}`;
    if (f === 'mdy') return `${mm}/${dd}/${y}`;
    return `${dd}/${mm}/${y}`; // dmy (default)
  }
  function fmtDateTime(date) {
    return fmtDate(date) + ' ' + fmtTime(date);
  }
  function fmtNumber(n, digits) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '—';
    const d = digits == null ? 0 : digits;
    return new Intl.NumberFormat(_activeLang(), {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    }).format(v);
  }
  function fmtPercent(n, digits) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '—';
    return fmtNumber(v, digits == null ? 0 : digits) + '%';
  }
  function firstDayOfWeek() {
    return effWeekStart.value === 'sunday' ? 0 : 1;
  }
  function unitLabel(kind) {
    const imp = effUnits.value === 'imperial';
    if (kind === 'temp')     return imp ? '°F'   : '°C';
    if (kind === 'wind')     return imp ? 'mph'  : 'km/h';
    if (kind === 'pressure') return imp ? 'inHg' : 'hPa';
    if (kind === 'precip')   return 'mm';
    return '';
  }

  function _persistPref(key, val) {
    if (val === 'auto' || val == null || val === '') localStorage.removeItem(key);
    else localStorage.setItem(key, val);
  }
  // Watchers keep localStorage in sync for both v-model bindings and programmatic setters.
  watch(_units,      v => _persistPref('birdash_units',       v));
  watch(_timeFormat, v => _persistPref('birdash_time_format', v));
  watch(_dateFormat, v => _persistPref('birdash_date_format', v));
  watch(_weekStart,  v => _persistPref('birdash_week_start',  v));

  function setUnits(v)      { _units.value      = v; }
  function setTimeFormat(v) { _timeFormat.value = v; }
  function setDateFormat(v) { _dateFormat.value = v; }
  function setWeekStart(v)  { _weekStart.value  = v; }

  function useFormat() {
    return {
      units: _units, timeFormat: _timeFormat, dateFormat: _dateFormat, weekStart: _weekStart,
      effUnits, effTimeFormat, effDateFormat, effWeekStart,
      fmtTemp, fmtWind, fmtPressure, fmtSize, fmtTime, fmtDate, fmtDateTime, fmtNumber, fmtPercent,
      firstDayOfWeek, unitLabel,
      setUnits, setTimeFormat, setDateFormat, setWeekStart,
      autoUnits, autoTimeFormat, autoDateFormat, autoWeekStart,
    };
  }

  // Global alias for vanilla-JS call sites (charts, non-Vue helpers).
  window.BirdFmt = useFormat();

  // ── Global site identity (shared across all useNav calls) ────────────────
  const _siteName  = ref('BirdStation');
  const _brandName = ref('BirdStation');
  const _siteElev  = ref(null);
  const _siteCoords = ref('');  // formatted "50.8000° N / 4.4500° E"
  let _siteIdentityLoaded = false;

  function _formatCoords(lat, lon) {
    const a = Number(lat), b = Number(lon);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return '';
    const ns = a >= 0 ? 'N' : 'S';
    const ew = b >= 0 ? 'E' : 'W';
    return `${Math.abs(a).toFixed(4)}° ${ns} / ${Math.abs(b).toFixed(4)}° ${ew}`;
  }

  // Stale-while-revalidate fetch helper for header-driving endpoints.
  // The shell re-mounts on every page navigation (MPA architecture); without
  // this cache the header bell/badge/update banner appear ~200 ms after the
  // page renders, which reads as a flicker. We hand the cached payload to
  // `applyFn` synchronously when available, then refresh in background so
  // the next mount has fresh data. TTL is short on purpose (60 s default) —
  // long enough to span a typical navigation, short enough that stale data
  // doesn't outlive a real change. sessionStorage so the cache dies with
  // the tab; no quota pressure, no need to evict.
  function _ssApply(url, applyFn, ttl, load) {
    ttl = ttl || 60000;
    const key = 'shell:' + url;
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const o = JSON.parse(raw);
        if (o && (Date.now() - o.ts) < ttl) applyFn(o.data, true);
      }
    } catch {}
    return (load ? load() : fetch(url).then(r => r.ok ? r.json() : null)).then(data => {
      if (data == null) return;
      try { sessionStorage.setItem(key, JSON.stringify({ data, ts: Date.now() })); } catch {}
      applyFn(data, false);
      return data;
    }).catch(() => {});
  }

  function _loadSiteIdentity() {
    if (_siteIdentityLoaded) return;
    _siteIdentityLoaded = true;
    // Init from config
    _siteName.value = BIRD_CONFIG.siteName || (BIRD_CONFIG.location && BIRD_CONFIG.location.name) || 'BirdStation';
    _brandName.value = BIRD_CONFIG.brandName || 'BirdStation';
    // Override from API — long TTL: SITE_NAME / SITE_BRAND / coords basically
    // never change. Cached value lands sync, so the header text is right on
    // first paint after the first visit of the session.
    _ssApply(BIRD_CONFIG.apiUrl + '/settings', (conf) => {
      if (conf.SITE_NAME) {
        _siteName.value = conf.SITE_NAME;
        _applyPageTitle();
      }
      if (conf.SITE_BRAND) _brandName.value = conf.SITE_BRAND;
      if (conf.ELEVATION != null && conf.ELEVATION !== '') {
        const n = Number(conf.ELEVATION);
        if (Number.isFinite(n)) _siteElev.value = Math.round(n);
      }
      _siteCoords.value = _formatCoords(conf.LATITUDE, conf.LONGITUDE);
    }, 300000, () => sharedJson('/settings'));
  }

  // Update site identity (called from settings page after save)
  function updateSiteIdentity(name, brand) {
    if (name != null) {
      _siteName.value = name;
      _applyPageTitle();
    }
    if (brand != null) _brandName.value = brand;
  }

  // ── Page title localisation ──────────────────────────────────────────────
  // Map URL filename → i18n key. Pages omitted here keep their static
  // <title> (test pages, redirects, anything not user-facing). The site
  // name prefix is _siteName (settable by the user); the suffix is the
  // localised page label.
  const _PAGE_TITLE_KEYS = {
    'analyses':         'page_title_analyses',
    'biodiversity':     'page_title_biodiversity',
    'calendar':         'page_title_calendar',
    'compare':          'page_title_compare',
    'comparison':       'page_title_comparison',
    'dashboard':        'page_title_dashboard',
    'dashboard-kiosk':  'page_title_dashboard_kiosk',
    'detections':       'page_title_detections',
    'favorites':        'page_title_favorites',
    'gallery':          'page_title_gallery',
    'liveboard':        'page_title_liveboard',
    'log':              'page_title_log',
    'lifelist':         'nav_lifelist',
    'login':            'page_title_login',
    'migrations':       'page_title_migrations',
    'models':           'page_title_models',
    'overview':         'page_title_overview',
    'phenology':        'page_title_phenology',
    'purge':            'page_title_purge',
    'quality':          'page_title_quality',
    'rarities':         'page_title_rarities',
    'recent':           'page_title_recent',
    'recorders':        'nav_recorders',
    'report':           'nav_report',
    'recordings':       'page_title_recordings',
    'review':           'page_title_review',
    'share':            'nav_share',
    'curiosities':      'nav_curiosities',
    'settings':         'page_title_settings',
    'species':          'page_title_species',
    'spectrogram':      'page_title_spectrogram',
    'stats':            'page_title_stats',
    'system':           'page_title_system',
    'timeline':         'page_title_timeline',
    'today':            'page_title_today',
    'weather':          'page_title_weather',
  };
  function _applyPageTitle() {
    const m = (location.pathname || '').match(/\/([^\/]+?)\.html?$/i);
    const slug = m ? m[1].toLowerCase() : '';
    const key = _PAGE_TITLE_KEYS[slug];
    if (!key) return;  // unknown page — leave the static <title> alone
    const fb   = _TRANSLATIONS[FALLBACK_LANG];
    const dict = _TRANSLATIONS[_lang.value] || fb;
    const suffix = (dict[key] !== undefined ? dict[key] : (fb[key] !== undefined ? fb[key] : '')) || '';
    if (!suffix) return;  // i18n not loaded yet
    document.title = `${_siteName.value || 'BirdStation'} — ${suffix}`;
  }
  // Apply once the i18n dicts have loaded.
  _i18nLoaded.then(_applyPageTitle);

  // ── useNav ────────────────────────────────────────────────────────────────
  const NAV_KEYS = {
    dashboard:    'nav_dashboard',
    overview:     'nav_overview',
    today:        'nav_today',
    calendar:     'nav_calendar',
    timeline:     'tl_title',
    recent:       'nav_recent',
    detections:   'nav_detections',
    species:      'nav_species_page',
    biodiversity: 'nav_biodiversity',
    rarities:     'nav_rarities',
    stats:        'nav_trends',
    compare:      'nav_compare',
    analyses:     'nav_analyses',
    models:       'nav_models',
    review:       'nav_review',
    share:        'nav_share',
    curiosities:  'nav_curiosities',
    gallery:      'nav_gallery',
    spectrogram:  'nav_spectrogram',
    recordings:   'nav_recordings',
    settings:     'nav_settings',
    system:       'nav_system',
    phenology:    'nav_phenology',
    migrations:   'nav_migrations',
    comparison:   'nav_comparison',
    favorites:    'nav_favorites',
    lifelist:     'nav_lifelist',
    weather:      'nav_weather',
    log:          'nav_log',
    purge:        'nav_purge',
    quality:      'nav_quality',
    liveboard:    'nav_liveboard',
    dashboard_kiosk: 'nav_dashboard_kiosk',
    network:      'nav_network',
    report:       'nav_report',
    recorders:    'nav_recorders',
  };

  function useNav(pageId) {
    const { t } = useI18n();
    const navSections = computed(() =>
      (BIRD_CONFIG.nav || []).map(sec => ({
        sectionId: (sec.section || '').replace(/^nav_sec_/, ''),
        section: t(sec.section),
        icon: sec.icon || '',
        items: sec.items.map(p => ({
          ...p,
          label:  t(NAV_KEYS[p.id] || p.id),
          active: p.id === pageId,
        })),
      }))
    );
    // Flat list for backwards compat
    const navItems = computed(() => navSections.value.flatMap(s => s.items));
    _loadSiteIdentity();
    return { navItems, navSections, siteName: _siteName, brandName: _brandName, siteElev: _siteElev, siteCoords: _siteCoords };
  }

  // ── useChart ──────────────────────────────────────────────────────────────
  /**
   * Wrapper Chart.js avec gestion automatique du destroy.
   * Usage dans setup() :
   *   const { mountChart } = useChart();
   *   watch(data, () => mountChart(canvasRef, config));
   */
  function useChart() {
    let _instance = null;

    function mountChart(canvasRef, configFn) {
      if (!canvasRef.value) return;
      if (_instance) { _instance.destroy(); _instance = null; }
      const ctx = canvasRef.value.getContext('2d');
      _instance = new Chart(ctx, configFn());
    }

    // Cleanup auto si le composant est démonté
    onUnmounted(() => { if (_instance) { _instance.destroy(); _instance = null; } });

    return { mountChart };
  }

  /** Export a canvas chart as PNG download. */
  function exportChart(canvasRef, filename) {
    const canvas = canvasRef.value || canvasRef;
    if (!canvas || !canvas.toDataURL) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = (filename || 'chart') + '.png';
    a.click();
  }

  // ── Utility references from bird-shared.js (BIRDASH_UTILS) ──────────────
  // Pure utility functions are defined in bird-shared.js and accessed via U.
  // Wrappers below provide backward compatibility and inject reactive state
  // (e.g. current language) where needed.

  // buildSpeciesLinks wrapper: auto-injects current reactive language
  function buildSpeciesLinks(comName, sciName) {
    return U.buildSpeciesLinks(comName, sciName, _lang.value);
  }

  // ── Answers given on a song ─────────────────────────────────────────────
  // Every page that confirms or rejects goes through judge(): the menu and the
  // bell then count again by themselves.
  const HEAR = /listen|play/;
  let _pressed = null;
  if (typeof document !== 'undefined') document.addEventListener('click', e => { _pressed = e.target.closest ? e.target.closest('button[data-testid]') : null; }, true);

  /**
   * dets: [{ date, time, sci_name }]; status: confirmed, rejected, doubtful or
   * unreviewed (takes the last answer back: the one before returns). onward: in a list, brings the next question under the
   * eyes once the page has drawn the answer. heard, with « rejected »: the bird
   * it was instead (bird-other.js). Throws when it is not saved. Gives what
   * stands then, `now`: { status, heard }, status '' when there is no answer.
   */
  const pageName = () => ((location.pathname || '').match(/([a-z][a-z-]*)\.html$/) || ['', ''])[1];
  async function judge(dets, status, { notes, onward, heard } = {}) {
    const from = onward && _pressed, name = from && from.dataset.testid;
    const same = () => [...document.querySelectorAll(`button[data-testid="${name}"]`)].filter(b => b.offsetParent);
    const at = name ? same().indexOf(from) : -1;
    const r = await fetch(U.apiHere('/bulk-validate'), { method: 'POST', headers: U.authHeaders(),
      body: JSON.stringify({ detections: dets.map(d => ({ date: d.date, time: d.time, sci_name: d.sci_name })), status, page: pageName(), played: [...clipsPlayed].slice(-1000), ...(notes ? { notes } : {}), ...(heard ? { heard } : {}) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
    offerUndo();   // the one before can no longer be undone from here
    window.dispatchEvent(new Event('birdash:review-changed'));
    if (!j.now) j.now = { status: status === 'unreviewed' ? '' : status, heard: heard || '' };
    if (at >= 0 && status !== 'unreviewed') setTimeout(() => { const l = same(); if (!l.includes(from) && l[at]) showNext(l[at]); }, 120);
    return j;
  }
  /** The row of the next question: in view, marked a moment, its listen button
   *  under the space bar (never the one that confirms). */
  function showNext(button) {
    let row = button.parentElement, hear = null;
    while (row && row !== document.body && !(hear = [...row.querySelectorAll('button[data-testid]')].find(b => HEAR.test(b.dataset.testid)))) row = row.parentElement;
    if (!hear) return;
    row.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    hear.focus({ preventScroll: true });
    row.classList.add('next-up');
    setTimeout(() => row.classList.remove('next-up'), 1600);
  }
  /** Ten seconds to go back on the last answer: `run` undoes it. Without a
   *  text, takes the offer away: what it undid is undone. */
  function offerUndo(text, run) { window.dispatchEvent(new CustomEvent('birdash:undo', { detail: text ? { text, run } : null })); }

  // ── Migrations ──────────────────────────────────────────────────────────
  // What begins around the station (GET /api/migrations/news): the header and
  // the home page announce it once, the page Migrations tells the rest. What was
  // seen, and whether to announce at all, stay on the device.
  const MIGR = { seen: 'birdash_migr_seen', off: 'birdash_migr_off', news: 'shell:migrations' };
  const _migrNews = ref([]), _migrSeen = ref([]), _migrOn = ref(true);
  let _migrAsked = null;
  try { _migrSeen.value = JSON.parse(localStorage.getItem(MIGR.seen) || '[]'); _migrOn.value = localStorage.getItem(MIGR.off) !== '1'; } catch {}
  function useMigrations() {
    const { t, lang } = useI18n();
    if (!_migrAsked) _migrAsked = (async () => {
      try { const o = JSON.parse(sessionStorage.getItem(MIGR.news) || 'null'); if (o && Date.now() - o.at < 30 * 60000 && o.day === U.localDateStr()) { _migrNews.value = o.events; return; } } catch {}
      const d = await sharedJson('/migrations/news');
      _migrNews.value = (d && d.events) || [];
      if (d) try { sessionStorage.setItem(MIGR.news, JSON.stringify({ at: Date.now(), day: U.localDateStr(), events: _migrNews.value })); } catch {}
    })();
    const fresh = computed(() => (_migrOn.value ? _migrNews.value.filter(e => !_migrSeen.value.includes(e.id)) : []));
    const markSeen = (ids = _migrNews.value.map(e => e.id)) => {
      _migrSeen.value = [...new Set([..._migrSeen.value, ...ids])].slice(-200);
      try { localStorage.setItem(MIGR.seen, JSON.stringify(_migrSeen.value)); } catch {}
    };
    const announce = computed({ get: () => _migrOn.value, set: v => { _migrOn.value = v; try { v ? localStorage.removeItem(MIGR.off) : localStorage.setItem(MIGR.off, '1'); } catch {} } });
    // Weeks are told as people do: early, mid, late in a month. Never a date to the day.
    const month = m => new Date(2025, +m - 1, 15).toLocaleDateString(lang.value, { month: 'long' });
    const when = d => t(['mg_early', 'mg_mid', 'mg_mid', 'mg_late'][Math.min(3, Math.floor((+d.slice(3) - 1) / 7))], { m: month(d.slice(0, 2)) });
    const range = (a, b) => (when(a) === when(b) ? when(a) : t('mg_range', { a: when(a), b: when(b) }));
    const what = e => t(e.kind === 'passage' ? 'mg_passage' + (e.towards ? '_' + e.towards : '') : e.kind === 'arrival' ? 'mg_arrival' + (e.season ? '_' + e.season : '') : 'mg_departure');
    const days = l => l.map(d => new Date(d + 'T12:00:00').toLocaleDateString(lang.value, { weekday: 'long' })).join(', ');
    // Inside a sentence; German names keep their capital.
    const low = s => (lang.value === 'de' ? s : s.charAt(0).toLocaleLowerCase(lang.value) + s.slice(1));
    const say = (e, name) => t(e.inDays > 6 ? 'mg_say_next' : e.inDays > 0 ? 'mg_say_soon' : 'mg_say_now', { sp: name, what: low(what(e)) });
    return { low, news: _migrNews, fresh, markSeen, announce, when, range, what, days, say };
  }

  // ── useToast ────────────────────────────────────────────────────────────
  const _toasts = ref([]);
  let _toastId = 0;

  function useToast() {
    function show(msg, type = 'error', duration = 4000, href = null, undo = null) {
      const id = ++_toastId;
      _toasts.value.push({ id, msg, type, href, undo });
      setTimeout(() => {
        _toasts.value = _toasts.value.filter(t => t.id !== id);
      }, duration);
    }
    let _unread;
    // Listen for global error events
    if (typeof window !== 'undefined') {
      window.addEventListener('birdash:error', (e) => {
        // An unread request: once is enough, the page says it itself when it can.
        if (e.detail) return show(e.detail, 'error');
        clearTimeout(_unread);
        _unread = setTimeout(() => { if (!document.querySelector('.load-failed')) show(useI18n().t('lf_text'), 'error'); }, 600);
      });
      window.addEventListener('birdash:success', (e) => {
        show(e.detail || 'OK', 'success', 2500);
      });
      // Only the last answer can be undone from here.
      window.addEventListener('birdash:undo', (e) => {
        _toasts.value = _toasts.value.filter(x => !x.undo);
        if (e.detail) show(e.detail.text, 'success', 10000, null, e.detail.run);
      });
    }
    function undoToast(x) { _toasts.value = _toasts.value.filter(y => y.id !== x.id); x.undo(); }
    return { toasts: _toasts, showToast: show, undoToast };
  }

  // ── A question before what cannot be taken back ───────────────────────────
  // `if (!await BIRDASH.ask(text, { go: t('ask_erase'), danger: true })) return;`
  // The window of the station, never that of the browser: grey, in another
  // language, and it stops the whole page. Escape, Cancel or a click outside: no.
  const _asked = ref(null);
  function ask(text, { go = '', danger = false } = {}) {
    if (_asked.value) _asked.value.answer(false);
    return new Promise(resolve => {
      _asked.value = { lines: String(text).split(/\n+/), go, danger, answer: yes => { _asked.value = null; resolve(yes); } };
    });
  }

  // ── useTasks ────────────────────────────────────────────────────────────
  /**
   * Long tasks of the station (GET /api/tasks), for the icon of the header.
   * Asked every 2 s while one runs, every 20 s otherwise, never from a hidden
   * tab. The end is announced to whoever saw the task run, on any page.
   * A request that starts one (TASK_STARTS) is followed by a look at once.
   */
  const TASK_PAGE = { backup: 'settings.html#backup', update: '#update', trash: 'purge.html', restore: 'purge.html', delete: 'purge.html', sounds: 'settings.html#services', images: 'settings.html#services', dbcheck: 'settings.html#database', models: 'settings.html#detection', calls: 'review.html?view=sheet', second_ear: 'curiosities.html#aside', display: 'settings.html#external-display', migrations: 'migrations.html', places: 'recorders.html' };
  const TASK_ICON = { backup: 'save', update: 'download', trash: 'trash-2', restore: 'archive-restore', delete: 'trash-2', sounds: 'audio-lines', images: 'image', photos: 'image', dbcheck: 'database', models: 'download', calls: 'audio-lines', second_ear: 'headphones', display: 'monitor', totals: 'bar-chart-3', migrations: 'flock', places: 'mic' };
  const TASKS_SEEN = 'shell:tasks';

  function useTasks(t, showToast) {
    const tasks = ref([]), now = ref(Date.now()), justEnded = ref(null);
    let timer = 0, endTimer = 0, asking = false, seen = {};
    try { seen = JSON.parse(sessionStorage.getItem(TASKS_SEEN) || '{}'); } catch {}
    const here = href => !!href && location.pathname.endsWith('/' + href.split(/[?#]/)[0]) && (!href.includes('#') || location.hash === '#' + href.split('#')[1]);

    function ended(kind, e) {
      const good = e.outcome === 'ok';
      justEnded.value = { kind, outcome: e.outcome };
      clearTimeout(endTimer); endTimer = setTimeout(() => { justEnded.value = null; }, 8000);
      if ((good && e.quiet) || here(TASK_PAGE[kind])) return;      // its own page says it better
      showToast(t('task_end_' + e.outcome, { task: t('task_' + kind) }), good ? 'success' : e.outcome === 'failed' ? 'error' : 'warning', good ? 6000 : 12000, TASK_PAGE[kind]);
    }
    async function look() {
      clearTimeout(timer);
      if (document.hidden || asking) return;
      asking = true;
      try {
        const r = await fetch(BIRD_CONFIG.apiUrl + '/tasks', { cache: 'no-store' });
        if (r.ok) {
          const d = await r.json();
          now.value = Date.now();
          tasks.value = d.running;
          for (const x of d.running) if (!seen[x.kind]) seen[x.kind] = now.value;
          for (const k of Object.keys(seen)) {
            if (d.running.some(x => x.kind === k)) continue;
            // The clocks may differ: the last end of that kind, if it is told at all.
            const e = d.ended.filter(x => x.kind === k).sort((a, b) => (a.at < b.at ? 1 : -1))[0];
            delete seen[k];
            if (e) ended(k, e);
          }
          try { sessionStorage.setItem(TASKS_SEEN, JSON.stringify(seen)); } catch {}
        }
      } catch { /* the station restarts: what was running stays shown */ }
      asking = false;
      clearTimeout(timer);
      timer = setTimeout(look, tasks.value.length ? 2000 : 20000);
    }
    _lookAtTasks = look;
    onMounted(() => { look(); document.addEventListener('visibilitychange', look); });
    onUnmounted(() => { clearTimeout(timer); document.removeEventListener('visibilitychange', look); });

    const rows = computed(() => tasks.value.map(x => {
      const min = x.startedAt ? Math.max(0, Math.floor((now.value - Date.parse(x.startedAt)) / 60000)) : null;
      return {
        kind: x.kind, name: t('task_' + x.kind), icon: TASK_ICON[x.kind] || 'loader', href: here(TASK_PAGE[x.kind]) ? null : TASK_PAGE[x.kind],
        percent: x.percent, p: x.percent === null ? null : x.percent / 100,
        info: [x.step && t('bkp_step_' + x.step), x.total && t('task_count', { n: fmtNumber(x.done), total: fmtNumber(x.total) }),
          min === null ? null : min < 1 ? t('task_since_now') : min < 120 ? t('task_since_min', { n: min }) : t('task_since_h', { n: Math.floor(min / 60) })].filter(Boolean).join(' · '),
      };
    }));
    // One ring for all: the least advanced one whose progress is known.
    const known = computed(() => { const l = rows.value.filter(r => r.percent !== null); return l.length && l.length === rows.value.length ? Math.min(...l.map(r => r.percent)) : null; });
    const label = computed(() => (rows.value.length ? rows.value.map(r => r.name + (r.percent === null ? '' : ' ' + r.percent + ' %')).join(', ') : justEnded.value ? t('task_end_' + justEnded.value.outcome, { task: t('task_' + justEnded.value.kind) }) : ''));

    // Opened by the mouse passing over, the keyboard or a touch; a click keeps it.
    const open = ref(false); let pinned = false, leave = 0;
    const enter = e => { if (e.pointerType && e.pointerType !== 'mouse') return; clearTimeout(leave); open.value = true; };
    const out = () => { if (!pinned) leave = setTimeout(() => { open.value = false; }, 250); };
    const toggle = () => { clearTimeout(leave); pinned = !pinned; open.value = pinned; };
    const close = () => { clearTimeout(leave); pinned = false; open.value = false; };
    return { rows, known, label, justEnded, open, enter, out, toggle, close };
  }

  // ── useDelayedLoading ─────────────────────────────────────────────────────
  //
  // Wraps a loading ref with two timing thresholds:
  //
  //   - delay  (default 300 ms) : how long to wait before *showing* the
  //     spinner / skeleton. Hides the loader entirely on fast responses
  //     (cache hits, pre-aggregated queries) — no flicker, no jittery UI.
  //   - slow   (default 3000 ms) : how long to wait before flagging the
  //     load as "slow". Lets the UI escalate to an explanatory message
  //     ("still loading…") rather than leaving the user in front of an
  //     unchanging spinner.
  //
  // Returns reactive `visible` and `isSlow` booleans, plus `cancel()` if
  // the caller wants to short-circuit a still-pending timer (e.g. on
  // unmount). The source `loading` ref keeps its original semantics —
  // this is purely a presentation overlay.
  //
  // Usage:
  //   const { loading } = something();
  //   const { visible: showSpinner, isSlow } = useDelayedLoading(loading);
  //   <div v-if="showSpinner" class="spinner">…</div>
  //   <div v-if="isSlow">{{ t('still_loading') }}</div>
  function useDelayedLoading(loadingRef, opts = {}) {
    const delay = opts.delay ?? 300;
    const slow  = opts.slow  ?? 3000;
    const visible = ref(false);
    const isSlow  = ref(false);
    let _showT = null, _slowT = null;

    function cancel() {
      if (_showT) { clearTimeout(_showT); _showT = null; }
      if (_slowT) { clearTimeout(_slowT); _slowT = null; }
      visible.value = false;
      isSlow.value  = false;
    }

    Vue.watch(loadingRef, (loading) => {
      if (loading) {
        // Restart the timers fresh each time loading flips true.
        if (_showT) clearTimeout(_showT);
        if (_slowT) clearTimeout(_slowT);
        visible.value = false;
        isSlow.value  = false;
        _showT = setTimeout(() => { visible.value = true;  _showT = null; }, delay);
        _slowT = setTimeout(() => { isSlow.value  = true;  _slowT = null; }, slow);
      } else {
        cancel();
      }
    }, { immediate: true });

    return { visible, isSlow, cancel };
  }

  // ── useAbortableLoader ────────────────────────────────────────────────────
  //
  // Helper for the "rapid filter change" pattern that already uses
  // _loadEpoch. Pairs the epoch guard with a real AbortController so
  // pending fetches are cancelled at the network layer instead of just
  // ignored on arrival.
  //
  //   const { run, abort, signal } = useAbortableLoader();
  //
  //   async function load() {
  //     const { epoch, signal } = run();
  //     const rows = await birdQuery(sql, params, { signal });
  //     if (epoch.stale) return;
  //     data.value = rows;
  //   }
  //
  // Each run() aborts whatever the previous run() left in flight and
  // returns a fresh { epoch, signal } pair. `epoch.stale` flips true
  // when a newer run() supersedes it, so the caller can early-return
  // anywhere after an await without having to remember a counter.
  function useAbortableLoader() {
    let _ctrl = null;
    let _seq = 0;
    function run() {
      if (_ctrl) _ctrl.abort();
      _ctrl = new AbortController();
      const mySeq = ++_seq;
      const epoch = {
        get stale() { return mySeq !== _seq; },
      };
      return { epoch, signal: _ctrl.signal };
    }
    function abort() {
      if (_ctrl) _ctrl.abort();
      _ctrl = null;
    }
    return { run, abort };
  }

  // ── useFavorites ────────────────────────────────────────────────────────
  function useFavorites() {
    const favorites = ref(U.getFavorites());

    // Load from DB on first use
    U.loadFavorites().then(() => { favorites.value = U.getFavorites(); });

    async function toggle(comName, sciName) {
      // Optimistic UI: flip the star synchronously before the server
      // round-trip, then reconcile when the response lands. Saves the
      // ~50-200 ms of network latency a click used to wait through.
      // U.toggleFavorite has its own localStorage fallback on server
      // failure, so reverting here would actually contradict that — we
      // leave the optimistic state in place and rely on the next
      // loadFavorites() sync (favorites page mount, watch trigger) to
      // surface any divergence via the existing desync banner.
      const wasFav = favorites.value.includes(comName);
      favorites.value = wasFav
        ? favorites.value.filter(c => c !== comName)
        : [...favorites.value, comName];
      await U.toggleFavorite(comName, sciName);
      favorites.value = U.getFavorites();
    }

    function isFav(comName) {
      return favorites.value.includes(comName);
    }

    return { favorites, toggleFavorite: toggle, isFavorite: isFav };
  }

  // ── useClip ───────────────────────────────────────────────────────────────
  // Listening in a list: one sound at a time, the same button stops it. key is
  // what the page calls the row. A sound that cannot be read says so.
  // (The pages with a spectrogram and filters use useAudioPlayer.)
  function useClip({ onHeard = null, onLength = null } = {}) {
    const { t } = useI18n(), playing = ref(''), progress = ref(0);
    let audio = null, frame = 0;
    function stop() {
      if (audio) { audio.pause(); audio = null; }
      cancelAnimationFrame(frame);
      playing.value = ''; progress.value = 0;
    }
    /** True when a sound starts, false when it was the one playing or there is none. */
    function play(key, file) {
      const src = playing.value === key ? null : U.buildAudioUrl(file);
      stop();
      if (!src) return false;
      const a = audio = new Audio(src);
      playing.value = key;
      a.addEventListener('playing', () => { clipPlayed(file); if (onHeard) onHeard(key); });
      if (onLength) a.addEventListener('loadedmetadata', () => onLength(key, a.duration || 0));
      a.addEventListener('ended', () => { if (audio === a) stop(); });
      a.play().catch(() => { if (audio === a) { stop(); window.dispatchEvent(new CustomEvent('birdash:error', { detail: t('sh_no_play') })); } });
      const move = () => { if (audio !== a) return; progress.value = a.duration ? a.currentTime / a.duration : 0; frame = requestAnimationFrame(move); };
      move();
      return true;
    }
    onUnmounted(stop);
    return { playing, progress, play, stop };
  }


  // ── useAudioPlayer ──────────────────────────────────────────────────────
  // Shared audio player composable for spectrogram pages.
  // Options: { filters: false } — set true to enable Web Audio gain/HP/LP.
  function useAudioPlayer(opts = {}) {
    let _audio = null, _rafId = null;
    const isPlaying        = ref(false);
    const audioProgress    = ref(0);
    const audioCurrentTime = ref(0);
    const audioDuration    = ref(0);

    // Filter support (opt-in)
    const filters = opts.filters ? Vue.reactive({ gain: 0, highpass: 0, lowpass: 0 }) : null;
    let _audioCtx = null, _sourceNode = null, _gainNode = null, _hpNode = null, _lpNode = null;

    function _buildFilterChain() {
      if (!_audioCtx || !_audio || _sourceNode) return;
      _sourceNode = _audioCtx.createMediaElementSource(_audio);
      _gainNode = _audioCtx.createGain();
      _gainNode.gain.value = Math.pow(10, (filters?.gain || 0) / 20);
      _hpNode = _audioCtx.createBiquadFilter();
      _hpNode.type = 'highpass'; _hpNode.frequency.value = filters?.highpass || 0;
      _lpNode = _audioCtx.createBiquadFilter();
      _lpNode.type = 'lowpass'; _lpNode.frequency.value = filters?.lowpass || (_audioCtx.sampleRate / 2);
      _sourceNode.connect(_hpNode); _hpNode.connect(_lpNode); _lpNode.connect(_gainNode); _gainNode.connect(_audioCtx.destination);
    }

    function setFilter(key, val) {
      if (!filters) return;
      filters[key] = val;
      if (_gainNode && key === 'gain') _gainNode.gain.value = Math.pow(10, val / 20);
      if (_hpNode && key === 'highpass') _hpNode.frequency.value = val || 0;
      if (_lpNode && key === 'lowpass') _lpNode.frequency.value = val || (_audioCtx ? _audioCtx.sampleRate / 2 : 22050);
    }

    function _startRaf() {
      if (_rafId) return;
      function tick() {
        if (_audio && !_audio.paused && _audio.duration) {
          audioCurrentTime.value = _audio.currentTime;
          audioProgress.value    = _audio.currentTime / _audio.duration;
          _rafId = requestAnimationFrame(tick);
        } else { _rafId = null; }
      }
      _rafId = requestAnimationFrame(tick);
    }
    function _stopRaf() { if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; } }

    function play(url) {
      if (!url) return;
      if (_audio && isPlaying.value)  { _audio.pause(); return; }
      if (_audio && !isPlaying.value) { _audio.play().catch(()=>{}); return; }
      if (filters) {
        if (!_audioCtx || _audioCtx.state === 'closed') {
          _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        _sourceNode = null;
      }
      _audio = new Audio(url);
      if (filters) { _audio.crossOrigin = 'anonymous'; _buildFilterChain(); }
      _audio.addEventListener('play',  () => { isPlaying.value = true; audioDuration.value = _audio.duration || 0; _startRaf(); });
      _audio.addEventListener('pause', () => { isPlaying.value = false; _stopRaf(); });
      _audio.addEventListener('ended', () => { isPlaying.value = false; audioProgress.value = 0; audioCurrentTime.value = 0; _stopRaf(); });
      _audio.addEventListener('loadedmetadata', () => { audioDuration.value = _audio.duration || 0; });
      _audio.play().catch(() => {});
    }

    function stop() {
      _stopRaf();
      if (_audio) { _audio.pause(); _audio = null; }
      _sourceNode = null;
      isPlaying.value = false; audioProgress.value = 0;
      audioCurrentTime.value = 0; audioDuration.value = 0;
    }

    function seekFraction(fraction) {
      if (_audio && _audio.duration) _audio.currentTime = fraction * _audio.duration;
    }
    function seekFromEvent(e) {
      if (!_audio || !_audio.duration) return;
      const rect = e.currentTarget.getBoundingClientRect();
      _audio.currentTime = ((e.clientX - rect.left) / rect.width) * _audio.duration;
    }

    function fmtDuration(s) {
      if (!s) return '0:00';
      return `${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
    }

    onUnmounted(() => { stop(); if (_audioCtx) { try { _audioCtx.close(); } catch{} _audioCtx = null; } });

    const result = { isPlaying, audioProgress, audioCurrentTime, audioDuration, play, stop, seekFraction, seekFromEvent, fmtDuration };
    if (filters) { result.filters = filters; result.setFilter = setFilter; }
    return result;
  }

  // ── Species name translation (BirdNET labels) ───────────────────────────
  // Shared cache: { 'fr': { 'Pica pica': 'Pie bavarde' }, 'en': { ... } }
  const _spNamesCache = {};   // lang → { sci → comName }
  const _spNamesLoading = {}; // lang → Promise

  /**
   * Load species name mapping for a given language.
   * Uses BirdNET l18n label files served via /api/species-names?lang=xx
   * Returns the mapping object { sciName: translatedComName }
   */
  async function _loadSpNames(lang) {
    if (_spNamesCache[lang]) return _spNamesCache[lang];
    if (_spNamesLoading[lang]) return _spNamesLoading[lang];

    _spNamesLoading[lang] = (async () => {
      try {
        const res = await fetch(`${BIRD_CONFIG.apiUrl}/species-names?lang=${lang}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        _spNamesCache[lang] = await res.json();
      } catch(e) {
        console.warn(`[spNames] Failed to load ${lang}:`, e.message);
        _spNamesCache[lang] = {};
      }
      delete _spNamesLoading[lang];
      return _spNamesCache[lang];
    })();

    return _spNamesLoading[lang];
  }

  /**
   * useSpeciesNames() — composable for translated species names.
   *
   * Returns:
   *   spName(comName, sciName) — returns the translated common name
   *   spNamesReady            — ref(bool) true when names are loaded
   *
   * Auto-reloads when the language changes.
   */
  function useSpeciesNames() {
    const spNamesReady = ref(false);
    const _names = ref({});

    async function reload(lang) {
      spNamesReady.value = false;
      _names.value = await _loadSpNames(lang);
      spNamesReady.value = true;
    }

    // Load immediately + watch lang changes
    reload(_lang.value);
    watch(_lang, (newLang) => reload(newLang));

    /**
     * Translate a species name.
     * @param {string} comName - Original Com_Name from the database
     * @param {string} sciName - Sci_Name (used as lookup key)
     * @returns {string} Translated name, or original comName as fallback
     */
    function spName(comName, sciName) {
      if (!sciName || !_names.value) return comName || '';
      return _names.value[sciName] || comName || sciName;
    }

    return { spName, spNamesReady };
  }

  // ── Filter composables ───────────────────────────────────────────────────
  // Reusable, standardised filter logic for all pages.

  /**
   * useFilterPeriod — date range + quick-period buttons.
   * @param {Object} opts
   * @param {string}   opts.default       - initial period key ('1d','7d','30d','90d','6m','1y','all')
   * @param {string[]} opts.buttons       - which quick buttons to show (default all 7)
   * @param {Function} opts.onChange       - called after any change
   */
  function useFilterPeriod(opts = {}) {
    const { t } = useI18n();
    const byDefault = opts.default || '7d', btnKeys = opts.buttons || ['1d', '7d', '30d', '90d', '1y', 'all'];
    const DAYS = { '1d': 0, '7d': 6, '30d': 29, '90d': 89, '6m': 179, '1y': 364 };      // days before today
    const DATE = /^\d{4}-\d{2}-\d{2}$/;

    const period = ref(byDefault), dateFrom = ref(''), dateTo = ref('');
    const changed = () => { if (opts.onChange) opts.onChange(); };

    const startOf = key => (key === 'all' ? '1900-01-01' : U.daysAgo(DAYS[key]));
    function choose(key) {
      period.value = key;
      dateFrom.value = startOf(key);
      dateTo.value = U.localDateStr();
    }
    function custom(from, to) { period.value = 'custom'; dateFrom.value = from; dateTo.value = to; }
    function setPeriod(key) { choose(key); changed(); }
    function setCustomRange(from, to) { custom(from, to); changed(); }

    const quickButtons = computed(() => btnKeys.map(key => ({
      key, label: t('quick_' + key), active: period.value === key,
      tip: key === 'all' ? '' : key === '1d' ? fmtDate(U.localDateStr()) : fmtDate(U.daysAgo(DAYS[key])) + ' → ' + fmtDate(U.localDateStr()),
    })));
    const label = computed(() => (period.value === 'custom' ? (dateFrom.value === dateTo.value ? fmtDate(dateFrom.value) : fmtDate(dateFrom.value) + ' – ' + fmtDate(dateTo.value)) : t('quick_' + period.value)));
    const isDefault = computed(() => period.value === byDefault);
    /** First day, for a request; '' for the whole history. */
    const since = () => (period.value === 'all' ? '' : dateFrom.value);

    // In the address: p=30d, or from= and to= (or date=) for a page that takes dates.
    // Nothing when it is the usual period. « range » was the word of some pages until 1.151.
    function readQuery(q) {
      const day = q.get('date'), from = q.get('from'), to = q.get('to');
      if (!opts.quickOnly && DATE.test(day || '')) { custom(day, day); return true; }
      if (!opts.quickOnly && DATE.test(from || '') && DATE.test(to || '')) { custom(from, to); return true; }
      const p = q.get('p') || { year: '1y', season: '1y' }[q.get('range')] || q.get('range');
      if (btnKeys.includes(p)) { choose(p); return true; }
      return false;
    }
    function writeQuery(q) {
      if (period.value === 'custom') { q.set('from', dateFrom.value); q.set('to', dateTo.value); }
      else if (!isDefault.value) q.set('p', period.value);
      return q;
    }

    choose(byDefault);
    if (opts.read !== false) readQuery(new URLSearchParams(location.search));
    return { period, dateFrom, dateTo, quickButtons, label, isDefault, since, startOf, setPeriod, setCustomRange, choose, reset: () => choose(byDefault), readQuery, writeQuery };
  }

  /**
   * useChoices — the other choices of a page kept in its address.
   * defs: { name in the address: [ref, allowed values] }; the value the ref has at first is the usual one.
   */
  function useChoices(defs) {
    const all = Object.entries(defs).map(([name, [r, of]]) => ({ name, r, of, usual: r.value })), asked = new URLSearchParams(location.search);
    // « - » in the address is the choice of nothing.
    for (const c of all) { const v = asked.get(c.name) === '-' ? '' : asked.get(c.name); if (c.of.includes(v)) c.r.value = v; }
    return {
      isDefault: computed(() => all.every(c => c.r.value === c.usual)),
      reset: () => { for (const c of all) c.r.value = c.usual; },
      writeQuery: q => { for (const c of all) if (c.r.value !== c.usual) q.set(c.name, c.r.value || '-'); return q; },
      refs: all.map(c => c.r),
    };
  }

  /** The choices of a page in its address: it can be reloaded, sent, and found again with « Back ». */
  function keepInAddress(q, push = false) {
    const s = q.toString(), url = location.pathname + (s ? '?' + s : '') + location.hash;
    if (url !== location.pathname + location.search + location.hash) history[push ? 'pushState' : 'replaceState'](push ? {} : history.state, '', url);
  }

  /**
   * useFilterConfidence — slider + editable percentage.
   * @param {Object} opts
   * @param {number} opts.default  - initial value 0-1 (default: BIRD_CONFIG.defaultConfidence)
   * @param {Function} opts.onChange
   */
  function useFilterConfidence(opts = {}) {
    const confidence  = ref(opts.default != null ? opts.default : BIRD_CONFIG.defaultConfidence);
    const confEditing = ref(false);
    const confEditVal = ref(Math.round(confidence.value * 100));
    const confInput   = ref(null); // template ref

    function startEdit() {
      confEditVal.value = Math.round(confidence.value * 100);
      confEditing.value = true;
      nextTick(() => { if (confInput.value) { confInput.value.select(); } });
    }
    function commitEdit() {
      let v = parseInt(confEditVal.value, 10);
      if (isNaN(v)) v = 0;
      v = Math.max(0, Math.min(100, v));
      confidence.value  = v / 100;
      confEditing.value = false;
      if (opts.onChange) opts.onChange();
    }

    return { confidence, confEditing, confEditVal, confInput, startEdit, commitEdit };
  }

  /**
   * useFilterSpecies — multi-select or search-only species filter.
   * @param {Object} opts
   * @param {import('vue').Ref} opts.source  - ref to [{name, sci, count}]
   * @param {Function} opts.spName           - translation function (comName, sciName) → string
   * @param {Function} opts.onChange
   */
  function useFilterSpecies(opts = {}) {
    const selectedSpecies = ref([]);
    const speciesSearch   = ref('');

    const filteredList = computed(() => {
      const src = opts.source ? opts.source.value : [];
      if (!speciesSearch.value.trim()) return src;
      const spN = opts.spName || ((n) => n), found = U.finder(speciesSearch.value);
      return src.filter(s => found(spN(s.name, s.sci), s.name, s.sci));
    });

    const allSelected = computed(() =>
      opts.source && opts.source.value.length > 0 &&
      selectedSpecies.value.length === opts.source.value.length
    );

    function toggleAll() {
      if (allSelected.value) {
        selectedSpecies.value = [];
      } else {
        selectedSpecies.value = (opts.source ? opts.source.value : []).map(s => s.name);
      }
      if (opts.onChange) opts.onChange();
    }

    function toggleSpecies(name) {
      const idx = selectedSpecies.value.indexOf(name);
      if (idx >= 0) selectedSpecies.value.splice(idx, 1);
      else selectedSpecies.value.push(name);
      if (opts.onChange) opts.onChange();
    }

    function removeSpecies(name) {
      const idx = selectedSpecies.value.indexOf(name);
      if (idx >= 0) selectedSpecies.value.splice(idx, 1);
      if (opts.onChange) opts.onChange();
    }

    return { selectedSpecies, speciesSearch, filteredList, allSelected, toggleAll, toggleSpecies, removeSpecies };
  }

  /**
   * buildWhereClause — shared SQL WHERE builder.
   * @param {Object} filters
   * @param {string[]} filters.species    - Com_Name list (empty = no filter)
   * @param {string}   filters.dateFrom
   * @param {string}   filters.dateTo
   * @param {number}   filters.confidence - 0-1
   * @param {string[]} filters.extraWhere - additional raw clauses
   * @param {any[]}    filters.extraParams
   * @returns {{ where: string, params: any[] }}
   */
  function buildWhereClause(filters = {}) {
    const clauses = ['1=1'];
    const params  = [];
    if (filters.species && filters.species.length) {
      if (filters.species.length === 1) {
        clauses.push('Com_Name = ?'); params.push(filters.species[0]);
      } else {
        clauses.push('Com_Name IN (' + filters.species.map(() => '?').join(',') + ')');
        params.push(...filters.species);
      }
    }
    if (filters.dateFrom) { clauses.push('Date >= ?'); params.push(filters.dateFrom); }
    if (filters.dateTo)   { clauses.push('Date <= ?'); params.push(filters.dateTo); }
    { const c = filters.confidence > 0 ? filters.confidence : (filters.noConfidenceDefault ? 0 : BIRD_CONFIG.defaultConfidence); if (c > 0) { clauses.push('Confidence >= ?'); params.push(c); } }
    if (filters.extraWhere) {
      for (let i = 0; i < filters.extraWhere.length; i++) {
        clauses.push(filters.extraWhere[i]);
      }
    }
    if (filters.extraParams) params.push(...filters.extraParams);
    return { where: clauses.join(' AND '), params };
  }

  // ── Composant PibirdShell ─────────────────────────────────────────────────
  // Encapsule le header, la navigation, les switchers thème/langue et le <main>.
  // Usage : <birdash-shell page="species"> … contenu … </birdash-shell>
  // ── Model display names ────────────────────────────────────────────────
  const MODEL_LABELS = {
    'BirdNET_GLOBAL_6K_V2.4_Model_FP16':           'BirdNET V2.4',
    'BirdNET_GLOBAL_6K_V2.4_Model_FP32':           'BirdNET V2.4',
    'BirdNET_GLOBAL_6K_V2.4_MData_Model_FP16':     'BirdNET V2.4 MData',
    'BirdNET_GLOBAL_6K_V2.4_MData_Model_V2_FP16':  'BirdNET V2.4 MData V2',
    'BirdNET_6K_GLOBAL_MODEL':                      'BirdNET V1',
    'BirdNET_V3.0_Global_12K_FP16_pruned':          'BirdNET V3.0',
    'BirdNET_V3.0_Global_12K_FP16':                 'BirdNET V3.0',
    'Perch_v2':                                     'Perch V2',
    'Perch_v2_int8':                                'Perch V2 INT8',
    'perch_v2_original':                            'Perch V2 FP32',
    'perch_v2_fp16':                                'Perch V2 FP16',
    'perch_v2_dynint8':                             'Perch V2 INT8',
  };

  const PibirdShell = {
    props: {
      page:  { type: String, default: '' },
      title: { type: String, default: '' },
    },
    setup(props) {
      const { lang, t, setLang, langs } = useI18n();
      const { theme, themes } = useTheme();
      const { navItems, navSections, siteName, brandName, siteElev, siteCoords } = useNav(props.page);
      const { toasts, showToast, undoToast } = useToast();
      const task = Vue.reactive(useTasks(t, showToast));
      // Open the section containing the current page by default
      const openSection = ref(-1); // dropdown closed by default
      const hoverSection = ref(-1);
      function navSectionClick(si) {
        if (openSection.value === si) { openSection.value = -1; return; }
        openSection.value = si;
      }
      function navGo(file) { window.location.href = file; }
      // The model link of the header: on the settings page itself the address
      // does not change, so the page is asked to show the model card instead.
      function showModel(e) {
        if (currentPage !== 'settings') return;
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('birdash:show-model'));
      }
      // Close dropdown when clicking outside
      if (typeof document !== 'undefined') {
        document.addEventListener('click', (e) => {
          if (!e.target.closest('.nav-section-wrap')) openSection.value = -1;
        });
        document.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return;
          openSection.value = -1;
          // The keyboard goes back to the button of what closes.
          const back = open => { const b = document.querySelector(open); if (b && b.parentElement.contains(document.activeElement)) b.focus(); };
          if (bellOpen.value) { back('[data-testid=header-notifications]'); bellOpen.value = false; }
          if (langOpen.value) { back('[data-testid=header-lang-toggle]'); langOpen.value = false; }
        });
        // A click in a frame (the terminal, a map) never reaches this page:
        // the menu would stay open above it. Its focus leaving the page does.
        window.addEventListener('blur', () => {
          setTimeout(() => { if (document.activeElement && document.activeElement.tagName === 'IFRAME') openSection.value = -1; });
        });
      }
      const { spName, spNamesReady }    = useSpeciesNames();
      const langOpen = ref(false);
      const themeOpen = ref(false);
      const currentLang = computed(() => langs.find(l => l.code === lang.value) || langs[0]);
      const langDraft = computed(() => LANGS_DRAFT.includes(lang.value));
      const currentTheme = computed(() => themes.find(th => th.id === theme.value) || themes[0]);
      // App version shown in the header sub-brand. Fetched once from
      // /api/update-status (which calls git describe). Updated when the
      // user applies an update via the dashboard.
      const appVersion = ref('');
      // The same answer feeds the update banner below (one request, not two).
      const _firstUpdateStatus = _ssApply(`${BIRD_CONFIG.apiUrl}/update-status`, (d) => {
        if (d && d.currentVersion) appVersion.value = d.currentVersion;
      });
      window.addEventListener('birdash:settings-changed', () => {
        fetch(`${BIRD_CONFIG.apiUrl}/update-status?refresh=1`).then(r => r.json()).then(d => {
          if (d && d.currentVersion) appVersion.value = d.currentVersion;
        }).catch(() => {});
      });

      // ── Release notes (window behind the version number) ──────────────
      const notes = reactive({ open: false, versions: [], current: '', selected: '', date: '', html: '', loading: false, error: false });
      const _notesHtml = new Map();
      async function _notesGet(query) {
        const r = await fetch(`${BIRD_CONFIG.apiUrl}/changelog${query}`);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }
      async function openNotes() {
        drawerOpen.value = false;
        notes.open = true;
        try {
          // Asked again each time: an update may have landed since.
          const d = await _notesGet('');
          notes.versions = d.versions;
          notes.current = d.current;
          const known = v => d.versions.some(x => x.version === v);
          await selectNotes(known(d.current) ? d.current : (d.versions[0] || {}).version);
        } catch { notes.error = true; }
      }
      function closeNotes() {
        notes.open = false;
      }
      async function selectNotes(version) {
        if (!version) return;
        notes.selected = version;
        notes.error = false;
        const meta = notes.versions.find(v => v.version === version) || {};
        notes.date = meta.date ? U.dateWords(new Date(meta.date + 'T12:00:00'), lang.value, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
        try {
          if (!_notesHtml.has(version)) {
            notes.loading = true;
            _notesHtml.set(version, (await _notesGet('?version=' + encodeURIComponent(version))).html);
          }
          // A slower answer must not replace a version picked since.
          if (notes.selected === version) notes.html = _notesHtml.get(version);
        } catch { if (notes.selected === version) notes.error = true; }
        if (notes.selected === version) notes.loading = false;
        nextTick(() => document.querySelector('.rn-body')?.scrollTo(0, 0));
      }

      const modelName = ref('');
      function refreshModelBadge(e) {
        sharedJson('/settings', { fresh: !!e }).then(conf => {
          if (!conf) return;
          const raw = conf.MODEL || '';
          const primary = MODEL_LABELS[raw] || raw.replace(/_/g, ' ');
          if (conf.DUAL_MODEL_ENABLED === '1' && conf.SECONDARY_MODEL) {
            const sec = MODEL_LABELS[conf.SECONDARY_MODEL] || conf.SECONDARY_MODEL.replace(/_/g, ' ');
            modelName.value = primary + ' + ' + sec;
          } else {
            modelName.value = primary;
          }
        }).catch(() => {});
      }
      refreshModelBadge();
      // Re-fetch when settings.html saves (model change, site name, etc.)
      window.addEventListener('birdash:settings-changed', refreshModelBadge);

      // ── Global search bar ──────────────────────────────────────────────
      const searchQuery = ref('');
      const searchOpen = ref(false);
      const searchExpanded = ref(false);
      const searchHighlight = ref(-1);
      const searchInputRef = ref(null);
      const dbSpecies = ref([]);

      // Load species list from DB once
      U.birdQuery('SELECT DISTINCT Com_Name, Sci_Name FROM active_detections ORDER BY Com_Name')
        .then(rows => { dbSpecies.value = rows; })
        .catch(() => {});

      // Parse date from search query (e.g. "3 avril", "03/04", "2026-04-03")
      const _months = {
        jan:1,fev:2,fév:2,feb:2,mar:3,avr:4,apr:4,mai:5,may:5,jun:6,juin:6,jul:7,juil:7,
        aug:8,aou:8,aoû:8,sep:9,oct:10,nov:11,dec:12,déc:12
      };
      function _parseDate(q) {
        // YYYY-MM-DD
        let m = q.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (m) return `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
        // DD/MM or DD/MM/YYYY
        m = q.match(/(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?/);
        if (m) { const y = m[3] ? (m[3].length===2 ? '20'+m[3] : m[3]) : new Date().getFullYear(); return `${y}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`; }
        // "3 avril" or "avril 3"
        m = q.match(/(\d{1,2})\s+([a-zéûô]+)/i) || q.match(/([a-zéûô]+)\s+(\d{1,2})/i);
        if (m) {
          const day = m[1].match(/\d/) ? m[1] : m[2];
          const mon = m[1].match(/\d/) ? m[2] : m[1];
          const mk = mon.toLowerCase().substring(0,3);
          if (_months[mk]) return `${new Date().getFullYear()}-${String(_months[mk]).padStart(2,'0')}-${day.padStart(2,'0')}`;
        }
        return null;
      }

      const searchResults = computed(() => {
        const q = (searchQuery.value || '').trim().toLowerCase();
        if (!q) return [];
        const results = [];

        // Check for date in query
        const parsedDate = _parseDate(q);
        if (parsedDate) {
          const dateLabel = U.dateWords(new Date(parsedDate+'T12:00:00'), _lang.value, {weekday:'long',day:'numeric',month:'long'});
          results.push({ type:'date', date: parsedDate, displayName: '📆 ' + dateLabel, comName: '' });
        }

        // Species search (filter out date tokens)
        const speciesQ = parsedDate ? q.replace(/\d{4}-\d{2}-\d{2}|\d{1,2}[\/.\s]\d{1,2}([\/.\s]\d{2,4})?|\d{1,2}\s+[a-zéûô]+|[a-zéûô]+\s+\d{1,2}/gi, '').trim() : q;
        const seen = new Set(), found = U.finder(speciesQ || q);
        for (const row of dbSpecies.value) {
          const com = row.Com_Name || '';
          const sci = row.Sci_Name || '';
          const translated = spName(com, sci);
          if (found(translated, com, sci)) {
            const key = sci || com;
            if (!seen.has(key)) {
              seen.add(key);
              const r = { type:'species', comName: com, sciName: sci, displayName: translated };
              if (parsedDate) { r.type = 'species+date'; r.date = parsedDate; r.displayName += ' 📆'; }
              results.push(r);
              if (results.length >= 8) break;
            }
          }
        }
        return results;
      });

      function onSearchInput() {
        searchOpen.value = searchQuery.value.trim().length > 0;
        searchHighlight.value = -1;
      }

      function selectSearchResult(result) {
        if (result.type === 'date') {
          window.location.href = 'calendar.html?date=' + result.date;
        } else if (result.type === 'species+date') {
          window.location.href = 'calendar.html?date=' + result.date + '&species=' + encodeURIComponent(result.comName);
        } else {
          window.location.href = speciesHref(result.comName, result.sciName);
        }
      }

      function onSearchKeydown(e) {
        const results = searchResults.value;
        if (e.key === 'Escape') {
          searchOpen.value = false;
          searchQuery.value = '';
          searchExpanded.value = false;
          e.target.blur();
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          searchHighlight.value = Math.min(searchHighlight.value + 1, results.length - 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          searchHighlight.value = Math.max(searchHighlight.value - 1, -1);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (searchHighlight.value >= 0 && searchHighlight.value < results.length) {
            selectSearchResult(results[searchHighlight.value]);
          } else if (results.length === 1) {
            selectSearchResult(results[0]);
          }
        }
      }

      function closeSearch() {
        searchOpen.value = false;
        searchExpanded.value = false;
        searchQuery.value = '';
        searchHighlight.value = -1;
      }

      function toggleMobileSearch() {
        searchExpanded.value = !searchExpanded.value;
        if (searchExpanded.value) {
          nextTick(() => {
            const inp = document.querySelector('.gSearch-input');
            if (inp) inp.focus();
          });
        } else {
          closeSearch();
        }
      }

      // ── Unified notification bell (3 severity levels) ──────────────
      const bellOpen = ref(false);
      const bellCritical = ref([]);
      const bellWarning = ref([]);
      const bellBirds = ref([]);

      // Track seen state via content hash — detects when items change even
      // if the count stays the same (e.g. "19 to review" → "25 to review")
      const bellSeenHash = ref({
        critical: localStorage.getItem('birdash_bell_hash_critical') || '',
        warning:  localStorage.getItem('birdash_bell_hash_warning')  || '',
        birds:    localStorage.getItem('birdash_bell_hash_birds')    || '',
      });
      function _bellHash(items) {
        return items.map(i => (i.text || '') + (i.sub || '')).join('|');
      }
      const bellUnseenCritical = computed(() => bellCritical.value.length > 0 && _bellHash(bellCritical.value) !== bellSeenHash.value.critical ? bellCritical.value.length : 0);
      const bellUnseenWarning  = computed(() => bellWarning.value.length  > 0 && _bellHash(bellWarning.value)  !== bellSeenHash.value.warning  ? bellWarning.value.length  : 0);
      const bellUnseenBirds    = computed(() => bellBirds.value.length    > 0 && _bellHash(bellBirds.value)    !== bellSeenHash.value.birds    ? bellBirds.value.length    : 0);
      const bellUnseen = computed(() => bellUnseenCritical.value + bellUnseenWarning.value + bellUnseenBirds.value);

      // Colour of the dot: the most serious notice not seen yet.
      const bellSeverity = computed(() => (bellUnseenCritical.value ? 'critical' : bellUnseenWarning.value ? 'warning' : 'birds'));
      // The number is what waits to be checked, as in the menu and on the review
      // page, and stays until it is done; what is new only lights the dot.
      const reviewCount = ref(0);
      function refreshReviewCount(e) {
        sharedJson(`/flagged-detections?dateFrom=${U.daysAgo(6)}&dateTo=${U.localDateStr()}&limit=1`, { fresh: !!e })
          .then(d => { if (d) reviewCount.value = d.unreviewed || 0; }).catch(() => {});
      }
      refreshReviewCount();
      window.addEventListener('birdash:review-changed', refreshReviewCount);
      const reviewText = n => t(n === 1 ? 'bell_review_one' : 'bell_review', { n: Number(n).toLocaleString(lang.value) });
      const bellTitle = computed(() => [t('notifications'), reviewCount.value ? reviewText(reviewCount.value) : '', bellUnseen.value ? t('bell_unseen', { n: bellUnseen.value }) : ''].filter(Boolean).join(', '));

      // ── Source 1: birds — green: the news of the day, as on the home page ──
      const NEWS_ICON = { first: 'sparkles', back: 'refresh-cw', rare: 'gem', season: 'alert-triangle', record: 'trending-up' };
      function loadBirdsAlerts() {
        sharedJson('/home/news').then(d => {
          bellBirds.value = ((d && d.news) || []).filter(x => x.latest === d.date).slice(0, 12).map(x => ({
            icon: NEWS_ICON[x.kind] || 'bell', text: spName(x.com, x.sci) || x.com,
            sub: t('home_k_' + x.kind, { n: x.kind === 'record' ? x.times.length : x.away, d: 30 }),
            href: speciesHref(x.com, x.sci),
          }));
        }).catch(() => {});
      }
      loadBirdsAlerts();

      // ── Source 2: critical alerts (update + system) ─────────────────
      function refreshCritical() {
        const items = [];
        // Update available
        if (updateInfo.value && updateInfo.value.hasUpdate && !updateInfo.value.snoozed) {
          items.push({
            icon: 'arrow-up-circle',
            text: t('bell_update_available'),
            sub: 'v' + (updateInfo.value.latestVersion || updateInfo.value.latestShort),
            click: 'openUpdateModal',
          });
        }
        // Nothing is analysed or recorded any more, or far too late.
        sharedJson('/analysis-status').then(d => {
          if (d && (d.state === 'engine' || d.state === 'recorder')) {
            items.push({ icon: 'alert-circle', text: t('lv_h_' + d.state), sub: d.backlog ? t('lv_waiting', { n: d.backlog, d: Math.round(d.lagSecs / 60) + ' min' }) : '', href: 'dashboard.html' });
          } else if (d && d.lagSecs > 300) {
            items.push({
              icon: 'alert-circle',
              text: t('bell_pipeline_blocked'),
              sub: t('lv_waiting', { n: d.backlog, d: Math.floor(d.lagSecs / 60) + ' min' }),
              href: 'dashboard.html',
            });
          }
          bellCritical.value = items;
        }).catch(() => { bellCritical.value = items; });
      }

      // ── Source 3: warnings (backlog/lag) ────────────────────────────
      function refreshWarning() {
        const items = [];
        sharedJson('/analysis-status')
          .then(d => {
            if (d && d.state !== 'engine' && d.state !== 'recorder' && d.lagSecs > 90 && d.lagSecs <= 300) {
              items.push({
                icon: 'clock',
                text: t('bell_pipeline_slow'),
                sub: t('lv_waiting', { n: d.backlog, d: d.lagSecs < 120 ? d.lagSecs + ' s' : Math.floor(d.lagSecs / 60) + ' min' }),
                href: 'dashboard.html',
              });
            }
            bellWarning.value = items;
          }).catch(() => { bellWarning.value = items; });
      }

      function refreshAllAlerts() {
        refreshCritical();
        refreshWarning();
        refreshReviewCount();
      }
      // Coming back to a tab left open: another page may have answered.
      document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshReviewCount(true); });
      // Initial + periodic refresh
      setTimeout(refreshAllAlerts, 1500);
      setInterval(refreshAllAlerts, 5 * 60 * 1000); // 5 min
      setInterval(loadBirdsAlerts, 10 * 60 * 1000); // 10 min

      function toggleBell() {
        bellOpen.value = !bellOpen.value;
        if (bellOpen.value) {
          // Mark all as seen by storing content hash
          bellSeenHash.value = {
            critical: _bellHash(bellCritical.value),
            warning:  _bellHash(bellWarning.value),
            birds:    _bellHash(bellBirds.value),
          };
          localStorage.setItem('birdash_bell_hash_critical', bellSeenHash.value.critical);
          localStorage.setItem('birdash_bell_hash_warning',  bellSeenHash.value.warning);
          localStorage.setItem('birdash_bell_hash_birds',    bellSeenHash.value.birds);
        }
      }
      function bellItemClick(item) {
        if (item.click === 'openUpdateModal') { document.querySelector('[data-testid=header-notifications]').focus(); openUpdateModal(); bellOpen.value = false; }
      }

      const currentPage = props.page;

      // ── Update detection (git-based, server-side snooze) ─────────────
      // Polls /api/update-status which compares the locally checked-out
      // commit to git ls-remote origin/main and returns categorized
      // commit metadata. Snooze (defer / skip) lives server-side in
      // config/update-state.json so it's consistent across browsers.
      const updateInfo = ref({
        currentShort: '', latestShort: '',
        hasUpdate: false, snoozed: false,
        commitsBehind: 0, changes: [],
      });
      const updateModalOpen = ref(false);
      const updateApplying = ref(false);
      const updateProgress = ref(null);   // {state, step, detail, newCommit?, previousCommit?}
      const updateLog = ref('');           // tail of config/update.log on failure
      const updateShowLog = ref(false);    // toggle log visibility
      let _updatePollTimer = null;

      async function fetchUpdateStatus(force) {
        try {
          const url = `${BIRD_CONFIG.apiUrl}/update-status` + (force ? '?refresh=1' : '');
          const r = await fetch(url);
          const d = await r.json();
          if (d && !d.error) updateInfo.value = d;
        } catch {}
      }
      _firstUpdateStatus.then(d => { if (d && !d.error) updateInfo.value = d; });

      const showUpdateBanner = computed(() =>
        updateInfo.value.hasUpdate && !updateInfo.value.snoozed && !updateApplying.value
      );

      // ── Passwordless sudo bootstrap (self-heal for fresh installs) ─────────
      const sudoStatus = ref({ ok: true, user: '' });
      const sudoModalOpen = ref(false);
      const sudoPassword = ref('');
      const sudoSubmitting = ref(false);
      const sudoError = ref('');
      const sudoSuccess = ref(false);
      async function fetchSudoStatus() {
        // Cache the healthy result for the session: skip the network round-trip
        // on every page navigation. We only re-probe if we haven't confirmed
        // sudo is OK yet — broken installs keep probing on each page load so
        // the banner reflects reality if the user fixes things in another tab.
        try {
          const cached = sessionStorage.getItem('birdash_sudo_ok');
          if (cached === '1') return;
        } catch {}
        try {
          const r = await fetch(`${BIRD_CONFIG.apiUrl}/system/sudo-check`);
          if (!r.ok) {
            // Older server doesn't have this route (typical during the
            // bootstrap window where new static JS is served but the Node
            // process hasn't restarted yet). Cache so we don't spam the
            // console with 404s on every page navigation this session.
            try { sessionStorage.setItem('birdash_sudo_ok', '1'); } catch {}
            return;
          }
          const d = await r.json();
          if (d && typeof d.ok === 'boolean') {
            sudoStatus.value = d;
            if (d.ok) { try { sessionStorage.setItem('birdash_sudo_ok', '1'); } catch {} }
          }
        } catch {}
      }
      fetchSudoStatus();
      const showSudoBanner = computed(() => !sudoStatus.value.ok);
      function openSudoModal() {
        sudoPassword.value = '';
        sudoError.value = '';
        sudoSuccess.value = false;
        sudoModalOpen.value = true;
      }
      function closeSudoModal() {
        sudoModalOpen.value = false;
        sudoPassword.value = '';
        sudoError.value = '';
      }
      async function submitSudoConfig() {
        if (!sudoPassword.value || sudoSubmitting.value) return;
        sudoSubmitting.value = true;
        sudoError.value = '';
        try {
          const r = await fetch(`${BIRD_CONFIG.apiUrl}/system/configure-sudo`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...BIRDASH.authHeaders() },
            body: JSON.stringify({ password: sudoPassword.value }),
          });
          const d = await r.json().catch(() => ({}));
          sudoPassword.value = '';
          if (r.ok && d.ok) {
            sudoSuccess.value = true;
            await fetchSudoStatus();
            setTimeout(() => { sudoModalOpen.value = false; sudoSuccess.value = false; }, 1500);
          } else {
            sudoError.value = d.error === 'wrong_password' ? 'wrong_password' : 'server_error';
          }
        } catch (e) {
          sudoError.value = 'server_error';
        } finally {
          sudoSubmitting.value = false;
        }
      }

      function openUpdateModal() { updateModalOpen.value = true; }
      // '#update' is no page: the window of the update, with where it stands.
      async function openTask(e, href) {
        if (href !== '#update') return;
        e.preventDefault(); task.close(); openUpdateModal();
        if (_updatePollTimer) return;
        try {
          const p = await (await fetch(`${BIRD_CONFIG.apiUrl}/update-status?progress=1`)).json();
          if (p.state === 'idle') return;
          updateProgress.value = p;
          if (p.state === 'running') _startProgressPoll(); else if (p.state === 'failed') _fetchUpdateLog();
        } catch { /* the station restarts */ }
      }
      function closeUpdateModal() { updateModalOpen.value = false; }

      async function _snoozeUpdate(action, days) {
        try {
          const r = await fetch(`${BIRD_CONFIG.apiUrl}/update-snooze`, {
            method: 'POST', headers: BIRDASH.authHeaders(),
            body: JSON.stringify({ action, days }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
          await fetchUpdateStatus();
          updateModalOpen.value = false;
        } catch (e) {
          console.error('snooze:', e);
        }
      }
      function deferUpdate(days) { return _snoozeUpdate('defer', days || 1); }
      function skipUpdate()      { return _snoozeUpdate('skip'); }

      // Shared progress polling — used by apply, force-update, and rollback.
      function _startProgressPoll() {
        let consecutiveErrors = 0;
        _updatePollTimer = setInterval(async () => {
          try {
            const r = await fetch(`${BIRD_CONFIG.apiUrl}/update-status?progress=1`);
            const d = await r.json();
            consecutiveErrors = 0;
            updateProgress.value = d;
            if (d.state === 'done' || d.state === 'failed') {
              clearInterval(_updatePollTimer); _updatePollTimer = null;
              if (d.state === 'done') {
                await fetchUpdateStatus(true);
                // Auto-reload after 2s so the user gets the new code.
                // The old JS is still in memory — any UI shown here is
                // from the pre-update code. A brief "success" flash then
                // reload ensures the user sees the new version.
                setTimeout(() => location.reload(), 2000);
              } else {
                _fetchUpdateLog();
              }
            }
          } catch (e) {
            consecutiveErrors++;
            // Tolerate up to ~60s of network errors (birdash restart)
            if (consecutiveErrors > 40) {
              clearInterval(_updatePollTimer); _updatePollTimer = null;
              updateProgress.value = { state: 'failed', step: 'poll', detail: 'Lost contact with backend' };
              _fetchUpdateLog();
            } else {
              updateProgress.value = { state: 'restarting', step: 'restart', detail: 'Backend redémarre…' };
            }
          }
        }, 1500);
      }

      async function _fetchUpdateLog() {
        try {
          const r = await fetch(`${BIRD_CONFIG.apiUrl}/update-log`);
          if (r.ok) updateLog.value = await r.text();
        } catch {}
      }

      async function applyUpdate(force) {
        if (updateApplying.value) return;
        updateApplying.value = true;
        updateLog.value = '';
        updateShowLog.value = false;
        updateProgress.value = { state: 'starting', step: 'request', detail: '...' };
        try {
          const r = await fetch(`${BIRD_CONFIG.apiUrl}/apply-update`, {
            method: 'POST', headers: BIRDASH.authHeaders(),
            body: JSON.stringify({ force: !!force }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || d.error) throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { code: d.code });
        } catch (e) {
          updateProgress.value = { state: 'failed', step: 'request', detail: e.message, code: e.code };
          updateApplying.value = false;
          return;
        }
        _startProgressPoll();
      }

      function forceUpdate() { return applyUpdate(true); }

      async function rollbackUpdate() {
        const prev = updateProgress.value && updateProgress.value.previousCommit;
        if (!prev || updateApplying.value) return;
        updateApplying.value = true;
        updateLog.value = '';
        updateShowLog.value = false;
        updateProgress.value = { state: 'starting', step: 'rollback', detail: '...' };
        try {
          const r = await fetch(`${BIRD_CONFIG.apiUrl}/rollback-update`, {
            method: 'POST', headers: BIRDASH.authHeaders(),
            body: JSON.stringify({ commit: prev }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
        } catch (e) {
          updateProgress.value = { state: 'failed', step: 'rollback', detail: e.message };
          updateApplying.value = false;
          return;
        }
        _startProgressPoll();
      }

      // Can we offer rollback? Only if we know the previous commit.
      const canRollback = computed(() => {
        const p = updateProgress.value;
        return p && p.previousCommit && !p.returned && (p.state === 'failed' || p.state === 'done');
      });

      function reloadAfterUpdate() {
        location.reload();
      }

      function progressLabel(progress) {
        if (!progress) return t('update_starting');
        const { state, step, newCommit } = progress;
        if (state === 'done') {
          return newCommit
            ? t('update_done_version', { v: newCommit })
            : t('update_done');
        }
        if (state === 'failed') return t('update_failed');
        if (state === 'restarting') return t('update_restarting');
        const stepMap = {
          'starting':              'update_step_starting',
          'request':               'update_step_starting',
          'rollback':              'update_step_rollback',
          'Fetching origin/main':  'update_step_fetching',
          'Updating':              'update_step_downloading',
          'Rolling back to':       'update_step_rollback',
          'Going back to':         'update_step_rollback',
          'Saving the databases':  'update_step_saving',
          'Running migrations':    'update_step_migrating',
          'Installing Node dependencies': 'update_step_npm',
          'Syncing Python dependencies':  'update_step_pip',
          'Restarting birdash':    'update_restarting',
          'Restarting birdengine': 'update_restarting',
          'complete':              'update_done',
          'up-to-date':            'update_already_uptodate',
        };
        const key = stepMap[step] || Object.entries(stepMap).find(([k]) => step && step.startsWith(k))?.[1];
        return key ? t(key) : (step || t('update_starting'));
      }

      /** Why it failed, in the visitor's language when the script gave a code. */
      function updateWhy(p) {
        const key = 'update_err_' + p.code, txt = p.code ? t(key) : key;
        return txt === key ? p.detail || '' : txt;
      }
      // Forcing only helps when files of the station differ from those of GitHub.
      const canForce = computed(() => !updateProgress.value || !updateProgress.value.code || ['dirty', 'diverged'].includes(updateProgress.value.code));

      function dismissUpdateProgress() {
        if (_updatePollTimer) { clearInterval(_updatePollTimer); _updatePollTimer = null; }
        updateApplying.value = false;
        updateProgress.value = null;
        updateLog.value = '';
        updateShowLog.value = false;
        updateModalOpen.value = false;
      }

      const updateGroupedChanges = computed(() => {
        const groups = {
          feat: { icon: 'sparkles', label: t('update_cat_feat'), commits: [] },
          fix:  { icon: 'wrench',   label: t('update_cat_fix'),  commits: [] },
          perf: { icon: 'zap',      label: t('update_cat_perf'), commits: [] },
          refactor: { icon: 'settings', label: t('update_cat_refactor'), commits: [] },
          docs: { icon: 'file-text', label: t('update_cat_docs'), commits: [] },
          test: { icon: 'check-circle', label: t('update_cat_test'), commits: [] },
          chore:{ icon: 'archive',  label: t('update_cat_chore'), commits: [] },
          other:{ icon: 'plus',     label: t('update_cat_other'), commits: [] },
        };
        for (const c of (updateInfo.value.changes || [])) {
          const key = groups[c.type] ? c.type : 'other';
          groups[key].commits.push(c);
        }
        return Object.values(groups).filter(g => g.commits.length > 0);
      });

      // Bug report
      const bugReportOpen = ref(false);
      const bugReportForm = reactive({ title: '', description: '', attachLogs: true, sending: false, sent: false, error: '',
        issueUrl: '', filename: '', github: false, preview: '', previewLoading: false, previewError: '' });
      const bugReportEnabled = ref(false);
      _ssApply(`${BIRD_CONFIG.apiUrl}/bug-report/status`, (d) => { bugReportEnabled.value = !!d.enabled; bugReportForm.github = !!d.github; });

      // BirdWeather status — drives the header button visibility + URL.
      // Live from birdnet.conf (no restart needed when the user updates
      // BIRDWEATHER_ID in Settings → Station).
      const birdweatherStationId = ref('');
      _ssApply(`${BIRD_CONFIG.apiUrl}/birdweather/status`, (d) => { birdweatherStationId.value = d.stationId || ''; });

      // ── Auth status (for header badge + login/logout button) ─────────
      const authStatus = reactive({ mode: 'off', authenticated: false, user: null, configured: false, canWrite: true });
      async function refreshAuthStatus() {
        // Cached value lands sync so the login/logout button doesn't pop in
        // half a second after the rest of the header. 30 s TTL is short
        // enough that a fresh login from another tab is visible quickly.
        return _ssApply(`${BIRD_CONFIG.apiUrl}/auth/status`, (d) => Object.assign(authStatus, d), 30000);
      }
      refreshAuthStatus();
      async function logout() {
        try { await fetch(`${BIRD_CONFIG.apiUrl}/auth/logout`, { method: 'POST' }); } catch {}
        location.reload();
      }
      function gotoLogin() {
        const here = location.pathname + location.search + location.hash;
        location.href = `login.html?redirect=${encodeURIComponent(here)}`;
      }
      // What the station knows about itself, from the browser's side.
      function _bugClient() {
        return { browser: navigator.userAgent, page: location.pathname.split('/').pop() + location.search + location.hash,
                 screen: screen.width + 'x' + screen.height, lang: lang.value, version: appVersion.value, theme: theme.value };
      }
      // The diagnostic exactly as it will be sent (secrets masked by the station).
      async function loadBugPreview() {
        bugReportForm.previewLoading = true;
        bugReportForm.previewError = '';
        try {
          const r = await fetch(`${BIRD_CONFIG.apiUrl}/bug-report/preview`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ client: _bugClient(), withLogs: bugReportForm.attachLogs }) });
          const d = await r.json();
          if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
          bugReportForm.preview = d.text;
          bugReportForm.github = !!d.github;
        } catch (e) {
          bugReportForm.preview = '';
          bugReportForm.previewError = t('bug_report_preview_failed') + ' (' + e.message + ')';
        } finally {
          bugReportForm.previewLoading = false;
        }
      }
      function openBugReport() {
        Object.assign(bugReportForm, { title: '', description: '', attachLogs: true, sending: false, sent: false, error: '',
          issueUrl: '', filename: '', preview: '', previewError: '' });
        bugReportOpen.value = true;
        loadBugPreview();
      }
      function _downloadText(filename, text) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
        a.download = filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      function closeBugReport() { bugReportOpen.value = false; }
      async function submitBugReport() {
        bugReportForm.sending = true;
        bugReportForm.error = '';
        try {
          if (bugReportForm.previewLoading) {
            await new Promise(r => { const w = setInterval(() => { if (!bugReportForm.previewLoading) { clearInterval(w); r(); } }, 200); });
          }
          const res = await fetch(`${BIRD_CONFIG.apiUrl}/bug-report`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: bugReportForm.title, description: bugReportForm.description, diagnostic: bugReportForm.preview })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(t('bug_report_err_' + data.error) !== 'bug_report_err_' + data.error ? t('bug_report_err_' + data.error) : (data.error || 'HTTP ' + res.status));
          bugReportForm.sent = true;
          bugReportForm.issueUrl = data.method === 'github' ? data.url : '';
          if (data.method === 'file') {
            bugReportForm.filename = data.filename;
            bugReportForm.githubFailed = !!data.githubFailed;
            _downloadText(data.filename, data.text);
          }
        } catch (e) {
          bugReportForm.error = t('bug_report_failed') + ' ' + e.message;
        } finally {
          bugReportForm.sending = false;
        }
      }

      const drawerOpen = ref(false);
      function toggleDrawer() { drawerOpen.value = !drawerOpen.value; langOpen.value = false; }
      // The page behind stays where it is while the menu is open.
      watch(drawerOpen, on => document.documentElement.classList.toggle('menu-open', on));
      const phoneBar = [
        { id: 'overview', icon: 'home', label: 'nav_overview' }, { id: 'today', icon: 'calendar-days', label: 'nav_today' },
        { id: 'review', icon: 'check-circle', label: 'nav_review' }, { id: 'species', icon: 'bird', label: 'nav_species' },
      ];

      // ── Power management (restart-service / reboot / shutdown) ─────
      // Lives at the shell level so the power icon in the header can
      // open the modal from any page, not just settings.
      const power = Vue.reactive({
        modalOpen: false,
        step: 'choose',
        selected: null,
        countdown: 0,
        countdownMax: 5,
        sliderValue: 0,
        probed: false,
        available: { sudoReady: false },
        stationName: '',
        _timer: null,
        iconFor(a) { return a === 'restart-service' ? 'rotate-cw' : a === 'reboot' ? 'refresh-cw' : 'power'; },
        async open() {
          this.modalOpen = true;
          this.step = 'choose';
          this.selected = null;
          this.sliderValue = 0;
          try {
            const r = await fetch(`${BIRD_CONFIG.apiUrl}/power`);
            if (r.ok) this.available = await r.json();
          } catch { this.available = { sudoReady: false }; }
          this.probed = true;
          // Pull the station name from settings if it's cached, so the
          // modal header can say "Biloute" / "Mickey" instead of the
          // generic brand.
          try {
            const cfg = await sharedJson('/settings');
            this.stationName = (cfg && (cfg.SITE_NAME || cfg.SITE_BRAND)) || '';
          } catch { this.stationName = ''; }
        },
        close() { this._clearTimer(); this.modalOpen = false; },
        _clearTimer() { if (this._timer) { clearInterval(this._timer); this._timer = null; } },
        selectAction(action) {
          this.selected = action;
          if (action === 'shutdown') { this.step = 'confirm-slide'; this.sliderValue = 0; return; }
          this.step = 'confirm';
          this.countdownMax = action === 'restart-service' ? 5 : 10;
          this.countdown = this.countdownMax;
          this._timer = setInterval(() => {
            this.countdown -= 1;
            if (this.countdown <= 0) { this._clearTimer(); this.apply(); }
          }, 1000);
        },
        // Custom pointer-driven slider. Native <input type=range> with
        // opacity:0 is unreliable — the hit area collapses to the thumb,
        // which users can't see. This grabs the whole track.
        sliderDragging: false,
        _sliderHasMoved: false,
        _sliderStartX: 0,
        _sliderTrackEl: null,
        _onPointerMove: null,
        _onPointerUp: null,
        sliderBegin(ev) {
          ev.preventDefault();
          const track = ev.currentTarget;
          this._sliderTrackEl = track;
          this.sliderDragging = true;
          this._sliderHasMoved = false;
          this._sliderStartX = ev.clientX;
          track.setPointerCapture && track.setPointerCapture(ev.pointerId);
          // Don't jump to pointer on initial down — only on drag.
          this._onPointerMove = (e) => this.sliderUpdate(e);
          this._onPointerUp   = (e) => this.sliderEnd(e);
          track.addEventListener('pointermove', this._onPointerMove);
          track.addEventListener('pointerup',   this._onPointerUp);
          track.addEventListener('pointercancel', this._onPointerUp);
        },
        sliderUpdate(ev) {
          if (!this.sliderDragging || !this._sliderTrackEl) return;
          if (Math.abs(ev.clientX - this._sliderStartX) > 3) this._sliderHasMoved = true;
          const rect = this._sliderTrackEl.getBoundingClientRect();
          // Map thumb center to pointer, clamped so the thumb stays inside
          // the track (48px wide + 4px left/right padding = 52px reserve).
          const travel = rect.width - 52;
          const thumbLeft = Math.max(0, Math.min(travel, ev.clientX - rect.left - 24 - 4));
          this.sliderValue = travel > 0 ? (thumbLeft / travel) * 100 : 0;
        },
        sliderEnd(ev) {
          if (!this.sliderDragging) return;
          this.sliderDragging = false;
          const track = this._sliderTrackEl;
          if (track) {
            track.removeEventListener('pointermove', this._onPointerMove);
            track.removeEventListener('pointerup',   this._onPointerUp);
            track.removeEventListener('pointercancel', this._onPointerUp);
            try { track.releasePointerCapture && track.releasePointerCapture(ev.pointerId); } catch {}
          }
          this._sliderTrackEl = null;
          // Only fire if user actually dragged AND made it to the threshold.
          // This prevents a single tap near the right edge from shutting
          // the station down by accident.
          if (this._sliderHasMoved && this.sliderValue >= 95) { this.apply(); return; }
          const start = this.sliderValue;
          const t0 = performance.now();
          const tick = (now) => {
            const p = Math.min((now - t0) / 220, 1);
            this.sliderValue = start * (1 - p);
            if (p < 1) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        },
        cancel() { this._clearTimer(); this.step = 'choose'; this.sliderValue = 0; },
        async apply() {
          this.step = 'applying';
          try {
            await fetch(`${BIRD_CONFIG.apiUrl}/power`, {
              method: 'POST', headers: BIRDASH.authHeaders(),
              body: JSON.stringify({ action: this.selected }),
            });
          } catch { /* request may be cut short by the very action we triggered */ }
          this._pollHealth();
        },
        _pollHealth() {
          const started = Date.now();
          const MAX_MS = 180000;
          let sawOffline = false;
          const poll = async () => {
            if (!this.modalOpen) return;
            if (Date.now() - started > MAX_MS) return;
            let online;
            try { const r = await fetch(`${BIRD_CONFIG.apiUrl}/health`, { cache: 'no-store' }); online = r.ok; }
            catch { online = false; }
            if (!online) {
              if (!sawOffline) { sawOffline = true; this.step = 'offline'; }
            } else if (sawOffline && this.selected !== 'shutdown') {
              this.step = 'back';
              return;
            }
            setTimeout(poll, 2000);
          };
          setTimeout(poll, 1500);
        },
        reload() { window.location.reload(); },
      });

      // Expose openPower so child pages (e.g. the Settings → Station
      // 'Manage power' button) can trigger the shell-level modal.
      if (window.BIRDASH) window.BIRDASH.openPower = () => power.open();
      // Escape steps back, like the cross and the Cancel button: never during an action, nor over a report being written.
      const powerKey = () => { if (power.step === 'choose' || power.step === 'back') power.close(); else if (power.step.startsWith('confirm')) power.cancel(); };
      const bugMayClose = computed(() => bugReportForm.sent || !(bugReportForm.title + bugReportForm.description).trim());
      const migr = useMigrations(), migrTitle = computed(() => migr.fresh.value.slice(0, 3).map(e => migr.say(e, spName(e.com, e.sci))).join('\n'));
      return { asked: _asked, powerKey, bugMayClose, migr, migrTitle, undoToast, bellTitle, reviewText, task, openTask, lang, t, setLang, langs, theme, navItems, navSections, openSection, hoverSection, navSectionClick, navGo, showModel, siteName, siteElev, siteCoords, langOpen, themeOpen, currentLang, langDraft, currentTheme, modelName, currentPage, reviewCount, searchQuery, searchOpen, searchExpanded, searchHighlight, searchResults, onSearchInput, selectSearchResult, onSearchKeydown, closeSearch, toggleMobileSearch, bellOpen, bellCritical, bellWarning, bellBirds, bellUnseen, bellUnseenCritical, bellUnseenWarning, bellUnseenBirds, bellSeverity, toggleBell, bellItemClick, toasts, brandName, refreshReviewCount, drawerOpen, toggleDrawer, phoneBar, updateInfo, updateModalOpen, openUpdateModal, closeUpdateModal, showUpdateBanner, deferUpdate, skipUpdate, applyUpdate, forceUpdate, rollbackUpdate, canRollback, canForce, updateWhy, updateApplying, updateProgress, updateLog, updateShowLog, updateGroupedChanges, reloadAfterUpdate, dismissUpdateProgress, appVersion, notes, openNotes, closeNotes, selectNotes, progressLabel, bugReportOpen, bugReportForm, bugReportEnabled, openBugReport, closeBugReport, loadBugPreview, submitBugReport, power, authStatus, logout, gotoLogin, birdweatherStationId, sudoStatus, sudoModalOpen, sudoPassword, sudoSubmitting, sudoError, sudoSuccess, showSudoBanner, openSudoModal, closeSudoModal, submitSudoConfig };
    },
    directives: {
      'click-outside': {
        mounted(el, binding) {
          el._clickOutside = e => { if (!el.contains(e.target)) binding.value(); };
          document.addEventListener('click', el._clickOutside);
        },
        unmounted(el) { document.removeEventListener('click', el._clickOutside); }
      }
    },
    template: `
<div class="app-shell">
  <a href="#birdash-main" class="skip-link">{{t('header_skip_to_content')}}</a>
  <header class="app-header" role="banner">
    <div class="header-brand">
      <a href="overview.html" class="brand-home" tabindex="-1" aria-hidden="true"><img src="img/robin-logo.svg" class="brand-logo" alt=""></a>
      <div class="brand-text">
        <a href="overview.html" class="brand-name" :title="t('nav_overview')" data-testid="header-home">{{brandName}}</a>
        <span class="brand-sub">{{t('header_subtitle')}} · {{siteName}}<span v-if="siteCoords"> · {{siteCoords}}</span><span v-if="siteElev != null"> · {{t('header_alt')}} {{siteElev}} m</span><button v-if="appVersion" type="button" class="brand-version" @click="openNotes" :title="t('rn_open')" :aria-label="'v' + appVersion + ', ' + t('rn_open')" data-testid="header-version">v{{appVersion}}</button></span>
      </div>
    </div>
    <div class="header-right">
      <a v-if="modelName" class="brand-model" href="settings.html#detection" :title="t('header_model_title')" @click="showModel" data-testid="header-model-link">{{modelName}}</a>
      <!-- Global species search -->
      <div class="gSearch" :class="{ expanded: searchExpanded }" v-click-outside="closeSearch">
        <button class="gSearch-icon-btn" @click="toggleMobileSearch" :aria-label="t('search')" data-testid="header-search-toggle">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </button>
        <div class="gSearch-field">
          <svg class="gSearch-lens" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input class="gSearch-input" type="text"
                 :placeholder="t('search_placeholder')"
                 v-model="searchQuery"
                 @input="onSearchInput"
                 @keydown="onSearchKeydown"
                 @focus="searchOpen = searchQuery.trim().length > 0"
                 autocomplete="off" spellcheck="false"
                 data-testid="header-search-input">
          <button v-if="searchQuery" class="gSearch-clear" @click="searchQuery='';searchOpen=false;searchHighlight=-1" :aria-label="t('log_clear')" data-testid="header-search-clear">&times;</button>
        </div>
        <div class="gSearch-dropdown" v-show="searchOpen && searchResults.length" data-testid="header-search-results">
          <button v-for="(r, i) in searchResults" :key="r.sciName||r.comName"
                  class="gSearch-result" :class="{ highlighted: i === searchHighlight }"
                  @mousedown.prevent="selectSearchResult(r)"
                  @mouseenter="searchHighlight = i"
                  data-testid="header-search-result"
                  :data-sci="r.sciName">
            <span class="gSearch-rname">{{ r.displayName }}</span>
            <span class="gSearch-rsci">{{ r.sciName }}</span>
          </button>
        </div>
      </div>
      <!-- Auth indicator: visitor pill + login button OR username + logout (only when AUTH_MODE != off) -->
      <div v-if="authStatus.mode !== 'off'" class="hdr-auth">
        <span v-if="authStatus.authenticated" :title="t('auth_logged_in_as', {user: authStatus.user})"
              style="display:inline-flex;align-items:center;gap:.3rem;padding:.18rem .5rem;border-radius:10px;background:var(--viz-wash, rgba(52,211,153,.1));border:1px solid var(--viz-edge, rgba(52,211,153,.3));color:var(--accent-ink);font-size:.7rem;">
          <bird-icon name="user-check" :size="11"></bird-icon>{{authStatus.user}}
        </span>
        <span v-else style="display:inline-flex;align-items:center;gap:.3rem;padding:.18rem .5rem;border-radius:10px;background:var(--bg-deep);border:1px solid var(--border);color:var(--text-muted);font-size:.7rem;">
          <bird-icon name="eye" :size="11"></bird-icon>{{t('auth_anonymous')}}
        </span>
        <button v-if="authStatus.authenticated" class="hdr-bug-btn" @click="logout" :title="t('auth_logout')" data-testid="header-logout">
          <bird-icon name="log-out" :size="18"></bird-icon>
        </button>
        <button v-else class="hdr-bug-btn" @click="gotoLogin" :title="t('auth_sign_in')" data-testid="header-login">
          <bird-icon name="log-in" :size="18"></bird-icon>
        </button>
      </div>
      <!-- Long tasks: only there while one runs, and a few seconds after its end -->
      <div v-if="task.rows.length || task.justEnded" class="hdr-task" v-click-outside="task.close" @pointerenter="task.enter" @pointerleave="task.out" @keydown.esc="task.close">
        <button type="button" class="hdr-task-btn" :class="task.rows.length ? {'is-unknown': task.known === null} : 'is-' + task.justEnded.outcome" @click="task.toggle" :aria-expanded="task.open" :aria-label="task.label" data-testid="header-tasks">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><circle class="tk-bg" cx="12" cy="12" r="10"/><circle v-if="task.rows.length" class="tk-ring" cx="12" cy="12" r="10" pathLength="100" :style="{strokeDasharray: (task.known === null ? 28 : Math.max(3, task.known)) + ' 100'}"/></svg>
          <bird-icon :key="task.rows.length ? 'run' : 'end'" :name="task.rows.length ? 'loader' : task.justEnded.outcome === 'ok' ? 'check' : 'alert-triangle'" :size="13" class="tk-icon"></bird-icon>
          <span v-if="task.rows.length > 1" class="tk-n">{{task.rows.length}}</span>
        </button>
        <div v-if="task.open" class="hdr-task-panel" data-testid="header-tasks-panel">
          <div class="tk-title">{{task.rows.length ? t('task_title') : task.label}}</div>
          <component :is="r.href ? 'a' : 'div'" v-for="r in task.rows" :key="r.kind" :href="r.href" @click="openTask($event, r.href)" class="tk-row" :data-kind="r.kind" data-testid="header-task">
            <span class="tk-line"><bird-icon :name="r.icon" :size="14"></bird-icon><b>{{r.name}}</b><span class="tk-pct">{{r.percent === null ? t('task_running') : r.percent + ' %'}}</span></span>
            <span class="prog" :class="{'prog--wait': r.p === null}" role="progressbar" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="r.percent" :aria-label="r.name" :style="{'--p': r.p}"><i></i></span>
            <span class="tk-info">{{r.info}}</span>
          </component>
        </div>
      </div>
      <!-- BirdWeather: open this station on app.birdweather.com (new tab) -->
      <a v-if="birdweatherStationId" class="hdr-bug-btn"
         :href="'https://app.birdweather.com/stations/' + birdweatherStationId"
         target="_blank" rel="noopener noreferrer"
         :title="t('header_birdweather_open') + ' (#' + birdweatherStationId + ')'"
         data-testid="header-birdweather">
        <bird-icon name="radio" :size="18"></bird-icon>
      </a>
      <!-- Bug report button -->
      <button v-if="bugReportEnabled" class="hdr-bug-btn" @click="openBugReport" :title="t('bug_report_title')" data-testid="header-bug-report">
        <bird-icon name="bug" :size="18"></bird-icon>
      </button>
      <!-- Power button — opens the same shell-level power modal -->
      <button class="hdr-power-btn" @click="power.open()" :title="t('power_title')" data-testid="header-power">
        <bird-icon name="power" :size="18"></bird-icon>
      </button>
      <!-- A passage that begins: most of the year, nothing -->
      <a v-if="migr.fresh.value.length && page !== 'migrations'" class="bell-btn hdr-migr" href="migrations.html" :title="migrTitle" :aria-label="migrTitle" data-testid="header-migrations"><bird-icon name="flock" :size="18"></bird-icon><span class="bell-badge">{{migr.fresh.value.length}}</span></a>
      <!-- Notification bell (unified, 3 severities) -->
      <div class="hdr-bell" v-click-outside="()=>bellOpen=false">
        <button type="button" class="bell-btn" @click="toggleBell" :aria-expanded="bellOpen" aria-controls="bell-panel" :aria-label="bellTitle" :title="bellTitle" data-testid="header-notifications">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          <span v-if="reviewCount > 0" class="bell-badge bell-count" data-testid="bell-review-count">{{reviewCount > 99 ? '99+' : reviewCount}}</span>
          <span v-if="bellUnseen > 0" class="bell-dot" :class="'sev-' + bellSeverity" data-testid="bell-unseen"></span>
        </button>
        <div class="bell-panel" id="bell-panel" v-show="bellOpen" data-testid="header-notifications-panel">
          <a v-if="reviewCount > 0" href="review.html" class="bell-item bell-review" data-testid="bell-review">
            <span class="bell-icon"><bird-icon name="check-circle" :size="16"></bird-icon></span>
            <div class="bell-text"><div class="bell-name">{{reviewText(reviewCount)}}</div><div class="bell-sub">{{t('bell_review_sub')}}</div></div>
          </a>
          <div v-if="!reviewCount && bellCritical.length === 0 && bellWarning.length === 0 && bellBirds.length === 0" style="padding:1rem;text-align:center;opacity:.5;font-size:.8rem;">
            {{t('wn_empty')}}
          </div>
          <!-- Critical -->
          <div v-if="bellCritical.length > 0" class="bell-section bell-sec-critical">
            <div class="bell-section-hdr"><span class="bell-sec-dot"></span>{{t('bell_critical')}}</div>
            <component :is="item.click ? 'button' : item.href ? 'a' : 'div'" v-for="(item, i) in bellCritical" :key="'c'+i" :href="item.href" class="bell-item bell-item-critical" @click="bellItemClick(item)">
              <span class="bell-icon"><bird-icon :name="item.icon" :size="14"></bird-icon></span>
              <div class="bell-text">
                <div class="bell-name">{{item.text}}</div>
                <div class="bell-sub">{{item.sub}}</div>
              </div>
            </component>
          </div>
          <!-- Warning -->
          <div v-if="bellWarning.length > 0" class="bell-section bell-sec-warning">
            <div class="bell-section-hdr"><span class="bell-sec-dot"></span>{{t('bell_warning')}}</div>
            <component :is="item.click ? 'button' : item.href ? 'a' : 'div'" v-for="(item, i) in bellWarning" :key="'w'+i" :href="item.href" class="bell-item bell-item-warning" @click="bellItemClick(item)">
              <span class="bell-icon"><bird-icon :name="item.icon" :size="14"></bird-icon></span>
              <div class="bell-text">
                <div class="bell-name">{{item.text}}</div>
                <div class="bell-sub">{{item.sub}}</div>
              </div>
            </component>
          </div>
          <!-- Birds -->
          <div v-if="bellBirds.length > 0" class="bell-section bell-sec-birds">
            <div class="bell-section-hdr"><span class="bell-sec-dot"></span>{{t('bell_birds')}}</div>
            <a v-for="(item, i) in bellBirds" :key="'b'+i" :href="item.href" class="bell-item bell-item-birds">
              <span class="bell-icon"><bird-icon :name="item.icon" :size="14"></bird-icon></span>
              <div class="bell-text">
                <div class="bell-name">{{item.text}}</div>
                <div class="bell-sub">{{item.sub}}</div>
              </div>
            </a>
          </div>
        </div>
      </div>
      <div class="header-dropdowns">
        <button type="button" class="hdr-toggle" @click="themeOpen=true" aria-haspopup="dialog" :aria-label="t('th_open', {name: currentTheme.label})" data-testid="header-theme-toggle">
          <span class="theme-dot" :data-t="theme"></span>
          <span class="hdr-label">{{currentTheme.label}}</span>
        </button>
        <div class="hdr-dropdown" :class="{open:langOpen}" v-click-outside="()=>langOpen=false">
          <button class="hdr-toggle lang-toggle" @click="langOpen=!langOpen" :aria-expanded="langOpen" data-testid="header-lang-toggle">
            <bird-icon name="globe" :size="15"></bird-icon>
            <span class="lang-code">{{lang.toUpperCase()}}</span>
            <svg class="hdr-chevron" width="10" height="6" viewBox="0 0 10 6"><path d="M1 1l4 4 4-4" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/></svg>
          </button>
          <div class="hdr-menu" v-show="langOpen" data-testid="header-lang-menu">
            <button v-for="l in langs" :key="l.code" class="hdr-option"
                    :class="{active:lang===l.code}"
                    @click="setLang(l.code);langOpen=false"
                    data-testid="header-lang-option"
                    :data-lang="l.code">
              <span class="lang-code" style="width:28px;text-align:center;">{{l.code.toUpperCase()}}</span>
              <span class="hdr-option-label">{{l.label}}</span>
              <span class="hdr-check" v-if="lang===l.code">✓</span>
            </button>
            <p v-if="langDraft" class="hdr-lang-draft" data-testid="header-lang-draft">{{t('lang_draft')}} <a href="https://github.com/ernens/birdash/issues/new" target="_blank" rel="noopener">{{t('lang_draft_tell')}}</a></p>
          </div>
        </div>
      </div>
    </div>
  </header>
  <nav class="app-nav" :aria-label="t('nav_label')">
    <div class="nav-sections">
      <div v-for="(sec, si) in navSections" :key="si" class="nav-section-wrap"
           @mouseenter="hoverSection=si" @mouseleave="hoverSection=-1">
        <button class="nav-section-btn"
                :class="{active: openSection === si, 'has-active-page': sec.items.some(p => p.active)}"
                :data-testid="'nav-section-' + sec.sectionId"
                @click="navSectionClick(si)">
          <span class="nav-section-icon"><bird-icon :name="sec.icon" :size="16" ></bird-icon></span>
          {{sec.section}}
          <svg class="nav-chevron" :class="{open: openSection===si}" width="8" height="5" viewBox="0 0 8 5"><path d="M1 1l3 3 3-3" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>
        </button>
        <div v-show="openSection === si" class="nav-dropdown" @click.stop>
          <button v-for="p in sec.items" :key="p.id"
             class="nav-link" :class="{active:p.active}"
             :data-testid="'nav-' + p.id"
             @click="navGo(p.file)">
            <span class="nav-icon" aria-hidden="true"><bird-icon :name="p.icon" :size="16" ></bird-icon></span>
            <span class="nav-label">{{p.label}}</span>
            <span v-if="p.id==='review' && reviewCount > 0" class="nav-badge">{{reviewCount}}</span>
          </button>
        </div>
      </div>
    </div>
  </nav>
  <main id="birdash-main" class="app-main" role="main">
    <!-- Sudo bootstrap banner — appears only on fresh installs that skipped Pi Imager's NOPASSWD option -->
    <div v-if="showSudoBanner" class="note note-warn update-banner" data-testid="sudo-banner">
      <bird-icon name="alert-triangle" :size="16"></bird-icon>
      <span>{{t('sudo_banner_text')}}</span>
      <button type="button" class="btn btn-sm" @click="openSudoModal" data-testid="sudo-banner-btn">{{t('sudo_banner_btn')}}</button>
    </div>
    <!-- Update available banner — discreet, non-blocking -->
    <div v-if="showUpdateBanner" class="note update-banner" data-testid="update-banner">
      <bird-icon name="arrow-up-circle" :size="16"></bird-icon>
      <span>
        <template v-if="updateInfo.currentVersion && updateInfo.latestVersion && updateInfo.currentVersion === updateInfo.latestVersion">
          {{updateInfo.commitsBehind || 0}} {{(updateInfo.commitsBehind || 0) === 1 ? t('update_banner_singular') : t('update_banner_plural')}}
        </template>
        <template v-else>
          {{t('update_banner_new_version')}} v{{updateInfo.latestVersion || updateInfo.latestShort}}
        </template>
      </span>
      <button type="button" class="btn btn-sm" @click="openUpdateModal" data-testid="update-banner-view">{{t('cu_see')}}</button>
    </div>
    <h1 v-if="title" class="sr-only">{{title}}</h1>
    <slot></slot>
  </main>
  <spectro-modal></spectro-modal>
  <other-bird></other-bird>
  <setup-wizard></setup-wizard>
  <!-- Update modal -->
  <div v-if="updateModalOpen" class="win-back" @click.self="closeUpdateModal" data-testid="update-modal">
    <div class="win" v-dialog="closeUpdateModal" role="dialog" aria-modal="true" aria-labelledby="up-title">
      <div class="win-head">
        <div>
          <div id="up-title" class="card-title">{{t('update_title')}}</div>
          <div class="card-hint">
            <template v-if="updateInfo.currentVersion && updateInfo.latestVersion && updateInfo.currentVersion === updateInfo.latestVersion">
              v{{updateInfo.currentVersion}} · <strong>{{updateInfo.commitsBehind || 0}} {{(updateInfo.commitsBehind || 0) === 1 ? t('update_banner_singular') : t('update_banner_plural')}}</strong>
            </template>
            <template v-else>
              v{{updateInfo.currentVersion || updateInfo.currentShort}} → <strong>v{{updateInfo.latestVersion || updateInfo.latestShort}}</strong>
            </template>
          </div>
        </div>
        <button type="button" class="btn btn-icon btn-quiet" @click="closeUpdateModal" :title="t('close')" :aria-label="t('close')" data-testid="update-modal-close"><bird-icon name="x" :size="16"></bird-icon></button>
      </div>
      <div class="win-body">
        <!-- Apply/rollback progress -->
        <div v-if="updateApplying || updateProgress" role="status">
          <div class="up-state">
            <bird-icon v-if="updateProgress && updateProgress.state === 'done'" name="check-circle" :size="16"></bird-icon>
            <bird-icon v-else-if="updateProgress && updateProgress.state === 'failed'" name="alert-circle" :size="16" class="is-bad"></bird-icon>
            <span v-else class="up-turn"></span>
            {{progressLabel(updateProgress)}}
          </div>
          <!-- Success actions -->
          <template v-if="updateProgress && updateProgress.state === 'done'">
            <p class="note note-good"><bird-icon name="check-circle" :size="16"></bird-icon> {{t('update_success_msg')}}</p>
            <div class="up-act">
              <button v-if="canRollback" type="button" class="btn" @click="rollbackUpdate" data-testid="update-modal-rollback"><bird-icon name="rotate-ccw" :size="14"></bird-icon> {{t('update_rollback')}}</button>
              <button type="button" class="btn btn-primary win-end" @click="reloadAfterUpdate" data-testid="update-modal-reload">{{t('update_reload')}}</button>
            </div>
          </template>
          <!-- Failure actions -->
          <template v-if="updateProgress && updateProgress.state === 'failed'">
            <p v-if="updateWhy(updateProgress)" class="note note-bad" data-testid="update-why">{{updateWhy(updateProgress)}}</p>
            <p v-if="updateProgress.returned" class="note note-good" data-testid="update-returned">{{t('update_returned')}}</p>
            <p v-else-if="updateProgress.returned === false" class="note note-bad">{{t('update_not_returned')}}</p>
            <div class="up-act">
              <button v-if="canRollback" type="button" class="btn btn-danger" @click="rollbackUpdate" data-testid="update-modal-rollback-failed"><bird-icon name="rotate-ccw" :size="14"></bird-icon> {{t('update_rollback')}}</button>
              <button v-if="canForce" type="button" class="btn" @click="forceUpdate" data-testid="update-modal-force"><bird-icon name="alert-triangle" :size="14"></bird-icon> {{t('update_force')}}</button>
              <button type="button" class="btn" @click="dismissUpdateProgress" data-testid="update-modal-dismiss">{{t('update_dismiss')}}</button>
            </div>
            <template v-if="updateLog">
              <button type="button" class="link" :aria-expanded="updateShowLog" @click="updateShowLog = !updateShowLog"><bird-icon :name="updateShowLog ? 'chevron-down' : 'chevron-right'" :size="12"></bird-icon> {{t('update_show_log')}}</button>
              <pre v-if="updateShowLog" class="up-log">{{updateLog}}</pre>
            </template>
          </template>
        </div>
        <!-- Release notes (categorized commits) -->
        <div v-else>
          <div v-if="!updateGroupedChanges.length" class="card-hint">
            {{t('update_no_notes')}}
          </div>
          <div v-for="g in updateGroupedChanges" :key="g.label" class="up-group">
            <div class="tile-title"><bird-icon :name="g.icon" :size="14"></bird-icon> {{g.label}}</div>
            <ul>
              <li v-for="c in g.commits" :key="c.hash">
                <strong v-if="c.scope">{{c.scope}}:</strong>
                {{c.subject}}
                <code>{{c.short}}</code>
              </li>
            </ul>
          </div>
        </div>
      </div>
      <div class="win-foot" v-if="!updateApplying && !updateProgress">
        <button type="button" class="btn" @click="skipUpdate" data-testid="update-modal-skip">{{t('update_skip')}}</button>
        <button type="button" class="btn" @click="deferUpdate(1)" data-testid="update-modal-defer">{{t('update_defer')}}</button>
        <button type="button" class="btn btn-primary win-end" @click="applyUpdate" data-testid="update-modal-install">{{t('update_install')}}</button>
      </div>
    </div>
  </div>
  <!-- Release notes. notes.html is built by server/lib/markdown.js, which escapes everything. -->
  <div v-if="notes.open" class="win-back" @click.self="closeNotes" data-testid="notes-modal">
    <div class="win rn-modal" v-dialog="closeNotes" role="dialog" aria-modal="true" aria-labelledby="rn-title">
      <div class="win-head">
        <div id="rn-title" class="card-title"><bird-icon name="file-text" :size="16"></bird-icon> {{t('rn_title')}}</div>
        <button type="button" class="btn btn-icon btn-quiet" @click="closeNotes" :aria-label="t('close')" data-testid="notes-close"><bird-icon name="x" :size="16"></bird-icon></button>
      </div>
      <div class="rn-pick">
      <select class="in" :value="notes.selected" @change="selectNotes($event.target.value)" :aria-label="t('rn_choose')" data-testid="notes-select">
        <option v-for="v in notes.versions" :key="v.version" :value="v.version">{{v.version}}{{v.version === notes.current ? ' · ' + t('rn_installed') : ''}}{{v.date ? ' · ' + v.date : ''}}</option>
      </select>
      </div>
      <div class="rn-cols">
        <nav class="rn-list" :aria-label="t('rn_choose')">
          <button v-for="v in notes.versions" :key="v.version" type="button" class="rn-item" :class="{active: v.version === notes.selected}"
                  :aria-current="v.version === notes.selected ? 'true' : null" @click="selectNotes(v.version)" data-testid="notes-version">
            <span class="rn-item-top"><strong>{{v.version}}</strong><span v-if="v.version === notes.current" class="tag tag-good">{{t('rn_installed')}}</span><span class="rn-date">{{v.date}}</span></span>
            <span class="rn-sum" lang="en">{{v.summary}}</span>
          </button>
        </nav>
        <div class="win-body rn-body" tabindex="-1">
          <p v-if="notes.error" role="alert">{{t('rn_error')}}</p>
          <p v-else-if="notes.loading && !notes.html">{{t('loading')}}</p>
          <article v-else>
            <h2>{{notes.selected}}<span v-if="notes.date" class="rn-date"> {{notes.date}}</span></h2>
            <div lang="en" v-html="notes.html"></div>
          </article>
        </div>
      </div>
      <div class="win-foot">
        <a class="btn" href="https://github.com/ernens/birdash/releases" target="_blank" rel="noopener" data-testid="notes-github"><bird-icon name="external-link" :size="14"></bird-icon> {{t('rn_on_github')}}</a>
      </div>
    </div>
  </div>
  <!-- Sudo bootstrap modal -->
  <div v-if="sudoModalOpen" class="win-back" @click.self="closeSudoModal" data-testid="sudo-modal">
    <div class="win win-sm" v-dialog="sudoSubmitting ? null : closeSudoModal" role="dialog" aria-modal="true" aria-labelledby="su-title">
      <div class="win-head">
        <div id="su-title" class="card-title"><bird-icon name="alert-triangle" :size="16"></bird-icon> {{t('sudo_modal_title')}}</div>
        <button type="button" class="btn btn-icon btn-quiet" @click="closeSudoModal" :title="t('close')" :aria-label="t('close')" data-testid="sudo-modal-close"><bird-icon name="x" :size="16"></bird-icon></button>
      </div>
      <div class="win-body">
        <div v-if="sudoSuccess" class="win-done" role="status">
          <bird-icon name="check-circle" :size="32"></bird-icon>
          <p>{{t('sudo_modal_success')}}</p>
        </div>
        <form v-else @submit.prevent="submitSudoConfig">
          <p>{{t('sudo_modal_intro')}}</p>
          <label class="field"><b>{{t('sudo_modal_password')}} <template v-if="sudoStatus.user">{{sudoStatus.user}}</template></b>
            <input type="password" class="in" v-model="sudoPassword" autocomplete="current-password" :disabled="sudoSubmitting" data-testid="sudo-modal-password" :aria-invalid="sudoError ? 'true' : null">
            <small v-if="sudoError" class="bad" role="alert" data-testid="sudo-modal-error">{{ sudoError === 'wrong_password' ? t('sudo_modal_wrong_password') : t('sudo_modal_error') }}</small>
          </label>
          <div class="up-act">
            <button type="button" class="btn win-end" @click="closeSudoModal" :disabled="sudoSubmitting" data-testid="sudo-modal-cancel">{{t('cancel')}}</button>
            <button type="submit" class="btn btn-primary" :disabled="!sudoPassword || sudoSubmitting" :aria-busy="sudoSubmitting" data-testid="sudo-modal-submit">{{t('sudo_modal_submit')}}</button>
          </div>
        </form>
      </div>
    </div>
  </div>
  <!-- Bug report modal -->
  <div v-if="bugReportOpen" class="win-back" @click.self="closeBugReport" data-testid="bug-report-modal">
    <div class="win" v-dialog="bugMayClose ? closeBugReport : null" role="dialog" aria-modal="true" aria-labelledby="bug-title">
      <div class="win-head">
        <div id="bug-title" class="card-title"><bird-icon name="bug" :size="16"></bird-icon> {{t('bug_report_title')}}</div>
        <button type="button" class="btn btn-icon btn-quiet" @click="closeBugReport" :aria-label="t('cancel')" data-testid="bug-report-close"><bird-icon name="x" :size="16"></bird-icon></button>
      </div>
      <div class="win-body">
        <div v-if="bugReportForm.sent" class="win-done" data-testid="bug-report-done">
          <bird-icon name="check-circle" :size="32"></bird-icon>
          <template v-if="bugReportForm.issueUrl">
            <p><strong>{{t('bug_report_submitted')}}</strong></p>
            <p><a class="link" :href="bugReportForm.issueUrl" target="_blank" rel="noopener">{{t('bug_report_view_github')}}</a></p>
          </template>
          <template v-else>
            <p><strong>{{t('bug_report_file_done')}}</strong></p>
            <p class="card-hint">{{bugReportForm.githubFailed ? t('bug_report_github_failed') + ' ' : ''}}{{t('bug_report_file_send', {file: bugReportForm.filename})}}</p>
          </template>
          <button type="button" class="btn" @click="closeBugReport">{{t('close')}}</button>
        </div>
        <form v-else @submit.prevent="submitBugReport" class="bug-form">
          <div v-if="bugReportForm.error" class="note note-bad" role="alert">{{bugReportForm.error}}</div>
          <label class="field"><b>{{t('bug_report_label_title')}}</b>
            <input class="in" v-model="bugReportForm.title" type="text" required maxlength="200" :placeholder="t('bug_report_ph_title')" data-testid="bug-report-title">
          </label>
          <label class="field"><b>{{t('bug_report_label_desc')}}</b>
            <textarea class="in" v-model="bugReportForm.description" rows="5" required :placeholder="t('bug_report_ph_desc')" data-testid="bug-report-description"></textarea>
          </label>
          <label class="ck">
            <input type="checkbox" v-model="bugReportForm.attachLogs" @change="loadBugPreview" data-testid="bug-report-attach-logs">
            {{t('bug_report_attach_logs')}}
          </label>
          <details data-testid="bug-report-preview">
            <summary class="link">{{t('bug_report_preview')}}<span v-if="bugReportForm.previewLoading"> · {{t('bug_report_preview_loading')}}</span></summary>
            <p class="card-hint">{{t('bug_report_masked')}}</p>
            <p v-if="bugReportForm.previewError" class="note note-bad">{{bugReportForm.previewError}}</p>
            <pre v-else>{{bugReportForm.preview}}</pre>
          </details>
          <p class="card-hint">{{bugReportForm.github ? t('bug_report_where_github') : t('bug_report_where_file')}}</p>
          <div class="up-act">
            <button type="button" class="btn win-end" @click="closeBugReport" :disabled="bugReportForm.sending" data-testid="bug-report-cancel">{{t('cancel')}}</button>
            <button type="submit" class="btn btn-primary" :disabled="bugReportForm.sending || !bugReportForm.title.trim() || !bugReportForm.description.trim()" data-testid="bug-report-submit">
              <span v-if="bugReportForm.sending">{{t('bug_report_sending')}}</span>
              <span v-else>{{bugReportForm.github ? t('bug_report_submit') : t('bug_report_download')}}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>
  <div v-if="asked" class="win-back ask-back" @click.self="asked.answer(false)">
    <div class="win win-sm" v-dialog="() => asked && asked.answer(false)" role="alertdialog" aria-modal="true" aria-labelledby="ask-text" data-testid="ask-window">
      <div class="win-body" id="ask-text"><p v-for="(line, i) in asked.lines" :key="i">{{line}}</p></div>
      <div class="win-foot"><button type="button" class="btn win-end" data-first @click="asked.answer(false)" data-testid="ask-no">{{t('cancel')}}</button><button type="button" class="btn" :class="asked.danger ? 'btn-no' : 'btn-primary'" @click="asked.answer(true)" data-testid="ask-yes">{{asked.go || t('ask_go')}}</button></div>
    </div>
  </div>
  <div v-if="toasts.length" class="toasts">
    <div v-for="x in toasts" :key="x.id" role="status" data-testid="toast" class="toast" :class="'toast-' + x.type">{{x.msg}} <a v-if="x.href" :href="x.href" @click="openTask($event, x.href)" class="toast-link">{{t('cu_see')}}</a><button v-if="x.undo" type="button" class="link toast-link" @click="undoToast(x)" data-testid="toast-undo">{{t('ll_undo')}}</button></div>
  </div>
  <nav class="mobile-bottom-nav" :aria-label="t('nav_label_phone')" data-testid="mobile-nav">
    <a v-for="b in phoneBar" :key="b.id" :href="b.id + '.html'" class="mob-nav-item" :class="{active: !drawerOpen && currentPage === b.id}" :aria-current="currentPage === b.id ? 'page' : null" :data-testid="'mobile-nav-' + b.id"><span class="mob-nav-icon"><bird-icon :name="b.icon" :size="20"></bird-icon></span><span class="mob-nav-name">{{t(b.label)}}</span><span v-if="b.id === 'review' && reviewCount > 0" class="mob-nav-n" data-testid="mobile-nav-count">{{reviewCount > 99 ? '99+' : reviewCount}}</span></a>
    <button type="button" class="mob-nav-item" :class="{active: drawerOpen || !phoneBar.some(b => b.id === currentPage)}" @click="toggleDrawer" :aria-expanded="drawerOpen" data-testid="mobile-nav-more"><span class="mob-nav-icon"><bird-icon name="menu" :size="20"></bird-icon></span><span class="mob-nav-name">{{t('nav_menu')}}</span></button>
  </nav>
  <transition name="drawer">
    <div v-if="drawerOpen" class="mob-drawer" v-dialog="() => { drawerOpen = false }" role="dialog" :aria-label="t('nav_menu')" data-testid="phone-menu">
      <div class="mob-drawer-header">
        <span class="mob-drawer-title">{{t('nav_menu')}}</span>
        <button v-if="appVersion" type="button" class="brand-version" @click="openNotes" :aria-label="'v' + appVersion + ', ' + t('rn_open')" data-testid="drawer-version">v{{appVersion}}</button>
        <span v-if="authStatus.mode !== 'off'" class="tag" data-testid="menu-who"><bird-icon :name="authStatus.authenticated ? 'user-check' : 'eye'" :size="12"></bird-icon> {{authStatus.authenticated ? authStatus.user : t('auth_anonymous')}}</span>
        <button type="button" class="btn btn-icon btn-quiet" @click="drawerOpen=false" :title="t('close')" :aria-label="t('close')" data-testid="phone-menu-close"><bird-icon name="x" :size="20"></bird-icon></button>
      </div>
      <!-- Every page at once: nothing to unfold. Home and Today are in the bar. -->
      <nav class="mob-drawer-list" :aria-label="t('nav_label')">
        <section v-for="sec in navSections.filter(s => s.sectionId !== 'home')" :key="sec.sectionId">
          <h2 class="mob-drawer-sec">{{sec.section}}</h2>
          <div class="mob-drawer-pages">
            <a v-for="p in sec.items" :key="p.id" :href="p.file" class="mob-drawer-link" :class="{active: p.active}" :aria-current="p.active ? 'page' : null" :data-testid="'nav-drawer-' + p.id"><bird-icon :name="p.icon" :size="17"></bird-icon><span>{{p.label}}</span><span v-if="p.id === 'review' && reviewCount > 0" class="nav-badge">{{reviewCount}}</span></a>
          </div>
        </section>
      </nav>
      <!-- What the header holds on a computer -->
      <div class="mob-tools">
        <button v-if="authStatus.mode !== 'off'" type="button" class="mob-tool" @click="authStatus.authenticated ? logout() : gotoLogin()" data-testid="menu-auth"><bird-icon :name="authStatus.authenticated ? 'log-out' : 'log-in'" :size="20"></bird-icon>{{t(authStatus.authenticated ? 'auth_logout' : 'auth_sign_in')}}</button>
        <button type="button" class="mob-tool" @click="drawerOpen=false; themeOpen=true" aria-haspopup="dialog" :aria-label="t('th_open', {name: currentTheme.label})" data-testid="menu-theme"><span class="theme-dot" :data-t="theme"></span>{{t('menu_theme')}}</button>
        <button type="button" class="mob-tool" @click="langOpen=!langOpen" :aria-expanded="langOpen" data-testid="menu-lang"><bird-icon name="globe" :size="20"></bird-icon>{{currentLang.label}}</button>
        <a v-if="birdweatherStationId" class="mob-tool" :href="'https://app.birdweather.com/stations/' + birdweatherStationId" target="_blank" rel="noopener noreferrer" :aria-label="t('header_birdweather_open')" data-testid="menu-birdweather"><bird-icon name="radio" :size="20"></bird-icon>BirdWeather</a>
        <button v-if="bugReportEnabled" type="button" class="mob-tool" @click="drawerOpen=false; openBugReport()" :aria-label="t('bug_report_title')" data-testid="menu-bug"><bird-icon name="bug" :size="20"></bird-icon>{{t('menu_problem')}}</button>
        <button type="button" class="mob-tool" @click="drawerOpen=false; power.open()" :aria-label="t('power_title')" data-testid="menu-power"><bird-icon name="power" :size="20"></bird-icon>{{t('menu_power')}}</button>
      </div>
      <div v-if="langOpen" class="mob-langs" role="group" :aria-label="currentLang.label" data-testid="menu-langs">
        <button v-for="l in langs" :key="l.code" type="button" class="chip" :aria-pressed="lang === l.code" @click="setLang(l.code); langOpen=false" data-testid="menu-lang-option" :data-lang="l.code">{{l.label}}</button>
        <p v-if="langDraft" class="hdr-lang-draft">{{t('lang_draft')}} <a href="https://github.com/ernens/birdash/issues/new" target="_blank" rel="noopener">{{t('lang_draft_tell')}}</a></p>
      </div>
    </div>
  </transition>

  <theme-window v-if="themeOpen" @close="themeOpen=false"></theme-window>

  <!-- Power modal — reachable from the header power icon on every page -->
  <transition name="pw-fade">
    <div v-if="power.modalOpen" class="win-back" @click.self="power.step === 'choose' && power.close()" data-testid="power-modal">
      <div class="win" v-dialog="powerKey" role="dialog" aria-modal="true" :aria-label="t('power_title')">
        <div v-if="power.step === 'choose'" class="win-head">
          <div><div class="card-title">{{t('power_prompt')}}</div><div class="card-hint">{{power.stationName || brandName}}</div></div>
          <button type="button" class="btn btn-icon btn-quiet" @click="power.close()" :title="t('close')" :aria-label="t('close')" data-testid="power-close"><bird-icon name="x" :size="16"></bird-icon></button>
        </div>
        <div class="win-body">
          <div v-if="power.step === 'choose'" class="pw-tiles">
            <button type="button" class="pw-tile" @click="power.selectAction('restart-service')" data-testid="power-restart-service">
              <span class="pw-ico"><bird-icon name="rotate-cw" :size="28"></bird-icon></span>{{t('power_restart_svc')}}<small>~5 s</small>
            </button>
            <button type="button" class="pw-tile pw-reboot" :disabled="!power.available.sudoReady" :title="!power.available.sudoReady ? t('power_sudo_required') : ''"
                    @click="power.selectAction('reboot')" data-testid="power-reboot">
              <span class="pw-ico"><bird-icon name="refresh-cw" :size="28"></bird-icon></span>{{t('power_reboot')}}<small>~45 s</small>
            </button>
            <button type="button" class="pw-tile pw-shutdown" :disabled="!power.available.sudoReady" :title="!power.available.sudoReady ? t('power_sudo_required') : ''"
                    @click="power.selectAction('shutdown')" data-testid="power-shutdown">
              <span class="pw-ico"><bird-icon name="power" :size="28"></bird-icon></span>{{t('power_shutdown')}}<small>{{t('power_permanent')}}</small>
            </button>
          </div>

          <div v-else-if="power.step === 'confirm'" class="pw-step" :class="'pw-' + power.selected">
            <span class="pw-ico"><bird-icon :name="power.iconFor(power.selected)" :size="44"></bird-icon></span>
            <div class="card-title">{{t('power_action_' + power.selected)}}</div>
            <p role="status">{{t('power_executing_in').replace('{s}', power.countdown)}}</p>
            <div class="prog" :style="{'--p': (power.countdownMax - power.countdown) / power.countdownMax}"><i></i></div>
            <button type="button" class="btn" @click="power.cancel()" data-testid="power-confirm-cancel">{{t('cancel')}}</button>
          </div>

          <div v-else-if="power.step === 'confirm-slide'" class="pw-step pw-shutdown">
            <span class="pw-ico"><bird-icon name="power" :size="44"></bird-icon></span>
            <div class="card-title">{{t('power_action_shutdown')}}</div>
            <p>{{t('power_slide_hint')}}</p>
            <div class="pw-slide" @pointerdown="power.sliderBegin($event)" data-testid="power-slide-track">
              <div class="pw-slide-fill" :style="{width: power.sliderValue + '%'}"></div>
              <div class="pw-slide-thumb" :style="{left: 'calc(4px + (100% - 56px) * ' + (power.sliderValue / 100) + ')'}"><bird-icon name="power" :size="18"></bird-icon></div>
              <div class="pw-slide-label" :class="{dim: power.sliderValue > 40}">{{t('power_slide_label')}}</div>
            </div>
            <button type="button" class="btn" @click="power.cancel()" data-testid="power-slide-cancel">{{t('cancel')}}</button>
          </div>

          <div v-else-if="power.step === 'applying' || power.step === 'offline'" class="pw-step" role="status">
            <span class="up-turn"></span>
            <div class="card-title">{{power.step === 'offline' ? t('power_offline_title') : t('power_applying_title')}}</div>
            <p>{{power.step === 'offline' ? (power.selected === 'shutdown' ? t('power_offline_shutdown') : t('power_offline_rebooting')) : t('power_applying_sub')}}</p>
          </div>

          <div v-else-if="power.step === 'back'" class="pw-step">
            <span class="pw-ico"><bird-icon name="check-circle" :size="44"></bird-icon></span>
            <div class="card-title">{{t('power_back_title')}}</div>
            <p>{{t('power_back_sub')}}</p>
            <button type="button" class="btn btn-primary" @click="power.reload()">{{t('power_reload')}}</button>
          </div>
        </div>
      </div>
    </div>
  </transition>
</div>`
  };

  /** When a detection was heard, on a screen that may show yesterday's: "14:32", "Yesterday 23:14", "18 Dec 07:05". */
  function useWallMoment(det, now, lang, t) {
    const at = computed(() => U.detectionMoment(det.date, det.time));
    const when = computed(() => {
      if (!det.time) return '';
      const hm = det.time.substring(0, 5), m = at.value;
      if (!m) return hm;
      if (U.localDateStr(m) === U.localDateStr(new Date(now.value))) return hm;
      if (U.localDateStr(m) === U.localDateStr(new Date(now.value - 86400000))) return t('yesterday') + ' ' + hm;
      return U.dateWords(m, lang.value, { day: 'numeric', month: 'short' }) + ' ' + hm;
    });
    const fresh = computed(() => { const age = at.value ? now.value - at.value.getTime() : Infinity; return age >= -60000 && age <= 120000; });
    return { when, fresh };
  }

  // ── Composant BirdIcon ───────────────────────────────────────────────────
  // Inline SVG icon (Lucide). Pulls path data from window.BIRDASH_ICONS.
  // Usage: <bird-icon name="calendar-days" ></bird-icon>
  //        <bird-icon name="bird" :size="24" ></bird-icon>
  // Render function: parses the icon SVG string into a real DOM SVG node,
  // then sets it as innerHTML of a span. The browser parses inside a <span>
  // context but the SVG element still becomes a real SVGElement because the
  // span gets replaced with actual DOM after mount.
  // Cleanest: use a template ref + onMounted to inject innerHTML directly.
  const BirdIcon = {
    props: {
      name: { type: String, required: true },
      size: { type: [Number, String], default: 18 },
    },
    setup(props) {
      const wrapRef = ref(null);
      function render() {
        if (!wrapRef.value) return;
        const icons = window.BIRDASH_ICONS || {};
        const inner = icons[props.name] || '';
        if (!inner) { wrapRef.value.innerHTML = ''; return; }
        const sz = props.size || 18;
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + sz + '" height="' + sz +
                    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"' +
                    ' stroke-linecap="round" stroke-linejoin="round" class="bird-icon" data-icon="' +
                    props.name + '">' + inner + '</svg>';
        wrapRef.value.innerHTML = svg;
      }
      onMounted(render);
      watch(() => [props.name, props.size], render);
      return { wrapRef };
    },
    template: `<span ref="wrapRef" class="bird-icon-wrap"></span>`
  };

  // ── Composant BirdImg ────────────────────────────────────────────────────
  // Image avec animation de chargement (3 dots wave).
  // Usage : <bird-img :src="url" :alt="text" class="my-class" />
  //         :src should be "/birds/api/photo?sci=Pica+pica" (server handles caching)
  //         blur-fill → bands of a whole photo filled with it, blurred.
  //         credit-sci="Pica pica" → shows the photo's credit, small and
  //         translucent in the bottom-right corner (large photos only).
  // Photos are managed in one place, the species page (use / hide).
  const _creditCache = new Map(); // sci → Promise<string>
  function photoCredit(sci) {
    if (!_creditCache.has(sci)) {
      _creditCache.set(sci, fetch(BIRD_CONFIG.apiUrl + '/photo-meta?sci=' + encodeURIComponent(sci))
        .then(r => r.ok ? r.json() : {}).then(j => j.attr || '').catch(() => ''));
    }
    return _creditCache.get(sci);
  }
  const BirdImg = {
    props: {
      src:   { type: String, default: '' },
      alt:   { type: String, default: '' },
      creditSci: { type: String, default: '' },
      // blur-fill: the bands left by a whole photo (object-fit: contain) are
      // filled with the same photo, blurred and dimmed (1.97.3). Same file,
      // already in the browser's cache: nothing more is downloaded.
      blurFill: { type: Boolean, default: false },
    },
    setup(props) {
      const loaded = ref(false);
      const errored = ref(false);
      const imgSrc = ref(props.src);
      const credit = ref('');
      function _loadCredit() {
        credit.value = '';
        const sci = props.creditSci;
        if (sci) photoCredit(sci).then(a => { if (props.creditSci === sci) credit.value = a; });
      }
      _loadCredit();
      watch(() => props.creditSci, _loadCredit);
      // instant = image already decoded from the browser/SW cache when the
      // component appears: show it at once, no loader, no fade-in. The
      // loader and fade are kept for images that really come over the wire.
      const instant = ref(false);
      const imgEl = ref(null);
      // Images served by the service worker or the disk cache arrive a few
      // ms after mount (complete is still false): anything loaded within
      // INSTANT_MS counts as cached too.
      const INSTANT_MS = 200;
      let _t0 = performance.now();
      function _checkInstant() {
        const el = imgEl.value;
        if (el && el.complete && el.naturalWidth > 0) { instant.value = true; loaded.value = true; }
      }
      onMounted(_checkInstant);
      // Reset on src change
      watch(() => props.src, (v) => {
        loaded.value = false; errored.value = false; instant.value = false; imgSrc.value = v;
        _t0 = performance.now();
        nextTick(_checkInstant);
      });
      function onLoad() {
        if (performance.now() - _t0 < INSTANT_MS) instant.value = true;
        loaded.value = true;
      }
      function onError() { loaded.value = true; errored.value = true; }
      return { loaded, errored, imgSrc, instant, imgEl, credit, onLoad, onError };
    },
    template: `
      <div class="img-wrap" :class="{ 'img-wrap--fill': blurFill }">
        <img v-if="blurFill && imgSrc && !errored && loaded" class="img-fill" :src="imgSrc" alt="" aria-hidden="true">
        <div v-if="!instant" class="img-loader" :class="{ hidden: loaded }">
          <span></span><span></span><span></span>
        </div>
        <img v-if="imgSrc && !errored" ref="imgEl"
             :src="imgSrc" :alt="alt"
             :class="{ loaded: loaded, instant: instant }"
             @load="onLoad" @error="onError"
             loading="lazy">
        <div v-if="errored" class="img-fallback"><bird-icon name="bird" :size="20"></bird-icon></div>
        <div v-if="credit && loaded && !errored" class="img-credit" :title="credit">{{ credit }}</div>
      </div>
    `
  };

  // ── BirdHelp ─────────────────────────────────────────────────────────────
  // <bird-help term="consensus"></bird-help> → a small "i" next to a
  // technical word; click shows t('help_<term>') in a popover. One shared
  // glossary (i18n keys help_*) instead of ad-hoc tooltips per page.
  // ── How far a species can be believed (server/lib/listens.js) ──────────────
  const LEVEL_TAGS = { sure: 'tag-good', uncertain: 'tag-warn', wrong: 'tag-bad', none: '' };
  /** The level, and what it rests on. m: { level, ok, heard }; wanted: listens it takes. */
  const TrustLevel = {
    props: { level: { type: String, required: true }, wanted: { type: Number, default: 10 } },
    setup() { const { t } = useI18n(); return { t, LEVEL_TAGS }; },
    template: `<span class="tag" :class="LEVEL_TAGS[level]" :title="t('rl_' + level + '_tip', {w: wanted})" :data-level="level">{{t('rl_' + level)}}</span>`,
  };
  /** The share right among the random listens (a point) and where it may really be (a bar). */
  const TrustBar = {
    props: { m: { type: Object, required: true }, n: { type: Number, required: true } },
    setup() {
      const { t, lang } = useI18n(), pc = x => Math.round(x) + U.percentSign(lang.value);
      return { t, pc };
    },
    template: `<span class="trust-bar" :class="'is-' + m.level" role="img" :aria-label="n ? t('rl_heard', {ok: m.ok, n}) + ', ' + t('ql_range', {lo: pc(m.lo), hi: pc(m.hi)}) : t('rl_none')" :title="n ? t('ql_ci', {lo: pc(m.lo), hi: pc(m.hi)}) : null"><template v-if="n"><i :style="{left: m.lo + '%', width: m.hi - m.lo + '%'}"></i><b :style="{left: m.p + '%'}"></b></template></span>`,
  };
  /** Beside a name, only for a species to be read with care: nothing on the others. */
  const _marks = ref({});
  let _marksAsked = null;
  const askMarks = () => (_marksAsked ||= fetch(`${BIRD_CONFIG.apiUrl}/quality/marks`).then(r => (r.ok ? r.json() : {})).then(m => { _marks.value = m; }).catch(() => {}));
  const TrustMark = {
    props: { sci: { type: String, default: '' } },
    setup(p) {
      const { t } = useI18n(), m = computed(() => _marks.value[p.sci]);
      askMarks();
      return { t, m, LEVEL_TAGS };
    },
    template: `<span v-if="m" class="tag trust-mark" :class="LEVEL_TAGS[m.level]" :title="t('rl_mark', {level: t('rl_' + m.level), n: m.n, ok: m.ok})" data-testid="trust-mark" :data-level="m.level">{{t('rl_tag_' + m.level)}}</span>`,
  };

  const BirdHelp = {
    props: { term: { type: String, required: true } },
    setup(props) {
      const { t } = useI18n();
      const open = ref(false);
      const root = ref(null), pop = ref(null), shift = ref(0);
      // Near the right edge the bubble slides back into the screen.
      function place() { const e = pop.value; if (e) shift.value = Math.min(0, Math.max(document.documentElement.clientWidth - 10 - e.getBoundingClientRect().right, 10 - e.getBoundingClientRect().left)); }
      function onDoc(e) { if (root.value && !root.value.contains(e.target)) open.value = false; }
      function onKey(e) { if (e.key === 'Escape') open.value = false; }
      watch(open, v => {
        shift.value = 0;
        if (v) { nextTick(place); document.addEventListener('click', onDoc, true); document.addEventListener('keydown', onKey); }
        else { document.removeEventListener('click', onDoc, true); document.removeEventListener('keydown', onKey); }
      });
      onUnmounted(() => { document.removeEventListener('click', onDoc, true); document.removeEventListener('keydown', onKey); });
      return { t, open, root, pop, shift };
    },
    template: `
      <span class="bird-help" ref="root">
        <button type="button" class="bird-help-btn" :aria-expanded="open" :aria-label="t('help_aria')"
                @click.stop.prevent="open = !open">i</button>
        <span v-if="open" ref="pop" class="bird-help-pop" role="note" :style="shift ? { marginLeft: shift + 'px' } : null">{{ t('help_' + term) }}</span>
      </span>
    `
  };

  // ── ThemeWindow ──────────────────────────────────────────────────────────
  // The choice of the theme. Each picture carries its own data-theme, so it is
  // drawn with the real colours of the theme: nothing to keep up to date here.
  const ThemeWindow = {
    emits: ['close'],
    setup(props, { emit }) {
      const { t } = useI18n(), { theme, themes, setTheme } = useTheme();
      const root = ref(null), before = theme.value;
      const groups = [{ key: 'auto', list: themes.filter(x => x.id === 'auto') }, { key: 'light', list: themes.filter(x => x.id !== 'auto' && !x.dark) }, { key: 'dark', list: themes.filter(x => x.dark) }];
      const about = id => t('th_d_' + id.replace(/-/g, '_')), was = themes.find(x => x.id === before) || themes[0];
      onMounted(() => {
        const now = root.value.querySelector('input:checked');
        if (now) { now.focus({ preventScroll: true }); now.parentElement.scrollIntoView({ block: 'center' }); }
      });
      // The button goes away once used: the focus goes to what it brought back.
      function back() { setTheme(before); nextTick(() => { const e = root.value && root.value.querySelector('input:checked'); if (e) e.focus(); }); }
      return { t, theme, setTheme, groups, about, before, was, back, root };
    },
    template: `
  <div class="win-back" @click.self="$emit('close')" data-testid="theme-window">
    <div class="win th-win" ref="root" v-dialog="() => $emit('close')" role="dialog" aria-modal="true" aria-labelledby="th-title">
      <div class="win-head">
        <div><div id="th-title" class="card-title">{{t('th_title')}}</div><div class="card-hint">{{t('th_hint')}}</div></div>
        <button type="button" class="btn btn-icon btn-quiet" @click="$emit('close')" :title="t('close')" :aria-label="t('close')" data-testid="theme-close"><bird-icon name="x" :size="16"></bird-icon></button>
      </div>
      <div class="win-body" role="radiogroup" aria-labelledby="th-title">
        <template v-for="g in groups" :key="g.key">
          <div v-if="g.key !== 'auto'" class="sub-title">{{t('th_' + g.key)}} <span class="sub-title-n">{{g.list.length}}</span></div>
          <div class="th-list">
            <label v-for="x in g.list" :key="x.id" class="th-item" :class="{'is-active': theme === x.id}" data-testid="theme-option" :data-id="x.id">
              <input type="radio" name="theme" class="sr-only" :value="x.id" :checked="theme === x.id" @change="setTheme(x.id)">
              <span class="th-pics" aria-hidden="true">
                <span v-for="d in (x.id === 'auto' ? ['paper', 'forest'] : [x.id])" :key="d" class="th-pic" :data-theme="d">
                  <span class="th-bar"><i></i><i></i><i></i></span>
                  <span class="th-page"><b>Aa</b><span class="th-pane"><i class="th-on"></i><i></i><i></i></span><span class="th-pane th-cols"><i></i><i></i><i></i><i></i><i></i></span></span>
                </span>
              </span>
              <span class="th-text"><span class="th-name">{{x.label}}<span v-if="x.id === 'forest'" class="tag">{{t('th_default')}}</span><bird-icon v-if="theme === x.id" name="check" :size="15"></bird-icon></span><small>{{about(x.id)}}</small></span>
            </label>
          </div>
        </template>
      </div>
      <div class="win-foot">
        <button v-if="theme !== before" type="button" class="btn" @click="back" data-testid="theme-back"><bird-icon name="rotate-ccw" :size="14"></bird-icon> {{t('th_back', {name: was.label})}}</button>
        <button type="button" class="btn btn-primary win-end" @click="$emit('close')" data-testid="theme-done">{{t('th_done')}}</button>
      </div>
    </div>
  </div>`
  };

  // ── SpectroModal — extracted to bird-spectro-modal.js ──────────────────
  // Loaded separately, registers as BIRDASH._SpectroModal
  // ── Filter UI components ──────────────────────────────────────────────────

  // <filter-period :f="fp">: the one choice of a period; each page says which buttons (useFilterPeriod).
  const FilterPeriod = {
    props: { f: { type: Object, required: true } },
    setup() { return { t: useI18n().t }; },
    template: `
<div class="bf-period" data-testid="filter-period">
  <div class="seg seg-wrap" role="group" :aria-label="t('period')">
    <button v-for="b in f.quickButtons.value" :key="b.key" type="button" :aria-pressed="b.active" :title="b.tip" :data-testid="'filter-period-' + b.key" @click="f.setPeriod(b.key)">{{b.label}}</button>
  </div>
  <div v-if="f.period.value==='custom'" class="bf-period-custom">
    <input type="date" class="in" :aria-label="t('wx_from_d')" :value="f.dateFrom.value" :max="f.dateTo.value" @change="$event.target.value && f.setCustomRange($event.target.value, f.dateTo.value)" data-testid="filter-period-date-from">
    <span class="bf-date-sep">→</span>
    <input type="date" class="in" :aria-label="t('wx_to_d')" :value="f.dateTo.value" :min="f.dateFrom.value" @change="$event.target.value && f.setCustomRange(f.dateFrom.value, $event.target.value)" data-testid="filter-period-date-to">
  </div>
</div>`
  };

  // <reset-filters :on="changed" @reset="…">: every filter back to the usual choice; there only when one is not.
  const ResetFilters = {
    props: { on: { type: Boolean, default: false } },
    emits: ['reset'],
    setup() { return { t: useI18n().t }; },
    template: `<button v-if="on" type="button" class="btn" @click="$emit('reset')" data-testid="filter-reset">{{t('reset_filter')}}</button>`,
  };

  // ── On a phone (the width where the bar of the bottom is) ───────────────
  const _phoneMq = window.matchMedia ? window.matchMedia('(max-width: 768px)') : { matches: false };
  const phone = ref(_phoneMq.matches);
  if (_phoneMq.addEventListener) _phoneMq.addEventListener('change', e => { phone.value = e.matches; });

  // <phone-sheet :open :title :done @close>: the filters of a page. On a
  // computer, its content where it stands; on a phone, a window that comes from
  // the bottom when « open », closed by its button, the cross, Escape or a tap
  // beside. What is chosen applies at once.
  const PhoneSheet = {
    props: { open: { type: Boolean, default: false }, title: { type: String, default: '' }, done: { type: String, default: '' } },
    emits: ['close'],
    setup() { return { t: useI18n().t, phone }; },
    template: `<slot v-if="!phone"></slot>
<teleport v-else-if="open" to="body"><div class="sheet-back" @click.self="$emit('close')"><section class="sheet" v-dialog="() => $emit('close')" role="dialog" aria-modal="true" :aria-label="title" data-testid="phone-sheet">
  <div class="sheet-head"><div class="card-title">{{title}}</div><button type="button" class="btn btn-icon btn-quiet" @click="$emit('close')" :title="t('close')" :aria-label="t('close')" data-testid="phone-sheet-close"><bird-icon name="x" :size="20"></bird-icon></button></div>
  <div class="sheet-body"><slot></slot></div>
  <div class="sheet-foot"><button type="button" class="btn btn-primary" @click="$emit('close')" data-testid="phone-sheet-done">{{done || t('sheet_done')}}</button></div>
</section></div></teleport>`,
  };

  // <fold-note :title>: what a page must say at length, on one line to open. Without a
  // title: the detectors have changed, said with the same words on every page.
  const FoldNote = {
    props: { title: { type: String, default: '' } },
    setup() { return { t: useI18n().t }; },
    template: `<details class="fold" data-testid="fold-note"><summary><bird-icon name="alert-circle" :size="17"></bird-icon><span class="fold-t">{{title || t('fold_detectors')}}</span><bird-icon name="chevron-down" :size="16" class="fold-sign"></bird-icon></summary><slot></slot></details>`,
  };

  const FilterConfidence = {
    props: {
      // locked: show the station threshold (set in Settings) instead of a
      // slider. Only tool pages (Detections, Review, Purge) keep a slider.
      locked:      { type: Boolean, default: false },
      confidence:  { type: Number, default: 0.7 },
      confEditing: { type: Boolean, default: false },
      confEditVal: { type: Number, default: 70 },
    },
    emits: ['update:confidence', 'start-edit', 'commit-edit', 'update:confEditVal'],
    setup(props, { emit }) {
      const { t } = useI18n();
      function onSlider(e) { emit('update:confidence', parseFloat(e.target.value)); }
      return { fmtPct, t, onSlider };
    },
    template: `
<div v-if="locked" class="bf-confidence bf-confidence--locked" data-testid="filter-confidence">
  <span class="bf-conf-pct">≥ {{fmtPct(confidence)}}</span>
  <bird-help term="display_threshold"></bird-help>
  <a href="settings.html#detection" class="bf-conf-link">{{t('display_threshold_change')}}</a>
</div>
<div v-else class="bf-confidence" data-testid="filter-confidence">
  <div class="bf-conf-row">
    <input type="range" class="range" min="0" max="1" step="0.05"
           :value="confidence" @input="onSlider($event)"
           :aria-label="t('avg_confidence')"
           data-testid="filter-confidence-slider">
    <button v-if="!confEditing" type="button" class="bf-conf-pct" @click="$emit('start-edit')"
          :title="t('click_to_edit')" :aria-label="fmtPct(confidence) + ' : ' + t('click_to_edit')"
          data-testid="filter-confidence-pct">{{fmtPct(confidence)}}</button>
    <input v-else type="number" class="bf-conf-edit" min="0" max="100"
           :value="confEditVal"
           @input="$emit('update:confEditVal', parseInt($event.target.value)||0)"
           @keydown.enter="$emit('commit-edit')"
           @blur="$emit('commit-edit')"
           ref="confInput"
           data-testid="filter-confidence-edit">
  </div>
</div>`
  };

  const FilterSpecies = {
    props: {
      source:         { type: Array,   default: () => [] },
      selectedSpecies:{ type: Array,   default: () => [] },
      filteredList:   { type: Array,   default: () => [] },
      speciesSearch:  { type: String,  default: '' },
      allSelected:    { type: Boolean, default: false },
      spName:         { type: Function, default: (n) => n },
    },
    emits: ['toggle-species', 'toggle-all', 'update:speciesSearch'],
    setup(props, { emit }) {
      const { t } = useI18n();
      return { t };
    },
    template: `
<div class="bf-species">
  <input class="in" type="search" :aria-label="t('filter_species_ph')"
         :placeholder="t('filter_species_ph')"
         :value="speciesSearch"
         @input="$emit('update:speciesSearch', $event.target.value)">
  <button type="button" class="btn btn-sm" @click="$emit('toggle-all')">{{allSelected ? t('deselect_all') : t('select_all')+' ('+source.length+')'}}</button>
  <div class="bf-sp-list">
    <label v-for="sp in filteredList" :key="sp.name" class="ck bf-sp-item">
      <input type="checkbox" :checked="selectedSpecies.includes(sp.name)" @change="$emit('toggle-species', sp.name)">
      <span class="bf-sp-name" :title="sp.name">{{spName(sp.name, sp.sci)}}</span>
      <span class="bf-sp-count">{{sp.count}}</span>
    </label>
  </div>
</div>`
  };

  // ── Swipe directive ──────────────────────────────────────────────────────
  // Usage: v-swipe="{ left: fn, right: fn }"
  const vSwipe = {
    mounted(el, binding) {
      let sx = 0, sy = 0;
      el.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
      el.addEventListener('touchend', e => {
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;
        if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx)) return;
        const fns = binding.value || {};
        if (dx < 0 && fns.left) fns.left();
        if (dx > 0 && fns.right) fns.right();
      }, { passive: true });
    }
  };

  // Enregistre les composants globaux sur une instance d'app Vue
  // ── <sound-trace>: the strength of a sound over time, under its picture ──
  // sound: { pcm, sr, lo, hi } (Vue.markRaw or shallowRef), t0 and t1 in seconds.
  // The slot is for the cursor. Shown or hidden everywhere at once (TRACE_ON).
  const TRACE_KEY = 'birdash_sound_trace', TRACE_ON = ref(true);
  try { TRACE_ON.value = localStorage.getItem(TRACE_KEY) !== '0'; } catch { /* private mode */ }
  function setSoundTrace(on) { TRACE_ON.value = on; try { localStorage.setItem(TRACE_KEY, on ? '1' : '0'); } catch { /* private mode */ } }
  /** « 1.5 to 8 kHz »: what the trace keeps. */
  function traceBand(t, lang, s) { const kHz = v => (v / 1000).toLocaleString(lang, { maximumFractionDigits: 1 }); return s ? t('trace_band', { a: kHz(s.lo), b: kHz(s.hi) }) : ''; }
  // ── Spectrograms in black on white, everywhere at once: CSS, « data-spectro-negative » ──
  const NEG_KEY = 'birdash_spectro_negative', NEGATIVE = ref(false);
  const showNegative = on => { NEGATIVE.value = on; document.documentElement.toggleAttribute('data-spectro-negative', on); };
  try { if (localStorage.getItem(NEG_KEY) === '1') showNegative(true); } catch { /* private mode */ }
  function setSpectroNegative(on) { showNegative(on); try { localStorage.setItem(NEG_KEY, on ? '1' : '0'); } catch { /* private mode */ } }
  const SoundTrace = {
    props: { sound: { type: Object, default: null }, t0: { type: Number, default: 0 }, t1: { type: Number, required: true } },
    setup(p) {
      const { t, lang } = useI18n(), canvas = ref(null);
      let trace = null, of = null, queued = 0, ro = null;
      function draw() {
        queued = 0;
        const el = canvas.value, s = p.sound;
        if (!el || !s || !s.pcm || !el.clientWidth) return;
        if (of !== s) { trace = U.soundTrace(s.pcm, s.sr, s); of = s; }
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        el.width = Math.min(2400, Math.round(el.clientWidth * dpr)); el.height = Math.round(el.clientHeight * dpr);
        U.drawSoundTrace(trace, el, p.t0, p.t1, getComputedStyle(el).color);
      }
      const queue = () => { if (!queued) queued = requestAnimationFrame(draw); };
      watch(() => [p.sound, p.t0, p.t1], queue);
      watch(canvas, c => { if (ro) ro.disconnect(); ro = null; if (!c) return; queue(); if (window.ResizeObserver) { ro = new window.ResizeObserver(queue); ro.observe(c); } });
      onUnmounted(() => { if (ro) ro.disconnect(); cancelAnimationFrame(queued); });
      return { t, canvas, on: TRACE_ON, band: computed(() => traceBand(t, lang.value, p.sound)) };
    },
    template: `<div v-if="on && sound" class="sound-trace" :title="t('trace_tip') + ' (' + band + ')'" data-testid="sound-trace"><canvas ref="canvas" role="img" :aria-label="t('trace_name') + ', ' + band"></canvas><slot></slot></div>`,
  };

  // For the banner of the pages without a header (wall screens).
  window.BIRDASH_UTILS.apiDownText = () => useI18n().t('lf_text');

  // ── <load-failed @retry="load">: what a page could not read ─────────────
  // The one way to say it, on every page: a failure is never shown as « nothing
  // heard ». Tries again by itself every half minute while the page is looked at:
  // a station that restarts comes back without a click.
  const LoadFailed = {
    props: { text: { type: String, default: 'lf_text' } },      // another reason than the station itself
    emits: ['retry'],
    setup(props, { emit }) {
      const { t } = useI18n();
      const timer = setInterval(() => { if (!document.hidden) emit('retry'); }, 30000);
      onUnmounted(() => clearInterval(timer));
      return { t };
    },
    template: `<div class="note note-bad load-failed" role="alert" data-testid="load-failed"><bird-icon name="alert-triangle" :size="16"></bird-icon><span>{{t(text)}}</span><button type="button" class="btn btn-sm" @click="$emit('retry')" data-testid="load-retry"><bird-icon name="refresh-cw" :size="13"></bird-icon> {{t('home_retry')}}</button></div>`,
  };

  function registerComponents(app) {
    // On the element with role="dialog": v-dialog="close"; nothing as value while it may not be closed.
    app.directive('dialog', {
      mounted(el, b) { el._window = U.openWindow(el, b.value); },
      updated(el, b) { el._window.setClose(b.value); },
      unmounted(el) { el._window.leave(); },
    });
    app.component('load-failed', LoadFailed);
    app.component('reset-filters', ResetFilters);
    app.component('phone-sheet', PhoneSheet);
    app.component('fold-note', FoldNote);
    app.component('sound-trace', SoundTrace);
    app.directive('swipe', vSwipe);
    app.component('birdash-shell', PibirdShell);
    app.component('bird-icon', BirdIcon);
    app.component('bird-img', BirdImg);
    app.component('bird-help', BirdHelp);
    app.component('trust-level', TrustLevel);
    app.component('trust-bar', TrustBar);
    app.component('trust-mark', TrustMark);
    app.component('theme-window', ThemeWindow);
    if (window.BIRDASH && window.BIRDASH._SpectroModal) app.component('spectro-modal', window.BIRDASH._SpectroModal);
    if (window.BIRDASH && window.BIRDASH._ReferenceSound) { app.component('reference-sound', window.BIRDASH._ReferenceSound); app.component('reference-list', window.BIRDASH._ReferenceList); }
    if (window.BIRDASH && window.BIRDASH._OtherBird) app.component('other-bird', window.BIRDASH._OtherBird);
    if (window.BIRDASH && window.BIRDASH._HearAnswers) app.component('hear-answers', window.BIRDASH._HearAnswers);
    app.component('filter-period', FilterPeriod);
    app.component('filter-confidence', FilterConfidence);
    app.component('filter-species', FilterSpecies);
    // Inject format helpers into every template so pages can use
    // {{fmtTemp(x)}} / {{fmtWind(x)}} / {{fmtSize(b)}} directly — reactive
    // because each helper reads effUnits/effTimeFormat/… at call time and
    // template renders are tracked effects.
    Object.assign(app.config.globalProperties, {
      fmtTemp, fmtWind, fmtPressure, fmtSize,
      fmtNumber, fmtPercent, fmtDate, fmtTime, fmtDateTime,
      unitLabel, firstDayOfWeek,
    });
    return app;
  }

  /**
   * Version of the station, for the screens that stay open for days: they
   * reload when it changes, within a minute or as soon as they are looked at
   * again. Not while a clip is open: the reload waits for it to be closed.
   */
  /** The figures of the day for the wall screens, counted in songs like Today. */
  async function wallDay(conf) {
    try {
      const r = await fetch(`${BIRD_CONFIG.apiUrl}/live/day?conf=${conf}`);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      U.clearApiBanner();
      return d;
    } catch (e) { U.showApiBanner(); throw e; }      // the figures on the wall are old: say so
  }
  function useStationVersion() {
    const version = Vue.ref('');
    let old = false;
    const reload = () => { if (old && !_spectroModal.open) location.reload(); };
    async function look() {
      if (document.hidden) return;
      try {
        const d = await (await fetch(BIRD_CONFIG.apiUrl + '/health?light=1', { cache: 'no-store' })).json();
        if (!d.version) return;
        if (version.value && d.version !== version.value) { old = true; reload(); } else version.value = d.version;
      } catch { /* restarting: next time */ }
    }
    look();
    const timer = setInterval(look, 60000);
    document.addEventListener('visibilitychange', look);
    Vue.watch(() => _spectroModal.open, reload);
    Vue.onUnmounted(() => { clearInterval(timer); document.removeEventListener('visibilitychange', look); });
    return version;
  }

  // ── Export global ─────────────────────────────────────────────────────────
  window.BIRDASH = {
    sharedJson, detectors, DETECTORS, DETECTOR_MARKS, detectorName, detectorsText, detectorTexts, useStationVersion, wallDay, judge, offerUndo, useMigrations,
    // Vue composables
    useI18n, useTheme, useNav, useChart, useClip, useAudioPlayer, useFavorites, useSpeciesNames, useToast, useDelayedLoading, useAbortableLoader, useFormat, updateSiteIdentity, exportChart,
    // Filter composables
    useFilterPeriod, useChoices, keepInAddress, useFilterConfidence, useFilterSpecies, buildWhereClause,
    // Vue components
    PibirdShell, BirdIcon, registerComponents, MODEL_LABELS, vSwipe,
    phone,   // true at the width where the bar of the bottom is
    // (_spectroModal is also exported below alongside open/closeSpectroModal —
    // keep that grouping, drop the duplicate here.)
    // Wrapper with reactive lang injection (calls BIRDASH_UTILS under the hood)
    buildSpeciesLinks,
    // Re-exports from BIRDASH_UTILS for backward compatibility
    // (pages destructure these from BIRDASH, so they must remain available)
    birdQuery:        U.birdQuery,
    escHtml:          U.escHtml,
    safeHtml:         U.safeHtml,
    authHeaders:      U.authHeaders,
    // fmtDate / fmtTime — upgraded to reactive, locale-aware versions (see
    // useFormat above). Backward-compatible signatures: accept "YYYY-MM-DD"
    // and "HH:MM[:SS]" strings just like the originals in bird-shared.js.
    fmtDate,
    fmtTime,
    ask, fmtN, fmtPct, confClass, speciesLink, speciesHref,
    localDateStr:     U.localDateStr,
    daysAgo:          U.daysAgo,
    freshnessLabel:   U.freshnessLabel,
    buildAudioUrl:    U.buildAudioUrl,
    fetchSpeciesImage:U.fetchSpeciesImage,
    photoUrl: U.photoUrl,
    getUrlParam:      U.getUrlParam,
    navigateTo:       U.navigateTo,
    chartDefaults:    U.chartDefaults,
    tone:             U.tone,
    thumbRows:        U.thumbRows,
    spinnerHTML:      U.spinnerHTML,
    shortModel:       U.shortModel,
    family:           U.family,
    familySql:        U.familySql,
    modelClass:       U.modelClass,
    wmoIcon:          U.wmoIcon,
    wmoKey:           U.wmoKey,
    weatherToday:     U.weatherToday,
    detectionMoment:  U.detectionMoment,
    useWallMoment,
    axisTicks:        U.axisTicks,
    quickPlaySpecies: U.quickPlaySpecies,
    // DSP
    fftInPlace:          U.fftInPlace,
    buildColorLUT:       U.buildColorLUT,
    COLOR_LUT:           U.COLOR_LUT,
    renderSpectrogram:   U.renderSpectrogram,
    drawSpectrogramFromPcm: U.drawSpectrogramFromPcm,
    fetchAndDecodeAudio: U.fetchAndDecodeAudio,
    highpassIIR:         U.highpassIIR,
    spectralSubtract:    U.spectralSubtract,
    cleanAudioPipeline:  U.cleanAudioPipeline,
    lowCut:              U.lowCut,
    encodeWav:           U.encodeWav,
    SPECTRO_FILTER_STEPS: U.SPECTRO_FILTER_STEPS,
    // Bbox overlay (Detection Refinement Phase 1B)
    getBboxOverlayEnabled: U.getBboxOverlayEnabled,
    setBboxOverlayEnabled: U.setBboxOverlayEnabled,
    attachBboxOverlay:     U.attachBboxOverlay,
    showCall:              U.showCall,
    soundTraceOn: TRACE_ON,
    setSoundTrace,
    spectroNegative: NEGATIVE,
    setSpectroNegative,
    traceBand,
    // Spectrogram modal
    openSpectroModal: openSpectroModal,
    referenceHeard,
    clipPlayed,
    closeSpectroModal: closeSpectroModal,
    _spectroModal: _spectroModal,
    // Direct access to translations
    TRANSLATIONS: _TRANSLATIONS,
    ready: Promise.all([_i18nLoaded, _displayConfLoaded, _detectorsLoaded]),
    forgetDisplayConf,
  };

})(Vue, BIRD_CONFIG, window.BIRDASH_UTILS);
