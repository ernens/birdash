/**
 * bird-species-check.js — checking a species in place (1.96.0).
 *
 *   <species-check :sci="'Branta leucopsis'" :name="'Bernache nonnette'"
 *                  :n="1" :conf="0.7" @change="e => …" />
 *
 * Lists the species' detections at the threshold (10 at most, best first),
 * to listen to and to confirm or reject one by one, with undo. Emits
 * `change` with { confirmed, gone }: how many of them are confirmed, and
 * whether every detection of the species is now rejected (it then leaves
 * the life list, the calendar and the rarities within a few seconds).
 *
 * Also: BIRDASH.confirmedBySpecies() → Map(sci → confirmed detections) and
 * BIRDASH.speciesStatus(n, confirmed) → 'confirmed' | 'check' | ''.
 * Used by the life list and the rarities.
 */
(function (Vue, BIRDASH) {
  'use strict';
  if (!Vue || !BIRDASH) return;
  const { ref, watch, onMounted } = Vue;

  // A species is "to check" with this many detections or fewer at the
  // threshold, none of them confirmed by hand. A detection confirmed at any
  // confidence counts: a person heard the bird.
  const FEW = 3;
  function speciesStatus(n, confirmed) {
    return confirmed ? 'confirmed' : (n <= FEW ? 'check' : '');
  }
  async function confirmedBySpecies() {
    const rows = await BIRDASH.birdQuery(
      `SELECT sci_name AS s, COUNT(*) AS c FROM validations WHERE status = 'confirmed' GROUP BY sci_name`).catch(() => []);
    return new Map(rows.map(r => [r.s, r.c]));
  }

  const SpeciesCheck = {
    props: {
      sci:  { type: String, required: true },
      name: { type: String, default: '' },
      n:    { type: Number, default: 0 },
      conf: { type: Number, default: 0.7 },
    },
    emits: ['change'],
    setup(props, { emit }) {
      const { t, lang } = BIRDASH.useI18n();
      const { spName } = BIRDASH.useSpeciesNames();
      const loading = ref(true);
      const items = ref([]);
      const error = ref('');
      const fmtPct = v => new Intl.NumberFormat(lang.value, { style: 'percent', maximumFractionDigits: 0 }).format(v);
      const label = () => spName(props.name, props.sci);

      async function load() {
        loading.value = true; error.value = ''; items.value = [];
        const sci = props.sci;
        try {
          const rows = await BIRDASH.birdQuery(
            `SELECT Date, Time, Sci_Name, Confidence, Model, File_Name FROM active_detections
             WHERE Sci_Name = ? AND Confidence >= ? ORDER BY Confidence DESC LIMIT 10`, [sci, props.conf]);
          const st = await BIRDASH.birdQuery(`SELECT date, time, status FROM validations WHERE sci_name = ?`, [sci]).catch(() => []);
          if (sci !== props.sci) return;
          const byKey = new Map(st.map(v => [v.date + ' ' + v.time, v.status]));
          items.value = rows.map(d => ({ ...d, status: byKey.get(d.Date + ' ' + d.Time) || '', busy: false }));
        } catch (e) { error.value = String(e.message || e); }
        loading.value = false;
      }
      onMounted(load);
      watch(() => [props.sci, props.conf], load);

      function listen(d) {
        if (!d.File_Name) return;
        BIRDASH.openSpectroModal({ fileName: d.File_Name, speciesName: label(), sciName: props.sci,
          confidence: d.Confidence, date: d.Date, time: d.Time });
      }
      const gone = () => items.value.length > 0 && items.value.length >= props.n && items.value.every(x => x.status === 'rejected');
      async function validate(d, status) {
        d.busy = true; error.value = '';
        try {
          const resp = await fetch(`${BIRD_CONFIG.apiUrl}/bulk-validate`, { method: 'POST', headers: BIRDASH.authHeaders(),
            body: JSON.stringify({ detections: [{ date: d.Date, time: d.Time, sci_name: props.sci }], status }) });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || data.error) throw new Error(data.error || `HTTP ${resp.status}`);
          d.status = status === 'unreviewed' ? '' : status;
          emit('change', { confirmed: items.value.filter(x => x.status === 'confirmed').length, gone: gone() });
        } catch (e) { error.value = t('error') + ' : ' + (e.message || e); }
        d.busy = false;
      }
      return { t, loading, items, error, fmtPct, label, listen, validate, gone, shortModel: BIRDASH.shortModel, fmtDate: BIRDASH.fmtDate };
    },
    template: `
<div class="sc-panel" data-testid="species-check">
  <div class="sc-title">{{ t('ll_check_title', { name: label() }) }}</div>
  <div v-if="loading" class="spinner" style="padding:.8rem;"><div></div><div></div><div></div></div>
  <div v-for="d in items" :key="d.Date + d.Time" class="sc-row" :data-status="d.status">
    <span class="sc-when">{{ fmtDate(d.Date) }} {{ d.Time.slice(0, 5) }}</span>
    <span class="sc-conf">{{ fmtPct(d.Confidence) }}</span>
    <span v-if="d.Model" class="model-tag">{{ shortModel(d.Model) }}</span>
    <button type="button" class="btn btn-secondary sc-btn" @click="listen(d)" :disabled="!d.File_Name" data-testid="species-check-play">
      <bird-icon name="play" :size="12"></bird-icon> {{ t('play') }}
    </button>
    <template v-if="!d.status">
      <button type="button" class="btn btn-secondary sc-btn ok" @click="validate(d, 'confirmed')" :disabled="d.busy" data-testid="ll-confirm">
        <bird-icon name="check" :size="12"></bird-icon> {{ t('review_confirm') }}
      </button>
      <button type="button" class="btn btn-secondary sc-btn ko" @click="validate(d, 'rejected')" :disabled="d.busy" data-testid="ll-reject">
        <bird-icon name="x" :size="12"></bird-icon> {{ t('review_reject') }}
      </button>
    </template>
    <template v-else>
      <span class="sc-done" :class="d.status">{{ t('validation_' + d.status) }}</span>
      <button type="button" class="btn btn-secondary sc-btn" @click="validate(d, 'unreviewed')" :disabled="d.busy" data-testid="ll-undo">
        <bird-icon name="rotate-ccw" :size="12"></bird-icon> {{ t('ll_undo') }}
      </button>
    </template>
  </div>
  <div v-if="!loading && items.length < n" class="sc-note">{{ t('sc_more', { shown: items.length, n: n }) }}</div>
  <div v-if="gone()" class="sc-note">{{ t('ll_nothing_left') }}</div>
  <div v-if="error" class="sc-note sc-err">{{ error }}</div>
</div>`,
  };

  BIRDASH.SpeciesCheck = SpeciesCheck;
  BIRDASH.speciesStatus = speciesStatus;
  BIRDASH.confirmedBySpecies = confirmedBySpecies;
  BIRDASH.SPECIES_FEW = FEW;

  // Registered with the other shared components (as the weather chip).
  const _origRegister = BIRDASH.registerComponents;
  if (_origRegister) {
    BIRDASH.registerComponents = function (app) {
      const ret = _origRegister(app);
      app.component('species-check', SpeciesCheck);
      return ret || app;
    };
  }
})(window.Vue, window.BIRDASH);
