/**
 * bird-other.js — « Another bird »: naming what a song really is.
 *
 *   const heard = await BIRDASH.askOtherBird({ sci, com, file, date, time, conf, model });
 *     → a scientific name, '?' (a bird nobody could name) or null (closed)
 *   await BIRDASH.judge(rows, 'rejected', { heard });
 *   BIRDASH.otherBirdSaid(t, spName, song, heard)   the sentence of the undo
 *
 * The window belongs to the shell. It plays the clip, shows what the models
 * hear besides the species proposed (POST /api/detections/others), a reference
 * recording of each on request, and finds any other bird by its name. Nothing is
 * ticked beforehand: the models often name a second species on a song that was
 * right. It only answers; the page saves, and offers to undo.
 *
 * Must be loaded AFTER bird-vue-core.js and bird-reference.js.
 */
(function (Vue, BIRDASH) {
  'use strict';
  const { ref, computed, watch, nextTick, onBeforeUnmount } = Vue, U = window.BIRDASH_UTILS;
  const API = BIRD_CONFIG.apiUrl, TOP = 12000, LEAD = 1.5, UNKNOWN = '?';
  const WHY = { slow: 'ob_slow', memory: 'ob_memory', busy: 'ob_busy', 'not found': 'ob_no_sound' };
  const asked = ref(null);          // { song, done }

  function askOtherBird(song) {
    if (asked.value) asked.value.done(null);
    return new Promise(resolve => { asked.value = { song, done: x => { asked.value = null; resolve(x); } }; });
  }
  function otherBirdSaid(t, spName, song, heard) {
    const sp = spName(song.com, song.sci);
    return heard === UNKNOWN ? t('ob_done_unknown', { sp }) : t('ob_done', { sp, heard: spName('', heard) });
  }

  const OtherBird = {
    setup() {
      const { t, lang } = BIRDASH.useI18n(), { spName } = BIRDASH.useSpeciesNames(), { fmtDate, shortModel, photoUrl } = BIRDASH;
      const song = computed(() => asked.value && asked.value.song), root = ref(null), canvas = ref(null);
      const state = ref(''), proposals = ref([]), q = ref(''), found = ref([]), searched = ref(''), open = ref('');
      const clip = ref(null), playing = ref(false), pos = ref(0);
      const fmtN = n => Number(n || 0).toLocaleString(lang.value), pct = v => new Intl.NumberFormat(lang.value, { style: 'percent', maximumFractionDigits: 0 }).format(v);
      const nameOf = x => spName(x.com || '', x.sci);
      let turn = 0, opener = null, ctx = null, node = null, raf = 0, over = null, later = 0;

      // ── The clip ─────────────────────────────────────────────────────────
      function stop(ended) { cancelAnimationFrame(raf); const n = node, f = over; node = null; over = null; playing.value = false; if (n) try { n.stop(); } catch { /* already over */ } if (f) f(ended === true); }
      function play(from) {
        const c = clip.value;
        if (!c || !c.pcm) return;
        stop();
        if (!ctx || ctx.state === 'closed') ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        const buf = ctx.createBuffer(1, c.pcm.length, c.sr), n = ctx.createBufferSource(), at = Math.max(0, Math.min(c.duration - 0.05, Number.isFinite(from) ? from : c.heard ? c.heard.start - LEAD : 0)), t0 = ctx.currentTime;
        buf.copyToChannel(c.pcm, 0); n.buffer = buf; n.connect(ctx.destination); n.onended = () => { if (n === node) stop(true); };
        n.start(0, at); node = n; playing.value = true;
        const tick = () => { if (!playing.value) return; pos.value = Math.min(1, (at + ctx.currentTime - t0) / c.duration); raf = requestAnimationFrame(tick); };
        tick();
      }
      const listen = () => { if (playing.value) stop(); else play(); };
      const seek = e => { const r = e.currentTarget.getBoundingClientRect(); if (clip.value) play((e.clientX - r.left) / r.width * clip.value.duration); };
      const once = () => { play(); return new Promise(resolve => { over = resolve; }); };
      const level = () => (clip.value && clip.value.pcm ? U.voiceLevel(clip.value.pcm, clip.value.sr) : 0);
      function draw() {
        const c = clip.value, el = canvas.value;
        if (!c || !c.pcm || !el || !el.clientWidth) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        el.width = Math.round(el.clientWidth * dpr); el.height = Math.round(el.clientHeight * dpr);
        c.spec = c.spec || U.computeSpectrogram(c.pcm, c.sr, { background: true, fftSize: c.sr > 30000 ? 1024 : 512, hopSize: Math.round(c.sr * 0.004), maxHz: TOP });
        if (c.spec) U.drawSpectrogramView({ ...c.spec, lo: 1, hi: 20 }, el, { f0: 0, f1: TOP });
      }
      // Where most birds sing, not the band of the species proposed: it is in doubt.
      const traced = computed(() => { const c = clip.value; return c && c.pcm ? Vue.markRaw({ pcm: c.pcm, sr: c.sr, ...U.soundBand() }) : null; });
      const zone = computed(() => { const c = clip.value, w = c && c.pcm && U.modelWindow(c.duration, U.windowHint(null, c.heard)); return w && c.duration > 4 ? { left: w.start / c.duration * 100 + '%', width: (w.end - w.start) / c.duration * 100 + '%' } : null; });
      async function loadClip(s, my) {
        clip.value = null; pos.value = 0;
        try { const c = s.file ? await U.fetchAndDecodeAudio(U.buildAudioUrl(s.file)) : { gone: true }; if (my !== turn) return; clip.value = Vue.markRaw(c); await nextTick(); draw(); } catch { if (my === turn) clip.value = { gone: true }; }
      }

      // ── What the models hear ─────────────────────────────────────────────
      async function loadProposals(s, my) {
        proposals.value = []; state.value = 'wait';
        try {
          const r = await fetch(API + '/detections/others', { method: 'POST', headers: { 'Content-Type': 'application/json', ...BIRDASH.authHeaders() }, body: JSON.stringify({ file: s.file || '-' }) });
          const d = await r.json();
          if (my !== turn) return;
          proposals.value = d.proposals || [];
          state.value = d.error || !r.ok ? WHY[d.error] || 'ob_failed' : proposals.value.length ? 'ok' : 'ob_none';
        } catch { if (my === turn) state.value = 'ob_failed'; }
      }

      // ── Any other bird, by its name ──────────────────────────────────────
      watch(q, v => {
        clearTimeout(later);
        if (v.trim().length < 2) { found.value = []; searched.value = ''; return; }
        later = setTimeout(async () => {
          try {
            const r = await fetch(`${API}/bird-search?lang=${lang.value}&q=${encodeURIComponent(v.trim())}`), d = await r.json();
            if (q.value === v && song.value) { found.value = (d.birds || []).filter(x => x.sci !== song.value.sci); searched.value = v.trim(); }
          } catch { if (q.value === v) { found.value = []; searched.value = v.trim(); } }
        }, 200);
      });

      // One reference at a time, opened at once.
      async function reference(sci) {
        stop(); open.value = open.value === sci ? '' : sci;
        if (!open.value) return;
        await nextTick();
        const b = root.value && root.value.querySelector('.ob-ref [data-testid=reference-open]');
        if (b) b.click();
      }
      const answer = x => { if (asked.value) asked.value.done(x); };
      const close = () => answer(null);

      function onKey(e) {
        // The keys of the page behind stay quiet.
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); return close(); }
        const tag = (e.target && e.target.tagName) || '';
        if (e.key === ' ' && !/INPUT|BUTTON|A|SUMMARY/.test(tag)) { e.preventDefault(); return listen(); }
        if (e.key !== 'Tab' || !root.value) return;
        const f = [...root.value.querySelectorAll('button:not(:disabled), input, a[href]')].filter(x => x.offsetParent), edge = e.shiftKey ? f[0] : f[f.length - 1];
        if (!root.value.contains(document.activeElement) || document.activeElement === edge || (e.shiftKey && document.activeElement === root.value)) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0]).focus(); }
      }
      function leave() { turn++; stop(); clearTimeout(later); window.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', draw); if (opener && opener.isConnected) opener.focus({ preventScroll: true }); opener = null; }
      watch(song, async (s, was) => {
        if (was) leave();
        if (!s) return;
        const my = ++turn;
        opener = document.activeElement; q.value = ''; found.value = []; searched.value = ''; open.value = '';
        window.addEventListener('keydown', onKey, true); window.addEventListener('resize', draw);
        loadClip(s, my); loadProposals(s, my);
        await nextTick(); if (root.value) root.value.focus({ preventScroll: true });
      });
      onBeforeUnmount(() => { if (song.value) leave(); if (ctx) ctx.close().catch(() => {}); });
      return { t, song, root, canvas, state, proposals, q, found, searched, open, clip, traced, playing, pos, zone, fmtN, fmtDate, pct, nameOf, spName, shortModel, photoUrl, listen, seek, once, level, stop, reference, answer, close, UNKNOWN };
    },
    template: `
<div v-if="song" class="win-back" @click.self="close" data-testid="other-bird">
  <div class="win" ref="root" role="dialog" aria-modal="true" aria-labelledby="ob-title" tabindex="-1">
    <div class="win-head">
      <div><div id="ob-title" class="card-title">{{t('ob_title')}}</div>
        <div class="card-hint">{{t(song.model ? 'ob_said' : 'ob_said_blind', {sp: spName(song.com, song.sci), m: shortModel(song.model || ''), date: fmtDate(song.date), time: (song.time || '').slice(0, 5)})}}</div></div>
      <button type="button" class="btn btn-icon btn-quiet" @click="close" :title="t('close')" :aria-label="t('close')" data-testid="other-close"><bird-icon name="x" :size="16"></bird-icon></button>
    </div>
    <div class="win-body">
      <div class="ob-clip">
        <button type="button" class="btn btn-primary btn-play" :disabled="!clip || !clip.pcm" @click="listen" :aria-label="t(playing ? 'rv_stop' : 'rv_listen')" :title="t(playing ? 'rv_stop' : 'rv_listen')" data-testid="other-play"><bird-icon :name="playing ? 'square' : 'play'" :size="17"></bird-icon></button>
        <div class="ob-view"><div class="ob-plot" @click="seek">
          <canvas v-show="clip && clip.pcm" ref="canvas" role="img" :aria-label="t('rv_spectro')"></canvas>
          <i v-if="zone" class="ob-zone" :style="zone" :title="t('spectro_model_window_tip')"></i><i v-if="playing" class="ob-pos" :style="{left: pos * 100 + '%'}"></i>
          <div v-if="!clip" class="spinner"></div><span v-else-if="clip.gone">{{t('sh_no_sound')}}</span>
        </div>
        <sound-trace v-if="traced" :sound="traced" :t1="clip.duration" @click="seek"><i v-if="playing" class="ob-pos" :style="{left: pos * 100 + '%'}"></i></sound-trace></div>
      </div>

      <div class="sub-title">{{t('ob_models')}}</div>
      <p v-if="state === 'wait'" class="ob-wait" role="status" data-testid="other-wait"><span class="spinner"></span> {{t('ob_wait')}}</p>
      <p v-else-if="state !== 'ok'" class="card-hint" role="status" data-testid="other-none">{{t(state)}}</p>
      <template v-else>
        <p class="card-hint">{{t('ob_models_hint')}}</p>
        <div v-for="x in proposals" :key="x.sci" class="ob-row" data-testid="other-proposal" :data-sci="x.sci">
          <div class="ob-ph"><bird-img :src="photoUrl(x.sci, 160)" alt="" blur-fill></bird-img></div>
          <div class="ob-who"><b>{{nameOf(x)}}</b><span><span v-for="m in x.by" :key="m.model" class="tag">{{shortModel(m.model)}} {{pct(m.conf)}}</span></span></div>
          <div class="ob-act">
            <button type="button" class="btn btn-sm" :aria-pressed="open === x.sci" @click="reference(x.sci)" data-testid="other-reference"><bird-icon name="volume-2" :size="14"></bird-icon> {{t('ob_reference')}}</button>
            <button type="button" class="btn btn-sm btn-yes" @click="answer(x.sci)" data-testid="other-choose"><bird-icon name="check" :size="14"></bird-icon> {{t('ob_choose')}}</button>
          </div>
          <div v-if="open === x.sci" class="ob-ref"><reference-sound :sci="x.sci" :com="nameOf(x)" :date="song.date" :span="6" :own="once" :level="level" @play="stop"></reference-sound></div>
        </div>
      </template>

      <label class="sub-title" for="ob-search">{{t('ob_search')}}</label>
      <input id="ob-search" class="in ob-in" type="search" v-model="q" :placeholder="t('ob_search_ph')" autocomplete="off" data-testid="other-search">
      <p v-if="searched && !found.length" class="card-hint" role="status">{{t('ob_not_found', {q: searched})}}</p>
      <div v-for="x in found" :key="'f' + x.sci" class="ob-row" data-testid="other-found" :data-sci="x.sci">
        <div class="ob-who"><b>{{nameOf(x)}}</b><small>{{x.sci}} · {{x.here ? t(x.here === 1 ? 'ob_here_one' : 'ob_here', {n: fmtN(x.here)}) : t('ob_never')}}</small></div>
        <div class="ob-act">
          <button type="button" class="btn btn-sm" :aria-pressed="open === 'f' + x.sci" @click="reference('f' + x.sci)" data-testid="other-found-reference"><bird-icon name="volume-2" :size="14"></bird-icon> {{t('ob_reference')}}</button>
          <button type="button" class="btn btn-sm btn-yes" @click="answer(x.sci)" data-testid="other-found-choose"><bird-icon name="check" :size="14"></bird-icon> {{t('ob_choose')}}</button>
        </div>
        <div v-if="open === 'f' + x.sci" class="ob-ref"><reference-sound :sci="x.sci" :com="nameOf(x)" :date="song.date" :span="6" :own="once" :level="level" @play="stop"></reference-sound></div>
      </div>
    </div>
    <div class="win-foot">
      <button type="button" class="btn" @click="answer(UNKNOWN)" data-testid="other-unknown"><bird-icon name="help-circle" :size="15"></bird-icon> {{t('ob_unknown')}}</button>
      <button type="button" class="btn win-end" @click="close" data-testid="other-cancel">{{t('cancel')}}</button>
      <p class="card-hint ob-note">{{t('ob_note')}}</p>
    </div>
  </div>
</div>`,
  };

  Object.assign(BIRDASH, { askOtherBird, otherBirdSaid, _OtherBird: OtherBird });
})(Vue, BIRDASH);
