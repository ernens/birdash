/**
 * The model on trial (Models page): what BirdNET V3 would have kept next to
 * the station's own detections, over the same recordings. GET /api/trial.
 */
(function (Vue, BIRDASH, BIRD_CONFIG) {
  'use strict';
  const { ref, computed, onMounted, onUnmounted, nextTick } = Vue;
  const SCORES = [0.5, 0.65, 0.8], KINDS = ['both', 'trial', 'station'], FEW = 14, ROWS = 12;

  const ModelTrial = {
    setup() {
      const { lang, t } = BIRDASH.useI18n(), { spName } = BIRDASH.useSpeciesNames(), { fmtDate, photoUrl, shortModel } = BIRDASH;
      const data = ref(null), conf = ref(null), kind = ref('all'), all = ref(false), open = ref(null), songs = ref(null), busy = ref(false), error = ref(''), root = ref(null), blind = ref(false);
      let timer = 0, asked = 0;
      const NB = '\u00a0';
      const fmtN = n => Number(n || 0).toLocaleString(lang.value);
      const fmtP = n => Number(n || 0).toLocaleString(lang.value, { maximumFractionDigits: 0 }) + window.BIRDASH_UTILS.percentSign(lang.value);
      const get = async (path, o) => { const r = await fetch(BIRD_CONFIG.apiUrl + path, o); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };

      async function load() {
        const my = ++asked; clearTimeout(timer);
        try {
          const d = await get('/trial' + (conf.value ? '?conf=' + conf.value : ''));
          if (my !== asked) return;
          data.value = d; if (!conf.value) conf.value = SCORES.includes(d.conf) ? d.conf : 0.65;
        } catch (e) { console.error('[trial]', e); }
        if (data.value && data.value.on && !document.hidden) timer = setTimeout(load, 60000);
      }
      const setConf = c => { conf.value = c; open.value = songs.value = null; load(); };
      const R = computed(() => data.value && data.value.result);
      const shown = computed(() => !!(data.value && (data.value.on || (R.value && R.value.recordings))));
      const name = computed(() => shortModel((R.value && R.value.heardBy) || data.value.model));
      const list = computed(() => R.value.species.filter(s => kind.value === 'all' || s[kind.value]).sort((a, b) => (kind.value === 'all' ? 0 : b[kind.value] - a[kind.value])));
      const rows = computed(() => (all.value ? list.value : list.value.slice(0, ROWS)));
      const pick = k => { kind.value = kind.value === k ? 'all' : k; all.value = false; open.value = null; };
      const state = computed(() => {
        const e = data.value.engine;
        if (!data.value.on) return t('tr_over');
        if (!e) return t('tr_starting');
        if (e.error) return t('tr_error', { error: String(e.error).replace(/[.\s]+$/, '') });
        return e.skipped ? t('tr_behind', { n: fmtN(e.skipped) }) : e.seconds ? t('tr_running', { s: Number(e.seconds).toLocaleString(lang.value, { maximumFractionDigits: 1 }) }) : t('tr_starting');
      });
      const failed = computed(() => !!(data.value && data.value.on && data.value.engine && data.value.engine.error));
      async function toggle(s) {
        if (open.value === s.sci) { open.value = null; return; }
        open.value = s.sci; songs.value = null; error.value = '';
        try { const d = await get(`/trial/songs?sci=${encodeURIComponent(s.sci)}&conf=${conf.value}`); if (open.value === s.sci) songs.value = d; } catch (e) { error.value = e.message; }
      }
      const listen = x => BIRDASH.openSpectroModal({ fileName: x.file, speciesName: spName(x.com, x.sci), sciName: x.sci, confidence: x.conf, date: x.date, time: x.time,
        audioUrl: x.own ? undefined : `${BIRD_CONFIG.audioUrl}/Trial/${encodeURIComponent(x.date)}/${encodeURIComponent(x.file)}` });
      async function judge(s, x, verdict) {
        const v = x.verdict === verdict ? '' : verdict;
        busy.value = true; error.value = '';
        try {
          await get('/trial/judge', { method: 'POST', headers: { 'Content-Type': 'application/json', ...BIRDASH.authHeaders() }, body: JSON.stringify({ date: x.date, time: x.time, sci: x.sci, verdict: v }) });
          for (const [w, d] of [[x.verdict, -1], [v, 1]]) if (w) { s[w] += d; R.value[w] += d; }
          x.verdict = v;
        } catch (e) { error.value = e.message; }
        busy.value = false;
      }
      const again = () => { if (!document.hidden) load(); };
      onMounted(async () => {
        document.addEventListener('visibilitychange', again);
        await load();
        if (location.hash === '#trial') nextTick(() => root.value && root.value.scrollIntoView({ block: 'start' }));
      });
      onUnmounted(() => { clearTimeout(timer); document.removeEventListener('visibilitychange', again); });
      return { t, SCORES, KINDS, FEW, ROWS, data, conf, kind, all, open, songs, busy, error, root, blind, R, shown, name, list, rows, state, failed, fmtN, fmtP, fmtDate, photoUrl, spName, setConf, pick, toggle, listen, judge };
    },
    template: `
    <div v-if="shown" id="trial" ref="root" class="card tr" data-testid="trial">
      <div class="card-title"><bird-icon name="flask-conical" :size="14"></bird-icon> {{t('tr_title', {name})}}</div>
      <div class="card-hint">{{t('tr_what', {name})}} <span data-testid="trial-state">{{state}}</span></div>
      <p v-if="(!R || !R.recordings) && !failed" class="card-hint mo-last" data-testid="trial-waiting">{{t('tr_wait')}}</p>
      <template v-if="R && R.recordings">
        <div class="mo-row">
          <span>{{t('tr_from', {name})}}</span>
          <span class="seg" role="group" :aria-label="t('tr_from', {name})"><button v-for="c in SCORES" :key="c" type="button" :aria-pressed="conf === c" @click="setConf(c)" data-testid="trial-score" :data-score="c">{{fmtP(c * 100)}}</button></span>
        </div>
        <div class="mo-sub">{{t('tr_basis', {n: fmtN(R.recordings), h: fmtN(Math.round(R.hours)), from: fmtDate(R.from), to: fmtDate(R.to), th: fmtP(data.shown * 100)})}}</div>
        <div v-if="R.days < FEW" class="note note-warn" data-testid="trial-short">{{t('tr_short', {n: FEW})}}</div>
        <div class="mo-tiles">
          <button v-for="k in KINDS" :key="k" type="button" class="kpi-card kpi-card--filter" :class="{'is-active': kind === k}" :aria-pressed="kind === k" @click="pick(k)" data-testid="trial-tile" :data-kind="k"><span class="kpi-value">{{fmtN(R.songs[k])}}</span><span class="kpi-label"><i class="mo-dot" :class="'tr-' + k"></i>{{t('tr_k_' + k, {name})}}</span><small>{{t('tr_k_' + k + '_d', {name})}}</small></button>
        </div>
        <blind-listen :conf="conf" :name="name" @open="blind = $event"></blind-listen>
        <template v-if="!blind">
        <div class="sub-title">{{t('tr_by_species')}}</div>
        <p class="mo-sub" data-testid="trial-verdicts">{{R.right + R.wrong ? t('tr_judged', {right: fmtN(R.right), wrong: fmtN(R.wrong), p: fmtP(R.right / (R.right + R.wrong) * 100)}) : t('tr_judge_hint', {name})}}</p>
        <div v-for="s in rows" :key="s.sci" class="tr-sp" data-testid="trial-row" :data-sci="s.sci">
          <div class="tr-line">
            <div class="mo-ph"><bird-img :src="photoUrl(s.sci, 160)" :alt="spName(s.com, s.sci)" blur-fill></bird-img></div>
            <div class="mo-n">{{spName(s.com, s.sci)}}</div>
            <span class="mo-split" :title="KINDS.map(k => t('tr_k_' + k, {name}) + ' : ' + fmtN(s[k])).join(' · ')"><i v-for="k in KINDS" :key="k" :class="'tr-' + k" :style="{width: s[k] / (s.both + s.trial + s.station) * 100 + '%'}"></i></span>
            <span class="mo-d">{{t('tr_row', {both: fmtN(s.both), trial: fmtN(s.trial), station: fmtN(s.station)})}}</span>
            <button v-if="s.trial" type="button" class="btn btn-sm" :aria-expanded="open === s.sci" @click="toggle(s)" data-testid="trial-open"><bird-icon name="headphones" :size="13"></bird-icon> {{t('tr_listen', {n: fmtN(s.trial)})}}</button><span v-else></span>
          </div>
          <div v-if="open === s.sci" class="tr-songs" data-testid="trial-songs">
            <div v-if="!songs && !error" class="card-hint">…</div>
            <template v-else-if="songs">
              <div v-for="x in songs.songs" :key="x.date + x.time" class="tr-song" data-testid="trial-song">
                <span>{{fmtDate(x.date)}} {{x.time.slice(0, 5)}}</span><b>{{fmtP(x.conf * 100)}}</b>
                <button type="button" class="btn btn-icon btn-sm" :disabled="!x.file" :title="t(x.file ? 'rr_listen_spectro' : 'tr_no_sound')" :aria-label="t('rr_listen_spectro')" @click="listen(x)" data-testid="trial-play"><bird-icon name="play" :size="13"></bird-icon></button>
                <span class="seg" role="group" :aria-label="t('tr_verdict')"><button type="button" :aria-pressed="x.verdict === 'right'" :disabled="busy" @click="judge(s, x, 'right')" data-testid="trial-right">{{t('tr_right')}}</button><button type="button" :aria-pressed="x.verdict === 'wrong'" :disabled="busy" @click="judge(s, x, 'wrong')" data-testid="trial-wrong">{{t('tr_wrong')}}</button></span>
              </div>
              <div v-if="songs.total > songs.songs.length" class="card-hint">{{t('tr_surest', {n: fmtN(songs.songs.length), total: fmtN(songs.total)})}}</div>
            </template>
            <p v-if="error" class="note note-bad" role="alert">{{error}}</p>
          </div>
        </div>
        <button v-if="!all && list.length > ROWS" type="button" class="btn btn-sm mo-more" @click="all = true" data-testid="trial-more">{{t('ql_sp_more', {n: fmtN(list.length)})}}</button>
        </template>
        <div class="mo-notes">{{t('tr_note', {name})}} <a href="settings.html#detection">{{t('tr_settings')}}</a></div>
      </template>
    </div>`,
  };
  BIRDASH._ModelTrial = ModelTrial;
})(Vue, BIRDASH, BIRD_CONFIG);
