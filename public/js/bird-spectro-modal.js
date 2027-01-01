/**
 * bird-spectro-modal.js — the detailed spectrogram view, shared by every page.
 *
 * Must be loaded AFTER bird-vue-core.js.
 * Reads: window.BIRDASH (useI18n, _spectroModal, closeSpectroModal, authHeaders)
 *        window.BIRDASH_UTILS (computeSpectrogram, drawSpectrogramView,
 *        filterPcmOffline, cleanAudioPipeline, modelWindow, axisTicks, …)
 *        window.Vue
 *
 * Opened with BIRDASH.openSpectroModal({ fileName, speciesName, sciName,
 * confidence, date, time, initial }) — `initial` optionally carries the
 * listening settings of the page it was opened from:
 * { filters: { gain, highpass, lowpass }, clean: 'off'|'quick', cleanStrength }.
 *
 * What it does:
 *  - spectrogram with time and frequency axes, zoom (wheel, pinch, buttons,
 *    "zoom on the loop"), frequency presets, double click to reset;
 *  - playback at ×1, ×½, ×¼ (tape-style: slower and lower, which makes fast
 *    or high notes easier to hear), loop by dragging (mouse, finger, pen);
 *  - gain, high-pass and low-pass: the ear and the picture both follow them;
 *  - quick cleaning in the browser, or advanced cleaning on the station
 *    (noisereduce, GET /api/audio/denoise);
 *  - "fade the background" display, the window the model listened to, the
 *    energy box of the call, the expected band of the species;
 *  - download of the original MP3, or a WAV of what is being heard.
 */
