/**
 * Listening without knowing who heard (Models page, inside the trial card):
 * songs that only the model on trial or only the station heard, mixed. Neither
 * the side nor the score is shown before the round is over.
 * GET /api/trial/blind, POST .../draw, POST .../answer, GET .../sound.
 */
(function (Vue, BIRDASH, BIRD_CONFIG) {
  'use strict';
  const { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } = Vue, U = window.BIRDASH_UTILS;
  // Perch's clips last 8 s and BirdNET's 6: the length would tell who heard.
  const LENGTH = 6, TOP = 12000, LOW_CUT = 150;

  /** What the detector listened to, rumble out, at an even loudness. */
  async function sound(url) {
    const c = await BIRDASH.fetchAndDecodeAudio(url), n = Math.min(c.pcm.length, Math.round(LENGTH * c.sr)), room = c.pcm.length - n;
    const a = c.heard ? Math.max(0, Math.min(room, Math.round((c.heard.start + c.heard.end) / 2 * c.sr - n / 2))) : Math.floor(room / 2);
    const pcm = await U.filterPcmOffline(c.pcm.slice(a, a + n), c.sr, { highpass: LOW_CUT });
    let peak = 0;
    for (const x of pcm) { const v = Math.abs(x); if (v > peak) peak = v; }
    const gain = peak > 0 ? Math.min(30, 0.7 / peak) : 1;
    return { pcm: pcm.map(x => x * gain), sr: c.sr, duration: n / c.sr };
  }

  const BlindListen = {
    props: { conf: { type: Number, required: true }, name: { type: String, required: true } },
    emits: ['open'],      // the page then hides who heard how much of each species
    setup(p, { emit }) {
      const { lang, t } = BIRDASH.useI18n(), { spName } = BIRDASH.useSpeciesNames(), { fmtDate, photoUrl } = BIRDASH, API = BIRD_CONFIG.apiUrl + '/trial/blind';
      const data = ref(null), open = ref(false), at = ref(0), busy = ref(false), error = ref(''), playing = ref(false), pos = ref(0), clip = ref(null), canvas = ref(null), root = ref(null);
      const fmtN = n => Number(n || 0).toLocaleString(lang.value), pct = x => Math.round(x);
      const get = async (path, body) => {
        const r = await fetch(API + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json', ...BIRDASH.authHeaders() }, body: JSON.stringify(body) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      };
      const load = async () => { try { data.value = await get('?conf=' + p.conf); } catch (e) { console.error('[blind]', e); } };
      const round = computed(() => (data.value && data.value.round) || []);
      const done = computed(() => round.value.filter(x => x.verdict).length), song = computed(() => round.value[at.value] || null);

      // ── The sound ─────────────────────────────────────────────────────────
      const kept = new Map();      // id -> promise of the sound
      const soundOf = x => { if (!kept.has(x.id)) kept.set(x.id, sound(API + '/sound?id=' + x.id)); return kept.get(x.id); };
      let ctx = null, node = null, raf = 0, turn = 0, over = null;
      const refs = new Set(), reference = ref(null);
      function stop(ended) { const f = over; over = null; if (f) f(ended === true); cancelAnimationFrame(raf); const n = node; node = null; playing.value = false; pos.value = 0; if (n) try { n.stop(); } catch { /* already over */ } }
      function play() {
        const c = clip.value;
        if (!c || !c.pcm) return;
        stop();
        if (!ctx || ctx.state === 'closed') ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        const buf = ctx.createBuffer(1, c.pcm.length, c.sr), n = ctx.createBufferSource(), t0 = ctx.currentTime;
        buf.copyToChannel(c.pcm, 0); n.buffer = buf; n.connect(ctx.destination); n.onended = () => { if (n === node) stop(true); };
        n.start(); node = n; playing.value = true;
        const tick = () => { if (!playing.value) return; pos.value = Math.min(1, (ctx.currentTime - t0) / c.duration); raf = requestAnimationFrame(tick); };
        tick();
      }
      const listen = () => { if (reference.value) reference.value.stop(); if (playing.value) stop(); else play(); };
      const level = () => (clip.value && clip.value.pcm ? U.voiceLevel(clip.value.pcm, clip.value.sr) : 0);
      const once = () => { play(); return new Promise(resolve => { over = resolve; }); };
      async function show(auto) {
        const x = song.value, my = ++turn;
        stop(); clip.value = null;
        if (!x) return;
        try {
          const c = await soundOf(x);
          if (my !== turn) return;
          clip.value = c; await nextTick();
          const spec = canvas.value && U.computeSpectrogram(c.pcm, c.sr, { maxHz: TOP, background: true });
          if (spec) U.drawSpectrogramView({ ...spec, lo: 1, hi: 18 }, canvas.value, { f0: 0, f1: TOP });
          if (auto) play();
          const next = round.value[at.value + 1];
          if (next) soundOf(next).catch(() => {});
        } catch (e) { if (my === turn) clip.value = { gone: true }; }
      }

      // ── The round ─────────────────────────────────────────────────────────
      async function start() {
        if (busy.value) return;
        busy.value = true; error.value = '';
        try {
          if (!round.value.length) { kept.clear(); data.value = await get('/draw', { conf: p.conf }); }
          if (!round.value.length) { error.value = t('bl_none'); return; }
          at.value = Math.max(0, round.value.findIndex(x => !x.verdict)); open.value = true;
          await nextTick();
          const box = root.value && root.value.querySelector('.bl-box');
          if (box && box.getBoundingClientRect().bottom > window.innerHeight - 80) box.scrollIntoView({ block: 'start' });
          show(true);
        } catch (e) { error.value = e.message; } finally { busy.value = false; }
      }
      async function answer(verdict) {
        const x = song.value;
        if (!x || busy.value || !clip.value) return;
        busy.value = true; error.value = '';
        try {
          await get('/answer', { id: x.id, verdict, ref: refs.has(x.id) }); x.verdict = verdict;
          const next = [...round.value.keys()].find(i => i > at.value && !round.value[i].verdict) ?? round.value.findIndex(y => !y.verdict);
          if (next >= 0) { at.value = next; show(true); } else { turn++; stop(); open.value = false; await load(); }
        } catch (e) { error.value = e.message; } finally { busy.value = false; }
      }
      function back() { if (at.value > 0) { at.value--; show(true); } }
      function shut() { turn++; stop(); open.value = false; }
      function onKey(e) {
        if (!open.value || e.ctrlKey || e.metaKey || e.altKey || /INPUT|SELECT|TEXTAREA/.test((e.target && e.target.tagName) || '')) return;
        const k = e.key.toLowerCase();
        if (k === 'escape') return shut();
        if (k === ' ') { if (e.target && e.target.tagName === 'BUTTON' && e.target.matches(':focus-visible')) return; e.preventDefault(); listen(); }
        else if (k === 'arrowleft') { e.preventDefault(); back(); }
        else if ('crd'.includes(k)) answer({ c: 'right', r: 'wrong', d: 'unsure' }[k]);
      }

      // ── What the rounds say ───────────────────────────────────────────────
      const result = computed(() => {
        const r = data.value && data.value.result;
        return r ? ['trial', 'station'].map(side => ({ side, ...r[side], yes: Math.round((r[side].p || 0) / 100 * r[side].songs) })) : [];
      });
      const heard = computed(() => result.value.some(r => r.n || r.unsure)), few = computed(() => result.value.some(r => !r.other && (r.p === undefined || r.few)));

      watch(open, v => emit('open', v));
      watch(() => p.conf, () => { shut(); load(); });
      onMounted(() => { load(); window.addEventListener('keydown', onKey); });
      onBeforeUnmount(() => { turn++; stop(); if (ctx) ctx.close().catch(() => {}); window.removeEventListener('keydown', onKey); });
      return { t, spName, fmtDate, fmtN, pct, photoUrl, data, open, at, busy, error, playing, pos, clip, canvas, root, round, done, song, start, answer, back, shut, listen, result, heard, few, refs, reference, once, level, stop, LENGTH };
    },
    template: `
    <section v-if="data" ref="root" class="bl" data-testid="blind">
      <div class="sub-title">{{t('bl_title')}}</div>
      <p class="mo-sub">{{t('bl_what', {n: data.size, name})}}</p>

      <div v-if="open && song" class="bl-box" data-testid="blind-song" :data-id="song.id">
        <div class="bl-top">
          <div class="bl-ph"><bird-img :src="photoUrl(song.sci, 160)" :alt="spName(song.com, song.sci)" blur-fill></bird-img></div>
          <div class="bl-who"><b>{{spName(song.com, song.sci)}}</b><i>{{song.sci}}</i><span>{{fmtDate(song.date)}} · {{song.time.slice(0, 5)}}</span></div>
          <span class="bl-n" role="status">{{t('bl_at', {a: at + 1, n: round.length})}}</span>
        </div>
        <div class="bl-view" :class="{'is-gone': clip && clip.gone}" @click="listen">
          <canvas v-show="clip && clip.pcm" ref="canvas" width="960" height="260" role="img" :aria-label="t('bl_picture')"></canvas>
          <i v-if="playing" class="bl-pos" :style="{left: pos * 100 + '%'}"></i>
          <span v-if="clip && clip.pcm" class="bl-hz">12 kHz</span>
          <div v-if="!clip" class="spinner"></div><span v-else-if="clip.gone">{{t('tr_no_sound')}}</span>
        </div>
        <div class="bl-ask">{{t('bl_ask', {sp: spName(song.com, song.sci)})}}</div>
        <div class="bl-acts">
          <button type="button" class="btn btn-icon" :disabled="!at" :title="t('bl_back')" :aria-label="t('bl_back')" @click="back" data-testid="blind-back"><bird-icon name="chevron-left" :size="16"></bird-icon></button>
          <button type="button" class="btn" :disabled="!clip || !clip.pcm" @click="listen" data-testid="blind-play"><bird-icon :name="playing ? 'square' : 'play'" :size="14"></bird-icon> {{t(playing ? 'bl_stop' : 'bl_play')}}</button>
          <span class="bl-say" role="group" :aria-label="t('tr_verdict')">
            <button type="button" class="btn" :aria-pressed="song.verdict === 'right'" :disabled="busy || !clip" @click="answer('right')" data-testid="blind-right"><bird-icon name="check" :size="14"></bird-icon> {{t('tr_right')}}</button>
            <button type="button" class="btn" :aria-pressed="song.verdict === 'unsure'" :disabled="busy || !clip" @click="answer('unsure')" data-testid="blind-unsure"><bird-icon name="help-circle" :size="14"></bird-icon> {{t('bl_unsure')}}</button>
            <button type="button" class="btn" :aria-pressed="song.verdict === 'wrong'" :disabled="busy || !clip" @click="answer('wrong')" data-testid="blind-wrong"><bird-icon name="x" :size="14"></bird-icon> {{t('tr_wrong')}}</button>
          </span>
          <button type="button" class="btn btn-quiet" @click="shut" data-testid="blind-shut">{{t('bl_pause')}}</button>
        </div>
        <p class="mo-sub bl-keys">{{t('bl_keys')}}</p>
        <reference-sound v-if="clip && clip.pcm" ref="reference" :key="song.id" :sci="song.sci" :com="song.com" :date="song.date" :span="LENGTH" :own="once" :level="level" marks @play="stop" @heard="refs.add(song.id)"></reference-sound>
      </div>

      <template v-else>
        <p v-if="data.since" class="mo-sub" data-testid="blind-since">{{t(data.waiting ? 'rl_since_wait' : 'rl_since', {date: fmtDate(data.since)})}}</p>
        <button v-if="!data.waiting" type="button" class="btn btn-primary" :disabled="busy" @click="start" data-testid="blind-start"><bird-icon name="headphones" :size="15"></bird-icon> {{round.length ? t('bl_resume', {a: done, n: round.length}) : t(data.rounds ? 'bl_again' : 'bl_start', {n: data.size})}}</button>
        <div v-if="heard" class="bl-res" data-testid="blind-result">
          <div v-for="r in result" :key="r.side" class="bl-r" :data-side="r.side">
            <div class="bl-r-n"><i class="mo-dot" :class="'tr-' + r.side"></i><b>{{t('tr_k_' + r.side, {name})}}</b> <span>{{t('bl_songs', {n: fmtN(r.songs)})}}</span></div>
            <template v-if="r.p !== undefined">
              <span class="bl-bar" :class="'tr-' + r.side"><i :style="{width: r.p + '%'}"></i><u :style="{left: r.lo + '%', width: r.hi - r.lo + '%'}"></u></span>
              <div>{{t('bl_share', {p: pct(r.p), lo: pct(r.lo), hi: pct(r.hi), n: fmtN(r.n)}) + (r.unsure ? ' ' + t(r.unsure === 1 ? 'bl_unsure_one' : 'bl_unsure_n', {n: fmtN(r.unsure)}) : '')}}</div>
              <div class="mo-sub">{{t('bl_mean_' + r.side, {yes: fmtN(r.yes), no: fmtN(r.songs - r.yes), name})}}</div>
            </template>
            <div v-else class="mo-sub">{{r.other ? t('bl_other') : t('bl_wait', {n: fmtN(r.n), least: data.least})}}</div>
          </div>
          <p v-if="data.refs" class="mo-sub" data-testid="blind-refs">{{t('bl_refs', {n: fmtN(data.refs)})}}</p>
          <div v-if="few" class="note note-warn" data-testid="blind-few">{{t('bl_few')}}</div>
        </div>
        <details v-if="data.last" class="bl-last" data-testid="blind-last"><summary>{{t('bl_last')}}</summary>
          <ul><li v-for="x in data.last" :key="x.id" :data-verdict="x.verdict" :data-side="x.side"><span>{{fmtDate(x.date)}} {{x.time.slice(0, 5)}}</span><b>{{spName(x.com, x.sci)}}</b><span>{{t(x.verdict === 'right' ? 'tr_right' : x.verdict === 'wrong' ? 'tr_wrong' : 'bl_unsure')}}</span><span><i class="mo-dot" :class="'tr-' + x.side"></i>{{t('tr_k_' + x.side, {name})}}</span></li></ul>
        </details>
      </template>
      <p v-if="error" class="note note-bad" role="alert">{{error}}</p>
    </section>`,
  };
  BIRDASH._BlindListen = BlindListen;
})(Vue, BIRDASH, BIRD_CONFIG);
