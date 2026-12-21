'use strict';
/**
 * Bird notifications: reads the new detections every 30 s and applies the rules
 * of Settings → Notifications, at most one message per species and per day.
 *
 *   1. New species: never heard on this station
 *   2. Rare species: not among the recent eBird sightings of the region, and
 *      hardly ever heard here
 *   3. Back after an absence of N days of listening
 *   4. Favourite, first of the day
 *   5. First of the day
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { privateTmp } = require('./private-tmp');
const { localDateStr, localDateOffset } = require('./local-date');
const { createReader } = require('./new-rows');
const notify = require('./notify');

const POLL_INTERVAL = 30 * 1000;

// Notification message templates (4 languages)
const MESSAGES = {
  fr: {
    rare: (n) => n ? `Espèce rare ici (${n} détection${n > 1 ? 's' : ''} en un an)` : 'Espèce rare ici (aucune détection depuis un an)',
    season: (d) => `De retour après ${d} jours d’absence`,
    new_species: 'Nouvelle espèce, jamais détectée ici',
    daily: 'Première fois aujourd’hui',
    favorite: 'Favori, première fois aujourd’hui',
    conf: 'Confiance',
  },
  en: {
    rare: (n) => n ? `Rare here (${n} detection${n > 1 ? 's' : ''} in a year)` : 'Rare here (no detection for a year)',
    season: (d) => `Back after ${d} days away`,
    new_species: 'New species, never detected here',
    daily: 'First time today',
    favorite: 'Favourite, first time today',
    conf: 'Confidence',
  },
  de: {
    rare: (n) => n ? `Hier selten (${n} Erkennung${n > 1 ? 'en' : ''} in einem Jahr)` : 'Hier selten (seit einem Jahr nicht erkannt)',
    season: (d) => `Zurück nach ${d} Tagen Abwesenheit`,
    new_species: 'Neue Art, hier noch nie erkannt',
    daily: 'Erstes Mal heute',
    favorite: 'Favorit, erstes Mal heute',
    conf: 'Konfidenz',
  },
  nl: {
    rare: (n) => n ? `Hier zeldzaam (${n} detectie${n > 1 ? 's' : ''} in een jaar)` : 'Hier zeldzaam (al een jaar niet gedetecteerd)',
    season: (d) => `Terug na ${d} dagen afwezigheid`,
    new_species: 'Nieuwe soort, hier nooit eerder gedetecteerd',
    daily: 'Eerste keer vandaag',
    favorite: 'Favoriet, eerste keer vandaag',
    conf: 'Betrouwbaarheid',
  },
};

let _db = null;
let _parseBirdnetConf = null;
let _ebirdFreq = null;
let _pollTimer = null;
let _readNew = null;          // returns the rows inserted since the last poll
let _known = null;            // what the station has heard so far, see load()
let _loadedFor = null;        // confidence level the above was read with

/**
 * What is needed to judge a detection. Detections rejected by hand, and those
 * below the notification level, do not count as already heard.
 */
function load(db, minConfidence, today) {
  const species = new Map();  // sci name → { total, last: date of the last day heard }
  for (const r of db.prepare('SELECT Sci_Name, COUNT(*) AS n, MAX(Date) AS last FROM active_detections WHERE Confidence >= ? GROUP BY Sci_Name').all(minConfidence)) {
    species.set(r.Sci_Name, { total: r.n, last: r.last });
  }
  // Days the station was listening, one index read per day.
  const days = new Set(db.prepare(`WITH RECURSIVE d(x) AS (
    SELECT MIN(Date) FROM detections
    UNION ALL SELECT (SELECT MIN(Date) FROM detections WHERE Date > x) FROM d WHERE x IS NOT NULL
  ) SELECT x FROM d WHERE x IS NOT NULL`).pluck().all());
  // After a restart, species already heard today are not "first of the day".
  const heard = new Set(db.prepare('SELECT DISTINCT Sci_Name FROM detections WHERE Date = ? AND Confidence >= ?').pluck().all(today, minConfidence).map(s => `${today}|${s}`));
  return { species, days, heard };
}

/** Days without the species while the station was listening; a stop is not an absence. */
function daysMissed(days, last, day) {
  let n = 1;
  for (const d of days) if (d > last && d < day) n++;
  return n;
}

/** Detections of the past year, counted up to `max` + 1. */
function countInYear(db, sci, day, minConfidence, max) {
  return db.prepare(`SELECT COUNT(*) FROM (SELECT 1 FROM active_detections
    WHERE Sci_Name = ? AND Date >= ? AND Date < ? AND Confidence >= ? LIMIT ?)`).pluck().get(sci, localDateOffset(-365), day, minConfidence, max + 1);
}

const num = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
const isOn = v => String(v) === '1';

function rulesOf(conf) {
  return {
    newSpecies:    isOn(conf.APPRISE_NOTIFY_NEW_SPECIES),
    rareSpecies:   isOn(conf.NOTIFY_RARE_SPECIES),
    rareMax:       num(conf.NOTIFY_RARE_THRESHOLD, 10),
    firstSeason:   isOn(conf.NOTIFY_FIRST_SEASON),
    seasonDays:    num(conf.NOTIFY_SEASON_DAYS, 30),
    favorites:     isOn(conf.NOTIFY_FAVORITES),
    newDaily:      isOn(conf.APPRISE_NOTIFY_NEW_SPECIES_EACH_DAY),
    minConfidence: num(conf.NOTIFY_MIN_CONFIDENCE, num(conf.BIRDNET_CONFIDENCE, 0)),
  };
}

