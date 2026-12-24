'use strict';
/**
 * The migration calendar of the region of the station, kept in
 * data/migrations.json and made again once a year.
 *
 * Two sources, both for the whole world:
 *   - GBIF, the public pool of bird reports (eBird, Observation.org, national
 *     atlases…): how many reports of each species, week by week, over the last
 *     ten whole years within 100 km of the station (more where few people
 *     watch birds). One request a week and a year, 480 in all, one after the
 *     other: about five minutes. No key. GBIF receives the position of the
 *     station rounded to a tenth of a degree, about 10 km;
 *   - the geographic model of BirdNET, already on the station
 *     (engine/range_year.py): the chance of each species each week.
 *
 * What is counted is a share: the reports of a species over those of all birds
 * the same week, so that a month when more people go out does not look like a
 * passage. Only sums are kept, no report of anyone.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const tasks = require('./tasks');
const { BIRDNET_DIR } = require('./config');
const { toEbird } = require('./taxonomy-synonyms');
const { WEEKS, migrates } = require('./migration');

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const FILE = path.join(PROJECT_ROOT, 'data', 'migrations.json');
const VERSION = 1, AVES = 212, YEARS = 10;
const RADII = [100, 200, 400, 800], ENOUGH = 150000;     // km; reports of all birds
const LEAST = 300;                                      // reports of a species, under which its curve is noise
const PAUSE = 250, KEPT_DAYS = 365;
const API = 'https://api.gbif.org/v1/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** First and last day of the year of each week. */
const DAYS = Array.from({ length: WEEKS }, (_, w) => {
  const doy = (m, d) => Math.round((Date.UTC(2025, m, d) - Date.UTC(2025, 0, 0)) / 864e5), m = Math.floor(w / 4), k = w % 4;
  return [doy(m, k * 7 + 1), k === 3 ? doy(m + 1, 0) : doy(m, k * 7 + 7)];
});

async function getJson(url) {
  let err;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'birdash (+https://github.com/ernens/birdash)' } });
      if (r.ok) return await r.json();
      err = new Error('HTTP ' + r.status);
      if (r.status < 500 && r.status !== 429) break;
    } catch (e) { err = e; }
    await sleep(3000 * 2 ** i);
  }
  throw err;
}

/** What the geographic model says: { here } or null (no engine, no model). */
function askModel(lat, lon) {
  const { enginePython } = require('../routes/audio/denoise');
  const python = enginePython(), script = path.join(PROJECT_ROOT, 'engine', 'range_year.py'), models = path.join(BIRDNET_DIR, 'models');
  if (!python || !fs.existsSync(models)) return Promise.resolve(null);
  return new Promise(resolve => execFile('nice', ['-n', '19', python, script, String(lat), String(lon), models], { timeout: 10 * 60 * 1000, maxBuffer: 32 << 20 }, (e, out) => {
    let r = null;
    try { r = e ? null : JSON.parse(out.trim().split('\n').pop()); } catch { /* below */ }
    if (!r || r.error) { console.warn('[migrations] geographic model:', r ? r.error : e ? e.message.split('\n')[0] : 'no answer'); r = null; }
    resolve(r);
  }));
}

/** 1-2-1 over the weeks, across the new year. */
const smooth = c => c.map((v, w) => (c[(w + WEEKS - 1) % WEEKS] + 2 * v + c[(w + 1) % WEEKS]) / 4);
const hundred = c => { const m = Math.max(...c); return m > 0 ? c.map(v => Math.round(v / m * 100)) : null; };

/**
 * counts: { years: [y], total: [year][week], by: Map key -> [year][week] };
 * names: Map key -> scientific name; model: askModel() or null
 * → { sci: { n, seen, model, years: [[48]] } }, the species that move only
 */
function species(counts, names, model) {
  const birdnet = {}, out = {};
  for (const [b, e] of Object.entries(toEbird)) (birdnet[e] = birdnet[e] || []).push(b);
  const all = counts.total.reduce((s, y) => s.map((v, w) => v + y[w]), Array(WEEKS).fill(0));
  for (const [key, by] of counts.by) {
    const sum = by.reduce((s, y) => s.map((v, w) => v + y[w]), Array(WEEKS).fill(0)), n = sum.reduce((a, b) => a + b, 0), name = names.get(key);
    if (!name || n < LEAST) continue;
    // GBIF, eBird and BirdNET do not always use the same Latin name.
    const sci = model ? [name, ...(birdnet[name] || []), toEbird[name]].find(x => x && x in model.here) : name;
    if (!sci) continue;
    const seen = hundred(smooth(sum.map((v, w) => (all[w] ? v / all[w] : 0))));
    if (!seen) continue;
    const chance = model ? model.here[sci] : null;
    if (!migrates({ seen, model: chance })) continue;
    out[sci] = { n, seen, model: chance, years: by.map((y, i) => y.map((v, w) => (counts.total[i][w] >= 20 ? Math.round(v / counts.total[i][w] * 1e4) : 0))) };
  }
  return out;
}

