/**
 * bird-shared.js — Pure utility functions for BIRDASH (no Vue dependency)
 *
 * Depends on: bird-config.js (BIRD_CONFIG must be loaded first)
 * Exposes: window.BIRDASH_UTILS = { ... }
 *
 * These functions are framework-agnostic and can be used by any page,
 * whether it uses Vue, vanilla JS, or another framework.
 */

// ── Web Vitals instrumentation ──────────────────────────────────────────
// Runs as early as possible (bird-shared.js loads before Vue boot) to
// capture FCP / LCP / CLS / TBT for every page navigation. Numbers are
// stored on window.BIRDASH_VITALS so they can be inspected from the
// devtools console (window.BIRDASH_VITALS) or surfaced via /api/perf
// later. Logged once on visibilitychange so the final values land in the
// console without polling.
(function setupVitals() {
  if (typeof PerformanceObserver === 'undefined') return;
  const v = { FCP: null, LCP: null, CLS: 0, TBT: 0, navStart: performance.now() };
  window.BIRDASH_VITALS = v;
  const tryObserve = (type, cb) => {
    try { new PerformanceObserver(list => list.getEntries().forEach(cb))
      .observe({ type, buffered: true }); } catch (_) { /* unsupported */ }
  };
  tryObserve('paint', e => {
    if (e.name === 'first-contentful-paint') v.FCP = Math.round(e.startTime);
  });
  tryObserve('largest-contentful-paint', e => {
    v.LCP = Math.round(e.startTime);   // keep the latest (LCP can update)
  });
  tryObserve('layout-shift', e => {
    if (!e.hadRecentInput) v.CLS = Math.round((v.CLS + e.value) * 1000) / 1000;
  });
  tryObserve('longtask', e => {
    // TBT = sum of (longtask duration - 50ms) for every task >50ms.
    if (e.duration > 50) v.TBT = Math.round(v.TBT + (e.duration - 50));
  });
  // Final snapshot when the user navigates away. console.log so it appears
  // in /system.html's logs view alongside the other backend traces.
  let _logged = false;
  function flush() {
    if (_logged) return; _logged = true;
    const page = location.pathname.split('/').pop() || 'index';
    console.log('[vitals]', page, JSON.stringify({
      FCP: v.FCP, LCP: v.LCP, CLS: v.CLS, TBT: v.TBT,
    }));
  }
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);
})();

