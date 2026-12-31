/**
 * bird-restore.js — « Go back to a copy »: Settings > Backup, and rescue.html
 * when the database no longer opens. Must be loaded AFTER bird-vue-core.js.
 *
 * `state` is the `restore` of GET /api/backup-health; the page keeps asking for
 * it and is told by `look` when something has just been started.
 */
(function (Vue, BIRDASH) {
  'use strict';
  const { ref, computed, onMounted } = Vue;
  const API = BIRD_CONFIG.apiUrl;

  /** { code, detail, field } → a sentence. */
  function backupErrText(t, e) {
    if (!e || !e.code) return (e && (e.detail || e.message || e.error)) || '';
    const key = 'bkp_err_' + e.code, txt = t(key, { detail: e.field ? t('bkp_f_' + e.field) : (e.detail || '') });
    return txt === key ? (e.detail || e.code) : txt;
  }

  const BirdRestore = {
    name: 'BirdRestore',
    props: {
      state: { type: Object, default: null },
      disabled: Boolean,
      answersOnly: Boolean,       // birdash.db alone: the detections stay
      listNow: Boolean,           // rescue.html: a copy put back earlier did not settle this trouble
    },
    emits: ['look'],
    setup(props, { emit }) {
      const { t } = BIRDASH.useI18n(), fmt = BIRDASH.useFormat();
      const started = ref(null);     // what was just asked, until the station says so itself
      const rst = computed(() => started.value || props.state || { state: 'idle' });
      const rstBusy = computed(() => ['checking', 'restoring'].includes(rst.value.state));
      const rstCopies = ref(null), rstListing = ref(false), rstName = ref(''), rstError = ref(null), rstAway = ref(null), rstSettings = ref(false), rstSure = ref('');
      const fmtN = n => fmt.fmtNumber(n), fmtDateTime = fmt.fmtDateTime, fmtSize = fmt.fmtSize;
      const errText = e => backupErrText(t, e);

      /** Date and time in a copy's name: the station's own clock. */
      function rstDate(name) {
        const m = String(name || '').match(/-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)[.-]/);
        return m ? fmtDateTime(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`) : '';
      }
      const rstStations = computed(() => new Set((rstCopies.value || []).filter(c => !c.local).map(c => c.station)).size);
      const rstLabel = c => rstDate(c.name) + (c.local ? ' · ' + t('rst_local', { v: c.version }) : rstStations.value > 1 ? ' · ' + c.station : '');

      async function loadCopies() {
        rstListing.value = true; rstError.value = null; rstAway.value = null;
        try {
          const r = await fetch(API + '/backup-copies'), d = await r.json();
          if (!r.ok) throw d;
          rstCopies.value = d.copies; rstAway.value = d.error || null;
          rstName.value = rst.value.state === 'ready' ? rst.value.name : (d.copies[0] || {}).name || '';
        } catch (e) { rstError.value = e; }
        rstListing.value = false;
      }
      async function restoreDo(action) {
        rstError.value = null; rstSure.value = '';
        const name = action === 'run' ? rst.value.name : rstName.value;
        try {
          const r = await fetch(API + '/backup-restore', {
            method: 'POST', headers: BIRDASH.authHeaders(),
            body: JSON.stringify({ action, name, settings: action === 'run' && rstSettings.value, only: props.answersOnly ? 'birdash.db' : undefined }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw d;
          if (action !== 'forget') started.value = { state: action === 'check' ? 'checking' : 'restoring', step: 'connect', percent: 0, action, name };
          setTimeout(() => emit('look'), 1200);
        } catch (e) { rstError.value = e; }
      }
      Vue.watch(() => props.state && props.state.startedAt, () => { started.value = null; });

      const rstLoss = computed(() => rst.value.now && rst.value.info ? rst.value.now.detections - rst.value.info.detections : 0);
      const rstRows = computed(() => {
        const { info: b = {}, now: a } = rst.value, day = d => d ? fmt.fmtDate(d) : '';
        const one = (id, f) => ({ id, label: t('rst_r_' + id), now: a ? f(a) : '?', copy: f(b) });
        return [one('detections', x => fmtN(x.detections)), one('period', x => x.first ? day(x.first) + ' – ' + day(x.last) : ''),
          one('species', x => fmtN(x.species)), one('validations', x => x.validations === undefined ? '?' : fmtN(x.validations))];
      });
      onMounted(() => { if (props.listNow) loadCopies(); });
      return { t, rst, rstBusy, rstCopies, rstListing, rstName, rstError, rstAway, rstSettings, rstSure, rstDate, rstLabel, loadCopies, restoreDo, rstLoss, rstRows, fmtN, fmtDateTime, fmtSize, errText };
    },
    template: `
      <div class="card" data-testid="restore-card">
        <div class="card-title">{{t('rst_title')}}</div>

        <template v-if="rstBusy">
          <div class="bkp-state-title">{{t(rst.state === 'checking' ? 'rst_checking' : 'rst_running')}} <span class="bkp-muted" data-testid="restore-step">{{t('rst_step_' + (rst.step || 'connect'))}}</span></div>
          <div class="prog" role="progressbar" :aria-valuenow="rst.percent || 0" aria-valuemin="0" aria-valuemax="100" :style="{'--p': (rst.percent || 0) / 100}"><i></i></div>
          <p v-if="rst.state === 'restoring'" class="bkp-hint">{{t('rst_wait')}}</p>
        </template>

        <template v-else>
          <p v-if="rst.state === 'done' && !listNow" class="note note-good" role="status" data-testid="restore-done">{{rst.action === 'undo' ? t('rst_undone') : t('rst_done', {date: rstDate(rst.name)})}}</p>
          <div v-if="rst.state === 'failed'" class="note note-bad" role="alert" data-testid="restore-failed">
            <strong>{{t(rst.action === 'check' ? 'rst_check_failed' : rst.stuck ? 'rst_stuck' : rst.code === 'lost' ? 'rst_lost' : 'rst_failed', {path: rst.stuck})}}</strong> {{rst.code === 'lost' ? '' : errText(rst)}}
          </div>
          <div v-if="rst.undo" class="bkp-ask bkp-kept" data-testid="restore-undo">
            <span class="set-grow">{{t('rst_kept', {date: fmtDateTime(rst.undo.at), size: fmtSize(rst.undo.bytes)})}}</span>
            <template v-if="!rstSure">
              <button type="button" class="btn" @click="rstSure = 'undo'">{{t('rst_undo')}}</button>
              <button type="button" class="btn" @click="rstSure = 'forget'">{{t('rst_forget')}}</button>
            </template>
            <template v-else>
              <strong>{{t('rst_sure_' + rstSure)}}</strong>
              <button type="button" class="btn btn-danger" @click="restoreDo(rstSure)" data-testid="restore-sure">{{t('rst_' + rstSure)}}</button>
              <button type="button" class="btn" @click="rstSure = ''">{{t('cancel')}}</button>
            </template>
          </div>

          <p class="bkp-hint">{{t('rst_intro')}}</p>
          <button v-if="!rstCopies" type="button" class="btn" @click="loadCopies" :disabled="rstListing || disabled" data-testid="restore-list">{{rstListing ? t('rst_listing') : t('rst_list')}}</button>
          <p v-else-if="!rstCopies.length" class="bkp-hint">{{t('rst_none')}}</p>
          <div v-else class="bkp-field rst-pick">
            <label for="rst-copy">{{t('rst_copy')}}</label>
            <div class="bkp-ask">
              <select id="rst-copy" v-model="rstName" class="in" data-testid="restore-copy">
                <option v-for="c in rstCopies" :key="c.name" :value="c.name">{{rstLabel(c)}}</option>
              </select>
              <button type="button" class="btn" @click="restoreDo('check')" :disabled="!rstName || disabled" data-testid="restore-check">{{t('rst_check')}}</button>
            </div>
          </div>
          <p v-if="rstAway" class="bkp-warn" data-testid="restore-away">{{t('rst_away')}} {{errText(rstAway)}}</p>
          <p v-if="rstError" class="bkp-err" role="alert" data-testid="restore-error">{{errText(rstError)}}</p>

          <div v-if="rst.state === 'ready'" class="bkp-test is-ok" data-testid="restore-ready">
            <p><strong>{{t('rst_ready', {date: rstDate(rst.name)})}}</strong></p>
            <table class="rst-table">
              <thead><tr><td></td><th scope="col">{{t('rst_col_now')}}</th><th scope="col">{{t('rst_col_copy')}}</th></tr></thead>
              <tbody>
                <tr v-for="r in rstRows" :key="r.id"><th scope="row">{{r.label}}</th><td>{{r.now}}</td><td>{{r.copy}}</td></tr>
              </tbody>
            </table>
            <p v-if="!rst.now && !answersOnly" class="bkp-warn">{{t('rst_now_bad')}}</p>
            <p v-else-if="rstLoss > 0 && !answersOnly" class="bkp-warn" data-testid="restore-loss">{{t('rst_loss', {n: fmtN(rstLoss)})}}</p>
            <p v-if="rst.other" class="bkp-warn">{{t('rst_other', {station: rst.other})}}</p>
            <label v-if="rst.settings && !answersOnly" class="bkp-check">
              <input type="checkbox" v-model="rstSettings" data-testid="restore-settings">
              <span class="bkp-check-text">{{t('rst_settings')}}<small>{{t('rst_settings_sub')}}</small></span>
            </label>
            <p class="bkp-hint">{{t('rst_aside')}} {{t('rst_sounds')}}</p>
            <div class="bkp-ask"><button type="button" class="btn btn-danger" @click="restoreDo('run')" :disabled="disabled" data-testid="restore-run">{{t(answersOnly ? 'rst_run_answers' : 'rst_run')}}</button>
            <span class="bkp-muted">{{t('rst_wait')}}</span></div>
          </div>
        </template>
      </div>
    `,
  };

  BIRDASH.backupErrText = backupErrText;
  const register = BIRDASH.registerComponents;
  BIRDASH.registerComponents = app => { if (register) register(app); app.component('bird-restore', BirdRestore); };
})(Vue, BIRDASH);
