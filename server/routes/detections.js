'use strict';
/**
 * Detection routes — taxonomy, validations, flagged, bulk-validate. Nothing is
 * deleted here: the Purge page and its trash are the only way out.
 */
const path = require('path');
const fs = require('fs');
const { localDateStr } = require('../lib/local-date');

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const VERSION = require('../../package.json').version;   // of the code that runs
const aggregates = require('../lib/aggregates');
const { refreshRejected } = require('../lib/db');
const { toEbird } = require('../lib/taxonomy-synonyms');
const { familyNames } = require('../lib/family-names');
const { clearQueryCache } = require('./data');
const resultCache = require('../lib/result-cache');
const { flagDetections } = require('../lib/flagging');
const reviewQueue = require('../lib/review-queue');
const setAside = require('../lib/set-aside');
const answers = require('../lib/answers');
const { confParam } = require('../lib/config');
const safeConfig = require('../lib/safe-config');
const { mayRead, effectiveMode } = require('../lib/auth');
const { isBird } = require('../lib/bird-names');
const { UNKNOWN } = require('../lib/other-birds');

// Days whose daily totals wait to be recomputed after a validation, one
// per turn of the event loop so that requests keep being served.
const _pendingDays = new Set();
let _refreshing = false, _marked = false;
const REBUILD_MARK = path.join(PROJECT_ROOT, 'config', '.rebuild-aggregates');
function refreshDaysLater(days, dbWrite) {
  for (const d of days) if (/^\d{4}-\d{2}-\d{2}$/.test(d || '')) _pendingDays.add(d);
  if (!dbWrite) return;
  // A long queue survives a restart: the totals are then rebuilt at startup.
  if (_pendingDays.size > 3 && !_marked) { _marked = true; try { fs.writeFileSync(REBUILD_MARK, ''); } catch (e) { console.warn('[aggregates]', e.message); } }
  if (_refreshing) return;
  _refreshing = true;
  // One day is over before anyone looks: a task from a few days on.
  let task = null, done = 0;
  const step = () => {
    if (!task && _pendingDays.size > 3) task = require('../lib/tasks').begin('totals', { quiet: true });
    if (task) task.progress(done, done + _pendingDays.size);
    const day = _pendingDays.values().next().value;
    if (!day) { _refreshing = false; if (task) task.end(); if (_marked) { _marked = false; fs.rmSync(REBUILD_MARK, { force: true }); } return; }
    _pendingDays.delete(day); done++;
    try { aggregates.refreshToday(dbWrite, day); } catch (e) { console.warn('[bulk-validate] aggregates:', e.message); }
    // A day takes about a second on a Pi 5: the pages get their turn between two.
    setTimeout(step, 400);
  };
  setImmediate(step);
}
const pendingDays = () => _pendingDays.size;

const UNKNOWN_DET = JSON.stringify({ error: 'No such detection', code: 'unknown_detection' });
/** Tells whether a row { date, time, sci_name } is a detection of this station, in the trash or not. */
function known(db, dbWrite) {
  const q = (c, t) => { try { return c.prepare(`SELECT 1 FROM ${t} WHERE Date = ? AND Time = ? AND Sci_Name = ? LIMIT 1`); } catch { return null; } };
  const live = q(db, 'detections'), trash = q(dbWrite || db, 'detections_trashed');
  return d => !!d && [live, trash].some(x => x && x.get(String(d.date), String(d.time), String(d.sci_name)));
}
/** Who answers: the name of the session, nothing when the station asks for none. */
const whoIs = req => (req.user === '__bearer__' ? 'token' : req.user && req.user !== '__internal__' ? String(req.user).slice(0, 80) : '');
/** From the clips a page played, a function of a row: was its song heard? null when the page does not say. */
function playedOf(db, dets, files) {
  if (!Array.isArray(files)) return null;
  const set = new Set(files.filter(f => typeof f === 'string' && f).slice(0, 1000)), songs = new Set();
  if (set.size) {
    const q = db.prepare('SELECT File_Name FROM detections WHERE Date = ? AND Time = ? AND Sci_Name = ?').pluck();
    for (const d of dets) if (q.all(d.date, d.time, d.sci_name).some(f => set.has(f))) songs.add(answers.songOf(d));
  }
  return d => songs.has(answers.songOf(d));
}

