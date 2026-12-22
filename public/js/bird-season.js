/**
 * bird-season.js — when a species is heard (1.98.0, from the recordings of
 * 1.97.1, now shared with the favourites).
 *
 *   BIRDASH.loadSeasons(conf) → Promise<{ [sci]: season }>  (cached per threshold)
 *   BIRDASH.describeSeason(months[12], hours[24]) → season
 *   BIRDASH.seasonLine(season, lang, t) → « Surtout d'avril à juin · pic vers 10 h »
 *   <season-bars :season="s" :extra="'…'"></season-bars>
 *
 * Detections of each month and each hour, every year together, at the
 * threshold: from the monthly and hourly totals at 0.7 (0.2 s for every
 * species), from the detections at any other threshold (about 1.5 s).
 */
(function (Vue, BIRDASH) {
  'use strict';
  if (!Vue || !BIRDASH) return;
  const { computed } = Vue;

  // Months with at least a fifth of the busiest month's detections are the
  // season; it is told as the shortest run of months (across the new year)
  // holding all of them.
  function describeSeason(m, h) {
    const max = Math.max(...m) || 1;
    const on = m.map(v => v >= max / 5);
    const active = on.reduce((a, x, i) => (x ? a.concat(i) : a), []);
    let best = null;
    for (const start of active) {
      let len = 0;
      for (const i of active) len = Math.max(len, (i - start + 12) % 12);
      if (!best || len < best.len) best = { start, len };
    }
    const peak = h.indexOf(Math.max(...h));
    return { bars: m.map(v => Math.round(v / max * 100)), on, start: best.start, len: best.len, peak: Math.max(...h) > 0 ? peak : null };
  }

  const _cache = new Map();
  function loadSeasons(conf) {
    const c = Number(conf) || 0.7;
    const key = c.toFixed(3);
    if (_cache.has(key)) return _cache.get(key);
    const at07 = Math.abs(c - 0.7) < 0.001;
    const q = BIRDASH.birdQuery;
    const p = Promise.all([
      at07 ? q(`SELECT sci_name AS s, CAST(SUBSTR(year_month, 6, 2) AS INTEGER) AS m, SUM(count_07) AS n
                FROM monthly_stats WHERE count_07 > 0 GROUP BY sci_name, m`)
           : q(`SELECT Sci_Name AS s, CAST(SUBSTR(Date, 6, 2) AS INTEGER) AS m, COUNT(*) AS n
                FROM active_detections WHERE Confidence >= ? GROUP BY Sci_Name, m`, [c]),
      at07 ? q(`SELECT sci_name AS s, hour AS h, SUM(count_07) AS n
                FROM hourly_stats WHERE count_07 > 0 GROUP BY sci_name, hour`)
           : q(`SELECT Sci_Name AS s, CAST(SUBSTR(Time, 1, 2) AS INTEGER) AS h, COUNT(*) AS n
                FROM active_detections WHERE Confidence >= ? GROUP BY Sci_Name, h`, [c]),
    ]).then(([months, hours]) => {
      const raw = {};
      for (const r of months) (raw[r.s] = raw[r.s] || { m: Array(12).fill(0), h: Array(24).fill(0) }).m[r.m - 1] += r.n;
      for (const r of hours) if (raw[r.s]) raw[r.s].h[r.h] += r.n;
      const out = {};
      for (const k of Object.keys(raw)) out[k] = describeSeason(raw[k].m, raw[k].h);
      return out;
    }).catch(e => { _cache.delete(key); throw e; });
    _cache.set(key, p);
    return p;
  }

  const monthName = (i, lang) => new Date(2000, i, 1).toLocaleDateString(lang, { month: 'long' });
  function seasonLine(s, lang, t) {
    if (!s) return '';
    let when = s.len >= 10 ? t('rc_all_year')
      : s.len === 0 ? t('rc_season_one', { month: monthName(s.start, lang) })
      : t('rc_season_range', { from: monthName(s.start, lang), to: monthName((s.start + s.len) % 12, lang) });
    // French elides « de » before a vowel: « d'avril », « d'octobre ».
    if (/^fr/.test(lang)) when = when.replace(/\bde ([aeiouéèêh])/gi, "d'$1");
    if (s.peak == null) return when;
    const hour = new Date(2000, 0, 1, s.peak).toLocaleTimeString(lang, { hour: 'numeric' }).replace(/^0(\d)/, '$1');
    return `${when} · ${t('rc_peak', { hour })}`;
  }

  const SeasonBars = {
    props: { season: { type: Object, required: true }, extra: { type: String, default: '' } },
    setup(props) {
      const { t, lang } = BIRDASH.useI18n();
      const line = computed(() => seasonLine(props.season, lang.value, t));
      const initials = computed(() => Array.from({ length: 12 }, (_, i) =>
        ({ i, l: new Date(2000, i, 1).toLocaleDateString(lang.value, { month: 'narrow' }) })));
      return { t, line, initials };
    },
    template: `
<div class="ss-season" :title="t('rc_season_tip')">
  <div class="ss-bars" role="img" :aria-label="line">
    <span v-for="(v, i) in season.bars" :key="i" class="ss-bar" :class="{ on: season.on[i] }" :style="{ height: Math.max(8, v) + '%' }"></span>
  </div>
  <div class="ss-months"><span v-for="m in initials" :key="m.i">{{ m.l }}</span></div>
  <div class="ss-line">{{ line }}<template v-if="extra"> · {{ extra }}</template></div>
</div>`,
  };

  BIRDASH.describeSeason = describeSeason;
  BIRDASH.loadSeasons = loadSeasons;
  BIRDASH.seasonLine = seasonLine;
  BIRDASH.SeasonBars = SeasonBars;

  const _origRegister = BIRDASH.registerComponents;
  if (_origRegister) {
    BIRDASH.registerComponents = function (app) {
      const ret = _origRegister(app);
      app.component('season-bars', SeasonBars);
      return ret || app;
    };
  }
})(window.Vue, window.BIRDASH);
