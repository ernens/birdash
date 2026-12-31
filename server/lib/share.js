'use strict';
/**
 * Observations to hand over to a site of naturalists (share.html).
 *
 * One observation is a species on a day, and only when somebody answered « yes »
 * to one song of it. Three things keep it out of the ready ones:
 *   batch    confirmed with others in one click: nobody says it was listened to
 *   night, day, season   a day bird at night, a night bird by day, a species
 *            outside its season (the rules of flagging.js): a second look first
 * Also a song in which somebody recognised another species than the one proposed
 * (`heard`, other-birds.js): an observation of that species, with `said`.
 * Nothing is sent from here. The page makes a file, and remembers what its user
 * says to have sent, so that no observation is handed over twice.
 *
 * The file has the nineteen columns of the example that the import page of
 * Observation.org gives (observations-import-example.xlsx, tried on Observations.be,
 * its Belgian site, in December 2026). That
 * example gives its words in the language of the reader, but the import refused the
 * French ones (29 December 2026) and answered with its own list, in English: the
 * file is written in English for everybody (WORDS), only the notes are translated.
 */
const { timeRules } = require('./flagging');
const { oddWeek, weekOf } = require('./migration');
const { UNKNOWN } = require('./other-birds');

const CLEAR = 0.9;                  // a clip clear enough to be asked about first
const TRIES = 3;                    // answers without a yes: the species is no longer proposed this month
const SONG = 10;                    // minutes: one answer about a longer time is a batch
const COLUMNS = ['date', 'time', 'scientific name', 'lat', 'lng', 'accuracy', 'number', 'notes', 'sex', 'is certain', 'is escape',
  'activity', 'life stage', 'method', 'counting method', 'associated species', 'external reference', 'obscurity', 'embargo date'];
// Names of the detectors that Observation.org writes otherwise.
const NAMES = { 'Corvus monedula': 'Coloeus monedula', 'Charadrius dubius': 'Thinornis dubius', 'Corvus cornix': 'Corvus corone' };

// « Lookup reference » of the import, group « Birds ». The detector does not say song or call.
// « sound trapped » is « détecté par enregistrement audio » on the French site.
const WORDS = { activity: 'present', 'life stage': 'unknown', method: 'sound trapped', 'counting method': 'unknown' };

const minutes = t => +t.slice(0, 2) * 60 + +t.slice(3, 5) + (+t.slice(6, 8) || 0) / 60;
const keyOf = (date, sci) => date + '|' + sci;

/** The answers given in one click about more than one song: a set of updated_at. */
function batches(rows) {
  const seen = new Map(), out = new Set();
  for (const r of rows) {
    const m = minutes(r.time), x = seen.get(r.at);
    if (!x) { seen.set(r.at, { day: keyOf(r.date, r.sci), lo: m, hi: m }); continue; }
    x.lo = Math.min(x.lo, m); x.hi = Math.max(x.hi, m);
    if (x.day !== keyOf(r.date, r.sci) || x.hi - x.lo > SONG) out.add(r.at);
  }
  return out;
}

/** (sci, date, time) -> 'night', 'day', 'season' or ''. rules: detection_rules.json. */
function oddities({ rules, lat, lon, calendar }) {
  const r = (rules && rules.rules) || {}, at = timeRules(r, lat, lon);
  const list = k => new Set(r[k] && r[k].enabled ? r[k].species || [] : []);
  const dayBirds = list('diurnal_night'), nightBirds = list('nocturnal_day');
  const season = r.out_of_season && r.out_of_season.enabled && calendar && calendar.model ? calendar.species : {};
  return (sci, date, time) => {
    if (dayBirds.has(sci) && at(date).isNight(minutes(time))) return 'night';
    if (nightBirds.has(sci) && at(date).isDay(minutes(time))) return 'day';
    return season[sci] && oddWeek(season[sci], weekOf(date)) ? 'season' : '';
  };
}

/**
 * The observations between two days.
 *   listen  clear clips of the species nobody confirmed yet, the rarest first:
 *           [{ date, time, sci, com, conf, file, days }]
 *   ready, aside, sent  [{ date, time, sci, com, conf, file, model, n, answered }]; aside has why,
 *           sent has at, and changed when the answer is no longer a yes
 */