/**
 * First rule that matches, most informative first. Each rule stands on its own:
 * enabling one must never mute the next ones.
 * `rareCount`: detections in the past year when the species is rare, else null.
 */
function pickReason({ conf, msgs, isNewToday, totalCount, daysAbsent, missed, isFavorite, rareCount = null }) {
  if (!isNewToday) return null;
  if (conf.newSpecies && totalCount === 1) return msgs.new_species;
  if (conf.rareSpecies && rareCount !== null) return msgs.rare(rareCount);
  if (conf.firstSeason && daysAbsent !== null && missed >= conf.seasonDays) return msgs.season(daysAbsent);
  if (conf.favorites && isFavorite) return msgs.favorite;
  if (conf.newDaily) return msgs.daily;
  return null;
}

/**
 * Judge new rows, in order, and bring `known` up to date. Returns the messages
 * to send.
 */
function judge(db, rows, known, conf, msgs, checkRarity) {
  const favorites = conf.favorites ? new Set(db.prepare('SELECT com_name FROM favorites').pluck().all()) : new Set();
  const out = [];
  for (const det of rows) {
    if (det.Confidence < conf.minConfidence) continue;
    const sci = det.Sci_Name;
    // A recording made just before midnight is analysed just after it.
    const day = det.Date;
    known.days.add(day);
    const isNewToday = !known.heard.has(`${day}|${sci}`);
    known.heard.add(`${day}|${sci}`);
    const before = known.species.get(sci) || { total: 0, last: null };
    known.species.set(sci, { total: before.total + 1, last: before.last && before.last > day ? before.last : day });
    if (!isNewToday) continue;

    let rareCount = null;
    if (conf.rareSpecies && checkRarity) {
      const n = countInYear(db, sci, day, conf.minConfidence, conf.rareMax);
      if (n <= conf.rareMax && checkRarity(sci, n, known.days.size).isRare) rareCount = n;
    }
    const reason = pickReason({
      conf, msgs, isNewToday, rareCount,
      totalCount: before.total + 1,
      daysAbsent: before.last ? Math.round((Date.parse(day) - Date.parse(before.last)) / 86400000) : null,
      missed: before.last ? daysMissed(known.days, before.last, day) : 0,
      isFavorite: favorites.has(det.Com_Name),
    });
    if (reason) out.push({ det, reason });
  }
  return out;
}

/** Species photo in a temporary file, or null. */
function downloadPhoto(sciName) {
  return new Promise(resolve => {
    const tmp = privateTmp('photo.jpg'), file = tmp.file;
    const done = v => { if (!v) tmp.cleanup(); resolve(v); };
    const req = http.get(`http://127.0.0.1:${process.env.BIRDASH_PORT || 7474}/api/photo?sci=${encodeURIComponent(sciName)}`, { timeout: 5000 }, res => {
      if (res.statusCode !== 200) { res.resume(); done(null); return; }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (buf.length < 1000) return done(null);      // an error page
        fs.writeFile(file, buf, err => done(err ? null : file));
      });
    });
    req.on('error', () => done(null));
    req.on('timeout', () => { req.destroy(); done(null); });
  });
}

async function sendBird({ det, reason }, conf, msgs) {
  const photo = await downloadPhoto(det.Sci_Name);
  const body = `${det.Com_Name} (${det.Sci_Name})\n${det.Time.slice(0, 5)} · ${msgs.conf} ${Math.round(det.Confidence * 100)} %`;
  try { await notify.send('bird', `${det.Com_Name} : ${reason} · ${notify.stationName(conf)}`, body, { attach: photo }); } catch { /* recorded by notify */ } finally {
    if (photo) fs.rm(path.dirname(photo), { recursive: true, force: true }, () => {});
  }
}

async function _poll() {
  const raw = await _parseBirdnetConf();
  // Start afresh when switched back on, rather than send the backlog.
  if (notify.isPaused(raw)) { _readNew = null; _known = null; return; }
  const conf = rulesOf(raw);
  if (!_known || _loadedFor !== conf.minConfidence) {
    _known = load(_db, conf.minConfidence, localDateStr());
    _loadedFor = conf.minConfidence;
    _readNew = createReader(_db);
    return;
  }
  const rows = _readNew();
  // Keep today and yesterday only.
  const yesterday = localDateOffset(-1);
  for (const k of _known.heard) if (k.slice(0, 10) < yesterday) _known.heard.delete(k);
  const msgs = MESSAGES[notify.language(raw)] || MESSAGES.en;
  for (const m of judge(_db, rows, _known, conf, msgs, _ebirdFreq && _ebirdFreq.checkRarity)) await sendBird(m, raw, msgs);
}

// ── Public API ────────────────────────────────────────────────────────────
function start(db, parseBirdnetConf, ebirdFreq) {
  _db = db;
  _parseBirdnetConf = parseBirdnetConf;
  _ebirdFreq = ebirdFreq || null;
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await _poll(); } catch (e) { console.error('[notif-watcher]', e.message); }
    busy = false;
  };
  setTimeout(run, 10000);                     // let the server start
  _pollTimer = setInterval(run, POLL_INTERVAL);
  console.log('[notif-watcher] Started (poll every 30s)');
}

function stop() {
  if (_pollTimer) { clearInterval(_pollTimer); _pollTimer = null; }
}

module.exports = { start, stop, pickReason, judge, load, rulesOf, daysMissed, MESSAGES };
