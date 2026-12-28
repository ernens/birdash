/**
 * <listening-journal>: the hours the station really listened, month by month
 * (server/routes/listening.js), on the Quality page.
 *
 * One cell per hour: listening, covered by rain or wind, or not listening.
 * Under it, how loud the background and the hum of the mains are.
 *
 * Must be loaded AFTER bird-vue-core.js.
 */
(function (Vue, BIRDASH, U, BIRD_CONFIG) {
  'use strict';
  const { ref, computed, onMounted } = Vue;
  const KIND = { o: 'on', r: 'rain', w: 'wind', b: 'both', '-': 'off', '?': 'unknown', ' ': 'none' };
  const W = 600, H = 130, GAP = 6;      // the chart, in its own units; dB kept free above and below

  BIRDASH._ListeningJournal = {
    setup() {
      const { lang, t } = BIRDASH.useI18n(), { fmtDate } = BIRDASH;
      const data = ref(null), failed = ref(false), busy = ref(false);
      let turn = 0;
      async function load(month) {
        const my = ++turn; busy.value = true; failed.value = false;
        try {
          const r = await fetch(`${BIRD_CONFIG.apiUrl}/listening${month ? '?month=' + month : ''}`);
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const d = await r.json();
          if (my === turn) data.value = d;
        } catch (e) { if (my === turn) { console.error('[listening]', e); failed.value = true; } } finally { if (my === turn) busy.value = false; }
      }
      const step = n => { const [y, m] = data.value.month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
      const fmtN = (n, d = 0) => Number(n || 0).toLocaleString(lang.value, { maximumFractionDigits: d });
      const pct = n => fmtN(n) + U.percentSign(lang.value);
      const monthName = m => new Date(m + '-15T12:00:00Z').toLocaleDateString(lang.value, { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const cap = s => s.charAt(0).toLocaleUpperCase(lang.value) + s.slice(1);

      const rows = computed(() => Array.from({ length: 24 }, (_, h) => ({ h, cells: data.value.days.map(d => ({ date: d.date, kind: KIND[d.h[h]] })) })));
      const tip = (c, h) => (c.kind === 'none' ? '' : t('lj_tip', { date: fmtDate(c.date), h, what: t('lj_' + c.kind) }));
      const legend = computed(() => ['on', ...(data.value.sum.weather ? ['rain', 'wind', 'both'] : []), 'off', ...(data.value.sum.unknown ? ['unknown'] : [])]);
      const parts = m => { const on = m.possible - m.disturbed - m.off; return [['on', on], ['wind', m.disturbed], ['unknown', m.unknown], ['off', m.off], ['none', m.hours - m.possible - m.unknown]].filter(x => x[1] > 0); };
      const months = computed(() => (data.value.months || []).filter(m => m.possible + m.unknown));
      const loss = computed(() => { const c = data.value.cost; return c && c.ratio < 0.95 ? { p: pct((1 - c.ratio) * 100), n: fmtN(c.hours), date: fmtDate(c.from) } : null; });

      // ── Levels ───────────────────────────────────────────────────────
      const chart = computed(() => {
        const l = data.value.levels || [];
        if (!l.length) return null;
        const all = l.flatMap(p => [p.noise, p.hum]), lo = Math.floor((Math.min(...all) - GAP) / 10) * 10, hi = Math.ceil((Math.max(...all) + GAP) / 10) * 10;
        const time = p => Date.parse(p.at.length > 10 ? p.at.replace(' ', 'T') + ':00:00Z' : p.at + 'T00:00:00Z'), unit = data.value.byHour ? 3600e3 : 86400e3;
        const a = time(l[0]), b = Math.max(time(l[l.length - 1]), a + unit);
        const x = p => (time(p) - a) / (b - a) * W, y = v => (hi - v) / (hi - lo) * H;
        const line = k => l.map((p, i) => (i && time(p) - time(l[i - 1]) <= unit * 1.5 ? 'L' : 'M') + x(p).toFixed(1) + ' ' + y(p[k]).toFixed(1)).join('');
        const ticks = []; for (let v = lo; v <= hi; v += hi - lo > 40 ? 20 : 10) ticks.push({ v, y: y(v) / H * 100 });
        const label = p => (p.at.length > 10 ? `${fmtDate(p.at.slice(0, 10))}, ${+p.at.slice(11)} h` : fmtDate(p.at));
        return { ticks, series: [['noise', U.tone(1, '#5a9e3a')], ['hum', U.tone(7, '#7a58be')]].map(([k, color]) => ({ k, color, d: line(k), last: l[l.length - 1][k], dots: l.map(p => ({ x: x(p) / W * 100, y: y(p[k]) / H * 100, tip: `${label(p)} · ${t('lj_' + k)} ${fmtN(p[k], 1)} dB` })) })), from: label(l[0]), to: l.length > 1 ? label(l[l.length - 1]) : '' };
      });

      onMounted(() => load(''));
      return { t, fmtDate, fmtN, data, failed, busy, load, step, monthName, cap, rows, tip, legend, parts, months, loss, chart, W, H };
    },
    template: `
<div class="card" data-testid="listening">
  <div class="card-head">
    <div class="card-title">{{t('lj_title')}}</div>
    <div v-if="data && data.since" class="lj-nav">
      <button type="button" class="btn btn-icon btn-sm" :disabled="busy || data.month <= data.first" @click="load(step(-1))" :title="t('lj_prev')" :aria-label="t('lj_prev')" data-testid="listening-prev"><bird-icon name="chevron-left" :size="15"></bird-icon></button>
      <b data-testid="listening-month" :data-month="data.month">{{cap(monthName(data.month))}}</b>
      <button type="button" class="btn btn-icon btn-sm" :disabled="busy || data.month >= data.last" @click="load(step(1))" :title="t('lj_next')" :aria-label="t('lj_next')" data-testid="listening-next"><bird-icon name="chevron-right" :size="15"></bird-icon></button>
    </div>
  </div>
  <p class="card-hint">{{t('lj_sub')}}</p>
  <div v-if="failed" class="note note-bad" role="alert">{{t('lj_failed')}}</div>
  <div v-else-if="!data" class="spinner"><div></div><div></div><div></div></div>
  <p v-else-if="!data.since" class="card-hint" data-testid="listening-none">{{t('lj_none')}}</p>
  <div v-else :style="busy ? 'opacity:.5' : ''">
    <div class="lj-figs">
      <div data-testid="listening-hours"><b>{{fmtN(data.sum.listened)}} h</b><span>{{t('lj_listened', {n: fmtN(data.sum.possible)})}}</span></div>
      <div v-if="data.sum.weather" data-testid="listening-disturbed"><b>{{fmtN(data.sum.disturbed)}} h</b><span>{{t('lj_disturbed')}}</span></div>
      <div data-testid="listening-off"><b>{{fmtN(data.sum.off)}} h</b><span>{{t('lj_not')}}</span></div>
      <div v-if="data.sum.unknown" data-testid="listening-unknown"><b>{{fmtN(data.sum.unknown)}} h</b><span>{{t('lj_unknown_n')}}</span></div>
    </div>
    <div class="lj-grid" role="img" :aria-label="t('lj_title') + ', ' + monthName(data.month)" :style="{gridTemplateColumns: '2.3rem repeat(' + data.days.length + ', minmax(0, 1fr))'}">
      <template v-for="r in rows" :key="r.h"><u>{{r.h % 3 ? '' : r.h + ' h'}}</u><i v-for="c in r.cells" :key="c.date" :class="'lj-' + c.kind" :title="tip(c, r.h)"></i></template>
      <u></u><u v-for="(d, i) in data.days" :key="d.date" class="lj-d">{{i === 0 || (i + 1) % 5 === 0 ? i + 1 : ''}}</u>
    </div>
    <div class="lj-legend"><span v-for="k in legend" :key="k"><i :class="'lj-' + k"></i>{{t('lj_' + k)}}</span></div>
    <p v-if="data.sum.unknown" class="card-hint">{{t('lj_unknown_why')}}</p>
    <p v-if="loss" class="card-hint" data-testid="listening-cost">{{t('lj_cost', loss)}}</p>

    <div class="sub-title">{{t('lj_levels')}}</div>
    <p v-if="!chart" class="card-hint" data-testid="listening-levels-none">{{t(data.month === data.last ? 'lj_levels_wait' : 'lj_levels_none')}}</p>
    <template v-else>
      <div class="lj-chart" data-testid="listening-levels">
        <span v-for="k in chart.ticks" :key="k.v" class="lj-tick" :style="{top: k.y + '%'}"><em>{{fmtN(k.v)}}</em></span>
        <div class="lj-plot"><svg :viewBox="'0 0 ' + W + ' ' + H" preserveAspectRatio="none" aria-hidden="true"><path v-for="s in chart.series" :key="s.k" :d="s.d" fill="none" :stroke="s.color" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path></svg>
        <template v-for="s in chart.series" :key="s.k"><i v-for="(p, i) in s.dots" :key="i" :style="{left: p.x + '%', top: p.y + '%', '--c': s.color}" :title="p.tip"></i></template></div>
      </div>
      <div class="lj-x"><span>{{chart.from}}</span><span>{{chart.to}}</span></div>
      <div class="lj-legend"><span v-for="s in chart.series" :key="s.k"><i :style="{background: s.color}"></i>{{t('lj_' + s.k)}} <b>{{fmtN(s.last, 1)}} dB</b></span></div>
      <p class="card-hint">{{t('lj_levels_sub')}}</p>
    </template>

    <template v-if="months.length > 1">
      <div class="sub-title">{{t('lj_months')}}</div>
      <button v-for="m in months" :key="m.month" type="button" class="lj-m" :aria-current="m.month === data.month || null" @click="load(m.month)" data-testid="listening-month-row" :data-month="m.month">
        <b>{{cap(monthName(m.month))}}</b><span class="lj-bar"><i v-for="p in parts(m)" :key="p[0]" :class="'lj-' + p[0]" :style="{flexGrow: p[1]}"></i></span><small>{{t(m.weather ? 'lj_line' : 'lj_line_dry', {a: fmtN(m.listened), b: fmtN(m.disturbed)}) + (m.unknown ? ', ' + t('lj_line_unknown', {n: fmtN(m.unknown)}) : '')}}</small>
      </button>
      <div class="lj-legend"><span><i class="lj-on"></i>{{t('lj_on')}}</span><span><i class="lj-wind"></i>{{t('lj_weather')}}</span><span><i class="lj-off"></i>{{t('lj_off')}}</span><span v-if="months.some(m => m.unknown)"><i class="lj-unknown"></i>{{t('lj_unknown')}}</span></div>
    </template>
    <p class="card-hint lj-foot">{{t('lj_since', {date: fmtDate(data.since.slice(0, 10))}) + ' ' + t('lj_before') + (data.sum.weather ? ' ' + t('lj_source') : '')}}</p>
  </div>
</div>`,
  };
})(Vue, BIRDASH, window.BIRDASH_UTILS, BIRD_CONFIG);