;(function (BIRD_CONFIG) {
  'use strict';

  // ── API Query ────────────────────────────────────────────────────────────

  // ── Global API error tracking ──────────────────────────────────────────
  let _apiFailCount = 0;
  let _apiBannerShown = false;

  function _showApiBanner() {
    if (_apiBannerShown) return;
    _apiBannerShown = true;
    // A page that says it itself needs no banner: leave it the time to do so.
    setTimeout(() => {
      if (!_apiBannerShown) return;
      if (document.querySelector('.load-failed')) { _apiBannerShown = false; return; }
      _drawApiBanner();
    }, 600);
  }

  function _drawApiBanner() {
    if (document.querySelector('.api-error-banner')) return;
    const el = document.createElement('div');
    el.className = 'api-error-banner';
    el.setAttribute('role', 'alert');
    const text = document.createElement('span'), close = document.createElement('button');
    text.textContent = window.BIRDASH_UTILS.apiDownText();
    close.type = 'button'; close.textContent = '×'; close.addEventListener('click', () => el.remove());
    el.append(text, close);
    document.body.prepend(el);
  }

  function _clearApiBanner() {
    _apiFailCount = 0;
    if (_apiBannerShown) {
      const el = document.querySelector('.api-error-banner');
      if (el) el.remove();
      _apiBannerShown = false;
    }
  }

  // Optional third arg: { signal } — forward an AbortSignal so callers
  // can cancel an in-flight query when a fresher one is about to fire.
  // _loadEpoch race guards already throw away stale responses on the
  // client; adding abort means we *also* stop the server processing them
  // and the JSON parse never runs. AbortError is rethrown so the caller
  // can early-return without firing the generic 'birdash:error' toast.
  async function birdQuery(sql, params = [], options = {}) {
    let res;
    try {
      res = await fetch(`${BIRD_CONFIG.apiUrl}/query`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ sql, params }),
        signal:  options.signal,
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw e;
    }
    if (!res.ok) { _apiFailCount++; if (_apiFailCount >= 3) _showApiBanner(); const err = new Error(`HTTP ${res.status}`); if (res.status !== 429) window.dispatchEvent(new CustomEvent('birdash:error', { detail: '' })); throw err; }
    _clearApiBanner();
    let data;
    try { data = await res.json(); }
    catch (e) {
      if (e.name === 'AbortError') throw e;
      // Empty/invalid body — typical during a service restart. Treat as transient.
      _apiFailCount++;
      if (_apiFailCount >= 3) _showApiBanner();
      throw new Error('API unavailable');
    }
    if (data.error) { window.dispatchEvent(new CustomEvent('birdash:error', { detail: data.error })); throw new Error(data.error); }
    return data.rows.map(row => {
      const obj = {};
      data.columns.forEach((col, i) => { obj[col] = row[i]; });
      return obj;
    });
  }

  // ── Authenticated fetch (for write operations) ──────────────────────────
  // Automatically adds Authorization header if BIRD_CONFIG.apiToken is set.
  function authHeaders() {
    const h = { 'Content-Type': 'application/json' };
    if (BIRD_CONFIG.apiToken) h['Authorization'] = `Bearer ${BIRD_CONFIG.apiToken}`;
    return h;
  }

  // ── Formatting ───────────────────────────────────────────────────────────

  // fmtDate / fmtTime live in bird-vue-core.js as locale-aware versions.
  // The legacy DD/MM/YYYY + HH:MM helpers used to live here; removed
  // after grep confirmed zero callers (vue-core's exports win on BIRDASH).

  /** Text to compare: no accents, no capitals; « œ » is « oe », hyphens and apostrophes are spaces. */
  const fold = x => String(x == null ? '' : x).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/[’'‘-]/g, ' ').replace(/\s+/g, ' ');
  /** What was typed → a test on any number of names: finder('mesange')('Mésange bleue') is true. Nothing typed finds all. */
  function finder(typed) {
    const q = fold(typed).trim();
    return (...names) => !q || names.some(n => fold(n).includes(q));
  }

  /** Hands a file to the browser. */
  function saveAs(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  /** rows: lists of cells, the headings first. The mark at the start makes Excel read the accents. */
  function saveCsv(name, rows) {
    const cell = v => { const x = v == null ? '' : String(v); return /[",;\n\r]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
    saveAs(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }), name);
  }

  function localDateStr(d) {
    if (!d || typeof d.getFullYear !== 'function') d = new Date();   // a Date from any frame
    const y   = d.getFullYear();
    const m   = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function daysAgo(n) {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return localDateStr(d);
  }

  /**
   * freshnessLabel — human-readable time elapsed since a date/time.
   * @param {string} dateStr - Date string (YYYY-MM-DD)
   * @param {string} timeStr - Time string (HH:MM:SS)
   * @param {function} t - Translation function (key, vars) => string
   */
  function freshnessLabel(dateStr, timeStr, t) {
    if (!dateStr || !timeStr) return '\u2014';
    const last    = new Date(`${dateStr}T${timeStr}`);
    const diffMs  = Date.now() - last.getTime();
    const diffMin = Math.max(0, Math.floor(diffMs / 60000));
    if (diffMin < 60)   return t('minutes_ago', { n: diffMin });
    if (diffMin < 1440) return t('hours_ago',   { n: Math.floor(diffMin / 60) });
    return t('days_ago', { n: Math.floor(diffMin / 1440) });
  }

  // ── Navigation ───────────────────────────────────────────────────────────

  function getUrlParam(name) {
    return new URLSearchParams(window.location.search).get(name);
  }

  function navigateTo(page, params) {
    if (!params) params = {};
    const qs = new URLSearchParams(params).toString();
    window.location.href = `${page}${qs ? '?' + qs : ''}`;
  }

  // ── Audio ────────────────────────────────────────────────────────────────

  // What the page speaks of: the station, or a place where a recorder was left
  // (report.html?place=…). Its sounds and its answers have addresses of their own.
  let _place = '';
  const atPlace = id => { if (id !== undefined) _place = /^[0-9a-f]{12}$/.test(id || '') ? id : ''; return _place; };
  const apiHere = path => `${BIRD_CONFIG.apiUrl}${_place ? '/places/' + _place : ''}${path}`;

  function buildAudioUrl(fileName) {
    if (!fileName) return null;
    const m = fileName.match(/^(.+?)-\d+-(\d{4}-\d{2}-\d{2})-/);
    if (!m) return null;
    if (_place) return apiHere('/sound?file=' + encodeURIComponent(fileName));
    return `${BIRD_CONFIG.audioUrl}/By_Date/${encodeURIComponent(m[2])}/${encodeURIComponent(m[1])}/${encodeURIComponent(fileName)}`;
  }

  // ── Maps ─────────────────────────────────────────────────────────────────
  let _leaflet = null;
  /** Leaflet, fetched from the station when a page first draws a map. */
  function loadLeaflet() {
    return _leaflet || (_leaflet = new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'vendor/leaflet/leaflet.css';
      const script = document.createElement('script');
      script.src = 'vendor/leaflet/leaflet.js';
      script.onload = resolve;
      script.onerror = () => { _leaflet = null; reject(new Error('leaflet.js not loaded')); };
      // Leaflet reads the path of its pictures from the style sheet.
      link.onload = link.onerror = () => document.head.appendChild(script);
      document.head.appendChild(link);
    }));
  }

  // ── Species links ────────────────────────────────────────────────────────

  /** « 12 % » or « 12% », as each language writes it. */
  const percentSign = lang => (lang === 'en' || lang === 'it' || lang === 'nl' ? '%' : '\u00a0%');
  /** The name of a month inside a sentence: a capital in English and German only. */
  const monthInText = (name, lang) => (lang === 'en' || lang === 'de' ? name : name.toLowerCase());
  // A date with its month in letters. French says « 1er janvier », which the
  // browser does not know. Every page writes such dates with these two.
  const dayNo = (n, lang) => (+n === 1 && lang === 'fr' ? '1er' : String(+n));
  const dateWords = (d, lang, opts) => {
    const s = d.toLocaleDateString(lang, opts);
    return lang === 'fr' ? s.replace(/(^|\D)1 (?=\p{L})/u, (_, before) => before + '1er ') : s;
  };
  /** The same from a day, a month (0 to 11) and the names of the months: « 1er janv », "1 Jan". */
  const dayMonth = (day, month, names, lang) => dayNo(day, lang) + '\u00a0' + monthInText(names[month], lang);

  /**
   * buildSpeciesLinks — external reference links for a species.
   * @param {string} comName - Common name
   * @param {string} sciName - Scientific name
   * @param {string} lang - Language code for Wikipedia (e.g. 'fr', 'en', 'nl', 'de')
   */
  // ── Windows: the same keys in all of them ──────────────────────────────
  // Escape closes the one on top, Tab stays inside it, and the keyboard goes
  // back where it came from. Used through v-dialog (bird-vue-core.js). The keys
  // of the page behind keep quiet: they ask windowOpen() first.
  const _windows = [];
  const windowOpen = () => _windows.length > 0;
  const windowOnTop = el => !!el && windowOpen() && _windows[_windows.length - 1].el === el;

  function _stopsOf(el) {
    const all = [...el.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled):not([type=hidden]), select:not(:disabled), textarea:not(:disabled), summary, iframe, video[controls], audio[controls], [tabindex]:not([tabindex="-1"])')]
      .filter(x => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden');
    // A group of circles is one stop: the one chosen, else the first.
    const group = x => all.filter(y => y.type === 'radio' && y.name === x.name);
    return all.filter(x => x.type !== 'radio' || !x.name || x === (group(x).find(y => y.checked) || group(x)[0]));
  }
  function _windowKey(e) {
    const w = _windows[_windows.length - 1];
    if (!w || e.isComposing) return;
    if (e.key === 'Escape') {
      if (w.el.querySelector('.bird-help-pop')) return;      // the bubble first: it closes itself
      e.preventDefault(); e.stopPropagation();
      if (typeof w.close === 'function') w.close();
    } else if (e.key === 'Tab') {
      const f = _stopsOf(w.el), a = document.activeElement, last = f[f.length - 1];
      if (!f.length) { e.preventDefault(); w.el.focus({ preventScroll: true }); }
      else if (!w.el.contains(a) || a === (e.shiftKey ? f[0] : last) || (e.shiftKey && a === w.el)) { e.preventDefault(); (e.shiftKey ? last : f[0]).focus(); }
    }
  }
  /** close: what Escape does; nothing while the window may not be closed. Gives back setClose and leave. */
  function openWindow(el, close) {
    const w = { el, close, opener: document.activeElement, below: _windows[_windows.length - 1] };
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    if (!_windows.length) window.addEventListener('keydown', _windowKey, true);
    _windows.push(w);
    if (!el.contains(document.activeElement)) (el.querySelector('[data-first]') || el).focus({ preventScroll: true });
    return {
      setClose(fn) { w.close = fn; },
      leave() {
        const i = _windows.indexOf(w);
        if (i >= 0) _windows.splice(i, 1);
        if (!_windows.length) window.removeEventListener('keydown', _windowKey, true);
        const a = document.activeElement;
        // Not when the page has already sent the keyboard elsewhere.
        if (a && a !== document.body && !el.contains(a)) return;
        // Opened from a window that is gone too: where that one came from.
        const seen = x => x && x !== document.body && x.isConnected && x.getClientRects().length;
        const to = seen(w.opener) ? w.opener : w.below && seen(w.below.opener) ? w.below.opener : null;
        if (to) to.focus({ preventScroll: true });
      },
    };
  }

  function buildSpeciesLinks(comName, sciName, lang) {
    const sci     = encodeURIComponent(sciName || '');
    const sciWiki = (sciName || '').replace(/ /g, '_');
    const wikiLang = lang || 'en';
  return {
      xenocanto:   { url: 'https://xeno-canto.org/explore?query=' + sci,           label: 'Xeno-canto',  icon: '\uD83C\uDFB5' },
      ebird:       { url: 'https://ebird.org/search?q=' + sci,                     label: 'eBird',        icon: '\uD83C\uDF0D' },
      wikipedia:   { url: 'https://' + wikiLang + '.wikipedia.org/wiki/' + sciWiki, label: 'Wikipedia',    icon: '\uD83D\uDCD6' },
      inaturalist: { url: 'https://www.inaturalist.org/taxa/search?q=' + sci,       label: 'iNaturalist',  icon: '\uD83D\uDD2C' },
      avibase:     { url: 'https://avibase.bsc-eoc.org/search.jsp?query=' + sci,    label: 'Avibase',      icon: '\uD83D\uDCCB' },
    };
  }

  // ── Species image ────────────────────────────────────────────────────────

  async function fetchSpeciesImage(sciName, lang) {
    if (!sciName) return null;
    var wikiLang = (lang && lang !== 'en') ? lang : 'en';
    var title = sciName.replace(/ /g, '_');
    try {
      // Try user's language first
      var res = await fetch(
        'https://' + wikiLang + '.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title)
      );
      if (res.ok) {
        var data = await res.json();
        if (data.thumbnail && data.thumbnail.source) return data.thumbnail.source.replace(/\/(\d+)px-/, '/150px-');
      }
      // Fallback to English if no image in user's language
      if (wikiLang !== 'en') {
        var res2 = await fetch(
          'https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title)
        );
        if (res2.ok) {
          var data2 = await res2.json();
          var u = (data2.thumbnail && data2.thumbnail.source) || null;
          return u ? u.replace(/\/(\d+)px-/, '/150px-') : null;
        }
      }
      return null;
    } catch(e) { return null; }
  }

  // ── Photo URL helper ─────────────────────────────────────────────────────
  // Single source of truth: server /api/photo handles caching + resolution.
  // No more client-side iNaturalist/Wikipedia fallbacks or localStorage cache.

  // size 'large' (about 1000 px) for big displays: kiosk, liveboard.
  // size: 'large' for the big photo, or 160 / 320 for a server-made
  // thumbnail (THUMB_WIDTHS in server/routes/photos.js). Anything else
  // gives the standard photo.
  function photoUrl(sciName, size) {
    if (!sciName) return null;
    const base = BIRD_CONFIG.apiUrl + '/photo?sci=' + encodeURIComponent(sciName);
    if (size === 'large') return base + '&size=large';
    if (size === 160 || size === 320) return base + '&w=' + size;
    return base;
  }

  // One set of filter steps for every spectrogram player (modal, today,
  // recordings), so the same button means the same thing on every page.
  const SPECTRO_FILTER_STEPS = Object.freeze({
    gain:     Object.freeze([0, 5, 10, 15, 20]),             // dB
    highpass: Object.freeze([0, 200, 500, 1000, 2000]),      // Hz, 0 = off
    lowpass:  Object.freeze([0, 3000, 6000, 9000, 12000]),   // Hz, 0 = off
  });



  // ── Bubbles ────────────────────────────────────────────────────────────
  // One bubble for the page: what a title="" says, and the readings of the
  // charts. The browser draws its own title boxes, always opaque and never in
  // the theme; the attribute is taken off while ours is shown and put back
  // after. How much shows through is a choice of this browser (Settings).

  const TIP_KEY = 'birdash_tip_clear', TIP_CLEAR = 50, TIP_MAX = 80;
  /** Reads the transparency of the bubbles (percent), or sets it. */
  function tipClear(v) {
    let n = NaN;
    if (v === undefined) { try { n = parseInt(localStorage.getItem(TIP_KEY), 10); } catch (e) {} }
    else n = Math.round(Number(v));
    n = Number.isFinite(n) ? Math.min(TIP_MAX, Math.max(0, n)) : TIP_CLEAR;
    if (v !== undefined) { try { localStorage.setItem(TIP_KEY, String(n)); } catch (e) {} }
    const root = document.documentElement;
    if (root && root.style) root.style.setProperty('--tip-clear', n + '%');
    return n;
  }

  let _tip = null, _tipOwner = null, _tipTimer = 0, _tipHidden = 0, _tipWatch = null;
  function tipBox() {
    if (!_tip) { _tip = document.createElement('div'); _tip.className = 'tip'; _tip.id = 'bird-tip'; _tip.setAttribute('role', 'tooltip'); }
    if (!_tip.isConnected) document.body.appendChild(_tip);
    return _tip;
  }
  /** Shows the bubble by a rectangle: under it, or over it when there is no room. */
  function tipAt(r) {
    const b = tipBox(), w = b.offsetWidth, h = b.offsetHeight, W = document.documentElement.clientWidth, H = window.innerHeight, gap = 8;
    const y = r.bottom + gap + h <= H - 4 ? r.bottom + gap : Math.max(4, r.top - gap - h);
    b.style.transform = `translate(${Math.round(Math.max(8, Math.min(W - w - 8, (r.left + r.right) / 2 - w / 2)))}px, ${Math.round(y)}px)`;
    b.classList.add('on');
  }
  function tipHide() {
    clearTimeout(_tipTimer);
    if (_tip && _tip.classList.contains('on')) { _tip.classList.remove('on'); _tipHidden = Date.now(); }
    if (_tipWatch) { _tipWatch.disconnect(); _tipWatch = null; }
    const o = _tipOwner; _tipOwner = null;
    if (o && o.el) {
      if (!o.el.hasAttribute('title')) o.el.setAttribute('title', o.text);
      if (o.named) o.el.removeAttribute('aria-label'); else if (o.el.getAttribute('aria-describedby') === 'bird-tip') o.el.removeAttribute('aria-describedby');
    }
  }
  function tipTake(el, at) {
    const text = el.getAttribute('title');
    if (!text || !text.trim()) return;
    tipHide();
    const o = _tipOwner = { el, text, named: false, y: el.getBoundingClientRect().top };
    el.removeAttribute('title');
    // Its name may have come from the title alone.
    if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !(el.textContent || '').trim()) { el.setAttribute('aria-label', text); o.named = true; }
    else if (!el.hasAttribute('aria-describedby')) el.setAttribute('aria-describedby', 'bird-tip');
    const show = () => {
      if (_tipOwner !== o || !el.isConnected) return;
      tipBox().textContent = o.text;
      const r = el.getBoundingClientRect();
      // By a large zone, the bubble stays near the pointer.
      tipAt(at && (r.width > 260 || r.height > 90) ? { left: at.x, right: at.x, top: at.y - 6, bottom: at.y + 14 } : r);
    };
    // The page may write a new title meanwhile (a button that changes state).
    _tipWatch = new MutationObserver(() => { const n = el.getAttribute('title'); if (n === null) return; o.text = n; el.removeAttribute('title'); if (_tip && _tip.classList.contains('on')) show(); });
    _tipWatch.observe(el, { attributes: true, attributeFilter: ['title'] });
    _tipTimer = setTimeout(show, Date.now() - _tipHidden < 250 ? 0 : 350);
  }
  function tipOver(e) {
    if (e.pointerType === 'touch' || !e.target.closest) return;
    const el = e.target.closest('[title]'), cur = _tipOwner && _tipOwner.el;
    if (cur && cur.contains(e.target) && !(el && el !== cur && cur.contains(el))) return;
    if (el) tipTake(el, { x: e.clientX, y: e.clientY }); else if (cur) tipHide();
  }

  /** Reading of a chart (Chart.js « external » tooltip). */
  function chartTip({ chart, tooltip }) {
    if (!tooltip || !tooltip.opacity || !tooltip.body) { if (_tipOwner && _tipOwner.chart === chart) tipHide(); return; }
    if (!_tipOwner || _tipOwner.chart !== chart) { tipHide(); _tipOwner = { chart, y: chart.canvas.getBoundingClientRect().top }; }
    const b = tipBox(), line = (text, color) => {
      const s = document.createElement('span');
      if (typeof color === 'string') { const i = document.createElement('i'); i.style.background = color; s.appendChild(i); }
      const v = document.createElement('span'); v.textContent = text; s.appendChild(v); b.appendChild(s);
    };
    b.textContent = '';
    if (tooltip.title && tooltip.title.length) { const t = document.createElement('b'); t.textContent = tooltip.title.join('\n'); b.appendChild(t); }
    (tooltip.beforeBody || []).forEach(x => line(x));
    tooltip.body.forEach((x, i) => {
      const c = (tooltip.labelColors || [])[i] || {}, solid = [c.borderColor, c.backgroundColor].find(k => typeof k === 'string' && !/transparent|, ?0\)$/.test(k));
      [...(x.before || []), ...x.lines, ...(x.after || [])].forEach((l, k) => line(l, tooltip.options && tooltip.options.displayColors === false || k ? null : solid));
    });
    [...(tooltip.afterBody || []), ...(tooltip.footer || [])].forEach(x => line(x));
    const r = chart.canvas.getBoundingClientRect(), k = r.width / (chart.width || r.width), x = r.left + tooltip.caretX * k, y = r.top + tooltip.caretY * k;
    tipAt({ left: x, right: x, top: y - 6, bottom: y + 6 });
  }

  if (typeof document !== 'undefined' && document.addEventListener && document.documentElement && window.addEventListener) {
    tipClear();
    document.addEventListener('pointerover', tipOver, { passive: true });
    document.addEventListener('pointerout', e => { if (!e.relatedTarget) tipHide(); }, { passive: true });
    // Reached with the keyboard: the same bubble.
    document.addEventListener('focusin', e => { const el = e.target; if (el.matches && el.matches('[title]:focus-visible')) tipTake(el); });
    document.addEventListener('focusout', () => tipHide());
    document.addEventListener('pointerdown', () => tipHide(), true);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') tipHide(); });
    // What it speaks of has moved: gone, until the pointer moves again.
    window.addEventListener('scroll', () => {
      const o = _tipOwner; if (!o) return;
      const el = o.el || o.chart.canvas;
      if (el && el.isConnected && Math.abs(el.getBoundingClientRect().top - o.y) < 2) return;
      tipHide();
      document.addEventListener('pointermove', tipOver, { passive: true, once: true });
    }, { passive: true, capture: true });
    // Charts that do not use chartDefaults().
    if (typeof window !== 'undefined' && window.Chart) Object.assign(window.Chart.defaults.plugins.tooltip, { enabled: false, external: chartTip });
  }

  // ── Chart.js defaults ──────────────────────────────────────────────────

  // Thumbnails under a photo: `n` of them in full rows as wide as `width`, so
  // that none sticks out. As many a row as `min` px allows, the rows of near
  // equal length, squares up to `max` px high. `whole`: wide tiles (few
  // photos), where the photo is shown entire on a blurred ground.
  function thumbRows(n, width, o) {
    var gap = o.gap, per = Math.max(1, Math.floor((width + gap) / (o.min + gap)));
    var count = Math.ceil(n / per), rows = [], at = 0;
    for (var r = 0; r < count; r++) {
      var size = Math.floor(n / count) + (r < n % count ? 1 : 0), row = [];
      for (var i = 0; i < size; i++) row.push(at++);
      rows.push(row);
    }
    var most = rows.length ? rows[0].length : 1, side = (width - (most - 1) * gap) / most;
    return { rows: rows, h: Math.round(Math.min(side, o.max)), whole: side > o.max * 1.15 };
  }

  /** The colour of a series. A theme may bring its own ones (--viz-0 to --viz-9,
   *  docs/THEMES.md): slot n is then its colour, else it is `base`, a #rrggbb.
   *  a: opacity, for a fill. */
  function tone(n, base, a) {
    var own = getComputedStyle(document.documentElement).getPropertyValue('--viz-' + n).trim(), c = /^#[0-9a-f]{6}$/i.test(own) ? own : base;
    return a === undefined ? c : 'rgba(' + [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join(',') + ',' + a + ')';
  }

  function chartDefaults() {
    var cs     = getComputedStyle(document.documentElement);
    var txtC   = cs.getPropertyValue('--text-muted').trim()  || '#7a8a8e';
    var gridC  = (cs.getPropertyValue('--border').trim()     || '#243030') + '40';
    return {
      responsive: true,
      maintainAspectRatio: false,
      // The reading of the nearest abscissa, wherever the pointer is: no need to aim at a point.
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { color: txtC, usePointStyle: true, pointStyle: 'circle', boxWidth: 6, boxHeight: 6, padding: 14 } },
        tooltip: { enabled: false, external: chartTip },
      },
      scales: {
        x: { ticks: { color: txtC }, grid: { color: gridC, lineWidth: 0.5 }, border: { display: false } },
        y: { ticks: { color: txtC }, grid: { color: gridC, lineWidth: 0.5 }, border: { display: false } },
      },
    };
  }

  // ── HTML escape (anti-XSS) ───────────────────────────────────────────

  function escHtml(str) {
    if (typeof str !== 'string') return String(str == null ? '' : str);
    return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // ── HTML sanitizer (for v-html) ─────────────────────────────────────
  // Uses DOMPurify if available, otherwise falls back to a strict whitelist
  // approach that strips anything not explicitly allowed.

  const _SAFE_TAGS = new Set([
    'p','br','strong','b','em','i','u','span','div',
    'table','thead','tbody','tfoot','tr','th','td','caption',
    'ul','ol','li','a','h1','h2','h3','h4','h5','h6',
    'img','svg','path','line','rect','circle','text',
  ]);
  const _SAFE_ATTRS = new Set([
    'style','class','title','href','target','rel','colspan','rowspan',
    'width','height','alt','src','loading','d','viewBox','stroke',
    'stroke-width','fill','cx','cy','r','x','y','x1','y1','x2','y2',
    'data-species','data-order',
  ]);

  function safeHtml(html) {
    if (!html) return '';
    // Prefer DOMPurify if loaded
    if (typeof DOMPurify !== 'undefined') {
      return DOMPurify.sanitize(html, {
        ALLOWED_TAGS: [..._SAFE_TAGS],
        ALLOWED_ATTR: [..._SAFE_ATTRS],
        ALLOW_DATA_ATTR: false,
      });
    }
    // Fallback: parse and whitelist via DOM
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      _sanitizeNode(doc.body);
      return doc.body.innerHTML;
    } catch(e) {
      return escHtml(html);
    }
  }

  function _sanitizeNode(node) {
    const children = [...node.childNodes];
    for (const child of children) {
      if (child.nodeType === 3) continue; // text node — safe
      if (child.nodeType !== 1) { child.remove(); continue; } // remove comments etc
      if (!_SAFE_TAGS.has(child.tagName.toLowerCase())) {
        child.remove();
        continue;
      }
      // Strip disallowed attributes
      for (const attr of [...child.attributes]) {
        if (!_SAFE_ATTRS.has(attr.name.toLowerCase())) {
          child.removeAttribute(attr.name);
        }
      }
      _sanitizeNode(child);
    }
  }

  // ── Model short labels ───────────────────────────────────────────────

  const _MODEL_SHORT = {
    'BirdNET_GLOBAL_6K_V2.4_Model_FP16': 'BirdNET',
    'BirdNET_6K_GLOBAL_MODEL':           'BirdNET v1',
    'Perch_v2':                          'Perch',
    'perch_v2_original':                 'Perch v2',
    'perch_v2_fp16':                     'Perch v2',
    'perch_v2_dynint8':                  'Perch v2',
  };

  /** Which detector a model name belongs to: perch, birdnet3 (V3) or birdnet
   *  (V1, V2.4). The same rule as server/lib/detectors.js and engine/models.py. */
  function family(m) {
    return /^perch/i.test(m || '') ? 'perch' : /^birdnet.*v3\./i.test(m || '') ? 'birdnet3' : 'birdnet';
  }

  function shortModel(m) {
    if (!m) return '';
    if (family(m) === 'birdnet3') return 'BirdNET V3';
    return _MODEL_SHORT[m] || m.replace(/_/g, ' ');
  }

  /** End of the class `model-tag-…` that colours the name of a model. */
  function modelClass(m) {
    var f = family(m);
    if (f !== 'birdnet') return f === 'birdnet3' ? 'v3' : 'perch';
    var s = shortModel(m);
    return s === 'BirdNET' ? 'v24' : s === 'BirdNET v1' ? 'v1' : 'other';
  }

  /** The same rule as family(), in SQL. */
  function familySql(col) {
    return "CASE WHEN " + col + " LIKE 'perch%' THEN 'perch' WHEN " + col + " LIKE 'birdnet%v3.%' THEN 'birdnet3' ELSE 'birdnet' END";
  }

  // ── Wall displays (Live board, Mosaic): weather of today, moments ───────

  /** Icon name for a WMO weather code (Open-Meteo). */
  function wmoIcon(code) {
    if (code == null) return 'cloud';
    if (code === 0) return 'sun';
    if (code <= 2) return 'cloud-sun';
    if (code <= 48) return 'cloud';
    if (code <= 67 || (code >= 80 && code <= 82) || code >= 95) return 'cloud-rain';
    if (code >= 71 && code <= 86) return 'snowflake';
    return 'cloud';
  }
  /** i18n key describing a WMO weather code. */
  function wmoKey(code) {
    if (code == null) return '';
    if (code === 0) return 'weather_clear';
    if (code <= 2) return 'weather_partly_cloudy';
    if (code === 3) return 'weather_cloudy';
    if (code <= 48) return 'weather_fog';
    if (code <= 57) return 'weather_drizzle';
    if (code <= 67) return 'weather_rain';
    if (code <= 77) return 'weather_snow';
    if (code <= 82) return 'weather_rain';
    if (code <= 86) return 'weather_snow';
    return 'weather_storm';
  }

  /**
   * Weather now and for today: { temp, wind, code } from the hourly reading
   * of this hour (or the hour before, until it is recorded), and
   * { min, max, precip } from today's line of the daily forecast. Null if
   * nothing could be read. /api/weather returns about a month of days:
   * today's line is found by its date, never by position.
   */
  async function weatherToday(apiUrl, now) {
    now = now || new Date();
    const day = localDateStr(now);
    const out = {};
    try {
      const r = await fetch(apiUrl + '/weather?days=1');
      if (r.ok) {
        const d = (await r.json()).daily || {};
        const i = (d.time || []).indexOf(day);
        if (i >= 0) {
          out.min = (d.temperature_2m_min || [])[i];
          out.max = (d.temperature_2m_max || [])[i];
          out.precip = (d.precipitation_sum || [])[i];
        }
      }
    } catch (e) { /* keep what we have */ }
    for (const back of [0, 1]) {
      const at = new Date(now.getTime() - back * 3600000);
      if (localDateStr(at) !== day && back) break;
      try {
        const r = await fetch(apiUrl + '/weather/at?date=' + localDateStr(at) + '&time=' + String(at.getHours()).padStart(2, '0') + ':00:00');
        if (!r.ok) continue;
        const h = await r.json();
        out.temp = h.temp_c; out.wind = h.wind_kmh; out.code = h.weather_code;
        break;
      } catch (e) { /* try the hour before */ }
    }
    return Object.values(out).some(v => v != null) ? out : null;
  }

  /** Date of a detection from its Date ("YYYY-MM-DD") and Time ("HH:MM:SS"). */
  function detectionMoment(dateStr, timeStr) {
    if (!dateStr) return null;
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm, ss] = (timeStr || '00:00:00').split(':').map(Number);
    return new Date(y, m - 1, d, hh || 0, mm || 0, ss || 0);
  }

  // ── Spinner HTML ─────────────────────────────────────────────────────

  function spinnerHTML() {
    return '<div class="spinner"><div></div><div></div><div></div></div>';
  }

  // ── Taxonomy helper (shared across all pages) ──────────────────────────
  let _taxonomyCache = null;
  let _taxonomyCacheLang = null;

  const _TAXONOMY_CACHE_VER = 2; // Bump to invalidate sessionStorage

  async function loadTaxonomy(lang) {
    lang = lang || '';
    if (_taxonomyCache && _taxonomyCacheLang === lang) return _taxonomyCache;
    // Clean up legacy/stale cache keys
    try {
      sessionStorage.removeItem('birdash-taxonomy');
      const staleKeys = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('birdash-taxonomy-') && !k.endsWith('-v' + _TAXONOMY_CACHE_VER))
          staleKeys.push(k);
      }
      staleKeys.forEach(k => sessionStorage.removeItem(k));
    } catch(e) {}
    // Try sessionStorage (keyed by lang + version)
    const cacheKey = `birdash-taxonomy-${lang || 'en'}-v${_TAXONOMY_CACHE_VER}`;
    try {
      const cached = sessionStorage.getItem(cacheKey);
      if (cached) { _taxonomyCache = JSON.parse(cached); _taxonomyCacheLang = lang; return _taxonomyCache; }
    } catch(e) {}
    // Fetch from API
    try {
      const langParam = lang ? `?lang=${lang}` : '';
      const res = await fetch(`${BIRD_CONFIG.apiUrl}/taxonomy${langParam}`);
      const data = await res.json();
      if (data.species) {
        _taxonomyCache = data;
        _taxonomyCacheLang = lang;
        try { sessionStorage.setItem(cacheKey, JSON.stringify(data)); } catch(e) {}
        return data;
      }
    } catch(e) { console.warn('Could not load taxonomy:', e); }
    return { species: [], orders: {}, families: {} };
  }

  // Lookup taxonomy for a scientific name
  function getTaxonomy(sciName) {
    if (!_taxonomyCache) return null;
    return _taxonomyCache.species.find(s => s.sciName === sciName) || null;
  }

  // ── Quick play species (best detection audio) ──────────────────────────

  async function quickPlaySpecies(comName) {
    const rows = await birdQuery(
      "SELECT File_Name, Sci_Name, Com_Name, Date, Time, Confidence FROM active_detections WHERE Com_Name=? AND File_Name IS NOT NULL ORDER BY Confidence DESC LIMIT 1",
      [comName]
    );
    if (!rows.length || !rows[0].File_Name) return null;
    const r = rows[0];
    // Open spectro modal with full filters instead of simple audio play
    if (window.BIRDASH && typeof window.BIRDASH.openSpectroModal === 'function') {
      window.BIRDASH.openSpectroModal({ fileName: r.File_Name, speciesName: r.Com_Name, sciName: r.Sci_Name, confidence: r.Confidence, date: r.Date, time: r.Time });
      return null;
    }
    // Fallback: simple audio play if modal not available
    var url = buildAudioUrl(r.File_Name);
    if (!url) return null;
    if (!window._birdashQuickAudio) window._birdashQuickAudio = new Audio();
    var audio = window._birdashQuickAudio;
    if (audio.src === url && !audio.paused) { audio.pause(); return audio; }
    audio.src = url;
    audio.play();
    return audio;
  }

  // ── Ecological Guilds ───────────────────────────────────────────────
  // ── Species frequency ranges (kHz) for spectrogram overlay ──────────

  // Expected call/song frequency range per species (kHz) for spectrogram
  // overlay. Values are approximate — sourced from Xeno-Canto spectrograms
  // and field guides. A ±20% tolerance is expected. Thrushes and warblers
  // span wider bands because song is broadband; owls/doves are narrow and
  // low. Purpose is validation help, not acoustic precision.
  const SPECIES_FREQ_RANGES = {
    // ── Thrushes ────────────────────────────────────────
    'Turdus merula': { min: 1.5, max: 6.5 },
    'Turdus philomelos': { min: 1.5, max: 8 },
    'Turdus viscivorus': { min: 1.5, max: 6 },
    'Turdus pilaris': { min: 1, max: 6 },
    'Turdus iliacus': { min: 2, max: 8 },

    // ── Robins, chats, redstarts ───────────────────────
    'Erithacus rubecula': { min: 2, max: 8 },
    'Luscinia megarhynchos': { min: 1.5, max: 7 },
    'Phoenicurus phoenicurus': { min: 3, max: 7 },
    'Phoenicurus ochruros': { min: 2, max: 7 },
    'Saxicola rubicola': { min: 3, max: 8 },

    // ── Tits ────────────────────────────────────────────
    'Parus major': { min: 3, max: 8 },
    'Cyanistes caeruleus': { min: 4, max: 10 },
    'Periparus ater': { min: 5, max: 10 },
    'Poecile palustris': { min: 4, max: 8 },
    'Poecile montanus': { min: 4, max: 8 },
    'Lophophanes cristatus': { min: 4, max: 9 },
    'Aegithalos caudatus': { min: 5, max: 10 },

    // ── Warblers & kinglets ────────────────────────────
    'Phylloscopus collybita': { min: 3, max: 7 },
    'Phylloscopus trochilus': { min: 3, max: 6 },
    'Phylloscopus sibilatrix': { min: 3, max: 7 },
    'Sylvia atricapilla': { min: 2, max: 7 },
    'Sylvia borin': { min: 2, max: 7 },
    'Curruca communis': { min: 2, max: 8 },
    'Curruca curruca': { min: 3, max: 7 },
    'Regulus regulus': { min: 7, max: 11 },
    'Regulus ignicapilla': { min: 7, max: 11 },
    'Hippolais polyglotta': { min: 2, max: 7 },
    'Acrocephalus scirpaceus': { min: 2, max: 7 },
    'Acrocephalus schoenobaenus': { min: 2, max: 8 },

    // ── Flycatchers ────────────────────────────────────
    // High-pitched, thin "tsee" notes — Muscicapa is the narrowest.
    'Muscicapa striata': { min: 4, max: 9 },
    'Ficedula hypoleuca': { min: 3, max: 8 },
    'Ficedula albicollis': { min: 3, max: 8 },
    'Ficedula parva': { min: 2, max: 7 },

    // ── Finches ────────────────────────────────────────
    'Fringilla coelebs': { min: 2, max: 8 },
    'Fringilla montifringilla': { min: 2, max: 6 },
    'Chloris chloris': { min: 2, max: 7 },
    'Carduelis carduelis': { min: 3, max: 9 },
    'Spinus spinus': { min: 3, max: 9 },
    'Linaria cannabina': { min: 3, max: 7 },
    'Pyrrhula pyrrhula': { min: 1, max: 4 },
    'Coccothraustes coccothraustes': { min: 3, max: 8 },
    'Serinus serinus': { min: 3, max: 10 },

    // ── Buntings, pipits, wagtails, larks ─────────────
    'Emberiza citrinella': { min: 3, max: 8 },
    'Emberiza schoeniclus': { min: 3, max: 7 },
    'Emberiza cirlus': { min: 3, max: 8 },
    'Anthus pratensis': { min: 4, max: 8 },
    'Anthus trivialis': { min: 3, max: 8 },
    'Motacilla alba': { min: 3, max: 7 },
    'Motacilla cinerea': { min: 5, max: 8 },
    'Motacilla flava': { min: 4, max: 8 },
    'Alauda arvensis': { min: 2, max: 8 },
    'Lullula arborea': { min: 2, max: 7 },
    'Prunella modularis': { min: 4, max: 8 },

    // ── Corvids ────────────────────────────────────────
    'Pica pica': { min: 1, max: 5 },
    'Garrulus glandarius': { min: 1.5, max: 6 },
    'Corvus corone': { min: 0.5, max: 3 },
    'Corvus frugilegus': { min: 0.5, max: 2.5 },
    'Corvus monedula': { min: 1, max: 3 },
    'Corvus corax': { min: 0.3, max: 2 },

    // ── Pigeons & doves ───────────────────────────────
    'Columba palumbus': { min: 0.3, max: 1.5 },
    'Columba oenas': { min: 0.3, max: 1 },
    'Columba livia': { min: 0.3, max: 1 },
    'Streptopelia decaocto': { min: 0.3, max: 1 },
    'Streptopelia turtur': { min: 0.5, max: 1.5 },

    // ── Raptors & owls ────────────────────────────────
    'Buteo buteo': { min: 1.5, max: 4 },
    'Accipiter nisus': { min: 1.5, max: 5 },
    'Falco tinnunculus': { min: 1, max: 5 },
    'Strix aluco': { min: 0.5, max: 4 },
    'Athene noctua': { min: 0.7, max: 2 },
    'Asio otus': { min: 0.2, max: 1 },
    'Tyto alba': { min: 2, max: 8 },

    // ── Woodpeckers ───────────────────────────────────
    'Dendrocopos major': { min: 1, max: 8 },
    'Dendrocopos minor': { min: 1, max: 8 },
    'Picus viridis': { min: 0.5, max: 3 },
    'Dryocopus martius': { min: 0.5, max: 3 },

    // ── Swallows, swifts ──────────────────────────────
    'Hirundo rustica': { min: 2, max: 8 },
    'Delichon urbicum': { min: 2, max: 7 },
    'Riparia riparia': { min: 3, max: 8 },
    'Apus apus': { min: 3, max: 7 },

    // ── Waterbirds ────────────────────────────────────
    'Anas platyrhynchos': { min: 0.5, max: 3 },
    'Ardea cinerea': { min: 0.3, max: 1 },
    'Fulica atra': { min: 0.5, max: 3 },
    'Gallinula chloropus': { min: 0.5, max: 3 },

    // ── Gulls ─────────────────────────────────────────
    'Larus argentatus': { min: 0.5, max: 4 },
    'Larus fuscus': { min: 0.5, max: 4 },
    'Larus canus': { min: 0.5, max: 4 },
    'Chroicocephalus ridibundus': { min: 0.5, max: 4 },

    // ── Other common ──────────────────────────────────
    'Troglodytes troglodytes': { min: 3, max: 10 },
    'Sitta europaea': { min: 2, max: 8 },
    'Sturnus vulgaris': { min: 1, max: 8 },
    'Passer domesticus': { min: 2, max: 6 },
    'Passer montanus': { min: 2, max: 7 },
    'Certhia brachydactyla': { min: 4, max: 9 },
    'Certhia familiaris': { min: 4, max: 9 },
    'Cuculus canorus': { min: 0.4, max: 1 },
    'Phasianus colchicus': { min: 0.5, max: 2 },
    'Vanellus vanellus': { min: 1, max: 3 },
    'Alcedo atthis': { min: 4, max: 8 },
  };

  // ── Favorites (DB-backed, localStorage fallback) ───────────────────────

  let _favCache = null; // [{com_name, sci_name, added_at}]
  const _FAV_KEY = 'birdash_favorites';

  let _favLoading = null;
  async function loadFavorites() {
    if (_favLoading) return _favLoading;
    _favLoading = (async () => {
      try {
        const res = await fetch(BIRD_CONFIG.apiUrl + '/favorites');
        if (res.ok) {
          _favCache = await res.json();
          localStorage.setItem(_FAV_KEY, JSON.stringify(_favCache.map(f => f.com_name)));
          return _favCache;
        }
      } catch(e) {}
      try { _favCache = (JSON.parse(localStorage.getItem(_FAV_KEY)) || []).map(n => ({ com_name: n })); }
      catch { _favCache = []; }
      return _favCache;
    })();
    const result = await _favLoading;
    _favLoading = null;
    return result;
  }

  function getFavorites() {
    if (_favCache) return _favCache.map(f => f.com_name);
    try { return JSON.parse(localStorage.getItem(_FAV_KEY)) || []; }
    catch { return []; }
  }

  function isFavorite(comName) {
    return getFavorites().includes(comName);
  }

  async function toggleFavorite(comName, sciName) {
    const isNowFav = !isFavorite(comName);
    let serverErr;
    try {
      const res = await fetch(BIRD_CONFIG.apiUrl + '/favorites', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ action: isNowFav ? 'add' : 'remove', com_name: comName, sci_name: sciName || '' }),
      });
      if (res.ok) {
        const data = await res.json();
        _favCache = data.favorites;
        localStorage.setItem(_FAV_KEY, JSON.stringify(_favCache.map(f => f.com_name)));
        return isNowFav;
      }
      serverErr = 'HTTP ' + res.status;
    } catch(e) {
      serverErr = e.message || 'network error';
    }
    // Fallback: toggle in localStorage (cause de desync visible sur favorites.html).
    // L'event birdash:error est capturé par le toast system pour rendre l'erreur
    // visible plutôt que silencieuse — la cause #1 du bug de couverture des favoris.
    const favs = getFavorites();
    if (isNowFav) favs.push(comName); else favs.splice(favs.indexOf(comName), 1);
    localStorage.setItem(_FAV_KEY, JSON.stringify(favs));
    _favCache = favs.map(n => ({ com_name: n }));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('birdash:error', {
        detail: 'Favori non synchronisé avec le serveur (' + serverErr + ') — visible localement uniquement. Synchroniser depuis la page Favoris.',
      }));
    }
    return isNowFav;
  }

  // ── FFT & Spectrogram helpers (shared across pages) ────────────────────

  /**
   * Cooley-Tukey in-place FFT.
   * @param {Float32Array} re — real part (length must be power of 2)
   * @param {Float32Array} im — imaginary part (same length)
   */
  function fftInPlace(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i],re[j]]=[re[j],re[i]]; [im[i],im[j]]=[im[j],im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const wc = Math.cos(-Math.PI/half), ws = Math.sin(-Math.PI/half);
      for (let i = 0; i < n; i += len) {
        let wR = 1, wI = 0;
        for (let k = 0; k < half; k++) {
          const uR=re[i+k],uI=im[i+k],vR=re[i+k+half]*wR-im[i+k+half]*wI,vI=re[i+k+half]*wI+im[i+k+half]*wR;
          re[i+k]=uR+vR; im[i+k]=uI+vI; re[i+k+half]=uR-vR; im[i+k+half]=uI-vI;
          const nwR=wR*wc-wI*ws; wI=wR*ws+wI*wc; wR=nwR;
        }
      }
    }
  }

  /**
   * Build a 256-entry plasma colormap LUT (Uint8Array of 256*3 bytes).
   */
  function buildColorLUT() {
    const lut = new Uint8Array(256*3);
    const stops = [
      [0,[0,0,0]],[0.1,[20,0,50]],[0.25,[80,0,100]],
      [0.42,[180,20,80]],[0.58,[230,70,20]],[0.75,[255,155,0]],
      [0.90,[255,230,70]],[1.0,[255,255,255]],
    ];
    for (let i = 0; i < 256; i++) {
      const v = i/255; let s = 0;
      while (s < stops.length-2 && stops[s+1][0] <= v) s++;
      const [v0,c0]=stops[s],[v1,c1]=stops[s+1];
      const t = Math.min(1,(v-v0)/(v1-v0+1e-9));
      lut[i*3]=Math.round(c0[0]+t*(c1[0]-c0[0]));
      lut[i*3+1]=Math.round(c0[1]+t*(c1[1]-c0[1]));
      lut[i*3+2]=Math.round(c0[2]+t*(c1[2]-c0[2]));
    }
    return lut;
  }

  /** Singleton color LUT (built once). */
  const _COLOR_LUT = buildColorLUT();

  /**
   * Spectrogram of a signal, kept as numbers so it can be drawn again at any
   * zoom without recomputing.
   * @param {Float32Array} pcm — mono samples
   * @param {number} sr — sample rate
   * @param {object} [opts] — { fftSize:512, hopSize:fftSize/4, maxHz:12000,
   *   background:false } — background:true removes each frequency's own
   *   floor (its median level over the clip), so a steady hum or a band of
   *   distant traffic fades and short calls stand out. Display only.
   *   ref: noise to measure from, in dB, when it is not that of this signal
   *   (a filtered or cleaned sound is compared with the original).
   * @returns {{frames:Float32Array[], maxBin:number, binHz:number, hopSec:number,
   *            duration:number, ref:number, lo:number, hi:number}|null}
   */
  function computeSpectrogram(pcm, sr, opts) {
    opts = opts || {};
    const FFT  = opts.fftSize || 512;
    const HOP  = opts.hopSize || (FFT / 4);
    const HALF = FFT / 2;
    const maxHz  = Math.min(opts.maxHz || 12000, sr / 2);
    const maxBin = Math.min(HALF, Math.floor(maxHz / sr * FFT));
    const hann   = new Float32Array(FFT);
    for (let i = 0; i < FFT; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FFT - 1));

    const frames = [];
    const re = new Float32Array(FFT), im = new Float32Array(FFT);
    for (let off = 0; off + FFT <= pcm.length; off += HOP) {
      for (let i = 0; i < FFT; i++) { re[i] = pcm[off + i] * hann[i]; im[i] = 0; }
      fftInPlace(re, im);
      const mag = new Float32Array(maxBin);
      for (let i = 1; i < maxBin; i++)
        mag[i] = 20 * Math.log10(Math.sqrt(re[i] * re[i] + im[i] * im[i]) / HALF + 1e-9);
      // Bin 0 (DC) is not computed: give it its neighbour's level rather
      // than 0 dB, which drew a white line along the bottom.
      mag[0] = mag[1];
      frames.push(mag);
    }
    if (frames.length === 0) return null;

    if (opts.background) {
      // Per-bin median over time, subtracted: the floor of each frequency.
      const col = new Float32Array(frames.length);
      for (let b = 0; b < maxBin; b++) {
        for (let f = 0; f < frames.length; f++) col[f] = frames[f][b];
        const sorted = col.slice().sort();
        const med = sorted[sorted.length >> 1];
        for (let f = 0; f < frames.length; f++) frames[f][b] -= med;
      }
      // What is left of the noise is grain: a 3 × 3 average smooths it,
      // a call (several frames, several bins) keeps its shape.
      const n = frames.length, out = frames.map(() => new Float32Array(maxBin));
      for (let f = 0; f < n; f++) {
        const a = frames[Math.max(0, f - 1)], m = frames[f], z = frames[Math.min(n - 1, f + 1)], o = out[f];
        for (let b = 0; b < maxBin; b++) {
          const lo = Math.max(0, b - 1), hi = Math.min(maxBin - 1, b + 1);
          o[b] = (a[lo] + a[b] + a[hi] + m[lo] + m[b] + m[hi] + z[lo] + z[b] + z[hi]) / 9;
        }
      }
      for (let f = 0; f < n; f++) frames[f] = out[f];
    }

    // One colour scale for every clip: dB above the usual noise of the clip.
    // Each clip used to have its own (its faintest and loudest points), so the
    // same colour meant another level in the next one; and the empty band the
    // MP3 leaves above 11.6 kHz pulled the black 40 dB under the real noise,
    // which painted the background orange.
    const ref = opts.background ? 0 : Number.isFinite(opts.ref) ? opts.ref : noiseLevel(frames, maxBin, sr / FFT);
    const [lo, hi] = opts.background ? SPECTRO_DB_FADED : SPECTRO_DB;
    return {
      frames, maxBin, binHz: sr / FFT, hopSec: HOP / sr,
      duration: pcm.length / sr, ref, lo: ref + lo, hi: ref + hi,
    };
  }

  /** What the colours cover, in dB above the noise of the clip. */
  const SPECTRO_DB = [-2, 42];
  /** The same with « fade background »: each frequency starts from its own floor. */
  const SPECTRO_DB_FADED = [2, 34];

  /**
   * The usual noise of a clip, in dB: the median between 500 Hz and 11 kHz.
   * What the MP3 left empty is not noise. -98 dB for a clip with nothing in it.
   */
  function noiseLevel(frames, maxBin, binHz) {
    const b0 = Math.min(maxBin - 1, Math.ceil(500 / binHz)), b1 = Math.min(maxBin, Math.max(b0 + 1, Math.floor(11000 / binHz)));
    const total = frames.length * (b1 - b0), stride = Math.max(1, Math.floor(total / 100000)), v = [];
    for (let k = 0; k < total; k += stride) { const x = frames[Math.floor(k / (b1 - b0))][b0 + k % (b1 - b0)]; if (x > -125) v.push(x); }
    if (v.length < 20) return -98;
    v.sort((a, b) => a - b);
    return v[v.length >> 1];
  }

  /** Level of one point of a spectrogram, in dB above the noise; null outside. */
  function spectroDbAt(spec, t, hz) {
    const f = spec && spec.frames[Math.floor(t / spec.hopSec)], b = spec ? Math.floor(hz / spec.binHz) : -1;
    return f && b >= 0 && b < spec.maxBin ? f[b] - spec.ref : null;
  }

  /**
   * Draw a spectrogram (from computeSpectrogram) onto a canvas, showing the
   * part between t0 and t1 seconds and f0 and f1 Hz. Without a view, the
   * whole clip from 0 to its top frequency.
   */
  function drawSpectrogramView(spec, canvas, view) {
    if (!spec || !canvas) return;
    const fTop = spec.maxBin * spec.binHz;
    const v = Object.assign({ t0: 0, t1: spec.duration, f0: 0, f1: fTop }, view || {});
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(W, H);
    const d = img.data, lut = _COLOR_LUT, frames = spec.frames;
    const rng = (spec.hi - spec.lo) || 1;
    // Frame of each column, bin of each row, worked out once.
    const colFrame = new Int32Array(W);
    for (let px = 0; px < W; px++) {
      const t = v.t0 + (px + 0.5) / W * (v.t1 - v.t0);
      colFrame[px] = Math.max(0, Math.min(frames.length - 1, Math.floor(t / spec.hopSec)));
    }
    const rowBin = new Int32Array(H);
    for (let py = 0; py < H; py++) {
      const f = v.f1 - (py + 0.5) / H * (v.f1 - v.f0);
      rowBin[py] = Math.max(0, Math.min(spec.maxBin - 1, Math.floor(f / spec.binHz)));
    }
    for (let px = 0; px < W; px++) {
      const frame = frames[colFrame[px]];
      for (let py = 0; py < H; py++) {
        const val = (frame[rowBin[py]] - spec.lo) / rng;
        const ci  = Math.min(255, Math.max(0, Math.floor(val * 255))) * 3;
        const pi  = (py * W + px) * 4;
        d[pi] = lut[ci]; d[pi + 1] = lut[ci + 1]; d[pi + 2] = lut[ci + 2]; d[pi + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  /**
   * Render a spectrogram onto a canvas from raw PCM data (whole clip).
   * @param {Float32Array} pcm — mono audio samples
   * @param {number} sr — sample rate
   * @param {HTMLCanvasElement} canvas — target canvas
   * @param {object} [opts] — { fftSize:512, hopSize:128, maxHz:12000, background:false, ref }
   * @returns {number|null} the noise it was measured from, to draw the same
   *   clip again, cleaned, on the same scale
   */
  function renderSpectrogram(pcm, sr, canvas, opts) {
    opts = opts || {};
    const spec = computeSpectrogram(pcm, sr, opts);
    if (!spec) return null;
    drawSpectrogramView(spec, canvas);   // paints every pixel: no clearing needed
    return spec.ref;
  }

  /**
   * The same high-pass and low-pass filters as playback (Web Audio biquads),
   * applied offline, so the picture can show what the ear gets. 0 = off.
   * Gain in dB is applied too when given (for a download).
   */
  async function filterPcmOffline(pcm, sr, f) {
    f = f || {};
    if (!f.highpass && !f.lowpass && !f.gain) return pcm;
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Off) return pcm;
    const ctx = new Off(1, pcm.length, sr);
    const buf = ctx.createBuffer(1, pcm.length, sr);
    buf.copyToChannel(pcm, 0);
    const src = ctx.createBufferSource(); src.buffer = buf;
    let node = src;
    if (f.highpass) { const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = f.highpass; node.connect(hp); node = hp; }
    if (f.lowpass && f.lowpass < sr / 2) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = f.lowpass; node.connect(lp); node = lp; }
    if (f.gain) { const g = ctx.createGain(); g.gain.value = Math.pow(10, f.gain / 20); node.connect(g); node = g; }
    node.connect(ctx.destination);
    src.start(0);
    const out = await ctx.startRendering();
    return out.getChannelData(0).slice();
  }

  // ── Trace of the sound ──────────────────────────────────────────────
  // Geese, cranes, owls, herons and others with a low voice, when their species has no range of its own.
  const LOW_VOICES = /^(Aegolius|Alopochen|Anas|Anser|Ardea|Asio|Botaurus|Branta|Bubo|Coloeus|Columba|Corvus|Crex|Cygnus|Gallus|Grus|Larus|Numenius|Nycticorax|Oriolus|Phalacrocorax|Strix|Tadorna|Upupa) /;
  /** The band a trace keeps, in Hz: that of the species, or where most birds sing. */
  function soundBand(sci) {
    const r = SPECIES_FREQ_RANGES[sci];
    if (!r) return LOW_VOICES.test(sci) ? { lo: 500, hi: 5000 } : { lo: 1500, hi: 10000 };
    // The ranges are approximate: some room above. None below, where the hum and the wind are.
    return { lo: r.min * 1000, hi: Math.round(r.max * 2.5) * 500 };
  }
  /** One second-order filter, run twice: 24 dB per octave, so that a hum does not fill the trace. */
  function biquad(x, sr, hz, high) {
    const w = 2 * Math.PI * hz / sr, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a0 = 1 + al;
    const b0 = (high ? 1 + c : 1 - c) / 2 / a0, b1 = (high ? -1 - c : 1 - c) / a0, a1 = -2 * c / a0, a2 = (1 - al) / a0;
    for (let pass = 0; pass < 2; pass++) {
      let x1 = x[0] || 0, x2 = x1, y1 = high ? 0 : x1, y2 = y1;   // as if the sound had always been there: no knock at the start
      for (let i = 0; i < x.length; i++) {
        const v = x[i], y = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
      }
    }
    return x;
  }
  /**
   * The strength of a sound over time, between two frequencies.
   * { pcm, sr, top }: top is the loudest call, not the loudest click: the peak
   * reached during 40 ms at least. A louder knock is cut at the edge. And never
   * less than three times the ordinary level: without a clear call, the noise stays low.
   */
  function soundTrace(pcm, sr, band) {
    const out = Float32Array.from(pcm);
    if (band && band.lo > 0) biquad(out, sr, band.lo, true);
    if (band && band.hi > 0 && band.hi < sr * 0.45) biquad(out, sr, band.hi, false);
    const n = Math.max(1, Math.round(sr * 0.005)), peaks = [];
    for (let i = 0; i < out.length; i += n) {
      let m = 0;
      for (let j = i; j < Math.min(out.length, i + n); j++) { const v = Math.abs(out[j]); if (v > m) m = v; }
      peaks.push(m);
    }
    peaks.sort((a, b) => b - a);
    return { pcm: out, sr, top: Math.max(peaks[Math.min(7, peaks.length - 1)], 3 * peaks[peaks.length >> 1]) || 0 };
  }
  /** The part t0 to t1 (seconds), in the text colour of the canvas. */
  function drawSoundTrace(trace, canvas, t0, t1, color) {
    const W = canvas.width, H = canvas.height, c = canvas.getContext('2d'), mid = H / 2, k = trace.top > 0 ? H * 0.47 / trace.top : 0;
    c.clearRect(0, 0, W, H); c.fillStyle = color || '#fff';
    const per = (t1 - t0) * trace.sr / W, from = t0 * trace.sr;
    for (let x = 0; x < W; x++) {
      const a = Math.max(0, Math.floor(from + x * per)), b = Math.min(trace.pcm.length, Math.max(a + 1, Math.ceil(from + (x + 1) * per)));
      if (a >= b) continue;
      let lo = Infinity, hi = -Infinity;
      for (let i = a; i < b; i++) { const v = trace.pcm[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const y0 = Math.max(0, mid - hi * k), y1 = Math.min(H, mid - lo * k);
      c.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  }

  /**
   * Sample rate written in the first MPEG audio frame of an MP3 (after an
   * ID3v2 tag if any), or null. Lets a clip be decoded at its own rate:
   * browsers otherwise resample to 44.1 or 48 kHz, which doubles the work
   * and shows an empty band above the clip's real top frequency.
   */
  function mp3SampleRate(arrayBuffer) {
    const b = new Uint8Array(arrayBuffer);
    let i = 0;
    if (b.length > 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {   // "ID3"
      i = 10 + ((b[6] & 0x7f) << 21 | (b[7] & 0x7f) << 14 | (b[8] & 0x7f) << 7 | (b[9] & 0x7f));
    }
    const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
    for (const end = Math.min(b.length - 3, i + 65536); i < end; i++) {
      if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) continue;
      const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, sri = (b[i + 2] >> 2) & 3, bri = b[i + 2] >> 4;
      if (ver === 1 || layer === 0 || sri === 3 || bri === 0 || bri === 15) continue;
      return RATES[ver][sri];
    }
    return null;
  }

  /**
   * The analysed window written in a clip by the engine (engine/clips.py), in
   * seconds of the clip, or null: clips made before 1.143.0, other sounds.
   */
  function clipWindow(arrayBuffer) {
    const head = String.fromCharCode(...new Uint8Array(arrayBuffer, 0, Math.min(1024, arrayBuffer.byteLength)));
    const m = /birdash_window\0(\d+\.\d+)-(\d+\.\d+)/.exec(head);
    return m && { start: +m[1], end: +m[2] };
  }

  /**
   * Part of a detection clip the model listened to: as written in the clip
   * (clipWindow), or from its length for those made before 1.143.0. The engine
   * cut them as the analysed window plus 1.5 s on each side, less at the start
   * or the end of a recording.
   * @param {number} duration — of the clip, s
   * @param {{heard?:{start:number,end:number}, offset?:number, chunk?:number}} [clip]
   *   — heard: from clipWindow(); offset: seconds from the
   *   start of the recording to the window; chunk: length of the window
   *   (/api/detections/clip). Guessed from the duration without them.
   * @returns {{start:number, end:number}|null}
   */
  const CLIP_MARGIN_S = 1.5;
  function modelWindow(duration, clip) {
    const c = clip || {}, M = CLIP_MARGIN_S, chunks = c.chunk ? [c.chunk] : [3, 5];
    if (!(duration > 0)) return null;
    if (c.heard) return { start: c.heard.start, end: Math.min(duration, c.heard.end) };
    if (duration < 3.5) return null;
    // A whole window with its margins; the one before it cut by the start of
    // the recording. Old rows carry the time of the recording, not of the
    // window: the duration has the last word (same rule as engine/locate.py).
    const starts = Number.isFinite(c.offset) ? [Math.min(M, Math.max(0, c.offset)), M] : [M, 0];
    for (const s of starts) for (const k of chunks) if (Math.abs(duration - s - k - M) < 0.2) return { start: s, end: s + k };
    if (duration > 2 * M + 5.2 && !c.chunk) return { start: M, end: duration - M };   // not cut by this engine
    // Cut by the end of the recording.
    const k = chunks.find(x => M + x >= duration - M) || chunks[chunks.length - 1];
    return { start: M, end: Math.min(duration, M + k) };
  }

  /**
   * The clearest call of a clip, from the sound alone: where to look, not what
   * it is. What each frequency has over its usual level (so that wind and
   * traffic, louder than most birds, do not count) is added up second by
   * second in the band of the species; the brightest mark of the richest
   * second gives the box, with its real times and frequencies.
   *
   * Checked on 71 clips of 30 species, letting the model hear one second
   * around the box and nothing else: it still named the species 73 times out
   * of 100, against 30 for the former calculation, which took the loudest
   * moment. Asking the model itself (engine/locate.py) gives 94.
   * @param {object} o — { window:{start,end}, band:{min,max} in kHz,
   *   region:{t0,t1}: only there, when the model itself said where }
   * @returns {{t_min_s,t_max_s,f_min_hz,f_max_hz,peak_t_s,db}|null} null when
   *   nothing stands out
   */
  const CALL_MIN_DB = 6, CALL_PEAK_DB = 7;   // steady noise alone never goes past 6
  function locateCall(pcm, sr, o) {
    o = o || {};
    const HOP_S = 0.01, spec = computeSpectrogram(pcm, sr, { fftSize: sr > 30000 ? 2048 : 1024, hopSize: Math.round(sr * HOP_S), maxHz: 11000 });
    if (!spec) return null;
    const F = spec.frames, n = F.length, hz = spec.binHz, half = (sr > 30000 ? 2048 : 1024) / 2 / sr;   // middle of a frame
    const zone = o.region ? { start: o.region.t0, end: o.region.t1 } : o.window || { start: 0, end: pcm.length / sr };
    const c0 = Math.max(0, Math.round((zone.start - half) / HOP_S)), c1 = Math.min(n, Math.round((zone.end - half) / HOP_S));
    const b0 = Math.max(1, Math.floor((o.band ? o.band.min * 1000 : 1000) / hz)), b1 = Math.min(spec.maxBin, Math.ceil((o.band ? o.band.max * 1000 : 11000) / hz));
    if (c1 - c0 < 20 || b1 - b0 < 4) return null;
    // Over the usual level of each frequency, then a mean over 200 Hz × 50 ms.
    const nb = b1 - b0, net = new Float32Array(n * nb), col = new Float32Array(n);
    for (let b = 0; b < nb; b++) {
      for (let f = 0; f < n; f++) col[f] = F[f][b0 + b];
      const med = col.slice().sort()[n >> 1];
      for (let f = 0; f < n; f++) net[f * nb + b] = col[f] - med;
    }
    const RB = Math.max(1, Math.round(100 / hz)), RT = 2, mid = new Float32Array(n * nb), m = new Float32Array(n * nb);
    for (let f = 0; f < n; f++) for (let b = 0; b < nb; b++) {
      let s = 0; for (let k = -RB; k <= RB; k++) s += net[f * nb + Math.min(nb - 1, Math.max(0, b + k))];
      mid[f * nb + b] = s / (2 * RB + 1);
    }
    for (let f = 0; f < n; f++) for (let b = 0; b < nb; b++) {
      let s = 0; for (let k = -RT; k <= RT; k++) s += mid[Math.min(n - 1, Math.max(0, f + k)) * nb + b];
      m[f * nb + b] = s / (2 * RT + 1);
    }
    // The richest second.
    const rich = new Float32Array(n);
    for (let f = c0; f < c1; f++) { let s = 0; for (let b = 0; b < nb; b++) s += Math.max(0, m[f * nb + b] - CALL_MIN_DB); rich[f] = s; }
    const W = Math.min(100, c1 - c0);
    let sum = 0, best = -1, at = c0;
    for (let f = c0; f < c1; f++) { sum += rich[f]; if (f - W >= c0) sum -= rich[f - W]; if (f - c0 >= W - 1 && sum > best + 1e-6) { best = sum; at = f - W + 1; } }
    // Its brightest mark, and what goes with it: a call is often in pieces.
    const NT = 7, NB = Math.round(300 / hz);
    let peak = -1, top = CALL_PEAK_DB;
    for (let f = at; f < at + W; f++) for (let b = 0; b < nb; b++) if (m[f * nb + b] > top) { top = m[f * nb + b]; peak = f * nb + b; }
    if (peak < 0) return null;
    const lim = Math.max(4, top / 2), seen = new Uint8Array(n * nb), todo = [peak];
    let fa = n, fz = 0, ba = nb, bz = 0;
    seen[peak] = 1;
    while (todo.length) {
      const i = todo.pop(), f = Math.floor(i / nb), b = i % nb;
      fa = Math.min(fa, f); fz = Math.max(fz, f); ba = Math.min(ba, b); bz = Math.max(bz, b);
      for (let df = -NT; df <= NT; df++) for (let db = -NB; db <= NB; db++) {
        const g = f + df, c = b + db;
        if (g < c0 || g >= c1 || c < 0 || c >= nb) continue;
        const j = g * nb + c;
        if (!seen[j] && m[j] > lim) { seen[j] = 1; todo.push(j); }
      }
    }
    return { t_min_s: fa * HOP_S + half, t_max_s: fz * HOP_S + half, f_min_hz: (b0 + ba) * hz, f_max_hz: (b0 + bz + 1) * hz,
      peak_t_s: Math.floor(peak / nb) * HOP_S + half, db: top };
  }

  /** Ticks for an axis: about `target` round values between a and b. */
  function axisTicks(a, b, target, steps) {
    const span = b - a;
    if (!(span > 0)) return [];
    const step = steps.find(s => span / s <= target) || steps[steps.length - 1];
    const out = [];
    for (let v = Math.ceil(a / step - 1e-9) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(6));
    return out;
  }

  // ── DSP Pipeline ────────────────────────────────────────────────────────

  /** Fetch + decode audio URL to PCM. Error carries `.status` (HTTP code or
   *  0 for network failure) so callers can distinguish 404 (audio pruned)
   *  from a real decode error without regex-matching the message. */
  async function fetchAndDecodeAudio(url) {
    let resp;
    try {
      resp = await fetch(url);
    } catch (e) {
      const err = new Error(e.message || 'network error');
      err.status = 0;
      throw err;
    }
    if (!resp.ok) {
      const err = new Error('HTTP ' + resp.status);
      err.status = resp.status;
      throw err;
    }
    const arrBuf = await resp.arrayBuffer(), heard = clipWindow(arrBuf);   // before the decoder takes the bytes
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const buf = await ctx.decodeAudioData(arrBuf);
    await ctx.close();
    return { pcm: buf.getChannelData(0).slice(), sr: buf.sampleRate, duration: buf.duration, heard };
  }

  /** How loud a bird sounds in a clip: the strongest twentieth of a second out of twenty, above 1 kHz (hum and wind left out). */
  function voiceLevel(pcm, sr) {
    const x = highpassIIR(highpassIIR(pcm, sr, 1000), sr, 1000), n = Math.round(sr / 20), out = [];
    for (let i = 0; i + n <= x.length; i += n) { let e = 0; for (let k = i; k < i + n; k++) e += x[k] * x[k]; out.push(Math.sqrt(e / n)); }
    return out.sort((a, b) => a - b)[Math.floor(out.length * 0.95)] || 0;
  }

  /** Highpass IIR 1st order — removes wind/traffic below cutHz. */
  function highpassIIR(pcm, sr, cutHz) {
    cutHz = cutHz || 850;
    const alpha = 1 / (1 + 2 * Math.PI * cutHz / sr);
    const out = new Float32Array(pcm.length);
    out[0] = pcm[0];
    for (let i = 1; i < pcm.length; i++) out[i] = alpha * (out[i-1] + pcm[i] - pcm[i-1]);
    return out;
  }

  /** Spectral subtraction with OLA reconstruction (phase-preserving). */
  function spectralSubtract(pcm, strength) {
    strength = strength ?? 0.8;
    const FFT = 512, HOP = 128, HALF = FFT / 2;
    const hann = new Float32Array(FFT);
    for (let i = 0; i < FFT; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FFT - 1));
    // Pass 1 — analyse
    const frames = [];
    for (let off = 0; off + FFT <= pcm.length; off += HOP) {
      const re = new Float32Array(FFT), im = new Float32Array(FFT);
      let energy = 0;
      for (let i = 0; i < FFT; i++) { re[i] = pcm[off + i] * hann[i]; energy += re[i] * re[i]; }
      fftInPlace(re, im);
      frames.push({ re, im, energy, off });
    }
    // Noise estimation (quietest 15%)
    const byEnergy = [...frames].sort((a, b) => a.energy - b.energy);
    const nCount = Math.max(2, Math.floor(frames.length * 0.15));
    const noiseMag = new Float32Array(HALF);
    for (let fi = 0; fi < nCount; fi++) {
      const { re, im } = byEnergy[fi];
      for (let k = 0; k < HALF; k++) noiseMag[k] += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    }
    for (let k = 0; k < HALF; k++) noiseMag[k] /= nCount;
    // Pass 2 — spectral modification + IFFT + OLA
    const out = new Float32Array(pcm.length), norm = new Float32Array(pcm.length);
    for (const { re, im, off } of frames) {
      for (let k = 0; k < HALF; k++) {
        const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        const scale = mag > 1e-12 ? Math.max(mag - strength * noiseMag[k], 0.05 * mag) / mag : 0;
        re[k] *= scale; im[k] *= scale;
      }
      for (let k = 1; k < HALF; k++) { re[FFT - k] = re[k]; im[FFT - k] = -im[k]; }
      re[HALF] = 0; im[HALF] = 0;
      for (let k = 0; k < FFT; k++) im[k] = -im[k];
      fftInPlace(re, im);
      for (let i = 0; i < FFT; i++) {
        const n = off + i;
        if (n < out.length) { const w = hann[i]; out[n] += (re[i] / FFT) * w; norm[n] += w * w; }
      }
    }
    for (let i = 0; i < out.length; i++) if (norm[i] > 1e-10) out[i] /= norm[i];
    return out;
  }

  /** Full cleanup pipeline: highpass (850 Hz, or cutHz) → spectral subtraction. */
  function cleanAudioPipeline(pcm, sr, strength, cutHz) {
    return spectralSubtract(highpassIIR(pcm, sr, cutHz || 850), strength);
  }
  /** Where the cleaning may cut the lows: well under the voice of the species (owls, pigeons, cranes). */
  const lowCut = sci => Math.min(850, Math.max(100, soundBand(sci).lo / 2));

  // ── Bbox overlay (Detection Refinement Phase 1B) ────────────────────────
  // The overlay is painted DIRECTLY on the spectrogram canvas (rather than on
  // a sibling SVG) because Vue patches its component subtree and would strip
  // any non-Vue siblings on re-render. Painting on the canvas trades a bit of
  // coupling (re-call after every renderSpectrogram) for robustness against
  // Vue's vdom and surrounding DOM lifecycle.
  //
  // Each consumer remembers the last bbox in a per-canvas WeakMap so the
  // toggle (or a future setBboxOverlayEnabled call) can restore/clear without
  // a network round-trip.
  //
  // Niveau 1 = trait pointillé ambre. Niveau 3 (later) sera trait plein.

  const BBOX_OVERLAY_PREF_KEY = 'birdash:showBbox';
  const _bboxByCanvas = new WeakMap();
  const _bboxOptsByCanvas = new WeakMap();

  function getBboxOverlayEnabled() {
    try {
      const v = localStorage.getItem(BBOX_OVERLAY_PREF_KEY);
      return v === null ? true : v === '1';
    } catch { return true; }
  }
  function setBboxOverlayEnabled(on) {
    try { localStorage.setItem(BBOX_OVERLAY_PREF_KEY, on ? '1' : '0'); } catch {}
    window.dispatchEvent(new CustomEvent('birdash:bbox-pref-changed', { detail: { enabled: !!on } }));
  }

  /** What the station knows of a clip: { known, offset, chunk, call, ask, stability }. */
  async function fetchClipInfo(fileName) {
    if (!fileName || _place) return null;
    try {
      const r = await fetch(BIRD_CONFIG.apiUrl + '/detections/clip?file=' + encodeURIComponent(fileName));
      return r.ok ? await r.json() : null;
    } catch { return null; }
  }

  /** The box as it is drawn: a little room around the call, not on it. */
  function roomAround(b) {
    const T = 0.05, F = 200;
    return { ...b, t_min_s: Math.max(0, b.t_min_s - T), t_max_s: b.t_max_s + T, f_min_hz: Math.max(0, b.f_min_hz - F), f_max_hz: b.f_max_hz + F };
  }

  /** What modelWindow() needs: what the clip says (heard), and what the station knows of it. */
  const windowHint = (info, heard) => ({ ...(info && info.known ? info : null), heard: heard || null });

  /** Box of the call in a clip: where the model said, or from the sound. */
  function callBox(pcm, sr, info, sciName, heard) {
    const call = info && info.call && info.call.found ? info.call : null;
    const band = SPECIES_FREQ_RANGES[sciName] || null, window = modelWindow(pcm.length / sr, windowHint(info, heard));
    const box = locateCall(pcm, sr, { band, window, region: call });
    return box && { ...box, byModel: !!call };
  }

  /**
   * Draw a dashed bbox directly on the spectrogram canvas. Idempotent —
   * always reads the latest cached bbox + opts for the canvas. Pass bbox=null
   * to forget the cached entry (the next renderSpectrogram call will clear it
   * by virtue of overwriting the canvas).
   *
   * @param {HTMLCanvasElement} canvas
   * @param {object|null} bbox — { t_min_s, t_max_s, f_min_hz, f_max_hz } (locateCall)
   * @param {object} opts — { duration: total audio length s, maxHz: spectrogram max freq Hz (default 12000) }
   */
  function attachBboxOverlay(canvas, bbox, opts) {
    if (!canvas) return;
    if (!bbox) {
      _bboxByCanvas.delete(canvas);
      _bboxOptsByCanvas.delete(canvas);
      return;
    }
    if (!getBboxOverlayEnabled()) {
      _bboxByCanvas.set(canvas, bbox);
      _bboxOptsByCanvas.set(canvas, opts || {});
      return;
    }
    opts = opts || {};
    const duration = opts.duration;
    const maxHz = opts.maxHz || 12000;
    if (!duration || duration <= 0) return;

    _bboxByCanvas.set(canvas, bbox);
    _bboxOptsByCanvas.set(canvas, opts);

    const W = canvas.width, H = canvas.height;
    const x = Math.max(0, Math.min(1, bbox.t_min_s / duration)) * W;
    const y = Math.max(0, Math.min(1, 1 - bbox.f_max_hz / maxHz)) * H;
    const w = Math.max(1, (Math.min(1, bbox.t_max_s / duration) - Math.max(0, bbox.t_min_s / duration)) * W);
    const h = Math.max(1, (Math.min(1, 1 - bbox.f_min_hz / maxHz) - Math.max(0, 1 - bbox.f_max_hz / maxHz)) * H);

    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fbbf24'; // amber, contrasts with viridis
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    // Faint inner glow for readability over busy frames
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  /** Finds the call of a clip and paints its box on the canvas, unless another
   *  picture was asked for meanwhile. Silent on failure. */
  const _callWanted = new WeakMap();
  async function showCall(canvas, pcm, sr, fileName, opts) {
    if (!canvas || !pcm) return;
    const mine = {};
    _callWanted.set(canvas, mine);
    attachBboxOverlay(canvas, null);
    if (!getBboxOverlayEnabled()) return;
    const info = await fetchClipInfo(fileName);
    if (_callWanted.get(canvas) !== mine) return;
    const box = callBox(pcm, sr, info, opts && opts.sciName, opts && opts.heard);
    if (box) attachBboxOverlay(canvas, roomAround(box), { ...opts, duration: pcm.length / sr });
  }

  /** Encode Float32 PCM → WAV mono 16-bit Blob. */
  function encodeWav(pcm, sr) {
    const ds = pcm.length * 2, buf = new ArrayBuffer(44 + ds), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + ds, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, ds, true);
    for (let i = 0; i < pcm.length; i++)
      v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767))), true);
    return new Blob([buf], { type: 'audio/wav' });
  }

  // ── Export ─────────────────────────────────────────────────────────────

  window.BIRDASH_UTILS = {
    showApiBanner: _showApiBanner,
    clearApiBanner: _clearApiBanner,
    birdQuery: birdQuery,
    fold, finder, saveAs, saveCsv,
    localDateStr: localDateStr,
    daysAgo: daysAgo,
    freshnessLabel: freshnessLabel,
    getUrlParam: getUrlParam,
    navigateTo: navigateTo,
    buildAudioUrl: buildAudioUrl,
    atPlace: atPlace,
    apiHere: apiHere,
    loadLeaflet: loadLeaflet,
    percentSign, monthInText, dayNo, dateWords, dayMonth, buildSpeciesLinks: buildSpeciesLinks,
    fetchSpeciesImage: fetchSpeciesImage,
    photoUrl: photoUrl,
    chartDefaults: chartDefaults,
    tone: tone,
    thumbRows: thumbRows,
    tipClear: tipClear,
    escHtml: escHtml,
    safeHtml: safeHtml,
    authHeaders: authHeaders,
    spinnerHTML: spinnerHTML,
    openWindow, windowOpen, windowOnTop,
    shortModel: shortModel,
    family: family,
    familySql: familySql,
    modelClass: modelClass,
    wmoIcon: wmoIcon,
    wmoKey: wmoKey,
    weatherToday: weatherToday,
    detectionMoment: detectionMoment,
    loadTaxonomy: loadTaxonomy,
    getTaxonomy: getTaxonomy,
    quickPlaySpecies: quickPlaySpecies,
    SPECIES_FREQ_RANGES: SPECIES_FREQ_RANGES,
    SPECTRO_FILTER_STEPS: SPECTRO_FILTER_STEPS,
    loadFavorites: loadFavorites,
    getFavorites: getFavorites,
    isFavorite: isFavorite,
    toggleFavorite: toggleFavorite,
    fftInPlace: fftInPlace,
    buildColorLUT: buildColorLUT,
    COLOR_LUT: _COLOR_LUT,
    renderSpectrogram: renderSpectrogram,
    drawSpectrogramFromPcm: renderSpectrogram,
    computeSpectrogram: computeSpectrogram,
    drawSpectrogramView: drawSpectrogramView,
    SPECTRO_DB: SPECTRO_DB,
    spectroDbAt: spectroDbAt,
    filterPcmOffline: filterPcmOffline,
    soundBand: soundBand,
    soundTrace: soundTrace,
    drawSoundTrace: drawSoundTrace,
    modelWindow: modelWindow,
    clipWindow: clipWindow,
    windowHint: windowHint,
    locateCall: locateCall,
    mp3SampleRate: mp3SampleRate,
    axisTicks: axisTicks,
    fetchAndDecodeAudio: fetchAndDecodeAudio,
    highpassIIR: highpassIIR,
    voiceLevel: voiceLevel,
    spectralSubtract: spectralSubtract,
    cleanAudioPipeline: cleanAudioPipeline,
    lowCut: lowCut,
    encodeWav: encodeWav,
    getBboxOverlayEnabled: getBboxOverlayEnabled,
    setBboxOverlayEnabled: setBboxOverlayEnabled,
    fetchClipInfo: fetchClipInfo,
    callBox: callBox,
    roomAround: roomAround,
    attachBboxOverlay: attachBboxOverlay,
    showCall: showCall,
  };

})(BIRD_CONFIG);