const DETECTION_RULES_PATH = path.join(PROJECT_ROOT, 'config', 'detection_rules.json');

/** The species set aside, with the names the station gives them. */
const quietList = (db, raw) => Object.entries(reviewQueue.cleanQuiet(raw)).flatMap(([rule, l]) => l.map(sci => ({ rule, sci_name: sci, com_name: db.prepare('SELECT Com_Name FROM detections WHERE Sci_Name = ? LIMIT 1').pluck().get(sci) || sci })));
const QUIET_PATH = path.join(PROJECT_ROOT, 'config', 'review-quiet.json');

/**
 * The songs to check between two dates (lib/review-queue.js): the same list,
 * and so the same number, for the menu, the bell, the review page and Today.
 * → { open, below }: at or above the threshold, and under it.
 */
async function toReview(ctx, dateFrom, dateTo = dateFrom, conf = confParam()) {
  const rules = ctx.readJsonFile(DETECTION_RULES_PATH) || {};
  if (!rules.auto_flag || !rules.rules) return { open: [], below: [] };
  // Kept a minute, cleared by any validation through clearQueryCache.
  const mtime = p => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
  const calendar = require('../lib/migration-data').current();
  const range = `${dateFrom}:${dateTo}:${mtime(DETECTION_RULES_PATH)}:${calendar ? calendar.at : ''}`, key = `review:${range}:${conf}:${mtime(QUIET_PATH)}`;
  let out = resultCache.get(key);
  if (!out) {
    // What the rules flag does not depend on the threshold: read once.
    let all = resultCache.get('flagged:' + range);
    if (!all) {
      const c = await ctx.parseBirdnetConf();
      all = flagDetections(ctx.db, rules, { dateFrom, dateTo, lat: parseFloat(c.LATITUDE || c.LAT), lon: parseFloat(c.LONGITUDE || c.LON), calendar });
      resultCache.set('flagged:' + range, all, 60 * 1000);
    }
    out = await reviewQueue.songs(ctx.db, all, { conf, quiet: ctx.readJsonFile(QUIET_PATH) });
    resultCache.set(key, out, 60 * 1000);
  }
  return out;
}