(function(Vue, BIRDASH, U) {
  'use strict';
  const { ref, reactive, computed, watch, onUnmounted, nextTick } = Vue;
  const { useI18n } = BIRDASH;
  const _spectroModal = BIRDASH._spectroModal;
  function closeSpectroModal() { BIRDASH.closeSpectroModal(); }

  const SPEEDS = [1, 0.5, 0.25];
  const MIN_SPAN_S = 0.15;          // narrowest time view
  const MIN_SPAN_HZ = 500;          // narrowest frequency view
  const DEFAULT_TOP_HZ = 12000;     // same top as every other spectrogram
  const fftFor = sr => (sr > 30000 ? 2048 : 1024);   // the same detail for the clips at 24 and at 48 kHz
  const LS_BACKGROUND = 'birdash_spectro_background';
  const LS_WINDOW = 'birdash_spectro_window';

  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v === '1'; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch { /* private mode */ } };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const newAudioContext = opts => new (window.AudioContext || window.webkitAudioContext)(opts);

  const SpectroModal = {
    setup() {
      const { t, lang } = useI18n(), { fmtTemp, fmtWind, fmtDate, fmtNumber, fmtDateTime } = BIRDASH.useFormat();
      const modal = _spectroModal;
      const loading = ref(false);
      const audioMissing = ref(false);
      const loadError = ref(false);
      const isPlaying = ref(false);
      const position = ref(0);            // seconds
      const duration = ref(0);            // seconds
      const filters = reactive({ gain: 0, highpass: 0, lowpass: 0 });
      const steps = (U && U.SPECTRO_FILTER_STEPS) || {};
      const gainOpts = steps.gain     || [0, 5, 10, 15, 20];
      const hpOpts   = steps.highpass || [0, 200, 500, 1000, 2000];
      const lpOpts   = steps.lowpass  || [0, 3000, 6000, 9000, 12000];
      const speeds = SPEEDS;
      const speed = ref(1);

      const plot = ref(null), root = ref(null);
      const canvas = ref(null);

      // ── Signals ──────────────────────────────────────────────────────────
      let rawPcm = null, sr = 0;
      let quickPcm = null, quickFor = null;       // browser cleaning, by strength
      let advPcm = null, advFor = null;           // station cleaning, by strength
      let basePcm = null;                         // what playback uses
      let audioBuf = null;
      let spec = null;                            // what the picture shows
      const traced = Vue.shallowRef(null);        // what the trace under it shows
      let rawNoise;                               // noise of the clip as recorded, in dB
      const scale = ref(null);                    // { lo, hi } in dB above the noise

      // Cleaning: 'off' | 'quick' (browser) | 'advanced' (station)
      const cleanMode = ref('off');
      const cleanStrength = ref(0.75);
      const processing = ref(false);
      const cleanError = ref('');
      const advancedAvailable = ref(false);
      let _availChecked = false;
      async function checkAdvanced() {
        if (_availChecked) return;
        _availChecked = true;
        try {
          const r = await fetch('/birds/api/audio/denoise/available');
          if (r.ok) advancedAvailable.value = !!(await r.json()).available;
        } catch { /* stays unavailable */ }
      }

      // ── Display options ─────────────────────────────────────────────────
      const background = ref(lsGet(LS_BACKGROUND, false));
      const showWindow = ref(lsGet(LS_WINDOW, true));
      const bboxEnabled = ref(U.getBboxOverlayEnabled());
      const clipInfo = ref(null);                 // what the station knows of the clip
      const callData = ref(null);                 // box of the call: { t_min_s, …, byModel }
      const searching = ref(false);               // the model is looking for it
      const ASK_AFTER_MS = 1200;                  // on a clip that stays open, not on each one passed by
      let _askTimer = 0;
      const speciesFreqRange = computed(() => {
        const sci = modal.sciName;
        if (!sci || !U.SPECIES_FREQ_RANGES) return null;
        return U.SPECIES_FREQ_RANGES[sci] || null;
      });
      const freqOverlayOn = ref(lsGet('birdash_freq_overlay', true));
      function toggleFreqOverlay() { freqOverlayOn.value = !freqOverlayOn.value; lsSet('birdash_freq_overlay', freqOverlayOn.value); }
      function toggleBbox() { bboxEnabled.value = !bboxEnabled.value; U.setBboxOverlayEnabled(bboxEnabled.value); }
      function toggleBackground() { background.value = !background.value; lsSet(LS_BACKGROUND, background.value); recompute(); }
      function toggleWindow() { showWindow.value = !showWindow.value; lsSet(LS_WINDOW, showWindow.value); }

      // ── View (zoom) ─────────────────────────────────────────────────────
      const topHz = ref(DEFAULT_TOP_HZ);          // highest frequency available
      const view = reactive({ t0: 0, t1: 1, f0: 0, f1: DEFAULT_TOP_HZ });
      const zoomed = computed(() => duration.value > 0 &&
        (view.t1 - view.t0 < duration.value - 1e-6 || view.f0 > 0 || Math.abs(view.f1 - Math.min(DEFAULT_TOP_HZ, topHz.value)) > 1));
      function setTimeView(t0, t1) {
        const D = duration.value || 1;
        const span = clamp(t1 - t0, Math.min(MIN_SPAN_S, D), D);
        t0 = clamp(t0, 0, D - span);
        view.t0 = t0; view.t1 = t0 + span;
      }
      function setFreqView(f0, f1) {
        const top = topHz.value;
        const span = clamp(f1 - f0, Math.min(MIN_SPAN_HZ, top), top);
        f0 = clamp(f0, 0, top - span);
        view.f0 = f0; view.f1 = f0 + span;
      }
      function resetZoom() {
        setTimeView(0, duration.value || 1);
        setFreqView(0, Math.min(DEFAULT_TOP_HZ, topHz.value));
      }
      function zoomTime(factor, centerT) {
        const c = centerT == null ? (view.t0 + view.t1) / 2 : centerT;
        const span = (view.t1 - view.t0) * factor;
        const rel = (c - view.t0) / (view.t1 - view.t0 || 1);
        setTimeView(c - rel * span, c - rel * span + span);
      }
      function zoomFreq(factor, centerF) {
        const c = centerF == null ? (view.f0 + view.f1) / 2 : centerF;
        const span = (view.f1 - view.f0) * factor;
        const rel = (c - view.f0) / (view.f1 - view.f0 || 1);
        setFreqView(c - rel * span, c - rel * span + span);
      }
      function zoomIn() { zoomTime(0.5, isPlaying.value ? position.value : null); }
      function zoomOut() { zoomTime(2, isPlaying.value ? position.value : null); }
      function zoomToLoop() {
        if (!hasLoop.value) return;
        if (onLoop.value) return setTimeView(0, duration.value);
        const pad = (loopEnd.value - loopStart.value) * 0.08;
        setTimeView(loopStart.value - pad, loopEnd.value + pad);
      }
      // The choice in force is coloured; asked again, it goes back to the usual view.
      const near = (a, b) => Math.abs(a - b) < 1;
      const usualFreq = () => setFreqView(0, Math.min(DEFAULT_TOP_HZ, topHz.value));
      const bandView = computed(() => { const r = speciesFreqRange.value; return r && [Math.max(0, r.min * 1000 - 1000), Math.min(topHz.value, r.max * 1000 + 1000)]; });
      const freqIsAll = computed(() => view.f0 === 0 && near(view.f1, topHz.value));
      const freqIsBand = computed(() => !!bandView.value && near(view.f0, bandView.value[0]) && near(view.f1, bandView.value[1]));
      const onLoop = computed(() => {
        if (!hasLoop.value) return false;
        const pad = (loopEnd.value - loopStart.value) * 0.08, D = duration.value;
        return view.t1 - view.t0 < D - 0.01 && Math.abs(view.t0 - Math.max(0, loopStart.value - pad)) < 0.02 && Math.abs(view.t1 - Math.min(D, loopEnd.value + pad)) < 0.02;
      });
      function freqAll() { freqIsAll.value ? usualFreq() : setFreqView(0, topHz.value); }
      function freqBand() { if (bandView.value) freqIsBand.value ? usualFreq() : setFreqView(...bandView.value); }
      const topKHz = computed(() => Math.round(topHz.value / 1000));

      // Screen position of a time or a frequency, in % of the plot.
      const xPct = s => (s - view.t0) / (view.t1 - view.t0) * 100;
      const yPct = hz => (view.f1 - hz) / (view.f1 - view.f0) * 100;

      const timeTicks = computed(() => {
        if (!duration.value) return [];
        const ticks = U.axisTicks(view.t0, view.t1, 8, [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10]);
        const span = view.t1 - view.t0;
        const dec = span < 0.2 ? 2 : (span < 2 || ticks.some(v => Math.abs(v - Math.round(v)) > 1e-6)) ? 1 : 0;
        return ticks.map(v => ({ v, x: xPct(v), label: fmtNumber(v, dec) + ' s' })).filter(k => k.x >= 1 && k.x <= 97);
      });
      const freqTicks = computed(() => {
        const ticks = U.axisTicks(view.f0, view.f1, 6, [100, 200, 250, 500, 1000, 2000, 4000]);
        const fine = view.f1 - view.f0 < 2000;
        return ticks.map(v => ({ v, y: yPct(v),
          label: (v / 1000).toLocaleString(lang.value, { maximumFractionDigits: fine ? 2 : 1 }) })).filter(k => k.y >= 3 && k.y <= 90);
      });

      // ── Overlays ────────────────────────────────────────────────────────
      const heard = ref(null);     // the window written in the clip
      const win = computed(() => duration.value ? U.modelWindow(duration.value, U.windowHint(clipInfo.value, heard.value)) : null);
      const windowShade = computed(() => {
        if (!win.value || !showWindow.value) return null;
        return { leftW: clamp(xPct(win.value.start), 0, 100), rightX: clamp(xPct(win.value.end), 0, 100) };
      });
      const bboxBox = computed(() => {
        const b = callData.value && U.roomAround(callData.value);
        if (!b || !bboxEnabled.value || !duration.value) return null;
        const x0 = xPct(b.t_min_s), x1 = xPct(b.t_max_s);
        const y0 = yPct(b.f_max_hz), y1 = yPct(b.f_min_hz);
        if (x1 < 0 || x0 > 100 || y1 < 0 || y0 > 100) return null;
        return { left: x0 + '%', top: y0 + '%', width: Math.max(0.3, x1 - x0) + '%', height: Math.max(0.5, y1 - y0) + '%' };
      });
      const bandBox = computed(() => {
        const r = speciesFreqRange.value;
        if (!r || !freqOverlayOn.value) return null;
        const top = yPct(r.max * 1000), bottom = yPct(r.min * 1000);
        if (bottom < 0 || top > 100) return null;
        return { top: clamp(top, 0, 100) + '%', height: (clamp(bottom, 0, 100) - clamp(top, 0, 100)) + '%' };
      });
      const bandLabel = computed(() => { const r = speciesFreqRange.value, n = v => v.toLocaleString(lang.value, { maximumFractionDigits: 1 }); return r ? `${n(r.min)}–${n(r.max)} kHz` : ''; });
      const cursorX = computed(() => xPct(position.value));

      const bboxMeta = computed(() => {
        const b = callData.value, c = clipInfo.value;
        if (!rawReady.value) return null;
        const kHz = hz => fmtNumber(hz / 1000, hz >= 10000 ? 0 : 1);
        const st = (c && c.stability) || {};
        return {
          box: b && {
            durMs: Math.round((b.t_max_s - b.t_min_s) * 1000),
            band: kHz(b.f_min_hz) + '–' + kHz(b.f_max_hz) + ' kHz',
            peak: fmtNumber(b.peak_t_s, 2) + ' s',
            level: '+' + Math.round(b.db) + ' dB',
          },
          // Who says so: the model, or the sound alone.
          by: searching.value ? 'search' : b && b.byModel ? 'model' : c && c.call && !c.call.found ? 'spread' : b ? 'sound' : 'none',
          stability: st.status || null,
          recConf: st.confidence != null ? BIRDASH.fmtPct(st.confidence) : null,
          ratio: st.ratio != null ? '×' + fmtNumber(st.ratio, 2) : null,
        };
      });

      // The box from the sound at once; then, if the clip stays open and the
      // station can, the model is asked where it heard the species.
      const rawReady = ref(false);
      function findCall() { callData.value = rawPcm ? U.callBox(rawPcm, sr, clipInfo.value, modal.sciName, heard.value) : null; }
      async function loadCall(token) {
        const file = modal.fileName, info = await U.fetchClipInfo(file);
        if (token !== _loadToken) return;
        clipInfo.value = info; findCall(); rawReady.value = true;
        if (!info || !info.ask) return;
        _askTimer = setTimeout(async () => {
          searching.value = true;
          let call = null;
          try {
            const r = await fetch('/birds/api/detections/locate', { method: 'POST', headers: { 'Content-Type': 'application/json', ...BIRDASH.authHeaders() }, body: JSON.stringify({ file }) });
            if (r.ok) call = await r.json();
          } catch { /* the first box stays */ }
          if (token !== _loadToken) return;
          searching.value = false;
          if (call && !call.error) { clipInfo.value = { ...info, call, ask: false }; findCall(); }
        }, ASK_AFTER_MS);
      }

      // ── Loop ────────────────────────────────────────────────────────────
      const loopStart = ref(null);      // seconds
      const loopEnd = ref(null);
      const loopActive = ref(false);
      const hasLoop = computed(() => loopStart.value != null && loopEnd.value != null && loopEnd.value - loopStart.value > 0.02);
      const loopBox = computed(() => (hasLoop.value ? { left: xPct(loopStart.value) + '%', width: xPct(loopEnd.value) - xPct(loopStart.value) + '%' } : null));
      const loopLabel = computed(() => (hasLoop.value ? fmtNumber(loopEnd.value - loopStart.value, 1) + ' s' : ''));
      function clearLoop() {
        const wasPlaying = isPlaying.value;
        if (wasPlaying) stopPlay();
        loopStart.value = null; loopEnd.value = null; loopActive.value = false;
        if (wasPlaying) startPlay();
      }
      function toggleLoop() {
        if (!hasLoop.value) return;
        if (loopActive.value) { clearLoop(); return; }
        const wasPlaying = isPlaying.value;
        if (wasPlaying) stopPlay();
        loopActive.value = true;
        if (wasPlaying) startPlay();
      }

      const audioUrl = computed(() => modal.audioUrl || (modal.fileName ? U.buildAudioUrl(modal.fileName) : ''));
      const downloadName = computed(() => modal.fileName || 'audio.mp3');

      // ── Weather chip ────────────────────────────────────────────────────
      const weather = ref(null);
      function wmoIcon(code) {
        if (code == null) return 'cloud';
        if (code === 0) return 'sun';
        if (code <= 2) return 'cloud-sun';
        if (code <= 48) return 'cloud';
        if (code <= 67 || (code >= 80 && code <= 82) || code >= 95) return 'cloud-rain';
        if (code >= 71 && code <= 86) return 'snowflake';
        return 'cloud';
      }
      function wmoLabel(code) {
        if (code == null) return '';
        if (code === 0) return t('weather_clear');
        if (code <= 2) return t('weather_partly_cloudy');
        if (code === 3) return t('weather_cloudy');
        if (code <= 48) return t('weather_fog');
        if (code <= 57) return t('weather_drizzle');
        if (code <= 67) return t('weather_rain');
        if (code <= 77) return t('weather_snow');
        if (code <= 82) return t('weather_rain');
        if (code <= 86) return t('weather_snow');
        return t('weather_storm');
      }
      async function loadWeather() {
        weather.value = null;
        if (!modal.date || !modal.time || U.atPlace()) return;      // the weather kept is that of the station
        try {
          const res = await fetch(`/birds/api/weather/at?date=${encodeURIComponent(modal.date)}&time=${encodeURIComponent(modal.time)}`);
          if (res.ok) weather.value = await res.json();
        } catch { /* the chip just won't show */ }
      }

      // ── What was answered about this song (GET /api/answers) ─────────────
      const { spName } = BIRDASH.useSpeciesNames(), said = ref([]);
      async function loadAnswers() {
        const { date, time, sciName: sci, fileName: file, marks } = modal;
        said.value = [];
        if (!date || !time || !sci || marks) return;    // a draw is judged without knowing what was said before
        try {
          const r = await fetch(U.apiHere('/answers?') + new URLSearchParams({ date, time, sci, file }));
          if (r.ok && modal.open && modal.fileName === file) said.value = (await r.json()).answers;
        } catch { /* the line just won't show */ }
      }
      const saidLines = computed(() => said.value.map(a => {
        const now = !a.status ? '' : a.heard ? t('ob_state', { heard: a.heard === '?' ? t('ob_unknown_short') : spName('', a.heard) }) : t('validation_' + a.status);
        return { status: a.status, when: fmtDateTime(a.at), text: !a.undo ? now : now ? t('ans_undone_to', { was: now }) : t('ans_undone'),
          more: [a.who && t('ans_who', { who: a.who }), a.songs > 1 && t('ans_songs', { n: fmtNumber(a.songs) }), a.random && !a.undo && t('ans_random'), a.played !== null && !a.undo && t(a.played ? 'ans_played' : 'ans_unplayed'), a.before && t('ans_before')].filter(Boolean).join(' · ') };
      }));
      const answered = () => { if (modal.open) loadAnswers(); };
      window.addEventListener('birdash:review-changed', answered);
      onUnmounted(() => window.removeEventListener('birdash:review-changed', answered));

      function fmtSec(s) {
        if (!s || !isFinite(s)) s = 0;
        const m = Math.floor(s / 60), sec = s - m * 60;
        return m + ':' + (sec < 9.95 ? '0' : '') + fmtNumber(sec, 1);
      }
      const timeLabel = computed(() => fmtSec(position.value) + ' / ' + fmtSec(duration.value));

      // ── Loading ─────────────────────────────────────────────────────────
      let _loadToken = 0;
      async function loadAudio() {
        if (!modal.fileName) return;
        const token = ++_loadToken;
        loading.value = true; audioMissing.value = false; loadError.value = false;
        checkAdvanced();
        try {
          const resp = await fetch(audioUrl.value);
          if (token !== _loadToken) return;
          if (resp.status === 404) {
            // The DB row points at a clip removed from disk: say so, and let
            // the server drop the dangling reference.
            audioMissing.value = true;
            if (modal.audioUrl || U.atPlace()) return;   // in the trash, or elsewhere: nothing to clear
            fetch('/birds/api/recordings/clear-orphan', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...BIRDASH.authHeaders() },
              body: JSON.stringify({ fileName: modal.fileName }),
            }).catch(() => {});
            return;
          }
          if (!resp.ok) throw new Error('HTTP ' + resp.status);
          const arr = await resp.arrayBuffer();
          // Decode at the clip's own rate when the browser allows it.
          heard.value = U.clipWindow(arr);
          const native = U.mp3SampleRate ? U.mp3SampleRate(arr) : null;
          let ctx;
          try { ctx = native ? newAudioContext({ sampleRate: native }) : newAudioContext(); }
          catch { ctx = newAudioContext(); }
          const buf = await ctx.decodeAudioData(arr);
          ctx.close().catch(() => {});
          if (token !== _loadToken) return;
          rawPcm = buf.getChannelData(0).slice();
          sr = buf.sampleRate;
          const plain = U.computeSpectrogram(rawPcm, sr, { fftSize: fftFor(sr), hopSize: 1024, maxHz: 12000 });
          rawNoise = plain ? plain.ref : undefined;
          duration.value = buf.duration;
          topHz.value = Math.min(16000, sr / 2);
          resetZoom();
          const init = modal.initial || {};
          if (init.filters) for (const k of ['gain', 'highpass', 'lowpass']) if (Number.isFinite(init.filters[k])) filters[k] = init.filters[k];
          if (init.cleanStrength >= 0.2 && init.cleanStrength <= 1) cleanStrength.value = init.cleanStrength;
          cleanMode.value = init.clean === 'quick' ? 'quick' : 'off';
          await applyCleaning();
          loadCall(token);
        } catch (e) {
          console.warn('SpectroModal: load error', e);
          if (token === _loadToken) loadError.value = true;
        } finally {
          if (token === _loadToken) loading.value = false;
        }
      }

      // basePcm from the cleaning mode, then a fresh picture.
      async function applyCleaning() {
        if (!rawPcm) return;
        const token = _loadToken;
        cleanError.value = '';
        const s = cleanStrength.value;
        const wasPlaying = isPlaying.value;
        if (wasPlaying) stopPlay();
        try {
          if (cleanMode.value === 'quick') {
            if (quickFor !== s) {
              processing.value = true;
              await new Promise(r => setTimeout(r, 30));   // let the spinner paint
              quickPcm = U.cleanAudioPipeline(rawPcm, sr, s, U.lowCut(modal.sciName)); quickFor = s;
            }
            basePcm = quickPcm;
          } else if (cleanMode.value === 'advanced') {
            if (advFor !== s) {
              processing.value = true;
              const r = await fetch(U.apiHere(`/audio/denoise?file=${encodeURIComponent(modal.fileName)}&strength=${s}`));
              if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
              const ctx = newAudioContext({ sampleRate: sr });
              const buf = await ctx.decodeAudioData(await r.arrayBuffer());
              ctx.close().catch(() => {});
              advPcm = buf.getChannelData(0).slice(); advFor = s;
            }
            basePcm = advPcm;
          } else {
            basePcm = rawPcm;
          }
        } catch (e) {
          console.warn('[spectro-modal clean]', e);
          cleanError.value = e.status === 429 ? t('spectro_clean_busy') : t('spectro_clean_failed');
          cleanMode.value = 'off';
          basePcm = rawPcm;
        } finally {
          processing.value = false;
        }
        if (token !== _loadToken) return;                // closed meanwhile
        buildBuffer();
        if (wasPlaying) startPlay();
        await recompute();
      }
      function setCleanMode(m) {
        if (m === cleanMode.value || processing.value) return;
        cleanMode.value = m;
        applyCleaning();
      }
      function onStrengthChange() { if (cleanMode.value !== 'off') applyCleaning(); }

      function buildBuffer() {
        if (!basePcm) return;
        const ctx = audioCtx || newAudioContext();
        audioBuf = ctx.createBuffer(1, basePcm.length, sr);
        audioBuf.copyToChannel(basePcm, 0);
        if (!audioCtx) ctx.close().catch(() => {});
      }

      // The picture: basePcm through the high-pass and low-pass, so it shows
      // what the ear gets (gain changes loudness, not the picture).
      let _specToken = 0;
      async function recompute() {
        if (!basePcm) return;
        const token = ++_specToken;
        const pcm = await U.filterPcmOffline(basePcm, sr, { highpass: filters.highpass, lowpass: filters.lowpass });
        if (token !== _specToken) return;
        // 1024 points (23 Hz at 24 kHz), one column every 4 ms: fine enough
        // to zoom on a short call, light enough for a phone.
        const hop = Math.max(64, Math.round(sr * 0.004));
        // The trace keeps the band of the species, or the filters chosen by hand.
        const band = U.soundBand(modal.sciName);
        traced.value = { pcm: basePcm, sr, lo: filters.highpass || band.lo, hi: filters.lowpass || Math.min(band.hi, sr / 2) };
        spec = U.computeSpectrogram(pcm, sr, { fftSize: fftFor(sr), hopSize: hop, maxHz: topHz.value, background: background.value, ref: rawNoise });
        scale.value = spec ? { lo: spec.lo - spec.ref, hi: spec.hi - spec.ref } : null;
        draw();
      }

      // Canvas sized to the plot (device pixels), redrawn for every view change.
      function draw() {
        const c = canvas.value, box = plot.value;
        if (!c || !box || !spec) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const W = Math.max(50, Math.min(2400, Math.round(box.clientWidth * dpr)));
        const H = Math.max(50, Math.min(1200, Math.round(box.clientHeight * dpr)));
        if (c.width !== W) c.width = W;
        if (c.height !== H) c.height = H;
        U.drawSpectrogramView(spec, c, view);
      }
      // ── Scale of the colours, and the point under the mouse ─────────────
      const dbTicks = computed(() => {
        const s = scale.value;
        if (!s) return [];
        return [0, 10, 20, 30, 40, 50].filter(v => v >= s.lo && v <= s.hi).map(v => ({ v, p: (v - s.lo) / (s.hi - s.lo) * 100, label: v ? '+' + v : '0' }));
      });
      /** Colours of the scale; black on white: the same luminance, inverted, as the picture (CSS filter). */
      const dbColors = computed(() => 'linear-gradient(var(--dir), ' + Array.from({ length: 17 }, (_, i) => {
        const c = Math.round(i / 16 * 255) * 3, [r, g, b] = [0, 1, 2].map(k => U.COLOR_LUT[c + k]), l = Math.round(255 - 0.2126 * r - 0.7152 * g - 0.0722 * b);
        return BIRDASH.spectroNegative.value ? `rgb(${l},${l},${l})` : `rgb(${r},${g},${b})`;
      }).join(',') + ')');
      const probe = ref(null);
      function onHover(e) {
        if (e.pointerType !== 'mouse' || !spec || !plot.value || e.currentTarget !== plot.value) return;
        const r = plot.value.getBoundingClientRect();
        const s = view.t0 + (e.clientX - r.left) / r.width * (view.t1 - view.t0), hz = view.f1 - (e.clientY - r.top) / r.height * (view.f1 - view.f0);
        const db = U.spectroDbAt(spec, s, hz);
        probe.value = db == null ? null : { s: fmtNumber(s, 2) + ' s', f: fmtNumber(hz / 1000, 1) + ' kHz', db: db <= spec.lo - spec.ref ? null : (db > 0 ? '+' : '') + Math.round(db) + ' dB', p: clamp((db - (spec.lo - spec.ref)) / (spec.hi - spec.lo) * 100, 0, 100) };
      }
      let _drawQueued = false;
      function queueDraw() {
        if (_drawQueued) return;
        _drawQueued = true;
        requestAnimationFrame(() => { _drawQueued = false; draw(); });
      }
      watch(() => [view.t0, view.t1, view.f0, view.f1], queueDraw);
      let _ro = null;
      function observePlot() {
        if (_ro) _ro.disconnect();
        if (plot.value && window.ResizeObserver) { _ro = new window.ResizeObserver(queueDraw); _ro.observe(plot.value); }
      }

      // ── Playback ────────────────────────────────────────────────────────
      let audioCtx = null, sourceNode = null, gainNode = null, hpNode = null, lpNode = null;
      let ctxT0 = 0, pos0 = 0, pausedAt = 0, rafId = null;

      function currentPos() {
        if (!isPlaying.value || !audioCtx) return pausedAt;
        let p = pos0 + (audioCtx.currentTime - ctxT0) * speed.value;
        if (loopActive.value && hasLoop.value && p >= loopEnd.value) {
          const span = loopEnd.value - loopStart.value;
          p = loopStart.value + ((p - loopStart.value) % span);
        }
        return Math.min(p, duration.value);
      }

      function startPlay() {
        if (!audioBuf) return;
        if (reference.value) reference.value.stop();
        if (!audioCtx || audioCtx.state === 'closed') { audioCtx = newAudioContext(); }
        if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
        const node = audioCtx.createBufferSource();
        node.buffer = audioBuf;
        node.playbackRate.value = speed.value;
        let offset = pausedAt >= duration.value - 0.01 ? 0 : pausedAt;
        if (loopActive.value && hasLoop.value) {
          node.loop = true;
          node.loopStart = loopStart.value;
          node.loopEnd = loopEnd.value;
          if (offset < loopStart.value || offset >= loopEnd.value) offset = loopStart.value;
        }
        hpNode = audioCtx.createBiquadFilter(); hpNode.type = 'highpass'; hpNode.frequency.value = filters.highpass || 0;
        lpNode = audioCtx.createBiquadFilter(); lpNode.type = 'lowpass'; lpNode.frequency.value = filters.lowpass || audioCtx.sampleRate / 2;
        gainNode = audioCtx.createGain(); gainNode.gain.value = Math.pow(10, filters.gain / 20);
        node.connect(hpNode); hpNode.connect(lpNode); lpNode.connect(gainNode); gainNode.connect(audioCtx.destination);
        node.onended = () => {
          if (node !== sourceNode) return;          // replaced by a restart
          sourceNode = null; isPlaying.value = false;
          onceOver(true);
          pausedAt = 0; position.value = 0;
          cancelAnimationFrame(rafId);
        };
        sourceNode = node;
        node.start(0, offset);
        ctxT0 = audioCtx.currentTime; pos0 = offset;
        isPlaying.value = true;
        BIRDASH.clipPlayed(modal.fileName);
        tick();
      }
      function stopPlay() {
        const p = currentPos();
        if (sourceNode) { const n = sourceNode; sourceNode = null; try { n.stop(); } catch { /* already stopped */ } }
        pausedAt = p; position.value = p;
        isPlaying.value = false;
        cancelAnimationFrame(rafId);
        onceOver(false);
      }
      // The clip once, then the reference: the part selected, or all of it.
      const reference = ref(null), comparing = computed(() => !!(reference.value && reference.value.open));
      function compare() {
        const r = reference.value; if (!r) return;
        if (r.open) return r.shut();
        r.start(); Vue.nextTick(() => { if (r.$el && r.$el.scrollIntoView) r.$el.scrollIntoView({ block: 'nearest' }); });
      }
      let _over = null, _until = 0, _looped = false;
      function onceOver(ended) { const f = _over; _over = null; if (!f) return; loopActive.value = _looped && hasLoop.value; f(ended); }
      function playOnce() {
        if (isPlaying.value) stopPlay();
        _looped = loopActive.value; loopActive.value = false; pausedAt = hasLoop.value ? loopStart.value : 0; _until = hasLoop.value ? loopEnd.value : Infinity;
        if (!audioBuf) return Promise.resolve(false);
        startPlay();
        return new Promise(resolve => { _over = resolve; });
      }
      const ownLevel = () => (basePcm ? U.voiceLevel(basePcm, sr) * Math.pow(10, filters.gain / 20) : 0);
      function heardReference() { BIRDASH.referenceHeard.add(modal.fileName); }
      function togglePlay() { isPlaying.value ? stopPlay() : startPlay(); }
      function tick() {
        if (!isPlaying.value) return;
        const p = currentPos();
        position.value = p;
        if (_over && p >= _until) { const f = _over; _over = null; stopPlay(); loopActive.value = _looped && hasLoop.value; f(true); return; }
        // Keep the playhead in view: turn the page when it leaves.
        if (zoomed.value && (p > view.t1 || p < view.t0)) {
          const span = view.t1 - view.t0;
          setTimeView(p - span * 0.05, p - span * 0.05 + span);
        }
        rafId = requestAnimationFrame(tick);
      }
      function seekTo(s) {
        s = clamp(s, 0, duration.value);
        const wasPlaying = isPlaying.value;
        if (wasPlaying) stopPlay();
        if (loopActive.value && hasLoop.value && (s < loopStart.value || s > loopEnd.value)) loopActive.value = false;
        pausedAt = s; position.value = s;
        if (wasPlaying) startPlay();
      }
      function setSpeed(v) {
        if (speed.value === v) return;
        const wasPlaying = isPlaying.value;
        if (wasPlaying) stopPlay();
        speed.value = v;
        if (wasPlaying) startPlay();
      }
      function cycleSpeed() { setSpeed(SPEEDS[(SPEEDS.indexOf(speed.value) + 1) % SPEEDS.length]); }

      let _filterTimer = null;
      function setFilter(key, val) {
        filters[key] = val;
        if (audioCtx && isPlaying.value) {
          if (key === 'gain' && gainNode) gainNode.gain.value = Math.pow(10, val / 20);
          else if (key === 'highpass' && hpNode) hpNode.frequency.value = val || 0;
          else if (key === 'lowpass' && lpNode) lpNode.frequency.value = val || audioCtx.sampleRate / 2;
        }
        if (key !== 'gain') { clearTimeout(_filterTimer); _filterTimer = setTimeout(recompute, 120); }
      }

      // ── Pointer: drag = loop, tap = seek, two fingers = zoom ────────────
      const pointers = new Map();
      let gesture = null;
      function tAtClientX(x) {
        const r = plot.value.getBoundingClientRect();
        return view.t0 + clamp((x - r.left) / r.width, 0, 1) * (view.t1 - view.t0);
      }
      function onPointerDown(e) {
        if (!duration.value || (e.pointerType === 'mouse' && e.button !== 0)) return;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) {
          // An edge of the loop is dragged from the other one.
          const edge = hasLoop.value && e.target.dataset ? e.target.dataset.edge : '';
          gesture = { kind: 'select', x0: e.clientX, t0: edge === 'start' ? loopEnd.value : edge === 'end' ? loopStart.value : tAtClientX(e.clientX), edge, moved: false };
        } else if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          gesture = { kind: 'pinch', d0: Math.abs(a.x - b.x) || 1,
                      span0: view.t1 - view.t0, tMid: tAtClientX((a.x + b.x) / 2) };
        }
        e.preventDefault();
      }
      function onPointerMove(e) {
        onHover(e);
        if (!pointers.has(e.pointerId) || !gesture) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (gesture.kind === 'select') {
          if (Math.abs(e.clientX - gesture.x0) > 4) gesture.moved = true;
          if (gesture.moved) {
            const tt = tAtClientX(e.clientX);
            loopStart.value = Math.min(gesture.t0, tt);
            loopEnd.value = Math.max(gesture.t0, tt);
            loopActive.value = false;
          }
        } else if (gesture.kind === 'pinch' && pointers.size >= 2) {
          const [a, b] = [...pointers.values()];
          const d = Math.abs(a.x - b.x) || 1;
          const r = plot.value.getBoundingClientRect();
          const span = gesture.span0 * gesture.d0 / d;
          const rel = ((a.x + b.x) / 2 - r.left) / r.width;
          setTimeView(gesture.tMid - rel * span, gesture.tMid - rel * span + span);
        }
      }
      function onPointerUp(e) {
        if (!pointers.has(e.pointerId)) return;
        pointers.delete(e.pointerId);
        if (!gesture) return;
        if (gesture.kind === 'select' && pointers.size === 0) {
          if (!gesture.moved) {
            if (!gesture.edge) seekTo(gesture.t0);
          } else if (hasLoop.value) {
            const wasPlaying = isPlaying.value;
            if (wasPlaying) stopPlay();
            loopActive.value = true;
            pausedAt = loopStart.value; position.value = loopStart.value;
            if (wasPlaying) startPlay();
          }
          gesture = null;
        } else if (gesture.kind === 'pinch') {
          // A pinch never seeks or loops, even when one finger lifts first.
          if (pointers.size === 0) gesture = null;
        }
      }
      function onWheel(e) {
        if (!duration.value) return;
        e.preventDefault();
        const r = plot.value.getBoundingClientRect();
        const dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
        const factor = Math.exp(dy * (e.ctrlKey ? 0.01 : 0.002));
        if (e.altKey) {
          const f = view.f1 - clamp((e.clientY - r.top) / r.height, 0, 1) * (view.f1 - view.f0);
          zoomFreq(factor, f);
        } else if (e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey)) {
          const span = view.t1 - view.t0;
          const d = (e.shiftKey ? dy : e.deltaX) / r.width * span;
          setTimeView(view.t0 + d, view.t1 + d);
        } else {
          zoomTime(factor, tAtClientX(e.clientX));
        }
      }

      // ── Download of what is heard ───────────────────────────────────────
      const preparingDl = ref(false);
      async function downloadListened() {
        if (!basePcm || preparingDl.value) return;
        preparingDl.value = true;
        try {
          const pcm = await U.filterPcmOffline(basePcm, sr, { highpass: filters.highpass, lowpass: filters.lowpass, gain: filters.gain });
          const out = pcm === basePcm ? pcm.slice() : pcm;
          let peak = 0;
          for (let i = 0; i < out.length; i++) { const a = Math.abs(out[i]); if (a > peak) peak = a; }
          if (peak > 0.999) for (let i = 0; i < out.length; i++) out[i] *= 0.999 / peak;
          const url = URL.createObjectURL(U.encodeWav(out, sr));
          const a = document.createElement('a');
          a.href = url; a.download = (modal.fileName || 'audio').replace(/\.mp3$/i, '') + '-ecoute.wav';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
        } finally { preparingDl.value = false; }
      }

      // ── Keyboard ────────────────────────────────────────────────────────
      function onKeydown(e) {
        if (!modal.open || !U.windowOnTop(root.value)) return;
        const tag = (e.target && e.target.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key;
        if (k === ' ') togglePlay();
        else if (k === 'ArrowLeft') seekTo(currentPos() - (e.shiftKey ? 2 : 0.5));
        else if (k === 'ArrowRight') seekTo(currentPos() + (e.shiftKey ? 2 : 0.5));
        else if (k === '+' || k === '=') zoomIn();
        else if (k === '-' || k === '_') zoomOut();
        else if (k === '0') resetZoom();
        else if (k === 'l' || k === 'L') toggleLoop();
        else if (k === 's' || k === 'S') cycleSpeed();
        else return;
        e.preventDefault();
      }

      function close() { cleanup(); closeSpectroModal(); }

      function cleanup() {
        _loadToken++; _specToken++; onceOver(false);
        if (sourceNode) { const n = sourceNode; sourceNode = null; try { n.stop(); } catch { /* stopped */ } }
        if (audioCtx && audioCtx.state !== 'closed') audioCtx.close().catch(() => {});
        audioCtx = null; audioBuf = null; rawPcm = null; basePcm = null; spec = null; traced.value = null; rawNoise = undefined; scale.value = null; probe.value = null;
        quickPcm = null; quickFor = null; advPcm = null; advFor = null;
        cancelAnimationFrame(rafId);
        clearTimeout(_filterTimer);
        if (_ro) { _ro.disconnect(); _ro = null; }
        isPlaying.value = false; position.value = 0; duration.value = 0; pausedAt = 0;
        audioMissing.value = false; loadError.value = false; loading.value = false;
        processing.value = false; cleanError.value = ''; cleanMode.value = 'off';
        filters.gain = 0; filters.highpass = 0; filters.lowpass = 0;
        speed.value = 1;
        loopStart.value = null; loopEnd.value = null; loopActive.value = false;
        clearTimeout(_askTimer);
        clipInfo.value = null; callData.value = null; searching.value = false; rawReady.value = false;
        pointers.clear(); gesture = null;
        if (canvas.value) canvas.value.getContext('2d').clearRect(0, 0, canvas.value.width, canvas.value.height);   // no previous clip
      }

      function openClip() {
        pausedAt = 0;
        nextTick(() => { observePlot(); loadAudio(); });
        loadWeather(); loadAnswers();
      }
      watch(() => modal.open, (open) => {
        if (open) {
          openClip();
          document.addEventListener('keydown', onKeydown);
          document.documentElement.classList.add('spectro-modal-open');
        } else {
          cleanup();
          weather.value = null;
          document.removeEventListener('keydown', onKeydown);
          document.documentElement.classList.remove('spectro-modal-open');
        }
      });
      // Another clip opened while the view is already open.
      watch(() => modal.fileName, (f, old) => {
        if (modal.open && f && old && f !== old) { cleanup(); openClip(); }
      });

      onUnmounted(() => {
        cleanup();
        document.removeEventListener('keydown', onKeydown);
        document.documentElement.classList.remove('spectro-modal-open');
      });

      return {
        modal, t, loading, audioMissing, loadError, isPlaying, position, duration, timeLabel,
        filters, gainOpts, hpOpts, lpOpts, setFilter, speeds, speed, setSpeed,
        root, plot, canvas, audioUrl, downloadName, downloadListened, preparingDl,
        weather, wmoIcon, wmoLabel, saidLines,
        cleanMode, cleanStrength, processing, cleanError, advancedAvailable, setCleanMode, onStrengthChange,
        background, toggleBackground, showWindow, toggleWindow, win, windowShade,
        bboxEnabled, toggleBbox, bboxMeta, bboxBox,
        speciesFreqRange, freqOverlayOn, toggleFreqOverlay, bandBox,
        zoomed, zoomIn, zoomOut, resetZoom, zoomToLoop, freqAll, freqBand, freqIsAll, freqIsBand, onLoop, topKHz, bandLabel, fmtTemp, fmtWind, fmtDate, fmtNumber,
        timeTicks, freqTicks, cursorX, xPct, scale, dbTicks, dbColors, probe,
        loopStart, loopEnd, loopActive, hasLoop, loopBox, loopLabel, clearLoop,
        photoUrl: U.photoUrl, togglePlay, stopPlay, confClass: BIRDASH.confClass, fmtPct: BIRDASH.fmtPct, traced, traceOn: BIRDASH.soundTraceOn, setTrace: BIRDASH.setSoundTrace, traceBand: computed(() => BIRDASH.traceBand(t, lang.value, traced.value)), close, reference, compare, comparing, negative: BIRDASH.spectroNegative, setNegative: BIRDASH.setSpectroNegative, playOnce, ownLevel, heardReference, view,
        onPointerDown, onPointerMove, onPointerUp, onWheel,
      };
    },
    template: `
<div v-if="modal.open" class="win-back" @click.self="close">
  <div ref="root" v-dialog="close" class="win sm" role="dialog" aria-modal="true" :aria-label="modal.speciesName" data-testid="spectro-modal">
    <div class="win-head">
      <div class="sm-id">
        <div v-if="modal.sciName" class="bird-ph" data-testid="spectro-photo"><bird-img :key="modal.sciName" :src="photoUrl(modal.sciName, 160)" alt="" blur-fill></bird-img></div>
        <div class="sm-names">
        <div class="sm-title"><span class="sm-name">{{modal.speciesName}}</span> <span class="sm-sci">{{modal.sciName}}</span></div>
        <div class="sm-metas">
        <div class="sm-meta">
          <span v-if="modal.confidence" class="conf-badge" :class="confClass(modal.confidence)">{{fmtPct(modal.confidence, 1)}}</span>
          <span v-if="modal.date">{{fmtDate(modal.date)}}</span>
          <span v-if="modal.time">{{modal.time}}</span>
          <span v-if="weather" class="weather-chip" :title="wmoLabel(weather.weather_code)">
            <bird-icon :name="wmoIcon(weather.weather_code)" :size="14"></bird-icon>
            <span v-if="weather.temp_c != null">{{fmtTemp(weather.temp_c)}}</span>
            <span v-if="weather.precip_mm > 0" class="weather-precip"><bird-icon name="cloud-rain" :size="12"></bird-icon>{{fmtNumber(weather.precip_mm, 1)}} mm</span>
            <span v-if="weather.wind_kmh != null && weather.wind_kmh >= 5" class="weather-wind"><bird-icon name="wind" :size="12"></bird-icon>{{fmtWind(weather.wind_kmh)}}</span>
          </span>
        </div>
        <div v-if="bboxMeta" class="sm-meta" data-testid="spectro-bbox-info">
          <b>{{t('bbox_info_call')}}</b>
          <template v-if="bboxMeta.box">
          <span :title="t('bbox_info_duration_tip')"><bird-icon name="clock" :size="11"></bird-icon> {{bboxMeta.box.durMs}} ms</span>
          <span :title="t('bbox_info_band_tip')"><bird-icon name="audio-lines" :size="11"></bird-icon> {{bboxMeta.box.band}}</span>
          <span :title="t('bbox_info_peak_tip')"><bird-icon name="target" :size="11"></bird-icon> {{t('bbox_info_peak_at')}} {{bboxMeta.box.peak}}</span>
          <span :title="t('bbox_info_level_tip')"><bird-icon name="activity" :size="11"></bird-icon> {{bboxMeta.box.level}}</span>
          </template>
          <span :class="{'sm-ok': bboxMeta.by === 'model', 'sm-dim': bboxMeta.by !== 'model', 'sm-searching': bboxMeta.by === 'search'}" :title="t('call_by_' + bboxMeta.by + '_tip')" role="status" data-testid="spectro-call-by" :data-by="bboxMeta.by">{{t('call_by_' + bboxMeta.by)}}</span>
          <span v-if="bboxMeta.stability === 'stable'" class="sm-ok" :title="t('bbox_info_stable_tip')"><bird-icon name="check-circle" :size="11"></bird-icon> {{t('bbox_info_stable')}}<span v-if="bboxMeta.recConf" class="sm-dim"> · {{bboxMeta.recConf}} {{bboxMeta.ratio}}</span></span>
          <span v-else-if="bboxMeta.stability === 'unstable'" class="sm-bad" :title="t('bbox_info_unstable_tip')"><bird-icon name="alert-triangle" :size="11"></bird-icon> {{t('bbox_info_unstable')}}<span v-if="bboxMeta.recConf" class="sm-dim"> · {{bboxMeta.recConf}} {{bboxMeta.ratio}}</span></span>
          <span v-else-if="bboxMeta.stability === 'inconclusive'" class="sm-dim" :title="t('bbox_info_inconclusive_tip')"><bird-icon name="help-circle" :size="11"></bird-icon> {{t('bbox_info_inconclusive')}}</span>
        </div>
        </div>
        </div>
      </div>
      <button type="button" class="btn btn-icon btn-quiet" @click="close" :title="t('close')" :aria-label="t('close')" data-testid="spectro-close"><bird-icon name="x" :size="18"></bird-icon></button>
    </div>

    <div class="sm-body">
    <div class="sm-stage">
      <div ref="plot" class="sm-plot" data-testid="spectro-plot"
           @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp"
           @pointerleave="probe = null"
           @wheel="onWheel" @dblclick="resetZoom">
        <canvas ref="canvas" class="sm-canvas"></canvas>
        <div v-if="windowShade" class="sm-shade" :style="{left:0, width: windowShade.leftW+'%'}"></div>
        <div v-if="windowShade" class="sm-shade" :style="{left: windowShade.rightX+'%', right:0}"></div>
        <div v-if="windowShade && windowShade.rightX > windowShade.leftW + 8" class="sm-window-label" data-testid="spectro-model-window"
             :style="{'--l': windowShade.leftW+'%'}" :title="t('spectro_model_window_tip')">{{t('spectro_model_window')}}</div>
        <div v-if="bandBox" class="sm-band" :style="bandBox">
          <span>{{t('freq_expected')}} {{bandLabel}}</span>
        </div>
        <div v-if="bboxBox" class="sm-bbox" :style="bboxBox"></div>
        <div v-if="hasLoop" class="sm-loop" :class="{active: loopActive}"
             :style="loopBox"><i data-edge="start"></i><i data-edge="end"></i></div>
        <div v-if="duration && cursorX >= 0 && cursorX <= 100" class="sm-cursor" :style="{left: cursorX+'%'}"></div>
        <div class="sm-faxis" aria-hidden="true">
          <span v-for="tk in freqTicks" :key="'f'+tk.v" :style="{top: tk.y+'%'}">{{tk.label}}</span>
          <span class="sm-faxis-unit">kHz</span>
        </div>
        <div v-if="cleanMode !== 'off' && !processing" class="sm-badge">
          <bird-icon name="sparkles" :size="11"></bird-icon> {{cleanMode === 'advanced' ? t('spectro_clean_advanced') : t('spectro_clean_quick')}}
        </div>
        <div v-if="(loading || processing) && !audioMissing" class="sm-msg">{{processing ? t('audio_cleaning') : t('loading')}}</div>
        <div v-if="audioMissing" class="sm-msg sm-missing"><bird-icon name="alert-triangle" :size="20"></bird-icon> {{t('audio_not_found')}}</div>
        <div v-else-if="loadError" class="sm-msg sm-missing"><bird-icon name="alert-triangle" :size="20"></bird-icon> {{t('audio_unavailable')}}</div>
      </div>
      <sound-trace :sound="traced" :t0="view.t0" :t1="view.t1" class="sm-pick"
                   @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp" @wheel="onWheel" @dblclick="resetZoom">
        <div v-if="hasLoop" class="sm-loop" :class="{active: loopActive}" :style="loopBox"><i data-edge="start"></i><i data-edge="end"></i></div>
        <div v-if="windowShade" class="sm-shade" :style="{left:0, width: windowShade.leftW+'%'}"></div>
        <div v-if="windowShade" class="sm-shade" :style="{left: windowShade.rightX+'%', right:0}"></div>
        <div v-if="duration && cursorX >= 0 && cursorX <= 100" class="sm-cursor" :style="{left: cursorX+'%'}"></div>
      </sound-trace>
      <div v-if="traceOn && traced" class="sm-trace-band" :title="t('trace_tip')">{{traceBand}}</div>
      <div class="sm-taxis" aria-hidden="true">
        <span v-for="tk in timeTicks" :key="'t'+tk.v" :style="{left: tk.x+'%'}">{{tk.label}}</span>
      </div>
      <div v-if="scale" class="sm-scale" :title="t('spectro_scale_tip')" data-testid="spectro-scale">
        <span class="sm-scale-name">{{t('spectro_scale')}}</span>
        <div class="sm-scale-bar" role="img" :aria-label="t('spectro_scale_tip')" :style="{background: dbColors}">
          <i v-if="probe" class="sm-scale-at" :style="{'--p': probe.p+'%'}"></i>
          <span v-for="k in dbTicks" :key="k.v" :style="{'--p': k.p+'%'}">{{k.label}}</span>
        </div>
      </div>
      <div v-if="probe" class="sm-probe" data-testid="spectro-probe">{{probe.s}} · {{probe.f}}<b v-if="probe.db"> · {{probe.db}}</b></div>
    </div>

    <div class="sm-bar">
      <div class="sm-play">
        <button type="button" class="btn btn-primary btn-play" @click="togglePlay" :disabled="!duration" :title="isPlaying ? t('td_pause') : t('play')" :aria-label="isPlaying ? t('td_pause') : t('play')" data-testid="spectro-play"><bird-icon :name="isPlaying ? 'pause' : 'play'" :size="18"></bird-icon></button>
        <span class="sm-time">{{timeLabel}}<span v-if="speed !== 1" class="sm-dim"> · {{speed===0.5 ? '×½' : '×¼'}}</span></span>
        <button v-if="hasLoop" type="button" class="btn btn-sm" @click="clearLoop" :title="t('spectro_loop_clear')" :aria-label="t('spectro_loop_clear')" data-testid="spectro-loop-clear"><bird-icon name="repeat" :size="13"></bird-icon> {{loopLabel}} <bird-icon name="x" :size="13"></bird-icon></button>
        <button v-if="modal.sciName && duration" type="button" class="btn btn-sm" @click="compare" :aria-expanded="comparing" data-testid="reference-open"><bird-icon name="git-compare" :size="14"></bird-icon> {{t('ref_open')}}</button>
      </div>
      <div class="sm-group">
        <span class="sm-label" :title="t('spectro_speed_tip')">{{t('spectro_speed')}}</span>
        <span class="seg seg-sm" role="group" :aria-label="t('spectro_speed')"><button v-for="s in speeds" :key="s" type="button" :aria-pressed="speed===s" @click="setSpeed(s)" :title="t('spectro_speed_tip')" :data-testid="'spectro-speed-'+s">{{s===1 ? '×1' : s===0.5 ? '×½' : '×¼'}}</button></span>
      </div>
      <div class="sm-group">
        <a :href="audioUrl" :download="downloadName" class="btn btn-sm" :title="t('spectro_dl_original_tip')"><bird-icon name="download" :size="13"></bird-icon> MP3</a>
        <button type="button" class="btn btn-sm" @click="downloadListened" :disabled="!duration || preparingDl" :title="t('spectro_dl_listened_tip')" data-testid="spectro-dl-listened"><bird-icon name="download" :size="13"></bird-icon> {{t('spectro_dl_listened')}}</button>
      </div>
    </div>

    <div v-if="saidLines.length" class="sm-bar sm-said" data-testid="spectro-answers">
      <span class="sm-label">{{t('ans_title')}}</span>
      <ol>
        <li v-for="(a, i) in saidLines" :key="i"><span class="sc-done" :class="a.status">{{a.text}}</span> <time>{{a.when}}</time><span v-if="a.more" class="sm-dim">{{a.more}}</span></li>
      </ol>
    </div>

    <reference-sound v-if="modal.sciName && duration" ref="reference" :opener="false" :rate="speed" :key="modal.fileName" :sci="modal.sciName" :com="modal.speciesName" :date="modal.date || ''" :span="view.t1 - view.t0" :f0="view.f0" :f1="view.f1"
                     :own="playOnce" :level="ownLevel" :marks="modal.marks" @play="isPlaying && stopPlay()" @heard="heardReference"></reference-sound>

    <div class="sm-bar">
      <div class="sm-group">
        <span class="sm-label">{{t('spectro_zoom')}}</span>
        <button type="button" class="btn btn-sm btn-icon" @click="zoomOut" :disabled="!duration" :title="t('spectro_zoom_out')" :aria-label="t('spectro_zoom_out')"><bird-icon name="zoom-out" :size="14"></bird-icon></button>
        <button type="button" class="btn btn-sm btn-icon" @click="zoomIn" :disabled="!duration" :title="t('spectro_zoom_in')" :aria-label="t('spectro_zoom_in')" data-testid="spectro-zoom-in"><bird-icon name="zoom-in" :size="14"></bird-icon></button>
        <button type="button" class="btn btn-sm" @click="zoomToLoop" :disabled="!hasLoop" :aria-pressed="onLoop" data-testid="spectro-zoom-loop" :title="t('spectro_zoom_loop_tip')">{{t('spectro_zoom_loop')}}</button>
        <button v-if="speciesFreqRange" type="button" class="btn btn-sm" @click="freqBand" :aria-pressed="freqIsBand" data-testid="spectro-freq-band" :title="t('spectro_freq_band_tip')">{{t('spectro_freq_band')}}</button>
        <button v-if="topKHz > 12" type="button" class="btn btn-sm" :aria-pressed="freqIsAll" @click="freqAll" data-testid="spectro-freq-all">0–{{topKHz}} kHz</button>
        <button type="button" class="btn btn-sm" @click="resetZoom" :disabled="!duration" :aria-pressed="!!duration && !zoomed" :title="t('spectro_zoom_reset_tip')" data-testid="spectro-zoom-reset">{{t('spectro_zoom_reset')}}</button>
      </div>
      <div class="sm-group">
        <button type="button" class="chip" :aria-pressed="background" @click="toggleBackground" :title="t('spectro_background_tip')" data-testid="spectro-background">{{t('spectro_background')}}</button>
        <button type="button" class="chip" :aria-pressed="negative" @click="setNegative(!negative)" :title="t('spectro_negative_tip')" data-testid="spectro-negative">{{t('spectro_negative')}}</button>
        <button type="button" class="chip" :aria-pressed="traceOn" @click="setTrace(!traceOn)" :title="t('trace_tip')" data-testid="spectro-trace">{{t('trace_name')}}</button>
        <button v-if="win" type="button" class="chip" :aria-pressed="showWindow" @click="toggleWindow" :title="t('spectro_model_window_tip')">{{t('spectro_model_window')}}</button>
        <button type="button" class="chip" :aria-pressed="bboxEnabled" @click="toggleBbox" :title="t('bbox_toggle_title')">{{t('bbox_on')}}</button>
        <button v-if="speciesFreqRange" type="button" class="chip" :aria-pressed="freqOverlayOn" @click="toggleFreqOverlay" :title="freqOverlayOn ? t('freq_hide') : t('freq_show')" data-testid="spectro-modal-freq-toggle">{{t('freq_expected')}}</button>
      </div>
    </div>

    <div class="sm-bar">
      <p class="sm-hint">{{t('spectro_filters_hint')}}</p>
      <div class="sm-filters">
      <div class="sm-filter">
        <span class="sm-label"><bird-icon name="volume-2" :size="13"></bird-icon> {{t('spectro_gain')}}</span>
        <span class="seg seg-sm seg-wrap" role="group" :aria-label="t('spectro_gain')"><button v-for="g in gainOpts" :key="g" type="button" :aria-pressed="filters.gain===g" @click="setFilter('gain',g)">{{g===0?t('td_none'):'+'+g+' dB'}}</button></span>
      </div>
      <div class="sm-filter">
        <span class="sm-label"><bird-icon name="sparkles" :size="13"></bird-icon> {{t('audio_clean_btn')}}</span>
        <div class="sm-group">
        <span class="seg seg-sm seg-wrap" role="group" :aria-label="t('audio_clean_btn')"><button type="button" :aria-pressed="cleanMode==='off'" @click="setCleanMode('off')" :disabled="processing">{{t('td_none')}}</button><button type="button" :aria-pressed="cleanMode==='quick'" @click="setCleanMode('quick')" :disabled="processing || !duration" :title="t('spectro_clean_quick_tip')" data-testid="spectro-clean-quick">{{t('spectro_clean_quick')}}</button><button v-if="advancedAvailable" type="button" :aria-pressed="cleanMode==='advanced'" @click="setCleanMode('advanced')" :disabled="processing || !duration" :title="t('spectro_clean_advanced_tip')" data-testid="spectro-clean-advanced">{{t('spectro_clean_advanced')}}</button></span>
        <label v-if="cleanMode !== 'off'" class="sm-force"><span class="sm-label">{{t('spectro_clean_strength')}}</span>
          <input type="range" min="0.2" max="1.0" step="0.05" v-model.number="cleanStrength" @change="onStrengthChange" :aria-label="t('spectro_clean_strength')" class="range"><b>{{Math.round(cleanStrength*100)}} %</b></label>
        <span v-if="cleanError" class="sm-warn" role="alert">{{cleanError}}</span>
        </div>
      </div>
      <div class="sm-filter">
        <span class="sm-label"><bird-icon name="arrow-up" :size="13"></bird-icon> {{t('spectro_highpass')}}</span>
        <span class="seg seg-sm seg-wrap" role="group" :aria-label="t('spectro_highpass')"><button v-for="h in hpOpts" :key="h" type="button" :aria-pressed="filters.highpass===h" @click="setFilter('highpass',h)">{{h===0?t('td_none'):h>=1000?(h/1000)+' kHz':h+' Hz'}}</button></span>
      </div>
      <div class="sm-filter">
        <span class="sm-label"><bird-icon name="arrow-down" :size="13"></bird-icon> {{t('spectro_lowpass')}}</span>
        <span class="seg seg-sm seg-wrap" role="group" :aria-label="t('spectro_lowpass')"><button v-for="l in lpOpts" :key="l" type="button" :aria-pressed="filters.lowpass===l" @click="setFilter('lowpass',l)">{{l===0?t('td_none'):l>=1000?(l/1000)+' kHz':l+' Hz'}}</button></span>
      </div>
      </div>
      <p class="sm-hint sm-keys">{{t('spectro_freq_wheel')}} · {{t('spectro_keys_hint')}}</p>
    </div>
    </div>
  </div>
</div>`
  };

  BIRDASH._SpectroModal = SpectroModal;

})(Vue, window.BIRDASH, window.BIRDASH_UTILS);
