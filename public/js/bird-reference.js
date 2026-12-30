/**
 * Recordings of Xeno-canto to compare a clip with (server/routes/reference.js).
 *
 *   <reference-sound>  one recording under a clip, at the same scale: song or
 *                      call, the species close by ear next to the one proposed
 *   <reference-list>   the songs and calls of a species, on its page
 *
 * No sound is fetched before the listener asks: hearing the proposed species first
 * makes one hear it in the clip. A random listen that used a reference says so
 * (event `heard`), and the Quality page counts it apart.
 *
 * Must be loaded AFTER bird-vue-core.js.
 */
(function (Vue, BIRDASH, U, BIRD_CONFIG) {
  'use strict';
  const { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } = Vue;
  const API = BIRD_CONFIG.apiUrl + '/reference', TOP = 12000, KINDS = ['song', 'call', 'drumming'];
  const TYPES = { 'flight call': 'ref_type_flight', 'nocturnal flight call': 'ref_type_night', 'alarm call': 'ref_type_alarm', 'dawn song': 'ref_type_dawn' };

  // ── What the station knows ────────────────────────────────────────────
  const lists = new Map(), sounds = new Map();       // kept while the page is open
  const once = (map, key, run) => { if (!map.has(key)) map.set(key, run().catch(e => { map.delete(key); throw e; })); return map.get(key); };
  const listOf = sci => once(lists, sci, async () => {
    const r = await fetch(`${API}?sci=${encodeURIComponent(sci)}`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  });
  /** { pcm, sr, duration, start, gain }: fetched by the station when it is not there yet. */
  const soundOf = (sci, s) => once(sounds, s.xc, async () => {
    let start = s.start;
    if (!s.here || start === null) {
      const r = await fetch(API + '/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json', ...BIRDASH.authHeaders() }, body: JSON.stringify({ sci, xc: s.xc }) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      start = (await r.json()).start || 0;
    }
    return { ...even(await U.fetchAndDecodeAudio(`${API}/sound?xc=${s.xc}`)), start };
  });
  /** Recordings differ by 30 dB: played at an even loudness, or as loud as the clip they are compared with. */
  function even(c) {
    let peak = 0;
    for (const x of c.pcm) { const v = Math.abs(x); if (v > peak) peak = v; }
    return { ...c, peak, voice: U.voiceLevel(c.pcm, c.sr), gain: peak > 0 ? Math.min(30, 0.7 / peak) : 1 };
  }

  // ── Playing ───────────────────────────────────────────────────────────
  function player() {
    const on = ref(false), at = ref(0);
    let ctx = null, node = null, raf = 0, over = null;
    function stop() { cancelAnimationFrame(raf); const n = node, f = over; node = null; over = null; on.value = false; if (n) try { n.stop(); } catch { /* already over */ } if (f) f(false); }
    /** Resolves true at the end, false when it was stopped. rate: slowed down; loop: [start, end], again and again. */
    function play(c, from, to, like, { rate = 1, loop = null } = {}) {
      stop();
      if (!ctx || ctx.state === 'closed') ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const buf = ctx.createBuffer(1, c.pcm.length, c.sr), n = ctx.createBufferSource(), g = ctx.createGain();
      buf.copyToChannel(c.pcm, 0); n.buffer = buf; n.playbackRate.value = rate; g.gain.value = like && c.voice && c.peak ? Math.min(like / c.voice, 0.95 / c.peak) : c.gain; n.connect(g); g.connect(ctx.destination);
      const t0 = ctx.currentTime, end = Math.min(c.duration, to || c.duration);
      if (loop) { n.loop = true; n.loopStart = loop[0]; n.loopEnd = loop[1]; n.start(0, from); } else n.start(0, from, Math.max(0.05, end - from));
      node = n; on.value = true;
      const tick = () => { if (!on.value) return; let s = from + (ctx.currentTime - t0) * rate; if (loop && s > loop[1]) s = loop[0] + (s - loop[0]) % (loop[1] - loop[0]); at.value = loop ? s : Math.min(end, s); raf = requestAnimationFrame(tick); };
      tick();
      return new Promise(resolve => { over = resolve; n.onended = () => { if (n !== node) return; cancelAnimationFrame(raf); node = null; over = null; on.value = false; resolve(true); }; });
    }
    const close = () => { stop(); if (ctx) ctx.close().catch(() => {}); };
    return { on, at, play, stop, close };
  }
  function draw(canvas, spec, view) {
    if (!canvas || !spec) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(50, Math.min(2400, Math.round(canvas.clientWidth * dpr)));
    canvas.height = Math.max(30, Math.min(1200, Math.round(canvas.clientHeight * dpr)));
    U.drawSpectrogramView(spec, canvas, view);
  }
  const specOf = c => c.spec || (c.spec = U.computeSpectrogram(c.pcm, c.sr, { fftSize: 1024, hopSize: Math.max(64, Math.round(c.sr * 0.004)), maxHz: Math.min(16000, c.sr / 2) }));

  // ── Who recorded it ───────────────────────────────────────────────────
  const Credit = {
    props: { s: { type: Object, required: true } },
    setup(p) {
      const { lang, t } = BIRDASH.useI18n();
      const country = computed(() => { try { return p.s.country && new Intl.DisplayNames([lang.value], { type: 'region' }).of(p.s.country); } catch { return p.s.country; } });
      return { t, who: computed(() => [p.s.by, country.value, p.s.date && BIRDASH.fmtDate(p.s.date)].filter(Boolean).join(', ')) };
    },
    template: `<span class="rf-credit" data-testid="reference-credit">{{who}} · <a :href="'https://xeno-canto.org/' + s.xc.slice(2)" target="_blank" rel="noopener">{{s.xc}}</a> {{t('ref_via')}} · <a :href="s.licence.url" target="_blank" rel="noopener license">{{s.licence.name}}</a></span>`,
  };
  const labelOf = (t, s) => t(TYPES[s.type] || 'ref_' + s.kind);
  /** Inside a sentence. German keeps its capital. */
  const inside = (lang, x) => (lang === 'de' ? x : x.toLocaleLowerCase(lang));

  const ReferenceSound = {
    components: { 'rf-credit': Credit },
    props: {
      sci: { type: String, required: true }, com: { type: String, default: '' },
      date: { type: String, default: '' },                                   // of the clip: birds sing in spring
      span: { type: Number, default: 6 }, f0: { type: Number, default: 0 }, f1: { type: Number, default: TOP },
      own: { type: Function, default: null },                                // plays the clip; resolves true at its end
      level: { type: Function, default: null },                              // how loud the clip is (voiceLevel)
      rate: { type: Number, default: 1 },                                    // the speed of the clip
      opener: { type: Boolean, default: true },                              // false: the button is elsewhere, and calls start()
      marks: { type: Boolean, default: false },                              // the answer will say that a reference was heard
    },
    emits: ['heard', 'play'],
    setup(p, { emit }) {
      const { lang, t } = BIRDASH.useI18n(), { spName } = BIRDASH.useSpeciesNames(), { fmtNumber } = BIRDASH.useFormat();
      const open = ref(false), home = ref(null), data = ref(null), who = ref(''), kind = ref(''), at = ref(0), sound = ref(null), busy = ref(false), failed = ref(''), canvas = ref(null), view0 = ref(0);
      const { on, at: pos, play, stop, close } = player();
      let turn = 0;
      const items = computed(() => (data.value && data.value.kinds ? data.value.kinds[kind.value] || [] : []));
      const kinds = computed(() => KINDS.filter(k => data.value && data.value.kinds && data.value.kinds[k].length));
      const item = computed(() => items.value[at.value % (items.value.length || 1)] || null);
      const people = computed(() => (home.value && home.value.on ? [{ sci: home.value.sci, com: p.com || home.value.com }, ...home.value.like] : []));
      const view = computed(() => ({ t0: view0.value, t1: view0.value + p.span, f0: p.f0, f1: p.f1 }));
      const traced = computed(() => { const c = sound.value; return c ? Vue.markRaw({ pcm: c.pcm, sr: c.sr, ...U.soundBand(who.value) }) : null; });
      const xOf = s => (s - view.value.t0) / p.span * 100;
      const name = computed(() => { const x = people.value.find(y => y.sci === who.value); return x ? spName(x.com, x.sci) : ''; });
      const ticks = computed(() => U.axisTicks(p.f0, p.f1, 6, [100, 200, 250, 500, 1000, 2000, 4000]).map(v => ({ v, y: (p.f1 - v) / (p.f1 - p.f0) * 100, label: (v / 1000).toLocaleString(lang.value, { maximumFractionDigits: p.f1 - p.f0 < 2000 ? 2 : 1 }) })).filter(k => k.y >= 5 && k.y <= 88));

      const paint = () => { if (sound.value) draw(canvas.value, specOf(sound.value), view.value); };
      // ── The part to hear: dragged on the picture or the trace, as on the clip ──
      const part = ref(null);                                                // [start, end] in seconds
      const partBox = computed(() => (part.value ? { left: xOf(part.value[0]) + '%', width: (part.value[1] - part.value[0]) / p.span * 100 + '%' } : null));
      let drag = null;
      const tOf = e => { const r = e.currentTarget.getBoundingClientRect(); return Math.min(sound.value.duration, view0.value + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * p.span); };
      function down(e) {
        if (!sound.value || (e.pointerType === 'mouse' && e.button !== 0)) return;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
        const edge = part.value && e.target.dataset ? e.target.dataset.edge : '';
        drag = { x: e.clientX, edge, from: edge === 'start' ? part.value[1] : edge === 'end' ? part.value[0] : tOf(e), moved: false };
      }
      function move(e) {
        if (!drag) return;
        if (Math.abs(e.clientX - drag.x) > 4) drag.moved = true;
        if (drag.moved) { const x = tOf(e); part.value = [Math.min(drag.from, x), Math.max(drag.from, x)]; }
      }
      function up(e) {
        const d = drag; drag = null;
        if (!d || !sound.value) return;
        if (!d.moved) { if (!d.edge && e.type === 'pointerup') seek(e); return; }
        if (part.value[1] - part.value[0] < 0.05) { part.value = null; return; }
        const was = on.value; stop(); pos.value = part.value[0]; if (was) listen();
      }
      function whole() { const was = on.value; stop(); part.value = null; if (was) listen(); }
      function reset() { turn++; stop(); part.value = null; drag = null; sound.value = null; failed.value = ''; }
      async function show() {
        reset();
        const s = item.value, my = turn;
        if (!s) return;
        busy.value = true;
        try {
          const c = await soundOf(who.value, s);
          if (my !== turn) return;
          s.here = true; s.start = c.start;
          pos.value = c.start; view0.value = Math.max(0, Math.min(c.start, c.duration - p.span));
          sound.value = Vue.markRaw(c); emit('heard');
          await nextTick(); paint();
        } catch (e) { if (my === turn) failed.value = 'ref_failed'; } finally { if (my === turn) busy.value = false; }
      }
      /** wanted: song, call or mimic, as the two species are close by ear. */
      async function see(sci, wanted) {
        reset(); const my = turn;
        who.value = sci; data.value = null; busy.value = true; at.value = 0;
        try {
          const d = await listOf(sci);
          if (my !== turn) return;
          data.value = d; if (sci === p.sci) home.value = d;
          const month = +p.date.slice(5, 7), spring = month && d.months && d.months.includes(month);
          const order = [wanted === 'mimic' ? 'call' : wanted, kind.value, spring ? 'song' : 'call', ...KINDS];
          kind.value = order.find(k => k && kinds.value.includes(k)) || '';
          if (kind.value) await show(); else { busy.value = false; failed.value = 'ref_none'; }
        } catch (e) { if (my === turn) { busy.value = false; failed.value = 'ref_failed'; } }
      }
      function start() { open.value = true; home.value = null; kind.value = ''; see(p.sci); }
      function setKind(k) { if (k !== kind.value) { kind.value = k; at.value = 0; show(); } }
      function another() { at.value = (at.value + 1) % items.value.length; show(); }
      function shut() { reset(); open.value = false; busy.value = false; }
      function listen(to) {
        const c = sound.value;
        if (!c) return Promise.resolve(false);
        const how = { rate: p.rate }, a = part.value;
        if (a && !to) return play(c, pos.value >= a[0] && pos.value < a[1] - 0.02 ? pos.value : a[0], 0, p.level && p.level(), { ...how, loop: a });
        const from = pos.value >= c.duration - 0.05 ? c.start : pos.value;
        return play(c, from, to, p.level && p.level(), how);
      }
      function toggle() { if (on.value) return stop(); emit('play'); listen(); }
      const turns = ref(false);
      async function both() {
        if (turns.value) { turns.value = false; stop(); emit('play'); return; }
        turns.value = true; stop();
        const ended = await p.own();
        if (ended && turns.value && sound.value) { const a = part.value; pos.value = a ? a[0] : sound.value.start; await listen(a ? a[1] : sound.value.start + Math.max(3, p.span)); }
        turns.value = false;
      }
      function seek(e) {
        const c = sound.value; if (!c) return;
        const r = e.currentTarget.getBoundingClientRect(), was = on.value, all = e.currentTarget.classList.contains('sm-seek');
        const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        stop(); pos.value = Math.min(c.duration, all ? x * c.duration : view0.value + x * p.span); follow();
        if (part.value && (pos.value < part.value[0] || pos.value > part.value[1])) part.value = null;   // elsewhere: the whole again
        if (was) listen();
      }
      function follow() { const c = sound.value; if (c && (pos.value > view.value.t1 || pos.value < view.value.t0)) view0.value = Math.max(0, Math.min(pos.value - p.span * 0.05, c.duration - p.span)); }
      const time = computed(() => (sound.value ? `${fmtNumber(pos.value, 1)} / ${fmtNumber(sound.value.duration, 1)} s` : ''));

      watch(pos, follow);
      watch(() => p.rate, () => { if (on.value && !turns.value) { stop(); listen(); } });
      const partLabel = computed(() => (part.value ? fmtNumber(part.value[1] - part.value[0], 1) + ' s' : ''));
      watch(view, () => requestAnimationFrame(paint));
      watch(() => p.sci + p.date, shut);
      let ro = null;
      watch(canvas, c => { if (ro) ro.disconnect(); ro = null; if (c && window.ResizeObserver) { ro = new window.ResizeObserver(() => requestAnimationFrame(paint)); ro.observe(c); } });
      onBeforeUnmount(() => { turn++; if (ro) ro.disconnect(); close(); });
      return { t, spName, open, home, data, who, kind, kinds, items, item, people, name, sound, busy, failed, canvas, traced, view, on, pos, xOf, ticks, time, turns, part, partBox, partLabel, down, move, up, whole, start, see, setKind, another, shut, show, toggle, both, seek, stop, kindLabel: s => inside(lang.value, labelOf(t, s)) };
    },
    template: `
<div v-show="open || opener" class="rf" :class="{open}" data-testid="reference">
  <div v-if="!open" class="rf-head"><button type="button" class="btn btn-sm" @click="start" data-testid="reference-open"><bird-icon name="git-compare" :size="14"></bird-icon> {{t('ref_open')}}</button></div>
  <template v-else-if="home && !home.on"><div class="rf-head"><span class="rf-title">{{t('ref_off')}}</span></div></template>
  <template v-else>
    <div class="rf-head">
      <span class="rf-title">{{t('ref_title')}}</span>
      <div v-if="people.length > 1" class="rf-who">
        <template v-for="(x, i) in people" :key="x.sci"><span v-if="i === 1" class="sm-label">{{t('ref_like')}}</span><button type="button" class="chip" :aria-pressed="x.sci === who" @click="see(x.sci, x.how)" data-testid="reference-species" :data-sci="x.sci">{{spName(x.com, x.sci)}}</button></template>
      </div>
      <span v-if="kinds.length" class="seg seg-sm" role="group" :aria-label="t('ref_title')"><button v-for="k in kinds" :key="k" type="button" :aria-pressed="k === kind" @click="setKind(k)" data-testid="reference-kind" :data-kind="k">{{t('ref_' + k)}}</button></span>
      <button type="button" class="btn btn-icon btn-sm btn-quiet" @click="shut" :title="t('close')" :aria-label="t('close')" data-testid="reference-close"><bird-icon name="x" :size="15"></bird-icon></button>
    </div>
    <div v-if="failed" class="rf-note" role="status" data-testid="reference-note">{{t(failed)}} <button v-if="failed === 'ref_failed'" type="button" class="link" @click="item ? show() : see(who)">{{t('home_retry')}}</button> <button v-if="failed === 'ref_failed' && items.length > 1" type="button" class="link" @click="another">{{t('ref_other')}}</button></div>
    <template v-else>
      <div class="rf-plot sm-pick" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" data-testid="reference-plot">
        <canvas v-show="sound" ref="canvas" role="img" :aria-label="t('ref_label', {sp: name, kind: item ? kindLabel(item) : ''})"></canvas>
        <div v-if="busy" class="sm-msg" role="status">{{t('ref_fetch')}}</div>
        <template v-else-if="sound"><div class="sm-faxis" aria-hidden="true"><span v-for="k in ticks" :key="k.v" :style="{top: k.y + '%'}">{{k.label}}</span></div>
        <span v-if="item" class="sm-badge">{{t('ref_label', {sp: name, kind: kindLabel(item)})}}</span>
        <div v-if="part" class="sm-loop active" :style="partBox"><i data-edge="start"></i><i data-edge="end"></i></div>
        <div v-if="xOf(pos) >= 0 && xOf(pos) <= 100" class="sm-cursor" :style="{left: xOf(pos) + '%'}"></div></template>
      </div>
      <sound-trace v-if="!busy" :sound="traced" :t0="view.t0" :t1="view.t1" class="sm-pick" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up"><div v-if="part" class="sm-loop active" :style="partBox"><i data-edge="start"></i><i data-edge="end"></i></div><div v-if="xOf(pos) >= 0 && xOf(pos) <= 100" class="sm-cursor" :style="{left: xOf(pos) + '%'}"></div></sound-trace>
      <div class="sm-bar">
        <div class="sm-play">
          <button type="button" class="btn btn-play" :disabled="!sound" @click="toggle" :title="t(on ? 'td_pause' : 'play')" :aria-label="t(on ? 'td_pause' : 'play')" data-testid="reference-play"><bird-icon :name="on ? 'pause' : 'play'" :size="16"></bird-icon></button>
          <div class="sm-seek" @click="seek"><div class="prog" :style="{'--p': sound ? pos / sound.duration : 0}"><i></i></div></div>
          <span class="sm-time">{{time}}<span v-if="rate !== 1" class="sm-dim"> · {{rate === 0.5 ? '×½' : '×¼'}}</span></span>
          <button v-if="part" type="button" class="btn btn-sm" @click="whole" :title="t('ref_part_clear')" :aria-label="t('ref_part_clear')" data-testid="reference-part-clear"><bird-icon name="repeat" :size="13"></bird-icon> {{partLabel}} <bird-icon name="x" :size="13"></bird-icon></button>
        </div>
        <div class="sm-group">
          <button v-if="own" type="button" class="btn btn-sm" :aria-pressed="turns" :disabled="!sound" @click="both" data-testid="reference-both"><bird-icon name="repeat" :size="14"></bird-icon> {{t('ref_both')}}</button>
          <button v-if="items.length > 1" type="button" class="btn btn-sm" :disabled="busy" @click="another" data-testid="reference-other"><bird-icon name="refresh-cw" :size="14"></bird-icon> {{t('ref_other')}}</button>
        </div>
        <p class="sm-hint">{{t('ref_part_hint')}}</p>
        <p v-if="item" class="sm-hint"><rf-credit :s="item"></rf-credit></p>
        <p v-if="marks" class="sm-hint" data-testid="reference-marks">{{t('ref_marked')}}</p>
      </div>
    </template>
  </template>
</div>`,
  };

  /** A clip of the station, without what rumbles under the bird. */
  async function ownClip(url) { const c = await U.fetchAndDecodeAudio(url); return { ...c, pcm: await U.filterPcmOffline(c.pcm, c.sr, { highpass: 150 }) }; }

  // ── On the page of a species ──────────────────────────────────────────
  const SPAN = 6;
  const fromBird = c => ({ ...c, start: c.heard ? Math.max(0, c.heard.start - 0.5) : 0 });   // SPAN then holds the whole window
  const ReferenceList = {
    components: { 'rf-credit': Credit },
    props: { sci: { type: String, required: true }, com: { type: String, default: '' }, best: { type: Object, default: null } },   // best: { url, label }
    setup(p) {
      const { lang, t } = BIRDASH.useI18n(), { spName } = BIRDASH.useSpeciesNames(), root = ref(null), data = ref(null), failed = ref(false), rows = reactive([]), playing = ref('');
      const { on, at, play, stop, close } = player();
      let turn = 0, io = null;
      const row = x => ({ s: null, busy: false, failed: '', sound: null, canvas: null, ...x });
      const groups = computed(() => [['', rows.filter(r => r.group === 'own')], ['ref_confuse', rows.filter(r => r.group === 'like')], ['ref_here', rows.filter(r => r.group === 'here')]].filter(g => g[1].length));
      const titleOf = r => (r.group === 'here' ? r.label : (r.group === 'like' ? spName(r.com, r.sci) + (r.s ? ', ' + inside(lang.value, labelOf(t, r.s)) : '') : labelOf(t, r.s)));
      function fill() {
        rows.length = 0;
        const d = data.value;
        if (!d || !d.on) return;
        for (const [k, n] of [['song', 2], ['call', 2], ['drumming', 1]]) for (const s of d.kinds[k].slice(0, n)) rows.push(row({ id: s.xc, group: 'own', sci: p.sci, s }));
        for (const x of d.like.slice(0, 3)) rows.push(row({ id: x.sci, group: 'like', sci: x.sci, com: x.com, how: x.how === 'song' ? 'song' : 'call' }));
        if (p.best && rows.length) rows.push(row({ id: 'here', group: 'here', url: p.best.url, label: p.best.label }));
        for (const r of rows) if (r.s && r.s.here && r.s.start !== null) ready(r).catch(() => {});
      }
      async function load() {
        const my = ++turn; stop(); data.value = null; failed.value = false; rows.length = 0;
        try { const d = await listOf(p.sci); if (my === turn) { data.value = d; fill(); } } catch { if (my === turn) failed.value = true; }
      }
      async function ready(r) {
        if (r.sound) return r.sound;
        if (r.group === 'like' && !r.s) { const d = await listOf(r.sci); r.s = [r.how, ...KINDS].map(k => d.kinds && d.kinds[k][0]).find(Boolean) || null; if (!r.s) throw Object.assign(new Error('none'), { none: true }); }
        r.sound = Vue.markRaw(r.url ? fromBird(even(await ownClip(r.url))) : await soundOf(r.sci, r.s));
        await nextTick();
        draw(r.canvas, specOf(r.sound), { t0: r.sound.start, t1: Math.min(r.sound.duration, r.sound.start + SPAN), f0: 0, f1: TOP });
        return r.sound;
      }
      async function toggle(r) {
        if (on.value && playing.value === r.id) return stop();
        stop(); r.busy = true; r.failed = ''; playing.value = r.id;
        try { const c = await ready(r); r.busy = false; if (playing.value === r.id) play(c, c.start); } catch (e) { r.failed = e.none ? 'ref_none' : 'ref_failed'; } finally { r.busy = false; }
      }
      watch(() => p.sci, load);
      watch(() => p.best && p.best.url, () => { if (data.value && !on.value) fill(); });
      // Asked when the card comes into view, not for every page opened.
      onMounted(() => {
        if (!window.IntersectionObserver) return load();
        io = new window.IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { io.disconnect(); io = null; load(); } }, { rootMargin: '100px' });
        io.observe(root.value);
      });
      onBeforeUnmount(() => { turn++; if (io) io.disconnect(); close(); });
      const xOf = r => (r.sound ? (at.value - r.sound.start) / SPAN * 100 : -1);
      return { t, root, data, failed, rows, groups, titleOf, toggle, on, playing, xOf, load };
    },
    template: `
<div ref="root" v-show="!data || data.on" class="card" data-testid="species-reference">
  <div class="card-title">{{t('ref_card')}}</div>
  <p class="card-hint">{{t('ref_card_sub')}}</p>
  <p v-if="failed" class="rf-note" role="status">{{t('ref_failed')}} <button type="button" class="link" @click="load">{{t('home_retry')}}</button></p>
  <p v-else-if="!data" class="rf-note" role="status">{{t('ref_fetch')}}</p>
  <p v-else-if="data.on && !rows.length" class="rf-note">{{t('ref_none')}}</p>
  <template v-for="g in groups" :key="g[0]">
    <div v-if="g[0]" class="sub-title">{{t(g[0])}}</div>
    <div v-for="r in g[1]" :key="r.id" class="rf-row" data-testid="reference-row" :data-group="r.group">
      <button type="button" class="btn btn-icon btn-sm" :disabled="r.busy" @click="toggle(r)" :aria-label="t(on && playing === r.id ? 'rv_stop' : 'rv_listen') + ' : ' + titleOf(r)" data-testid="reference-row-play"><bird-icon :name="r.busy ? 'loader-circle' : on && playing === r.id ? 'square' : 'play'" :size="15"></bird-icon></button>
      <div class="rf-mini" :class="{empty: !r.sound}"><bird-icon v-if="!r.sound" name="audio-lines" :size="20"></bird-icon><canvas v-show="r.sound" :ref="el => { r.canvas = el; }" aria-hidden="true"></canvas><i v-if="on && playing === r.id && xOf(r) <= 100" class="sm-cursor" :style="{left: xOf(r) + '%'}"></i></div>
      <div class="rf-text"><b>{{titleOf(r)}}</b><small v-if="r.failed">{{t(r.failed)}}</small><small v-else-if="r.busy">{{t('ref_fetch')}}</small><small v-else-if="r.s"><rf-credit :s="r.s"></rf-credit></small><small v-else-if="r.group === 'here'">{{t('ref_best')}}</small></div>
    </div>
  </template>
</div>`,
  };

  BIRDASH._ReferenceSound = ReferenceSound;
  BIRDASH._ReferenceList = ReferenceList;
})(Vue, BIRDASH, window.BIRDASH_UTILS, BIRD_CONFIG);