/** Makes the calendar. now: a Date. Throws when GBIF cannot be reached. */
async function build({ lat, lon, now = new Date(), get = getJson, ask = askModel, pause = PAUSE, progress = () => {} }) {
  lat = Math.round(lat * 10) / 10; lon = Math.round(lon * 10) / 10;
  const to = now.getFullYear() - 1, from = to - YEARS + 1;
  let radius = RADII[0], total = 0;
  for (radius of RADII) {
    total = (await get(`${API}occurrence/search?geoDistance=${lat},${lon},${radius}km&year=${from},${to}&taxonKey=${AVES}&limit=0`)).count;
    if (total >= ENOUGH) break;
  }
  const counts = { years: [], total: [], by: new Map() }, steps = YEARS * WEEKS;
  for (let y = from, i = 0; y <= to; y++) {
    const line = Array(WEEKS).fill(0), k = y - from;
    for (let w = 0; w < WEEKS; w++) {
      const r = await get(`${API}occurrence/search?geoDistance=${lat},${lon},${radius}km&year=${y}&taxonKey=${AVES}&startDayOfYear=${DAYS[w].join()}&limit=0&facet=speciesKey&facetLimit=1200`);
      line[w] = r.count;
      for (const c of (r.facets[0] || { counts: [] }).counts) {
        if (!counts.by.has(c.name)) counts.by.set(c.name, Array.from({ length: YEARS }, () => Array(WEEKS).fill(0)));
        counts.by.get(c.name)[k][w] = c.count;
      }
      progress(++i, steps);
      await sleep(pause);
    }
    counts.years.push(y); counts.total.push(line);
  }
  const names = new Map();
  for (const [key, by] of counts.by) {
    if (by.flat().reduce((a, b) => a + b, 0) < LEAST) continue;
    const s = await get(`${API}species/${key}`);
    names.set(key, s.canonicalName);
    await sleep(pause / 2);
  }
  const model = await ask(lat, lon);
  return { v: VERSION, at: now.toISOString(), lat, lon, radius, from, to, reports: total, model: !!model, species: species(counts, names, model) };
}

// ── Kept, and made again ────────────────────────────────────────────────────
let _data = null, _read = false, _busy = false, _timer = null, _first = null, _retryAt = 0;

/** The calendar, or null as long as there is none. */
function current() {
  if (!_read) { _read = true; try { const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (d.v === VERSION) _data = d; } catch { /* none yet */ } }
  return _data;
}
const placeOf = conf => { const lat = parseFloat(conf.LATITUDE || conf.LAT), lon = parseFloat(conf.LONGITUDE || conf.LON); return Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon) ? { lat, lon } : null; };
/** Why it has to be made: none, old, or the station has moved. */
function stale(d, place, now = Date.now()) {
  if (!d) return true;
  return now - Date.parse(d.at) > KEPT_DAYS * 864e5 || Math.abs(d.lat - place.lat) > 0.3 || Math.abs(d.lon - place.lon) > 0.4;
}

async function refresh(ctx, o = {}) {
  if (_busy) return false;
  const place = placeOf(await ctx.parseBirdnetConf());
  if (!place || !stale(current(), place)) return false;
  _busy = true;
  const task = tasks.begin('migrations', { quiet: true, count: false });
  let how = 'failed';
  try {
    const d = await build({ ...place, progress: (n, of) => task.progress(n, of), ...o });
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(d)); fs.renameSync(FILE + '.tmp', FILE);
    _data = d; _read = true; how = 'ok';
    console.log(`[migrations] calendar made: ${Object.keys(d.species).length} species, ${d.radius} km, ${d.reports} reports`);
    return true;
  } catch (e) { console.warn('[migrations]', e.message); _retryAt = Date.now() + 6 * 3600 * 1000; return false; } finally { _busy = false; task.end(how); }
}

function start(ctx) {
  if (_timer) return;
  const look = () => { if (Date.now() >= _retryAt && !tasks.list().running.length) refresh(ctx).catch(e => console.warn('[migrations]', e.message)); };
  _first = setTimeout(look, 3 * 60 * 1000); _timer = setInterval(look, 30 * 60 * 1000);
  _first.unref(); _timer.unref();
}
function stop() { clearTimeout(_first); clearInterval(_timer); _timer = null; }
const making = () => _busy;

module.exports = { FILE, VERSION, DAYS, build, species, stale, placeOf, current, refresh, making, start, stop, _set: d => { _data = d; _read = true; } };
