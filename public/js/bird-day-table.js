/**
 * The day, hour by hour.
 *
 *   <day-weather>  one weather icon an hour, above the bars of the Today page
 *   <day-table>    the same day in a window: a species a line, an hour a column
 *
 * Both read the day the page already has (GET /api/today) and the weather of
 * bird-weather-chip.js: nothing more is asked of the station. An empty hour
 * says « nothing heard », except where the station did not listen (hatched).
 *
 * Must be loaded AFTER bird-weather-chip.js.
 */
(function (Vue, BIRDASH) {
  'use strict';
  const { ref, computed, nextTick, onBeforeUnmount } = Vue;
  const H = [...Array(24).keys()];

  /** Kind of weather, for the colour of the icon; at night the sun is a moon. */
  function skyOf(w, dark) {
    const c = w.weather_code, icon = BIRDASH.wmoIcon(c);
    const kind = icon === 'cloud-rain' ? 'rain' : icon === 'snowflake' ? 'snow' : icon === 'cloud' ? 'cloud' : 'sun';
    return { kind: dark && kind === 'sun' ? 'moon' : kind, icon: dark && icon === 'sun' ? 'moon' : dark && icon === 'cloud-sun' ? 'cloud' : icon };
  }
  const hourOf = hm => (hm ? +hm.slice(0, 2) : null);

  /** What each hour was: weather, light, listened to or not. day: the answer of /api/today. */
  function useHours(day) {
    const { t } = BIRDASH.useI18n(), { fmtTemp, fmtWind, fmtNumber } = BIRDASH.useFormat();
    return computed(() => {
      const d = day(); if (!d) return [];
      const up = hourOf(d.sunrise), down = hourOf(d.sunset), now = d.date === d.today ? hourOf(d.now) : 24, gaps = (d.listening && d.listening.gaps) || [];
      return H.map(h => {
        const w = BIRDASH.weatherAt(d.date, h), light = up === null || down === null ? 'day' : h === up ? 'rise' : h === down ? 'set' : h > up && h < down ? 'day' : 'night';
        const ahead = h > now, sky = w && w.weather_code != null ? skyOf(w, light === 'night') : null;
        const said = sky && [h + ' h' + t('ph_season_sep') + BIRDASH.wmoLabel(t, w.weather_code), fmtTemp(w.temp_c), w.precip_mm > 0 ? fmtNumber(w.precip_mm, 1) + ' mm' : '', w.wind_kmh >= 5 ? fmtWind(w.wind_kmh) : ''].filter(Boolean).join(', ') + (ahead ? ' (' + t('dt_forecast') + ')' : '');
        return { h, light, ahead, sky, said, deaf: gaps.some(g => h >= g.from && h < g.to) };
      });
    });
  }

  const Sky = {
    props: { x: { type: Object, required: true }, size: { type: Number, default: 16 } },
    template: `<span v-if="x.sky" class="dt-sky" :class="['is-' + x.sky.kind, {ahead: x.ahead}]" role="img" :aria-label="x.said" :title="x.said"><bird-icon :name="x.sky.icon" :size="size"></bird-icon></span><span v-else></span>`,
  };

  const DayWeather = {
    components: { 'day-sky': Sky },
    props: { day: { type: Object, required: true } },
    setup(p) { const hours = useHours(() => p.day); return { hours, any: computed(() => hours.value.some(x => x.sky)) }; },
    template: `<div v-if="any" class="dt-weather" data-testid="day-weather"><day-sky v-for="x in hours" :key="x.h" :x="x"></day-sky></div>`,
  };

  // Steps of the colour: fixed, so that two days can be compared.
  const STEPS = [1, 3, 6, 11, 21], step = n => STEPS.filter(s => n >= s).length;

  const DayTable = {
    components: { 'day-sky': Sky },
    props: { day: { type: Object, required: true }, title: { type: String, default: '' } },
    emits: ['close', 'pick', 'shift'],
    setup(p, { emit }) {
      const { t } = BIRDASH.useI18n(), { spName } = BIRDASH.useSpeciesNames(), { fmtNumber } = BIRDASH.useFormat();
      const root = ref(null), sort = ref('n'), hours = useHours(() => p.day);
      const rows = computed(() => {
        const l = p.day.species.map(s => ({ ...s, name: spName(s.com, s.sci) }));
        return sort.value === 'first' ? l.sort((a, b) => a.first.localeCompare(b.first)) : sort.value === 'name' ? l.sort((a, b) => a.name.localeCompare(b.name)) : l;
      });
      const totals = computed(() => H.map(h => p.day.species.reduce((n, s) => n + s.hours[h], 0)));
      const kinds = computed(() => H.map(h => p.day.species.filter(s => s.hours[h]).length));
      const songs = n => t(n === 1 ? 'td_moment' : 'td_moments', { n: fmtNumber(n) });
      const tip = (s, h) => `${s.name}, ${t('td_hour', { a: h, b: h + 1 })}${t('ph_season_sep')}${songs(s.hours[h])}`;
      const legend = STEPS.map((s, i) => ({ step: i + 1, label: i === STEPS.length - 1 ? s + '+' : STEPS[i + 1] - 1 === s ? String(s) : `${s}–${STEPS[i + 1] - 1}` }));
      const opener = document.activeElement;
      function onKey(e) {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); return emit('close'); }
        if (e.key !== 'Tab' || !root.value) return;
        const f = [...root.value.querySelectorAll('button:not(:disabled), a[href]')].filter(x => x.offsetParent), a = document.activeElement, edge = e.shiftKey ? f[0] : f[f.length - 1];
        if (!root.value.contains(a) || a === edge || (e.shiftKey && a === root.value)) { e.preventDefault(); (e.shiftKey ? f[f.length - 1] : f[0]).focus(); }
      }
      window.addEventListener('keydown', onKey, true);
      nextTick(() => { if (root.value) root.value.focus({ preventScroll: true }); });
      onBeforeUnmount(() => { window.removeEventListener('keydown', onKey, true); if (opener && opener.isConnected) opener.focus({ preventScroll: true }); });
      return { t, root, sort, hours, rows, totals, kinds, songs, tip, step, legend, H, photoUrl: BIRDASH.photoUrl, fmtNumber };
    },
    template: `
<div class="win-back" @click.self="$emit('close')">
  <div ref="root" tabindex="-1" class="win dt" role="dialog" aria-modal="true" :aria-label="t('dt_title')" data-testid="day-table">
    <div class="win-head">
      <div class="dt-top">
        <div class="card-title">{{t('dt_title')}}</div>
        <span class="dt-day"><button type="button" class="btn btn-icon btn-sm" @click="$emit('shift', -1)" :disabled="!!day.first && day.date <= day.first" :aria-label="t('td_prev_day')" :title="t('td_prev_day')" data-testid="day-table-prev"><bird-icon name="chevron-left" :size="16"></bird-icon></button>
          <b aria-live="polite">{{title}}</b>
          <button type="button" class="btn btn-icon btn-sm" @click="$emit('shift', 1)" :disabled="day.date >= day.today" :aria-label="t('td_next_day')" :title="t('td_next_day')" data-testid="day-table-next"><bird-icon name="chevron-right" :size="16"></bird-icon></button></span>
        <span class="seg seg-sm seg-wrap" role="group" :aria-label="t('dt_sort')"><button v-for="s in ['n', 'first', 'name']" :key="s" type="button" :aria-pressed="sort === s" @click="sort = s" :data-testid="'day-table-sort-' + s">{{t('dt_sort_' + s)}}</button></span>
      </div>
      <button type="button" class="btn btn-icon btn-quiet" @click="$emit('close')" :title="t('close')" :aria-label="t('close')" data-testid="day-table-close"><bird-icon name="x" :size="18"></bird-icon></button>
    </div>
    <div class="dt-body">
      <table v-if="rows.length" class="dt-t">
        <thead>
          <tr class="dt-w"><th scope="row">{{t('dt_weather')}}</th><td v-for="x in hours" :key="x.h"><day-sky :x="x" :size="18"></day-sky></td><td></td></tr>
          <tr class="dt-l"><th scope="row">{{t('dt_light')}}</th><td v-for="x in hours" :key="x.h"><span class="dt-light" :class="'is-' + x.light"><bird-icon v-if="x.light === 'rise' || x.light === 'set'" :name="x.light === 'rise' ? 'sunrise' : 'sunset'" :size="15"></bird-icon></span></td><td></td></tr>
          <tr class="dt-h"><th scope="col">{{t('dt_hour')}}</th><th v-for="h in H" :key="h" scope="col">{{h}}</th><th scope="col">{{t('dt_total')}}</th></tr>
        </thead>
        <tbody>
          <tr v-for="s in rows" :key="s.sci" data-testid="day-table-row" :data-sci="s.sci">
            <th scope="row"><button type="button" class="dt-sp" @click="$emit('pick', s.sci, null)"><span class="dt-ph"><bird-img :src="photoUrl(s.sci, 160)" alt="" blur-fill></bird-img></span><span class="dt-name">{{s.name}}</span><bird-icon v-if="s.rare || s.fresh" class="dt-star" name="star" :size="13" role="img" :aria-label="t(s.fresh ? 'td_t_new' : 'td_t_rare')" :title="t(s.fresh ? 'td_t_new' : 'td_t_rare')"></bird-icon></button></th>
            <td v-for="x in hours" :key="x.h" :class="{deaf: x.deaf}"><button v-if="s.hours[x.h]" type="button" class="dt-c" :class="'s' + step(s.hours[x.h])" @click="$emit('pick', s.sci, x.h)" :aria-label="tip(s, x.h)" :title="tip(s, x.h)" data-testid="day-table-cell">{{s.hours[x.h]}}</button><span v-else class="dt-c" :class="{ahead: x.ahead}"></span></td>
            <td class="dt-n">{{fmtNumber(s.n)}}</td>
          </tr>
        </tbody>
        <tfoot>
          <tr><th scope="row">{{t('dt_songs')}}</th><td v-for="(n, h) in totals" :key="h">{{n || ''}}</td><td class="dt-n">{{fmtNumber(day.moments)}}</td></tr>
          <tr><th scope="row">{{t('dt_species')}}</th><td v-for="(n, h) in kinds" :key="h">{{n || ''}}</td><td class="dt-n">{{fmtNumber(rows.length)}}</td></tr>
        </tfoot>
      </table>
      <p v-else class="dt-none">{{t('no_data')}}</p>
    </div>
    <div class="win-foot dt-foot"><span>{{t('dt_hint')}}</span><span class="dt-legend win-end">{{t('dt_legend')}} <i v-for="l in legend" :key="l.step" class="dt-c" :class="'s' + l.step">{{l.label}}</i></span></div>
  </div>
</div>`,
  };

  const register = BIRDASH.registerComponents;
  BIRDASH.registerComponents = app => { if (register) register(app); app.component('day-weather', DayWeather); app.component('day-table', DayTable); };
})(Vue, window.BIRDASH);
