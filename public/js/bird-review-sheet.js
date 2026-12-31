/**
 * bird-review-sheet.js — the sheet of the page To check: the songs of one
 * species side by side, judged one by one or together.
 *
 * Must be loaded AFTER bird-vue-core.js and bird-spectro-modal.js.
 *
 * What makes a sheet worth looking at is that its pictures compare: the same
 * length of time, the same band and the same colours for all of them. The
 * settings are those of the species, not of a clip, and kept on this device.
 *
 * Three framings:
 *   clip  the whole clip;
 *   call  a fixed length around the call, its box drawn. The default: the box
 *         found from the sound alone is right about six times out of ten, and
 *         a picture cut on a wrong box would show nothing of the bird;
 *   box   what the boxes hold, all at the scale of the longest.
 *
 * The page keeps the list, the answers and the undo; the sheet only says which
 * songs get which answer (`judge`). Nothing is ticked beforehand, and a song
 * whose picture was not on the screen is never answered with the others.
 *
 * Up to 200 songs: each is decoded once, to be measured and drawn, the ones near
 * the screen first; then only the last ones used keep their samples (about 7 MB
 * each). The others are read again when they are needed.
 */
(function (Vue, BIRDASH, U) {
  'use strict';
  const { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } = Vue;
  const { useI18n, useSpeciesNames, fmtDate, shortModel } = BIRDASH;
  const API = BIRD_CONFIG.apiUrl;

  const LOW = [0, 0.5, 1, 2, 3, 4, 5, 6], HIGH = [2, 3, 4, 5, 6, 7, 8, 10, 12];   // kHz
  const SPANS = [0.5, 1, 1.5, 2, 3], COLS = [2, 3, 4, 5, 6, 8];
  // Colours, in dB above the noise: [background faded, as recorded].
  const CONTRAST = { soft: [[2, 34], [-2, 42]], normal: [[1.5, 26], [-1, 32]], strong: [[1, 18], [0, 24]] };
  const BASE = { low: null, high: null, span: 1.5, contrast: 'strong', fade: true, gain: 0, highpass: 0 };
  const STORE = 'rv_sheet';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const read = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } };

  /** Band shown for a species when nobody chose one: its own with some room, or everything. */
  function bandOf(sci) {
    const r = (U.SPECIES_FREQ_RANGES || {})[sci];
    return r ? [LOW.filter(x => x <= Math.max(0, r.min - 0.4)).pop() || 0, HIGH.find(x => x >= r.max + 0.4) || 12] : [0, 12];
  }

  /**
   * The part of each clip to show, at one scale for all.
   * clips: [{ duration, box, window }] (box and window may be null)
   * → { band: [f0, f1], views: [{ t0, t1 }] }
   */
  function framing(clips, crop, set, band) {
    const boxes = clips.map(c => c.box).filter(Boolean), at = (l, q) => l.slice().sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(q * l.length))];
    let span = set.span, f = band;
    if (crop === 'clip') span = Math.max(1, ...clips.map(c => c.duration));
    else if (crop === 'box' && boxes.length) {
      span = clamp(at(boxes.map(b => b.t_max_s - b.t_min_s), .9) + .16, .4, 3);
      f = [Math.max(0, at(boxes.map(b => b.f_min_hz), .1) / 1000 - .4), Math.min(12, at(boxes.map(b => b.f_max_hz), .9) / 1000 + .4)];
    }
    return { band: f, views: clips.map(c => {
      if (crop === 'clip') return { t0: 0, t1: span };
      const w = c.window || { start: 0, end: c.duration }, mid = c.box ? (c.box.t_min_s + c.box.t_max_s) / 2 : (w.start + w.end) / 2;
      const t0 = clamp(mid - span / 2, 0, Math.max(0, c.duration - span));
      return { t0, t1: t0 + span };
    }) };
  }

  /** Draws a clip; what lies past its end stays empty. */
  function paint(canvas, clip, view, band, set, { box = true, zone = null } = {}) {
    const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr);
    if (!W || !H) return;
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const c = canvas.getContext('2d'), key = set.fade ? 'faded' : 'plain';
    const raw = Vue.toRaw(clip);
    if (!raw[key] && !raw.pcm) return;                                  // its samples are on their way
    const s = raw[key] || (raw[key] = Vue.markRaw(U.computeSpectrogram(raw.pcm, raw.sr, { background: set.fade, fftSize: 512, hopSize: 96 }) || {}));
    c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    if (!s.frames) return;
    const [lo, hi] = CONTRAST[set.contrast][set.fade ? 0 : 1], show = { ...s, lo: s.ref + lo, hi: s.ref + hi };
    const end = Math.min(view.t1, clip.duration), w = Math.max(1, Math.round((end - view.t0) / (view.t1 - view.t0) * W)), v = { t0: view.t0, t1: end, f0: band[0] * 1000, f1: band[1] * 1000 };
    if (w >= W) U.drawSpectrogramView(show, canvas, v);
    else { const part = document.createElement('canvas'); part.width = w; part.height = H; U.drawSpectrogramView(show, part, v); c.drawImage(part, 0, 0); }
    const X = t => (t - view.t0) / (view.t1 - view.t0) * W, Y = f => (v.f1 - f) / (v.f1 - v.f0) * H;
    if (zone) { c.fillStyle = 'rgba(255,255,255,.75)'; c.fillRect(X(zone.t0), H - 3 * dpr, X(zone.t1) - X(zone.t0), 3 * dpr); }
    if (!box || !clip.box) return;
    const b = U.roomAround(clip.box), r = [X(b.t_min_s), Y(b.f_max_hz), X(b.t_max_s) - X(b.t_min_s), Y(b.f_min_hz) - Y(b.f_max_hz)];
    c.setLineDash([5 * dpr, 3 * dpr]); c.lineWidth = 1.5 * dpr; c.strokeStyle = '#fbbf24'; c.strokeRect(...r); c.setLineDash([]);
  }

  // ── One song, large ──────────────────────────────────────────────────────
  const SheetDetail = {
    props: ['d', 'clip', 'set', 'band', 'zone', 'at', 'playing', 'pos', 'codes', 'icon', 'first', 'last', 'busy'],
    emits: ['go', 'play', 'seek', 'judge', 'other', 'large', 'close'],
    setup(p, { emit }) {
      const { t, lang } = useI18n(), canvas = ref(null), box = ref(null);
      const view = computed(() => ({ t0: 0, t1: p.clip && p.clip.duration || 1 }));
      const draw = () => { if (canvas.value && p.clip && p.clip.state === 'ok') paint(canvas.value, p.clip, view.value, p.band, p.set, { zone: p.zone }); };
      const num = (v, d) => new Intl.NumberFormat(lang.value, { maximumFractionDigits: d }).format(v);
      const pct = v => BIRDASH.fmtPct(v);
      const secs = computed(() => U.axisTicks(0, view.value.t1, 7, [0.5, 1, 2, 5, 10]).filter(x => x > 0 && x < view.value.t1 * .97).map(x => ({ at: x / view.value.t1 * 100 + '%', text: num(x, 1) + ' s' })));
      const hz = computed(() => U.axisTicks(p.band[0], p.band[1], 6, [0.5, 1, 2, 3, 5]).filter(x => x > p.band[0] && x < p.band[1]).map(x => ({ at: (p.band[1] - x) / (p.band[1] - p.band[0]) * 100 + '%', text: num(x, 1) })));
      let ro = null;
      onMounted(() => { draw(); if (window.ResizeObserver) { ro = new window.ResizeObserver(() => requestAnimationFrame(draw)); ro.observe(canvas.value); } });
      onBeforeUnmount(() => ro && ro.disconnect());
      watch([() => p.clip && p.clip.state, () => p.clip && p.clip.box, () => p.clip && p.clip.back, () => p.at, () => p.band, () => p.set, () => p.zone], () => nextTick(draw), { deep: true });
      const seek = e => { const r = e.currentTarget.getBoundingClientRect(); emit('seek', clamp((e.clientX - r.left) / r.width, 0, 1) * view.value.t1); };
      return { t, canvas, box, view, secs, hz, pct, seek, fmtDate, shortModel };
    },
    template: `
<section class="sh-detail" data-testid="sheet-detail" :data-key="at">
  <div class="sh-dhead">
    <b>{{fmtDate(d.date)}} {{d.time.slice(0,5)}}</b>
    <span v-for="m in d.models" :key="m.model" class="tag">{{shortModel(m.model)}} {{pct(m.confidence)}}</span>
    <button type="button" class="btn btn-sm btn-quiet btn-icon sh-close" @click="$emit('close')" :aria-label="t('close')" data-testid="sheet-detail-close"><bird-icon name="x" :size="15"></bird-icon></button>
  </div>
  <div class="sh-plot">
    <div class="sh-hz" aria-hidden="true"><span v-for="x in hz" :key="x.text" :style="{'--at': x.at}">{{x.text}}</span></div>
    <div class="sh-view" @click="seek">
      <canvas ref="canvas" role="img" :aria-label="t('rv_spectro')" data-testid="sheet-detail-canvas"></canvas>
      <i v-if="pos !== null" class="sh-cursor" :style="{'--at': pos / view.t1 * 100 + '%'}"></i>
      <div v-if="!clip || clip.state === 'wait'" class="sh-wait"><div class="spinner"></div></div>
      <div v-else-if="clip.state !== 'ok'" class="sh-wait">{{t(clip.state === 'gone' ? 'sh_gone' : 'sh_failed')}}</div>
    </div>
    <div class="sh-secs" aria-hidden="true"><span v-for="x in secs" :key="x.text" :style="{'--at': x.at}">{{x.text}}</span></div>
  </div>
  <div class="sh-row">
    <button type="button" class="btn btn-icon" :disabled="first" @click="$emit('go', -1)" :aria-label="t('sh_before')" :title="t('sh_before')" data-testid="sheet-before"><bird-icon name="chevron-left" :size="17"></bird-icon></button>
    <button type="button" class="btn btn-primary sh-play" @click="$emit('play')" data-testid="sheet-listen"><bird-icon :name="playing ? 'square' : 'play'" :size="15"></bird-icon> {{playing ? t('stop') : t('play')}}</button>
    <button type="button" class="btn btn-icon" :disabled="last" @click="$emit('go', 1)" :aria-label="t('sh_after')" :title="t('sh_after')" data-testid="sheet-after"><bird-icon name="chevron-right" :size="17"></bird-icon></button>
    <button type="button" class="btn btn-icon" @click="$emit('large')" :aria-label="t('sh_large')" :title="t('sh_large')" data-testid="sheet-large"><bird-icon name="maximize-2" :size="16"></bird-icon></button>
  </div>
  <div class="sh-row sh-three">
    <button type="button" class="btn btn-yes" :disabled="busy" @click="$emit('judge', 'confirmed')" data-testid="sheet-one-confirm"><bird-icon name="check" :size="15"></bird-icon> {{t('review_confirm')}}</button>
    <button type="button" class="btn" :disabled="busy" @click="$emit('other')" data-testid="sheet-one-other"><bird-icon name="repeat" :size="15"></bird-icon> {{t('ob_button')}}</button>
    <button type="button" class="btn btn-maybe" :disabled="busy" @click="$emit('judge', 'doubtful')" data-testid="sheet-one-doubtful"><bird-icon name="help-circle" :size="15"></bird-icon> {{t('review_doubtful_btn')}}</button>
    <button type="button" class="btn btn-no" :disabled="busy" @click="$emit('judge', 'rejected')" data-testid="sheet-one-reject"><bird-icon name="x" :size="15"></bird-icon> {{t('review_reject')}}</button>
  </div>
  <div v-if="codes.length || (clip && clip.box)" class="sh-why">
    <span v-for="c in codes" :key="c" class="tag tag-warn" :title="t('rv_tip_' + c)"><bird-icon :name="icon(c)" :size="13"></bird-icon> {{t('rv_reason_' + c)}}</span>
    <span v-if="clip && clip.box" class="sh-muted">{{t(clip.box.byModel ? 'sh_box_model' : clip.asked ? 'sh_box_asking' : 'sh_box_sound')}}</span>
  </div>
</section>`,
  };

  // ── The sheet ────────────────────────────────────────────────────────────
  const ReviewSheet = {
    components: { SheetDetail },
    props: ['items', 'total', 'offset', 'queue', 'sci', 'com', 'loading', 'icon', 'answer'],   // answer(songs, status, heard) → Promise
    emits: ['species', 'undo', 'skip'],
    setup(p, { emit }) {
      const { t, lang } = useI18n(), { spName } = useSpeciesNames();
      const num = n => Number(n || 0).toLocaleString(lang.value), khz = v => new Intl.NumberFormat(lang.value).format(v);
      const keyOf = d => `${d.date}|${d.time}|${d.sci_name}`;

      // ── Settings: the framing and the columns for all, the rest by species ──
      const kept = reactive({ crop: 'call', cols: 0, sp: {}, ...read() });
      if (!['clip', 'call', 'box'].includes(kept.crop)) kept.crop = 'call';
      const set = computed(() => ({ ...BASE, ...(kept.sp[p.sci] || {}) }));
      const own = computed(() => !!kept.sp[p.sci]);
      const auto = computed(() => bandOf(p.sci));
      const band = computed(() => [set.value.low ?? auto.value[0], set.value.high ?? auto.value[1]]);
      const save = () => { try { localStorage.setItem(STORE, JSON.stringify(kept)); } catch { /* private window */ } };
      function change(k, v) {
        const next = { ...(kept.sp[p.sci] || {}), [k]: v };
        // The band stays the right way up.
        if (k === 'low' && v >= (next.high ?? auto.value[1])) next.high = HIGH.find(x => x > v);
        if (k === 'high' && v <= (next.low ?? auto.value[0])) next.low = LOW.filter(x => x < v).pop();
        kept.sp[p.sci] = next; save();
      }
      const reset = () => { delete kept.sp[p.sci]; save(); };
      const setCrop = v => { kept.crop = v; save(); };
      const more = ref(false);

      // ── Columns: chosen, or what the width holds ─────────────────────────
      const root = ref(null), width = ref(900), wide = ref(false);
      const cols = computed(() => {
        const fit = clamp(Math.floor(width.value / (kept.crop === 'clip' ? 260 : kept.crop === 'box' ? 130 : 165)), 2, 8);
        return width.value < 560 ? Math.min(kept.cols || 2, 3) : kept.cols || Math.min(fit, kept.crop === 'box' ? 8 : 5);
      });
      // ── Species to check: a list beside wide sheets, otherwise two rows and "+N" ──
      const allSpecies = ref(false);
      const slots = computed(() => 2 * Math.max(2, Math.floor((width.value + 8) / 198)));
      const shown = computed(() => {
        const q = p.queue;
        if (wide.value || allSpecies.value || q.length <= slots.value) return q;
        const few = q.slice(0, slots.value - 1), now = q.find(x => x.sci_name === p.sci);
        if (now && !few.includes(now)) few[few.length - 1] = now;   // the species on the sheet always shows
        return few;
      });
      const rest = computed(() => p.queue.length - shown.value.length);
      watch(() => p.sci, () => { allSpecies.value = false; });
      const colList = computed(() => (width.value < 560 ? COLS.filter(c => c <= 3) : COLS));

      // ── Sounds: decoded three at a time, drawn as they come ──────────────
      const clips = reactive(new Map());          // key → { state, box, duration, window } ; the samples stay outside of Vue
      const songs = computed(() => p.items);
      let turn = 0;
      const fresh = () => ({ state: 'wait', box: null, duration: 0, window: null, asked: false, back: 0 });
      const KEEP = 24, held = new Map();         // key → clip that has its samples, the oldest first
      function hold(k, c) {
        held.delete(k); held.set(k, c);
        for (const [x, o] of held) {
          if (held.size <= KEEP) break;
          if (x === cur.value) continue;
          const raw = Vue.toRaw(o); raw.pcm = raw.faded = raw.plain = null; held.delete(x);
        }
      }
      /** The samples of a clip, read again when they were let go. */
      function samples(d, c) {
        const raw = Vue.toRaw(c), k = keyOf(d);
        if (raw.pcm) { hold(k, c); return Promise.resolve(raw.pcm); }
        return raw.coming = raw.coming || U.fetchAndDecodeAudio(U.buildAudioUrl(d.file_name)).then(a => {
          raw.pcm = Vue.markRaw(a.pcm); raw.sr = a.sr;
          if (clips.get(k) === c) { hold(k, c); c.back++; }
          return raw.pcm;
        }).finally(() => { raw.coming = null; });
      }
      async function load(d, my) {
        const k = keyOf(d), c = clips.get(k);
        if (!c || c.state !== 'wait') return;
        try {
          if (!d.file_name) { c.state = 'gone'; return; }
          const [a, info] = await Promise.all([U.fetchAndDecodeAudio(U.buildAudioUrl(d.file_name)), U.fetchClipInfo(d.file_name)]);
          if (my !== turn) return;
          c.pcm = Vue.markRaw(a.pcm); c.sr = a.sr; c.duration = a.duration; c.ask = !!(info && info.ask);
          c.heard = a.heard; c.window = U.modelWindow(a.duration, U.windowHint(info, a.heard));
          c.box = U.callBox(a.pcm, a.sr, info, d.sci_name, a.heard);
          c.state = 'ok'; hold(k, c);
        } catch (e) { if (my === turn) c.state = e.status === 404 ? 'gone' : 'failed'; }
        await new Promise(r => setTimeout(r));     // the page answers between two clips
      }
      async function loadAll() {
        const my = ++turn, list = songs.value.slice(), now = new Set(list.map(keyOf));
        for (const k of [...clips.keys()]) if (!now.has(k)) { clips.delete(k); held.delete(k); near.delete(k); onscreen.delete(k); seen.delete(k); }
        for (const d of list) if (!clips.has(keyOf(d))) clips.set(keyOf(d), fresh());
        // What is near the screen first, then the rest in order.
        const next = async () => { while (list.length && my === turn) await load(list.splice(Math.max(0, list.findIndex(d => near.has(keyOf(d)) && stateOf(d) === 'wait')), 1)[0], my); };
        await Promise.all([next(), next(), next()]);
      }
      const ready = computed(() => songs.value.filter(d => { const c = clips.get(keyOf(d)); return c && c.state !== 'wait'; }).length);
      const stateOf = d => (clips.get(keyOf(d)) || {}).state || 'wait';

      // ── Pictures ─────────────────────────────────────────────────────────
      const frames = computed(() => {
        const ok = songs.value.filter(d => stateOf(d) === 'ok'), f = framing(ok.map(d => clips.get(keyOf(d))), kept.crop, set.value, band.value);
        return { band: f.band, by: new Map(ok.map((d, i) => [keyOf(d), f.views[i]])) };
      });
      let drawing = 0;
      const near = new Set(), onscreen = reactive(new Set()), seen = reactive(new Set());   // keys: close to the screen, on it, drawn while on it
      function draw() {
        cancelAnimationFrame(drawing);
        drawing = requestAnimationFrame(async () => {
          const mine = drawing;
          let since = performance.now();
          const songOf = new Map(songs.value.map(d => [keyOf(d), d]));
          for (const el of root.value ? root.value.querySelectorAll('canvas[data-key]') : []) {
            const k = el.dataset.key, c = clips.get(k), v = frames.value.by.get(k);
            if (!c || c.state !== 'ok' || !v) continue;
            // Drawn once when it comes, then again only near the screen and if something changed.
            const as = JSON.stringify([el.clientWidth, el.clientHeight, v, frames.value.band, set.value, c.box, kept.crop]);
            if (el._as !== as && (near.has(k) || (!el._as && Vue.toRaw(c).pcm))) {
              if (near.has(k)) { try { await samples(songOf.get(k), c); } catch { continue; } if (mine !== drawing) return; }
              paint(el, c, v, frames.value.band, set.value, { box: kept.crop !== 'box' });
              el._as = as;
            }
            if (el._as === as && onscreen.has(k)) seen.add(k);
            if (performance.now() - since > 25) { await new Promise(r => setTimeout(r)); since = performance.now(); }
            if (mine !== drawing) return;
          }
        });
      }
      watch([frames, set, cols, () => p.sci], () => nextTick(draw), { deep: true });
      // Which pictures are close to the screen, and which are on it.
      let eyes = [];
      function watchCells() {
        eyes.forEach(o => o.disconnect()); eyes = [];
        const cells = root.value ? [...root.value.querySelectorAll('.sh-cell')] : [];
        if (!window.IntersectionObserver) { for (const el of cells) { near.add(el.dataset.key); onscreen.add(el.dataset.key); } return draw(); }
        const eye = (into, o) => { const io = new window.IntersectionObserver(l => { for (const e of l) e.isIntersecting ? into.add(e.target.dataset.key) : into.delete(e.target.dataset.key); draw(); }, o); cells.forEach(el => io.observe(el)); eyes.push(io); };
        near.clear(); onscreen.clear();
        eye(near, { rootMargin: '700px 0px' }); eye(onscreen, { threshold: .5, rootMargin: '0px 0px -100px 0px' });   // not under the bar of the answers
      }

      // ── The one looked at ────────────────────────────────────────────────
      const cur = ref('');
      const at = computed(() => songs.value.findIndex(d => keyOf(d) === cur.value));
      const one = computed(() => songs.value[at.value] || null);
      const rowEnd = computed(() => Math.min(songs.value.length - 1, (Math.floor(at.value / cols.value) + 1) * cols.value - 1));
      let askLater = 0;
      function look(i, { play = false, scroll = true } = {}) {
        const d = songs.value[clamp(i, 0, songs.value.length - 1)];
        if (!d) return;
        const was = playing.value;
        stopSound(); cur.value = keyOf(d);
        if (play || was) nextTick(startSound);
        if (scroll) nextTick(() => { const el = root.value && root.value.querySelector('.sh-cell.is-on'); if (el) el.scrollIntoView({ block: 'nearest' }); const under = root.value && root.value.querySelector('.sh-under'); if (under) under.scrollIntoView({ block: 'nearest' }); });
        // On a song that stays under the eyes, the model is asked where the call is.
        clearTimeout(askLater);
        const c = clips.get(cur.value);
        if (c && c.state === 'ok') samples(d, c).catch(() => {});
        if (c && c.ask && !(c.box && c.box.byModel)) askLater = setTimeout(() => locate(d), 1200);
      }
      async function locate(d) {
        const c = clips.get(keyOf(d));
        if (!c || c.asked || c.state !== 'ok') return;
        c.asked = true;
        try {
          const r = await (await fetch(`${API}/detections/locate`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...U.authHeaders() }, body: JSON.stringify({ file: d.file_name }) })).json();
          const pcm = r && r.found ? await samples(d, c) : null;
          if (pcm && clips.get(keyOf(d)) === c) c.box = U.callBox(pcm, c.sr, { known: true, call: r }, d.sci_name, c.heard) || c.box;
        } catch { /* the box from the sound stays */ }
        c.asked = false; c.ask = false;
      }
      function touch(i) { if (!wide.value && at.value === i) { close(); return; } look(i); }
      function close() { stopSound(); clearTimeout(askLater); cur.value = ''; }

      // ── Listening, with the gain and the filter of the species ───────────
      const playing = ref(false), pos = ref(null);
      let ctx = null, node = null, t0 = 0, from = 0, raf = 0;
      const LEAD = 1.5;     // a long clip is heard from just before what the model listened to
      function startSound(offset) {
        const c = clips.get(cur.value);
        if (!c || c.state !== 'ok') return;
        if (!Number.isFinite(offset)) offset = c.heard ? c.heard.start - LEAD : 0;
        stopSound();
        if (!ctx || ctx.state === 'closed') ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        if (!Vue.toRaw(c).pcm) { const k = cur.value; samples(one.value, c).then(() => { if (cur.value === k && !playing.value) startSound(offset); }).catch(() => {}); return; }
        const buf = ctx.createBuffer(1, c.pcm.length, c.sr), hp = ctx.createBiquadFilter(), g = ctx.createGain(), n = ctx.createBufferSource();
        buf.copyToChannel(c.pcm, 0); n.buffer = buf;
        hp.type = 'highpass'; hp.frequency.value = set.value.highpass; g.gain.value = Math.pow(10, set.value.gain / 20);
        n.connect(hp); hp.connect(g); g.connect(ctx.destination);
        n.onended = () => { if (n === node) stopSound(); };
        from = clamp(offset, 0, Math.max(0, c.duration - .02)); n.start(0, from); node = n; t0 = ctx.currentTime; playing.value = true; if (one.value) BIRDASH.clipPlayed(one.value.file_name);
        const tick = () => { if (!playing.value) return; pos.value = Math.min(c.duration, from + ctx.currentTime - t0); raf = requestAnimationFrame(tick); };
        tick();
      }
      function stopSound() { cancelAnimationFrame(raf); const n = node; node = null; playing.value = false; pos.value = null; if (n) try { n.stop(); } catch { /* already over */ } }
      const listen = () => (playing.value ? stopSound() : startSound());
      function large() {
        const d = one.value; if (!d) return;
        stopSound();
        BIRDASH.openSpectroModal({ fileName: d.file_name, speciesName: d.com_name, sciName: d.sci_name, confidence: d.confidence, date: d.date, time: d.clip_time || d.time,
          initial: { filters: { gain: set.value.gain, highpass: set.value.highpass, lowpass: 0 }, clean: 'off' } });
      }

      // ── Marks and answers ────────────────────────────────────────────────
      const marks = reactive(new Set());
      let lastMark = -1;
      function mark(i, e) {
        const k = keyOf(songs.value[i]), on = !marks.has(k);
        // With Shift, everything since the last one.
        const [a, b] = e && e.shiftKey && lastMark >= 0 ? [Math.min(lastMark, i), Math.max(lastMark, i)] : [i, i];
        for (let j = a; j <= b; j++) on ? marks.add(keyOf(songs.value[j])) : marks.delete(keyOf(songs.value[j]));
        lastMark = i;
      }
      const marked = computed(() => songs.value.filter(d => marks.has(keyOf(d))));
      const others = computed(() => songs.value.filter(d => !marks.has(keyOf(d)) && stateOf(d) === 'ok' && seen.has(keyOf(d))));
      const unseen = computed(() => songs.value.filter(d => !marks.has(keyOf(d)) && !['ok', 'wait'].includes(stateOf(d))).length);
      const toSee = computed(() => songs.value.filter(d => !seen.has(keyOf(d)) && !['gone', 'failed'].includes(stateOf(d))).length);
      const coming = computed(() => songs.value.some(d => onscreen.has(keyOf(d)) && stateOf(d) === 'wait'));
      const busy = ref(false);
      async function other() {
        const d = one.value; if (!d || busy.value) return;
        stopSound();
        const heard = await BIRDASH.askOtherBird({ sci: d.sci_name, com: d.com_name, file: d.file_name, date: d.date, time: d.clip_time || d.time, model: d.model });
        if (heard) judge([d], 'rejected', heard);
      }
      async function judge(list, status, heard) {
        if (!list.length || busy.value) return;
        busy.value = true;
        const i = at.value, keys = new Set(list.map(keyOf)), hit = one.value && keys.has(cur.value), go = playing.value;
        const after = songs.value.slice(i + 1).find(d => !keys.has(keyOf(d))) || songs.value.slice(0, Math.max(0, i)).reverse().find(d => !keys.has(keyOf(d)));
        try {
          if (await p.answer(list, status, heard) !== false) {
            for (const k of keys) marks.delete(k);
            lastMark = -1;
            if (hit) { if (after) { cur.value = keyOf(after); look(songs.value.findIndex(d => keyOf(d) === keyOf(after)), { play: go }); } else if (cur.value) close(); }
          }
          // Only songs without a sound are left here: on to the next ones.
          await nextTick();
          if (songs.value.length && p.total > p.offset + songs.value.length && songs.value.every(d => ['gone', 'failed'].includes(stateOf(d)))) emit('skip');
        } finally { busy.value = false; }
      }
      // A button pressed with the mouse gives the keys back to the sheet: the
      // space bar listens. Reached with the keyboard, it keeps them.
      const letGo = e => { const x = e && e.detail === 0 ? null : document.activeElement; if (x && x.tagName === 'BUTTON') x.blur(); };

      function onKey(e) {
        if (e.ctrlKey || e.metaKey || e.altKey || U.windowOpen()) return;
        const el = e.target, tag = (el && el.tagName) || '';
        if ((/INPUT|TEXTAREA/.test(tag) && el.type !== 'checkbox') || tag === 'SELECT') return;
        const k = e.key.toLowerCase(), step = { arrowright: 1, arrowleft: -1, arrowdown: cols.value, arrowup: -cols.value }[k];
        if (step) { e.preventDefault(); letGo(); const n = at.value < 0 ? 0 : at.value + step; if (n >= 0 && n < songs.value.length) look(n); return; }
        if (k === 'u') return emit('undo');
        if (k === 'escape') return wide.value ? undefined : close();
        if (at.value < 0 || (tag === 'BUTTON' && (k === ' ' || k === 'enter'))) return;
        if (k === ' ') { e.preventDefault(); listen(); }
        else if (k === 'x') mark(at.value, e);
        else if (k === 'enter') { e.preventDefault(); large(); }
        else if (k === 'a') other();
        else if ('cdr'.includes(k)) judge([one.value], { c: 'confirmed', d: 'doubtful', r: 'rejected' }[k]);
      }

      let ro = null;
      const measure = () => {
        if (!root.value) return;
        wide.value = root.value.clientWidth >= 1080;
        // What stays at the top of the page: the panels that follow stop under it.
        const top = document.querySelector('.rv-toolbar');
        if (top) root.value.style.setProperty('--top', (getComputedStyle(top).position === 'sticky' ? top.offsetHeight + 10 : 10) + 'px');
        const g = root.value.querySelector('.sh-main'); if (g) width.value = g.clientWidth;
        draw();
      };
      watch(() => songs.value.map(keyOf).join(), () => {
        const now = new Set(songs.value.map(keyOf));
        for (const k of [...marks]) if (!now.has(k)) marks.delete(k);
        if (cur.value && !now.has(cur.value)) close();
        loadAll();
        nextTick(() => { measure(); watchCells(); });
      }, { immediate: true });
      // With the room for it, one song is always open beside the sheet.
      watch([wide, () => songs.value.length && keyOf(songs.value[0]), cur], () => { if (wide.value && !cur.value && songs.value.length) nextTick(() => { if (!cur.value) look(0, { scroll: false }); }); }, { immediate: true });
      watch(() => p.sci, () => { marks.clear(); lastMark = -1; more.value = false; nextTick(() => { const el = root.value && root.value.querySelector('.sh-sp[aria-current=true]'); if (el && el.parentElement.scrollWidth > el.parentElement.clientWidth) el.scrollIntoView({ block: 'nearest', inline: 'center' }); }); });
      onMounted(() => { measure(); watchCells(); letGo(); if (window.ResizeObserver) { ro = new window.ResizeObserver(() => requestAnimationFrame(measure)); ro.observe(root.value); } window.addEventListener('keydown', onKey); });
      onBeforeUnmount(() => { turn++; stopSound(); clearTimeout(askLater); eyes.forEach(o => o.disconnect()); if (ro) ro.disconnect(); if (ctx) ctx.close().catch(() => {}); window.removeEventListener('keydown', onKey); });

      const pct = v => BIRDASH.fmtPct(v);
      const dm = computed(() => new Intl.DateTimeFormat(lang.value, { day: 'numeric', month: 'short' })), short = d => dm.value.format(new Date(d + 'T12:00:00'));
      return { other,  t, spName, num, khz, keyOf, API, fmtDate, short, pct, kept, set, own, band, change, reset, setCrop, save, more, LOW, HIGH, SPANS, colList, cols, root, wide, shown, rest, allSpecies, songs, clips, ready, stateOf, frames,
        letGo, cur, at, one, rowEnd, touch, look, close, playing, pos, startSound, listen, large, marks, mark, marked, others, unseen, toSee, coming, busy, judge,
        gains: U.SPECTRO_FILTER_STEPS.gain, highs: U.SPECTRO_FILTER_STEPS.highpass };
    },
    template: `
<div class="sh" ref="root" @click="letGo" data-testid="review-sheet" :data-sci="sci" :class="{'is-wide': wide, 'is-open': one && !wide}">
  <nav class="sh-queue" :aria-label="t('sh_queue')" data-testid="sheet-queue">
    <button v-for="q in shown" :key="q.sci_name" type="button" class="sh-sp" :aria-current="q.sci_name === sci ? 'true' : null" @click="$emit('species', q.sci_name)" data-testid="sheet-species" :data-sci="q.sci_name">
      <bird-img :src="API + '/photo?w=160&sci=' + encodeURIComponent(q.sci_name)" class="rv-photo" alt=""></bird-img><span>{{spName(q.com_name, q.sci_name)}}</span><b>{{num(q.count)}}</b>
    </button>
    <button v-if="!wide && (rest || allSpecies)" type="button" class="sh-sp sh-sp-more" :aria-expanded="allSpecies" @click="allSpecies = !allSpecies" data-testid="sheet-queue-more">{{allSpecies ? t('sh_queue_less') : t('sh_queue_more', {n: num(rest)})}}</button>
  </nav>
  <div class="sh-main">
    <div class="sh-row sh-top">
      <h3 class="card-title">{{spName(com, sci)}}</h3>
      <span v-if="total" class="sh-muted" data-testid="sheet-range">{{t('rv_range', {a: num(offset + 1), b: num(offset + songs.length), n: num(total)})}}</span>
      <span class="seg" role="group" :aria-label="t('sh_crop')">
        <button v-for="c in ['clip', 'call', 'box']" :key="c" type="button" :aria-pressed="kept.crop === c" @click="setCrop(c)" :title="t('sh_crop_' + c + '_tip')" :data-testid="'sheet-crop-' + c">{{t('sh_crop_' + c)}}</button>
      </span>
      <button type="button" class="btn" @click="more = !more" :aria-expanded="more" data-testid="sheet-settings"><bird-icon name="sliders-horizontal" :size="15"></bird-icon> {{t('sh_settings')}}</button>
    </div>
    <div v-if="more" class="sh-set" data-testid="sheet-set">
      <label class="field"><b>{{t('sh_band')}}</b><span class="sh-two">
        <select class="in" :value="band[0]" @change="change('low', +$event.target.value)" :disabled="kept.crop === 'box'" :aria-label="t('sh_band_low')" data-testid="sheet-low"><option v-for="f in LOW" :key="f" :value="f">{{khz(f)}}</option></select>
        <select class="in" :value="band[1]" @change="change('high', +$event.target.value)" :disabled="kept.crop === 'box'" :aria-label="t('sh_band_high')" data-testid="sheet-high"><option v-for="f in HIGH" :key="f" :value="f">{{khz(f)}} kHz</option></select></span></label>
      <label class="field"><b>{{t('sh_span')}}</b><select class="in" :value="set.span" @change="change('span', +$event.target.value)" :disabled="kept.crop !== 'call'" data-testid="sheet-span"><option v-for="s in SPANS" :key="s" :value="s">{{khz(s)}} s</option></select></label>
      <label class="field"><b>{{t('sh_contrast')}}</b><select class="in" :value="set.contrast" @change="change('contrast', $event.target.value)" data-testid="sheet-contrast"><option v-for="c in ['soft', 'normal', 'strong']" :key="c" :value="c">{{t('sh_contrast_' + c)}}</option></select></label>
      <label class="field"><b>{{t('sh_cols')}}</b><select class="in" :value="kept.cols" @change="kept.cols = +$event.target.value; save()" data-testid="sheet-cols"><option :value="0">{{t('sh_auto')}}</option><option v-for="c in colList" :key="c" :value="c">{{c}}</option></select></label>
      <label class="field"><b>{{t('sh_gain')}}</b><select class="in" :value="set.gain" @change="change('gain', +$event.target.value)" data-testid="sheet-gain"><option v-for="g in gains" :key="g" :value="g">+{{g}} dB</option></select></label>
      <label class="field"><b>{{t('sh_highpass')}}</b><select class="in" :value="set.highpass" @change="change('highpass', +$event.target.value)" data-testid="sheet-highpass"><option v-for="f in highs" :key="f" :value="f">{{f ? num(f) + ' Hz' : t('sh_none')}}</option></select></label>
      <label class="ck"><input type="checkbox" :checked="set.fade" @change="change('fade', $event.target.checked)" data-testid="sheet-fade"> {{t('sh_fade')}}</label>
      <p class="sh-muted">{{t('sh_kept', {sp: spName(com, sci)})}} <button v-if="own" type="button" class="link" @click="reset" data-testid="sheet-reset">{{t('sh_reset')}}</button></p>
    </div>

    <div v-if="loading && !songs.length" class="hint-empty"><div class="spinner"></div></div>
    <div v-else-if="!songs.length" class="hint-empty" data-testid="sheet-empty">{{t(queue.length ? 'sh_species_done' : 'sh_done')}}</div>
    <div v-else class="sh-grid" :class="'is-' + kept.crop" :style="{'--cols': cols}" role="group" :aria-label="t('rv_view_sheet')">
      <div v-for="(d, i) in songs" :key="keyOf(d)" class="sh-cell" :class="{'is-on': keyOf(d) === cur, 'is-marked': marks.has(keyOf(d))}" :style="{'--order': 2 * i}" data-testid="sheet-cell" :data-state="stateOf(d)" :data-key="keyOf(d)" @click="touch(i)">
        <canvas role="img" :data-key="keyOf(d)" :aria-label="fmtDate(d.date) + ' ' + d.time.slice(0,5)"></canvas>
        <div v-if="stateOf(d) === 'wait'" class="sh-wait"><div class="spinner"></div></div>
        <div v-else-if="stateOf(d) !== 'ok'" class="sh-wait">{{t(stateOf(d) === 'gone' ? 'sh_gone' : 'sh_failed')}}</div>
        <label class="sh-cap" @click.stop :title="t('sh_mark')"><input type="checkbox" :checked="marks.has(keyOf(d))" @click="mark(i, $event)" data-testid="sheet-mark"><span>{{short(d.date)}} {{d.time.slice(0,5)}}</span><span>{{pct(d.confidence)}}</span></label>
        <div v-if="stateOf(d) === 'ok' && !clips.get(keyOf(d)).box" class="sh-nobox">{{t('sh_no_box')}}</div>
      </div>
      <sheet-detail v-if="one && !wide" :style="{'--order': 2 * rowEnd + 1}" class="sh-under" :key="'u'" :d="one" :at="cur" :clip="clips.get(cur)" :set="set" :band="band" :zone="kept.crop === 'clip' ? null : frames.by.get(cur)" :playing="playing" :pos="pos" :codes="one.reason_codes || []" :icon="icon" :first="at === 0" :last="at === songs.length - 1" :busy="busy"
        @go="look(at + $event)" @play="listen" @seek="startSound" @judge="judge([one], $event)" @other="other" @large="large" @close="close"></sheet-detail>
    </div>

    <div v-if="songs.length" class="sh-bar" data-testid="sheet-bar">
      <template v-if="marked.length">
        <div class="sh-lot"><b>{{t('sh_marked', {n: num(marked.length)})}}</b>
          <button type="button" class="btn btn-no" :disabled="busy" @click="judge(marked, 'rejected')" data-testid="sheet-marked-reject"><bird-icon name="x" :size="15"></bird-icon> {{t('review_reject')}}</button>
          <button type="button" class="btn btn-maybe sh-less" :disabled="busy" @click="judge(marked, 'doubtful')" data-testid="sheet-marked-doubtful"><bird-icon name="help-circle" :size="15"></bird-icon> {{t('review_doubtful_btn')}}</button>
          <button type="button" class="btn btn-yes" :disabled="busy" @click="judge(marked, 'confirmed')" data-testid="sheet-marked-confirm"><bird-icon name="check" :size="15"></bird-icon> {{t('review_confirm')}}</button>
          <button type="button" class="link sh-less" @click="marks.clear()" data-testid="sheet-unmark">{{t('sh_unmark')}}</button></div>
      </template>
      <div v-if="others.length" class="sh-lot"><b>{{t(marked.length ? 'sh_others' : 'sh_shown', {n: num(others.length)})}}</b>
        <button type="button" class="btn btn-yes" :disabled="busy" @click="judge(others, 'confirmed')" data-testid="sheet-others-confirm"><bird-icon name="check" :size="15"></bird-icon> {{t('review_confirm')}}</button>
        <button type="button" class="btn btn-no" :disabled="busy" @click="judge(others, 'rejected')" data-testid="sheet-others-reject"><bird-icon name="x" :size="15"></bird-icon> {{t('review_reject')}}</button></div>
      <span v-if="coming" class="sh-muted" data-testid="sheet-progress">{{t('sh_drawing', {n: num(ready), total: num(songs.length)})}}</span>
      <span v-else-if="toSee" class="sh-muted" data-testid="sheet-to-see">{{t('sh_to_see', {n: num(toSee)})}}</span>
      <span v-else-if="unseen" class="sh-muted">{{t('sh_left_out', {n: num(unseen)})}}</span>
      <span v-else-if="!marked.length" class="sh-muted sh-hint">{{t('sh_hint')}}</span>
    </div>
  </div>
  <aside v-if="wide && one" class="sh-side"><sheet-detail :d="one" :at="cur" :clip="clips.get(cur)" :set="set" :band="band" :zone="kept.crop === 'clip' ? null : frames.by.get(cur)" :playing="playing" :pos="pos" :codes="one.reason_codes || []" :icon="icon" :first="at === 0" :last="at === songs.length - 1" :busy="busy"
    @go="look(at + $event)" @play="listen" @seek="startSound" @judge="judge([one], $event)" @other="other" @large="large" @close="close"></sheet-detail></aside>
</div>`,
  };

  BIRDASH.ReviewSheet = ReviewSheet;
  BIRDASH._sheet = { bandOf, framing };   // for the tests
})(Vue, BIRDASH, window.BIRDASH_UTILS);
