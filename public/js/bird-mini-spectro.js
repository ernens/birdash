/**
 * bird-mini-spectro.js — a small spectrogram drawn from the sound itself.
 *
 *   <canvas v-mini-spectro="fileName" width="600" height="90"></canvas>
 *   <canvas v-mini-spectro="{ file, url }">   a clip that is not at its usual
 *                                             address (the trash)
 *
 * Only for the canvases on screen, one at a time: the pictures stored next to
 * the clips weigh up to 1.5 MB each, the sound about 100 KB. Used by the
 * recordings and the Purge page.
 */
(function (BIRDASH, U) {
  'use strict';
  if (!BIRDASH || !U) return;
  const queue = [];
  let busy = false;
  function next() {
    if (busy) return;
    const job = queue.shift();
    if (!job) return;
    busy = true;
    const { el, file } = job;
    (async () => {
      try {
        if (el.dataset.file !== file || !el.isConnected) return;
        const { pcm, sr } = await BIRDASH.fetchAndDecodeAudio(el.dataset.url || BIRDASH.buildAudioUrl(file));
        if (el.dataset.file !== file) return;
        const spec = U.computeSpectrogram(pcm, sr, { maxHz: 12000 });
        if (spec) U.drawSpectrogramView(spec, el, { f0: 0, f1: 12000 });
        el.dataset.drawn = file;
      } catch (e) { el.dataset.drawn = 'error'; }
      finally { busy = false; setTimeout(next, 30); }
    })();
  }
  const seen = typeof window.IntersectionObserver === 'function' ? new window.IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      queue.push({ el: e.target, file: e.target.dataset.file });
      next();
    }
  }, { rootMargin: '200px' }) : null;
  function watch(el, value) {
    const file = value && typeof value === 'object' ? value.file : value;
    if (!file || el.dataset.file === file) return;
    el.dataset.file = file;
    el.dataset.url = (value && typeof value === 'object' && value.url) || '';
    el.getContext('2d').clearRect(0, 0, el.width, el.height);
    if (seen) { seen.unobserve(el); seen.observe(el); }
  }
  const register = BIRDASH.registerComponents;
  BIRDASH.registerComponents = function (app) {
    app.directive('mini-spectro', {
      mounted(el, b) { watch(el, b.value); },
      updated(el, b) { watch(el, b.value); },
      unmounted(el) { if (seen) seen.unobserve(el); },
    });
    return register(app);
  };
})(window.BIRDASH, window.BIRDASH_UTILS);
