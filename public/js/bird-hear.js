/**
 * One sound, one answer: the rows of the pages Share and Report in which
 * somebody listens, then says what the bird is.
 *
 *   BIRDASH.useHearing()  { keyOf, heard, playing, play(o), look(o), stop };
 *                         o: { date, time, sci, com, conf, file }. `heard` holds
 *                         the keys of the songs played or looked at here
 *   <hear-answers :o :heard tid :again>  the four answers, closed until the sound
 *                         was heard. again: a song already answered. Emits
 *                         `answered` ({ o, status, bird }), `undone` (o), and
 *                         `failed` when the answer was not saved. The page reads
 *                         its data again on `birdash:review-changed` (judge()).
 *
 * Must be loaded AFTER bird-vue-core.js and bird-other.js.
 */
(function (Vue, BIRDASH) {
  'use strict';
  const { ref, reactive } = Vue;
  const ANSWERS = [{ st: 'confirmed', cls: 'btn-yes', icon: 'check', label: 'review_confirm' }, { st: 'doubtful', cls: '', icon: '', label: 'bl_unsure' }, { st: 'rejected', cls: 'btn-no', icon: 'x', label: 'review_reject' }];
  const keyOf = o => `${o.date}|${o.time}|${o.sci}`;

  BIRDASH.useHearing = () => {
    const { spName } = BIRDASH.useSpeciesNames(), heard = reactive(new Set());
    const { playing, play: start, stop } = BIRDASH.useClip({ onHeard: k => heard.add(k) });
    const play = o => start(keyOf(o), o.file);
    function look(o) {
      stop(); heard.add(keyOf(o));
      BIRDASH.openSpectroModal({ fileName: o.file, speciesName: spName(o.com, o.sci), sciName: o.sci, confidence: o.conf, date: o.date, time: o.time });
    }
    return { keyOf, heard, playing, play, look, stop };
  };

  BIRDASH._HearAnswers = {
    props: { o: { type: Object, required: true }, heard: { type: Boolean, default: false }, disabled: { type: Boolean, default: false }, again: { type: Boolean, default: false }, tid: { type: String, required: true } },
    emits: ['answered', 'undone', 'failed'],
    setup(p, { emit }) {
      const { t } = BIRDASH.useI18n(), { spName } = BIRDASH.useSpeciesNames(), busy = ref(false);
      const send = (o, st, onward, bird) => BIRDASH.judge([{ date: o.date, time: o.time, sci_name: o.sci }], st, { onward, heard: bird });
      async function wait(run) { busy.value = true; try { await run(); } catch (e) { console.error('[hear]', e); emit('failed'); } finally { busy.value = false; } }
      const answer = (o, st, bird) => wait(async () => {
        await send(o, st, !p.again && !bird, bird);
        BIRDASH.offerUndo(bird ? BIRDASH.otherBirdSaid(t, spName, o, bird) : t(st === 'doubtful' ? 'sh_unsure_done' : 'jd_' + st, { sp: spName(o.com, o.sci) }), () => wait(async () => { await send(o, 'unreviewed'); emit('undone', o); }));
        emit('answered', { o, status: st, bird });
      });
      async function other(o) { const bird = await BIRDASH.askOtherBird(o); if (bird) answer(o, 'rejected', bird); }
      return { t, ANSWERS, busy, answer, other };
    },
    template: `
<div class="hr-ans">
  <button type="button" class="btn btn-sm" :disabled="busy || disabled || !o.file" @click="other(o)" :data-testid="tid + '-other'"><bird-icon name="repeat" :size="13"></bird-icon> {{t('ob_button')}}</button>
  <button v-for="a in ANSWERS" :key="a.st" type="button" class="btn btn-sm" :class="a.cls" :disabled="busy || disabled || !heard" :title="heard ? '' : t('sh_hear_first')" @click="answer(o, a.st)" :data-testid="tid + '-' + a.st"><bird-icon v-if="a.icon" :name="a.icon" :size="13"></bird-icon> {{t(a.label)}}</button>
</div>`,
  };
})(Vue, window.BIRDASH);