function handle(req, res, pathname, ctx) {
  const { requireAuth, db, dbWrite, birdashDb, taxonomyDb, readJsonFile } = ctx;

  // ── Route : GET /api/taxonomy ─────────────────────────────────────────────
  // Returns taxonomy for all detected species (joined with detections)
  if (req.method === 'GET' && pathname === '/api/taxonomy') {
    (async () => {
      try {
        if (!taxonomyDb) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Taxonomy database not available' }));
          return;
        }
        const params = new URL(req.url, 'http://x').searchParams;
        const lang = params.get('lang') || '';

        // Cache taxonomy for 10 min (expensive DISTINCT + N lookups)
        const taxCacheKey = `tax_${lang}`;
        const taxHit = resultCache.get(taxCacheKey);
        if (taxHit) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(taxHit);
          return;
        }

        const famTr = familyNames(taxonomyDb, lang);

        // Get all detected species
        const detected = db.prepare('SELECT DISTINCT Sci_Name, Com_Name FROM active_detections ORDER BY Sci_Name').all();
        // Lookup taxonomy for each
        const lookup = taxonomyDb.prepare('SELECT * FROM species_taxonomy WHERE sci_name = ?');
        const result = detected.map(d => {
          const tax = lookup.get(d.Sci_Name) || lookup.get(toEbird[d.Sci_Name] || '');
          const familyCom = tax ? (famTr[tax.family_sci] || tax.family_com) : null;
          return {
            sciName: d.Sci_Name,
            comName: d.Com_Name,
            order: tax ? tax.order_name : null,
            familySci: tax ? tax.family_sci : null,
            familyCom,
            ebirdCode: tax ? tax.ebird_code : null,
            taxonOrder: tax ? tax.taxon_order : null,
          };
        });
        // Build summary: orders and families with counts
        const orders = {}, families = {};
        for (const r of result) {
          if (r.order) orders[r.order] = (orders[r.order] || 0) + 1;
          if (r.familySci) {
            if (!families[r.familySci]) families[r.familySci] = { name: r.familyCom, order: r.order, count: 0 };
            families[r.familySci].count++;
          }
        }
        const json = JSON.stringify({ species: result, orders, families });
        resultCache.set(taxCacheKey, json, 10 * 60 * 1000);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(json);
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }


  // ── Route : GET /api/validations ──────────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/validations') {
    if (!birdashDb) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'birdash.db not available' }));
      return;
    }
    try {
      const url = new URL(req.url, 'http://localhost');
      const date    = url.searchParams.get('date');
      const species = url.searchParams.get('species');
      let sql = 'SELECT date, time, sci_name, status, notes, updated_at, heard FROM validations';
      const conditions = [];
      const params = [];
      if (date) { conditions.push('date = ?'); params.push(date); }
      if (species) { conditions.push('sci_name = ?'); params.push(species); }
      if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
      sql += ' ORDER BY date DESC, time DESC';
      const rows = birdashDb.prepare(sql).all(...params);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rows));
    } catch (err) {
      console.error('[validations GET]', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return true;
  }

  // ── Route : GET /api/answers?date=&time=&sci=&file= ───────────────────────
  // What was said about a detection, the newest first (lib/answers.js). file:
  // its clip, when the time is that of another row of the song. The name goes
  // only to who is signed in, or to a station that asks for no sign-in.
  if (req.method === 'GET' && pathname === '/api/answers') {
    try {
      const q = new URL(req.url, 'http://x').searchParams, d = { date: q.get('date') || '', time: q.get('time') || '', sci_name: q.get('sci') || '' };
      let list = birdashDb ? answers.history(birdashDb, d) : [];
      if (!list.length && birdashDb && q.get('file')) {
        const time = db.prepare('SELECT Time FROM detections WHERE Date = ? AND Sci_Name = ? AND File_Name = ? LIMIT 1').pluck().get(d.date, d.sci_name, q.get('file'));
        if (time && time !== d.time) list = answers.history(birdashDb, { ...d, time });
      }
      const named = effectiveMode() === 'off' || !!req.user;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ answers: named ? list : list.map(a => ({ ...a, who: '' })) }));
    } catch (e) {
      console.error('[answers]', e.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'answers failed' }));
    }
    return true;
  }

  // ── Route : POST /api/validations ─────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/validations') {
    if (!requireAuth(req, res)) return true;
    if (!birdashDb) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'birdash.db not available' }));
      return;
    }
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { date, time, sciName, status, notes } = JSON.parse(body);
        if (!date || !time || !sciName) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'date, time, sciName required' }));
          return;
        }
        const validStatuses = ['confirmed', 'doubtful', 'rejected', 'unreviewed'];
        if (status && !validStatuses.includes(status)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid status. Must be: ' + validStatuses.join(', ') }));
          return;
        }
        const row = [{ date, time, sci_name: sciName }];
        if (!status || status === 'unreviewed') answers.undo(birdashDb, row, { who: whoIs(req) });
        else if (!known(db, dbWrite)(row[0])) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(UNKNOWN_DET); return; }
        else answers.give(birdashDb, row, { status, notes: typeof notes === 'string' ? notes : '', who: whoIs(req) });
        // Validation changes what active_detections returns, and cached
        // query results still hold the old data.
        refreshRejected();
        clearQueryCache();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        // The day's totals and the species' lifetime figures follow.
        refreshDaysLater([date], dbWrite);
      } catch (err) {
        console.error('[validations POST]', err.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return true;
  }

  // ── Route : GET /api/validation-stats ─────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/validation-stats') {
    if (!birdashDb) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'birdash.db not available' }));
      return;
    }
    try {
      const qs = new URL(req.url, 'http://x').searchParams;
      const date = qs.get('date');
      let whereClause = '', params = [];
      if (date) { whereClause = ' WHERE date = ?'; params = [date]; }

      const rows = birdashDb.prepare(
        'SELECT status, COUNT(*) as count FROM validations' + whereClause + ' GROUP BY status'
      ).all(...params);
      const stats = { confirmed: 0, doubtful: 0, rejected: 0 };
      for (const r of rows) stats[r.status] = r.count;

      // Per-species aggregation (majority status per species for the date)
      let bySpecies = {};
      if (date) {
        const spRows = birdashDb.prepare(
          'SELECT sci_name, status, COUNT(*) as n FROM validations WHERE date = ? GROUP BY sci_name, status ORDER BY sci_name, n DESC'
        ).all(date);
        // Keep majority status per species
        const seen = {};
        for (const r of spRows) {
          if (!seen[r.sci_name]) { seen[r.sci_name] = r.status; bySpecies[r.sci_name] = r.status; }
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...stats, bySpecies }));
    } catch (err) {
      console.error('[validation-stats]', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return true;
  }

  // Route : GET /api/health
  if (req.method === 'GET' && pathname === '/api/health') {
    try {
      // ?light=1: just "the server answers", for a response time that is
      // the server's own (Supervision). Without it, unchanged for monitors.
      if (!mayRead(req)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return true;
      }
      if (/[?&]light=1\b/.test(req.url)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', version: VERSION }));
        return true;
      }
      // Use raw detections (not the VIEW) for the global count — the VIEW
      // does a NOT EXISTS on 1M+ rows which takes 4s. The 13 rejected
      // entries are 0.001% and irrelevant for the health check.
      const row = db.prepare("SELECT COUNT(*) as total FROM detections").get();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', total_detections: row.total }));
    } catch (err) {
      console.error('[health]', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error' }));
    }
    return true;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ══════════════════════════════════════════════════════════════════════════
  // (readJsonFile/writeJsonFileAtomic defined before createServer)

  // ══════════════════════════════════════════════════════════════════════════
  // ── DETECTION RULES MODULE ──────────────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════

  // ── Route : GET /api/flagged-detections ─────────────────────────────────
  // The songs to check (server/lib/review-queue.js), with their validation.
  // conf: display threshold by default; `all=1` adds the songs under it, whose
  // number is always given (`below`). Filters: species (scientific or common name), status
  // (unreviewed | doubtful | open = both, the default), reason (rule code),
  // maxConf. Paging: offset, limit (≤ 2000). keys=1 returns only the keys of
  // every match (for actions on a whole filter). `summary` counts by rule,
  // species and group (with its three newest detections) after the species
  // and status filters; `unreviewed` counts the whole range (menu badge).
  // queue=1 adds `summary.queue`, the number of each species whatever the
  // one asked for. source=unjudged: every song nobody has judged, flagged or
  // not, for one species (scientific name).
  if (req.method === 'GET' && pathname === '/api/flagged-detections') {
    (async () => {
      try {
        const rules = readJsonFile(DETECTION_RULES_PATH) || {};
        const qs = new URLSearchParams(req.url.split('?')[1] || '');
        const dateFrom = qs.get('dateFrom') || qs.get('date') || localDateStr();
        const dateTo = qs.get('dateTo') || dateFrom;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'dateFrom and dateTo must be YYYY-MM-DD' }));
          return;
        }
        const limit = Math.max(1, Math.min(parseInt(qs.get('limit') || '500') || 500, 2000));
        const offset = Math.max(0, parseInt(qs.get('offset') || '0') || 0);
        const species = qs.get('species') || '';
        const reason = qs.get('reason') || '';
        const status = ['unreviewed', 'doubtful'].includes(qs.get('status')) ? qs.get('status') : 'open';
        const maxConf = qs.has('maxConf') ? parseFloat(qs.get('maxConf')) : null;
        const unjudged = qs.get('source') === 'unjudged';
        if (!unjudged && (!rules.auto_flag || !rules.rules)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ flagged: [], dateFrom, dateTo, total: 0, returned: 0, unreviewed: 0, below: 0, quiet: [], summary: null }));
          return;
        }

        const conf = confParam(qs.get('conf'));
        const queue = unjudged ? { open: species ? await reviewQueue.unjudged(db, { dateFrom, dateTo, conf, sci: species, status }) : [], below: [] }
          : await toReview(ctx, dateFrom, dateTo, conf);
        const open = qs.get('all') === '1' ? [...queue.open, ...queue.below].sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)) : queue.open;

        const waiting = async () => {
          if (unjudged) return reviewQueue.unjudged(db, { dateFrom, dateTo, conf, status });
          const by = new Map();
          for (const d of open) {
            if ((status !== 'open' && d.validation !== status) || (reason && !d.reason_codes.includes(reason))) continue;
            const x = by.get(d.sci_name) || { sci_name: d.sci_name, com_name: d.com_name, count: 0 };
            x.count++; by.set(d.sci_name, x);
          }
          return [...by.values()].sort((a, b) => b.count - a.count || a.sci_name.localeCompare(b.sci_name));
        };

        // Species (scientific or common name, the Today page sends the
        // latter) → status → counts by rule, species, group → rule →
        // confidence.
        const bySpecies = species ? open.filter(d => d.sci_name === species || d.com_name === species) : open;
        const summary = { open: bySpecies.length, unreviewed: 0, doubtful: 0, reasons: {}, species: [], groups: [] };
        for (const d of bySpecies) summary[d.validation === 'doubtful' ? 'doubtful' : 'unreviewed']++;
        const byStatus = status === 'open' ? bySpecies : bySpecies.filter(d => d.validation === status);
        const sp = new Map(), gr = new Map();
        for (const d of byStatus) {
          const s1 = sp.get(d.sci_name) || { sci_name: d.sci_name, com_name: d.com_name, count: 0 };
          s1.count++; sp.set(d.sci_name, s1);
          for (const c of d.reason_codes) {
            summary.reasons[c] = (summary.reasons[c] || 0) + 1;
            const k = d.sci_name + '|' + c;
            const g = gr.get(k) || { sci_name: d.sci_name, com_name: d.com_name, reason: c, count: 0, min_conf: 1, max_conf: 0, first: d.date, last: d.date, samples: [] };
            g.count++;
            if (g.samples.length < 3) g.samples.push({ date: d.date, time: d.time, clip_time: d.clip_time, sci_name: d.sci_name, com_name: d.com_name, confidence: d.confidence, file_name: d.file_name });
            g.min_conf = Math.min(g.min_conf, d.confidence); g.max_conf = Math.max(g.max_conf, d.confidence);
            if (d.date < g.first) g.first = d.date;
            if (d.date > g.last) g.last = d.date;
            gr.set(k, g);
          }
        }
        summary.species = [...sp.values()].sort((a, b) => b.count - a.count);
        // Every species that waits, whatever the one looked at: the list beside
        // the sheet. Asked for, since the unjudged songs take a read of the period.
        if (qs.get('queue') === '1') summary.queue = await waiting();
        summary.groups = [...gr.values()].sort((a, b) => b.count - a.count);

        let list = byStatus;
        if (reason) list = list.filter(d => d.reason_codes.includes(reason));
        summary.below = {};
        for (const th of [30, 40, 50, 60, 70, 80, 90]) summary.below[th] = list.filter(d => d.confidence < th / 100).length;
        if (maxConf != null && !isNaN(maxConf)) list = list.filter(d => d.confidence < maxConf);
        if (qs.get('sort') === 'conf') list = list.slice().sort((a, b) => a.confidence - b.confidence);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (qs.get('keys') === '1') {
          res.end(JSON.stringify({
            total: list.length,
            keys: list.map(d => ({ date: d.date, time: d.time, times: d.times, sci_name: d.sci_name, com_name: d.com_name, confidence: d.confidence, validation: d.validation })),
          }));
          return;
        }
        const page = list.slice(offset, offset + limit);
        res.end(JSON.stringify({
          flagged: page, dateFrom, dateTo,
          total: list.length, returned: page.length, offset,
          unreviewed: open.filter(d => d.validation === 'unreviewed').length,
          below: queue.below.length, quiet: quietList(db, readJsonFile(QUIET_PATH)),
          aside: setAside.summary(db).filter(a => a.on && a.n).map(({ sci, com, n }) => ({ sci, com, n })),
          summary,
        }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // ── Route : POST /api/review-quiet ──────────────────────────────────────
  // { sci, rule, quiet }: stops asking about a species at an unusual hour
  // (rules nocturnal_day, diurnal_night), or asks again.
  if (req.method === 'POST' && pathname === '/api/review-quiet') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 2000) req.destroy(); });
    req.on('end', async () => {
      const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      let q;
      try { q = JSON.parse(body); } catch { return send(400, { error: 'Invalid JSON' }); }
      const { sci, rule, quiet } = q || {};
      if (!reviewQueue.HOUR_RULES.includes(rule) || typeof quiet !== 'boolean' || !reviewQueue.cleanQuiet({ [rule]: [sci] })[rule].length) return send(400, { error: 'sci, rule and quiet required' });
      try {
        const next = await safeConfig.updateConfig(QUIET_PATH, cur => {
          const c = reviewQueue.cleanQuiet(cur);
          c[rule] = c[rule].filter(s => s !== sci).concat(quiet ? [sci] : []);
          return reviewQueue.cleanQuiet(c);
        }, null, { label: 'POST /api/review-quiet' });
        send(200, { ok: true, quiet: quietList(db, next) });
      } catch (e) { console.error('[review-quiet]', e.message); send(500, { error: 'could not be saved' }); }
    });
    return true;
  }

  // ── Route : POST /api/bulk-validate ─────────────────────────────────────
  // One answer for one or several detections (lib/answers.js). heard, with
  // « rejected »: the species heard instead in that one song, or '?'
  // (lib/other-birds.js). « unreviewed » takes the last answer back. page: where
  // from; played: the clips played there since it was opened. → now: what
  // stands, { status, heard }, or null when it differs from a song to the next.
  if (req.method === 'POST' && pathname === '/api/bulk-validate') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { detections, status, notes, heard, page, played } = JSON.parse(body);
        if (!detections || !Array.isArray(detections) || !['confirmed', 'rejected', 'doubtful', 'unreviewed'].includes(status)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'detections array and status required' }));
          return;
        }
        const oneSong = l => l.length > 0 && l.length <= 50 && l.every(d => d && d.date === l[0].date && d.sci_name === l[0].sci_name);
        if (heard !== undefined && !(status === 'rejected' && oneSong(detections) && (heard === UNKNOWN
          || (typeof heard === 'string' && /^[A-Z][a-z]+( [a-z-]+){1,2}$/.test(heard) && heard !== detections[0].sci_name && isBird(ctx.taxonomyDb, heard))))) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'heard: another bird, for one rejected song' }));
          return;
        }
        // An answer is about a detection of this station: one that was deleted
        // meanwhile is left out, and none at all is an error.
        const undo = status === 'unreviewed', isKnown = known(db, dbWrite), dets = undo ? detections : detections.filter(isKnown);
        if (detections.length && !dets.length) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(UNKNOWN_DET); return; }
        const how = { who: whoIs(req), page: /^[a-z][a-z-]{0,30}$/.test(page || '') ? page : '' };
        // « unreviewed » takes back the last answer: the one before returns.
        const now = undo ? answers.undo(birdashDb, dets, how)
          : answers.give(birdashDb, dets, { ...how, status, heard: heard || null, notes: typeof notes === 'string' ? notes : '', played: playedOf(db, dets, played) });
        refreshRejected();
        clearQueryCache();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, count: dets.length, now: now.length === 1 || now.every(x => x.status === now[0].status && x.heard === now[0].heard) ? now[0] : null }));
        // Daily totals of every day touched, after the answer and one day
        // at a time (about 0.6 s a day on a Pi 5: a group spread over a
        // season would otherwise hold the server for minutes).
        refreshDaysLater(dets.map(d => d.date), dbWrite);
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return true;
  }

  // ── AUDIO CONFIG MODULE ─────────────────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════


  // (Adaptive gain: state, agPushSample, agUpdate defined at module level)



  return false;
}

module.exports = { handle, toReview, refreshDaysLater, pendingDays };
