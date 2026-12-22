'use strict';
// Calendar page (1.89.0): richer cells, month and year picker, address that
// keeps the month, and the two server summaries behind them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const cal = require('../server/routes/calendar');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'calendar.html'), 'utf8');
const script = html.slice(html.lastIndexOf('<script>'));
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'bird-pages.css'), 'utf8');
const calCss = css.slice(css.indexOf('/* ── calendar.html */'), css.indexOf('/* ── review.html */'));

function stationDb() {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE daily_stats (date TEXT, sci_name TEXT, com_name TEXT, count INTEGER, count_07 INTEGER,
             avg_conf REAL, max_conf REAL, first_time TEXT, last_time TEXT, PRIMARY KEY (date, sci_name));
           CREATE TABLE species_stats (sci_name TEXT PRIMARY KEY, com_name TEXT, count_07 INTEGER);`);
  const ins = db.prepare('INSERT INTO daily_stats (date, sci_name, com_name, count, count_07) VALUES (?,?,?,?,?)');
  ins.run('2026-11-30', 'Pica pica', 'Pie bavarde', 5, 5);
  ins.run('2026-12-01', 'Pica pica', 'Pie bavarde', 12, 12);
  ins.run('2026-12-01', 'Turdus merula', 'Merle noir', 30, 30);
  ins.run('2026-12-01', 'Erithacus rubecula', 'Rougegorge familier', 7, 7);
  ins.run('2026-12-01', 'Sitta europaea', 'Sittelle torchepot', 3, 3);
  ins.run('2026-12-01', 'Dryocopus martius', 'Pic noir', 2, 0);
  ins.run('2026-12-02', 'Turdus merula', 'Merle noir', 4, 4);
  for (const [sci, com, n] of [['Pica pica', 'Pie bavarde', 17], ['Turdus merula', 'Merle noir', 34], ['Erithacus rubecula', 'Rougegorge familier', 7], ['Sitta europaea', 'Sittelle torchepot', 3]])
    db.prepare('INSERT INTO species_stats VALUES (?,?,?)').run(sci, com, n);
  return db;
}

test('month summary gives the three most seen species of each day, at the 0.7 threshold', () => {
  const r = cal.computeMonth(stationDb(), '2026-12-01', '2026-12-31');
  assert.deepEqual(r.daily['2026-12-01'].top.map(s => [s.com, s.n]), [['Merle noir', 30], ['Pie bavarde', 12], ['Rougegorge familier', 7]]);
  assert.equal(r.daily['2026-12-01'].sp, 4, 'the species seen only under 0.7 is not counted');
  assert.equal(r.daily['2026-12-02'].top.length, 1);
});

test('months summary: activity per month and the first day of the station', () => {
  const r = cal.computeMonths(stationDb());
  assert.equal(r.firstEverDate, '2026-11-30');
  assert.deepEqual(r.months.map(m => [m.month, m.det, m.sp, m.days]), [['2026-11', 5, 1, 1], ['2026-12', 56, 4, 2]]);
  // remarkable days: Sittelle (3 detections in all) on 1 December; no new
  // species counted, the station being younger than 30 days at the time
  assert.deepEqual(r.months.map(m => [m.month, m.rare_days, m.new_days]), [['2026-11', 0, 0], ['2026-12', 1, 0]]);
});

test('daily weather: min, max, rain and the most significant daytime code', () => {
  const w = new Database(':memory:');
  w.exec('CREATE TABLE weather_hourly (date TEXT, hour INTEGER, temp_c REAL, precip_mm REAL, weather_code INTEGER)');
  const ins = w.prepare('INSERT INTO weather_hourly VALUES (?,?,?,?,?)');
  for (let h = 0; h < 24; h++) ins.run('2026-12-21', h, 1.8 + h * 0.13, h === 10 ? 0.8 : 0, h === 3 ? 95 : (h === 12 ? 61 : 3));
  const d = cal.dailyWeather(w, '2026-12-01', '2026-12-31')['2026-12-21'];
  assert.deepEqual([d.tmin, d.tmax, d.rain, d.code, d.hours], [2, 5, 0.8, 61, 24], 'a night thunderstorm code does not win over the daytime rain');
});

test('cells: weather, species thumbnails, tint by activity; readable sizes', () => {
  assert.match(html, /class="cal-wx"/);
  assert.match(html, /v-for="s in cell\.top"[^>]*class="cal-thumb"/);
  assert.match(html, /'--heat': heat\(cell\.det\)/);
  assert.doesNotMatch(html, /class="cal-bar"/);
  assert.match(calCss, /\.cal-day \{ font-size:1\.3rem;/);
  assert.match(calCss, /\.cal-legend \{[^}]*font-size:\.85rem;/);
  // badges readable on dark themes: no fixed dark red or dark blue text
  assert.doesNotMatch(calCss, /color:#991b1b|color:#1e4870/);
  assert.match(calCss, /color-mix\(in srgb, #ef4444 65%, var\(--text-main\)\)/);
});

test('navigation: month and year picker, Today, keyboard, swipe, first month as a limit', () => {
  assert.match(html, /data-testid="cal-year-picker"/);
  assert.match(html, /v-for="y in pickerYears"/);
  assert.match(html, /v-for="pm in pickerMonths"/);
  assert.match(html, /data-testid="cal-today"/);
  assert.match(script, /e\.key === 'ArrowLeft'/);
  assert.match(script, /function onTouchEnd/);
  assert.match(html, /:disabled="!canPrev"/);
  assert.match(script, /\/calendar\/months\?conf=/);
});

test('the address keeps the month and the day; ?date= from the header search is honoured', () => {
  assert.match(script, /q\.get\('date'\)/);
  assert.match(script, /history\[push \? 'pushState' : 'replaceState'\]/);
  assert.match(script, /addEventListener\('popstate', onPopState\)/);
});

test('route answers: bad dates refused, weather needs its database', () => {
  const calls = [];
  const res = { writeHead: (c) => calls.push(c), end: () => {} };
  cal.handle({ method: 'GET', url: '/api/calendar/weather?from=x&to=y' }, res, '/api/calendar/weather', { db: stationDb(), birdashDb: new Database(':memory:') });
  cal.handle({ method: 'GET', url: '/api/calendar/weather?from=2026-12-01&to=2026-12-31' }, res, '/api/calendar/weather', { db: stationDb(), birdashDb: null });
  cal.handle({ method: 'GET', url: '/api/calendar/months?conf=0.5' }, res, '/api/calendar/months', { db: stationDb() });
  assert.deepEqual(calls, [400, 503, 400]);
});

test('remarkable days: coloured frame, pulsing icon (rare and new only), still for reduced motion', () => {
  assert.match(script, /return 'remark-rare';/);
  assert.match(script, /return 'remark-new';/);
  assert.match(html, /:class="\{'cal-pulse': b\.strong\}"/);
  assert.doesNotMatch(script, /cls: big \? 'cal-badge-return-big' : 'cal-badge-return', strong/, 'returns do not pulse');
  assert.match(calCss, /\.cal-cell\.remark-rare \{ border:2px solid #ef4444;/);
  assert.match(calCss, /@media \(prefers-reduced-motion: reduce\) \{\s*\.cal-pulse \{ animation:none; \}/);
  assert.match(html, /data-testid="cal-pm-dot"/);
});

test('month header: arrows joined to a title of fixed width (longest month name)', () => {
  assert.match(html, /<div class="cal-nav-group">\s*<button class="cal-nav-btn cal-nav-prev"/);
  assert.match(html, /:style="titleWidth \? \{width: titleWidth \+ 'px'\} : null"/);
  assert.match(script, /for \(let m = 0; m < 12; m\+\+\) \{\s*const label = new Date\(2026, m, 1\)/);
});