function observations(db, { from, to, conf, ...rules }) {
  const odd = oddities(rules);
  const answers = db.prepare('SELECT date, time, sci_name as sci, status, updated_at as at, heard FROM vdb.validations WHERE date BETWEEN ? AND ?').all(from, to);
  // A click can answer about several days: all its answers are read, not those of the period only.
  const clicks = new Set(answers.filter(a => a.status === 'confirmed').map(a => a.at));
  const lot = batches(db.prepare("SELECT date, time, sci_name as sci, updated_at as at FROM vdb.validations WHERE status = 'confirmed'").all().filter(a => clicks.has(a.at)));
  const clip = db.prepare('SELECT Com_Name as com, Confidence as conf, File_Name as file, Model as model, Audio_Purged_At as gone FROM detections WHERE Date = ? AND Time = ? AND Sci_Name = ? ORDER BY Confidence DESC LIMIT 1');

  const days = new Map(), done = new Set(), no = new Map(), met = new Set();
  for (const a of answers) {
    met.add(`${a.date}|${a.time}|${a.sci}`);
    const other = a.status === 'rejected' && a.heard && a.heard !== UNKNOWN ? a.heard : '';
    if (a.status !== 'confirmed') { if (a.at) no.set(a.sci, (no.get(a.sci) || new Set()).add(a.at)); if (!other) continue; }
    const d = clip.get(a.date, a.time, a.sci);
    if (!d) continue;
    const sci = other || a.sci, why = !other && lot.has(a.at) ? 'batch' : odd(sci, a.date, a.time);
    if (!why) done.add(sci);
    const k = keyOf(a.date, sci);
    if (!days.has(k)) days.set(k, []);
    days.get(k).push({ date: a.date, time: a.time, sci, com: other || d.com, ...(other ? { said: a.sci, saidCom: d.com } : {}), conf: d.conf, model: d.model, file: d.gone ? '' : d.file || '', why, answered: String(a.at || '').slice(0, 10) });
  }

  const ready = [], aside = [], sent = [], given = new Map(db.prepare('SELECT date, sci_name as sci, time, at FROM vdb.shared WHERE date BETWEEN ? AND ?').all(from, to).map(r => [keyOf(r.date, r.sci), r]));
  // Of a day: a song without a doubt first, then one that still has its sound, one the detector named too, then the clearest.
  const rank = x => (x.why === '' ? 0 : x.why === 'batch' ? 4 : 2) + (x.file ? 0 : 1) + (x.said ? 0.5 : 0);
  for (const [k, l] of days) {
    const best = l.sort((a, b) => rank(a) - rank(b) || b.conf - a.conf)[0], row = { ...best, n: l.length };
    const g = given.get(k);
    if (g) { sent.push({ ...row, at: g.at }); given.delete(k); } else (best.why ? aside : ready).push(row);
  }
  for (const g of given.values()) { const d = clip.get(g.date, g.time, g.sci) || {}; sent.push({ date: g.date, time: g.time, sci: g.sci, com: d.com || g.sci, conf: d.conf || null, model: d.model || '', file: d.gone ? '' : d.file || '', n: 0, why: '', at: g.at, changed: true }); }
  const latest = (a, b) => (b.date + b.time).localeCompare(a.date + a.time);

  return { listen: toHear(db, { from, to, conf, odd, done, no, met }), ready: ready.sort(latest), aside: aside.sort(latest), sent: sent.sort(latest) };
}

/** One clip per species, among those both detectors heard when the station has two. */
function toHear(db, { from, to, conf, odd, done, no, met }) {
  const species = new Map(), models = new Set();
  for (const r of db.prepare('SELECT Date as date, Time as time, Sci_Name as sci, Com_Name as com, Confidence as conf, File_Name as file, Model as model FROM active_detections WHERE Date BETWEEN ? AND ? AND Confidence >= ?').iterate(from, to, conf)) {
    models.add(r.model);
    if (done.has(r.sci) || (no.has(r.sci) && no.get(r.sci).size >= TRIES)) continue;
    let s = species.get(r.sci);
    if (!s) species.set(r.sci, s = { days: new Set(), models: new Set(), best: null });
    s.days.add(r.date); s.models.add(r.model);
    if (r.conf < CLEAR || !r.file || (s.best && s.best.conf >= r.conf) || met.has(`${r.date}|${r.time}|${r.sci}`) || odd(r.sci, r.date, r.time)) continue;
    s.best = r;
  }
  return [...species.values()].filter(s => s.best && (models.size < 2 || s.models.size > 1))
    .map(s => ({ ...s.best, days: s.days.size })).sort((a, b) => a.days - b.days || b.conf - a.conf);
}

const cell = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const refOf = o => `birdash-${o.date.replace(/-/g, '')}-${o.time.slice(0, 5).replace(':', '')}-${o.sci.toLowerCase().replace(/[^a-z]+/g, '-')}`;

/** The setting of the station: SHARE_EXACT=1 gives its real place, else it is rounded. */
const isExact = conf => String((conf && conf.SHARE_EXACT) || '0') === '1';
/** A place as it may leave, { lat, lon, accuracy }: to four decimals (about 10 m), or a hundredth of a degree. */
const placeOut = (lat, lon, exact) => ({ lat: lat.toFixed(exact ? 4 : 2), lon: lon.toFixed(exact ? 4 : 2), accuracy: exact ? 100 : 1000 });

/**
 * The file. exact: the position of the station, to four decimals (about 10 m); otherwise rounded to a hundredth
 * of a degree, which stays under the kilometre announced. note(o): plain words, in the language of the page.
 */
function csv(list, { lat, lon, exact, note }) {
  const place = placeOut(lat, lon, exact);
  const rows = list.map(o => {
    const name = NAMES[o.sci] || o.sci;
    const v = { date: o.date, time: o.time.slice(0, 5), 'scientific name': name, lat: place.lat, lng: place.lon, accuracy: place.accuracy, number: 1,
      notes: note(o) + (name === o.sci ? '' : ` (${o.sci})`), sex: 'U', 'is certain': 'True', 'is escape': 'False', ...WORDS, 'external reference': refOf(o), obscurity: 0 };
    return COLUMNS.map(c => cell(v[c])).join(',');
  });
  return [COLUMNS.join(','), ...rows].join('\r\n') + '\r\n';
}

module.exports = { CLEAR, TRIES, COLUMNS, NAMES, WORDS, batches, oddities, observations, refOf, csv, isExact, placeOut };
