/**
 * <method-journal>: how the station listens and decides, and each change with
 * its date (GET /api/method, server/lib/method.js), on the Quality page.
 *
 * BIRDASH.settingTexts(t, lang) → { label, change }: the settings of the engine
 * and of the microphone in words, also used by the page Models.
 *
 * Must be loaded AFTER bird-vue-core.js.
 */
(function (Vue, BIRDASH, U, BIRD_CONFIG) {
  'use strict';
  const { ref, computed, onMounted } = Vue;
  const NB = '\u00a0', FIRST = 8;
  const SECONDS = ['merge_gap', 'pause', 'overlap', 'recording'];
  const SHARES = ['birdnet_confidence', 'perch_confidence', 'perch_min_margin', 'perch_standalone', 'birdnet_echo', 'birdnet3_confidence', 'birdnet3_sf_thresh', 'birdnet3_echo', 'birdnet3_standalone', 'pause_bypass', 'voices', 'dogs', 'denoise'];
  const HERTZ = ['highpass', 'lowpass', 'rate'], OFF = ['highpass', 'lowpass', 'denoise', 'even', 'voices', 'dogs'];
  // Changes told without values: what they mean is in the sentence.
  const PLAIN = ['perch_names', 'pause_shared', 'perch_range', 'rules'];
  const LISTS = ['include', 'exclude'];     // an empty list limits nothing: left out
  // What holds now, in this order.
  const NOW = ['version', 'microphone', 'channels', 'rate', 'volume', 'highpass', 'lowpass', 'denoise', 'even', 'recording', 'voices', 'dogs', 'include', 'exclude', 'zone'];

  function settingTexts(t, lang) {
    const num = (v, d = 1) => Number(v).toLocaleString(lang.value, { maximumFractionDigits: d });
    function value(k, v) {
      if (v === null || v === undefined) return t('mo_v_none');
      if (k.startsWith('model:')) return String(v);
      if (k === 'primary' || k === 'secondary') return BIRDASH.shortModel(v) === 'BirdNET' ? BIRDASH.detectorName('birdnet') : BIRDASH.shortModel(v);
      if (OFF.includes(k) && !v) return t('me_off');
      if (k === 'even') return t('me_on');
      if (SHARES.includes(k)) return num(v * 100) + U.percentSign(lang.value);
      if (SECONDS.includes(k)) return num(v) + NB + 's';
      if (HERTZ.includes(k)) return num(v, 0) + NB + 'Hz';
      if (k === 'volume') return (v > 0 ? '+' : '') + num(v) + NB + 'dB';
      return typeof v === 'number' ? v.toLocaleString(lang.value) : String(v);
    }
    const label = k => {
      if (k.startsWith('model:')) return t('me_k_model', { name: BIRDASH.shortModel(k.slice(6)) });
      const own = t('me_k_' + k), engine = t('mo_k_' + k);
      return own !== 'me_k_' + k ? own : engine !== 'mo_k_' + k ? engine : k;
    };
    const change = c => (c.key === 'place' ? t('me_place') : PLAIN.includes(c.key) || !('from' in c) ? label(c.key) : t('mo_change', { name: label(c.key), from: value(c.key, c.from), to: value(c.key, c.to) }));
    return { label, value, change };
  }

  BIRDASH._MethodJournal = {
    setup() {
      const { lang, t } = BIRDASH.useI18n(), { fmtDateTime } = BIRDASH.useFormat(), { label, value, change } = settingTexts(t, lang);
      const data = ref(null), failed = ref(false), all = ref(false);
      async function load() {
        failed.value = false;
        try { const r = await fetch(BIRD_CONFIG.apiUrl + '/method'); if (!r.ok) throw new Error('HTTP ' + r.status); data.value = await r.json(); } catch (e) { console.error('[method]', e); failed.value = true; }
      }
      const now = computed(() => (data.value.now ? NOW.filter(k => data.value.now[k] !== undefined && (!LISTS.includes(k) || data.value.now[k])).map(k => ({ k, label: label(k), value: value(k, data.value.now[k]) })) : []));
      const models = computed(() => (data.value.now && data.value.now.models) || []);
      const shown = computed(() => (all.value ? data.value.list : data.value.list.slice(0, FIRST)));
      onMounted(load);
      return { t, data, failed, load, all, now, models, shown, change, fmtDateTime, shortModel: BIRDASH.shortModel, FIRST };
    },
    template: `
<details class="card ql-fold" data-testid="method">
  <summary class="card-title">{{t('me_title')}}</summary>
  <p class="card-hint">{{t('me_sub')}}</p>
  <load-failed v-if="failed" @retry="load"></load-failed>
  <template v-else-if="data">
    <dl v-if="now.length" class="me-now" data-testid="method-now">
      <template v-for="x in now" :key="x.k"><dt>{{x.label}}</dt><dd>{{x.value}}</dd></template>
      <template v-for="m in models" :key="m.name"><dt>{{t('me_k_model', {name: shortModel(m.name)})}}</dt><dd><code>{{m.sha}}</code></dd></template>
      <dt>{{t('me_station')}}</dt><dd><code data-testid="method-station">{{data.station}}</code></dd>
    </dl>
    <h3 class="me-h">{{t('me_changes')}}</h3>
    <ol class="me-log">
      <li v-for="(x, i) in shown" :key="x.at + i" data-testid="method-change"><time>{{fmtDateTime(x.at)}}</time><span>{{x.begins ? t('me_begins') : x.changes.map(change).join(' ')}}</span></li>
    </ol>
    <button v-if="!all && data.list.length > FIRST" type="button" class="btn btn-sm ql-more" @click="all = true" data-testid="method-more">{{t('me_all', {n: data.list.length})}}</button>
  </template>
</details>`,
  };
  BIRDASH.settingTexts = settingTexts;
})(Vue, window.BIRDASH, window.BIRDASH_UTILS, BIRD_CONFIG);
