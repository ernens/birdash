'use strict';
/**
 * Detection routes — CRUD, taxonomy, validations, model-comparison, flagged, bulk-validate
 */
const path = require('path');
const { logSafe } = require('../lib/log-safe');
const fs = require('fs');
const fsp = fs.promises;
const { localDateStr, localDateOffset } = require('../lib/local-date');

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const aggregates = require('../lib/aggregates');
const { refreshRejected } = require('../lib/db');
const { toEbird } = require('../lib/taxonomy-synonyms');
const { clearQueryCache } = require('./data');
const resultCache = require('../lib/result-cache');
const { clipInUse } = require('../lib/clip-files');
const { flagDetections, LABELS_FR: FLAG_LABELS } = require('../lib/flagging');

// Use the centralized result cache (cleared on mutations via clearAll())
function cached(key, ttlMs, fn) {
  const hit = resultCache.get(key);
  if (hit) return hit;
  const data = fn();
  resultCache.set(key, data, ttlMs);
  return data;
}

// Days whose daily totals wait to be recomputed after a validation, one
// per turn of the event loop so that requests keep being served.
const _pendingDays = new Set();
let _refreshing = false;
function refreshDaysLater(days, dbWrite) {
  for (const d of days) if (/^\d{4}-\d{2}-\d{2}$/.test(d || '')) _pendingDays.add(d);
  if (_refreshing || !dbWrite) return;
  _refreshing = true;
  const step = () => {
    const day = _pendingDays.values().next().value;
    if (!day) { _refreshing = false; return; }
    _pendingDays.delete(day);
    try { aggregates.refreshToday(dbWrite, day); } catch (e) { console.warn('[bulk-validate] aggregates:', e.message); }
    setImmediate(step);
  };
  setImmediate(step);
}

function handle(req, res, pathname, ctx) {
  const { requireAuth, db, dbWrite, birdashDb, taxonomyDb, readJsonFile, JSON_CT, SONGS_DIR, parseBirdnetConf } = ctx;

  // ── Route : DELETE /api/detections ─────────────────────────────────────────
  // Delete a single detection by composite key (Date + Time + Com_Name,
  // and Model when given)
  if (req.method === 'DELETE' && pathname === '/api/detections') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      (async () => {
        try {
          const { date, time, comName, model } = JSON.parse(body);
          if (!date || !time || !comName) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'date, time, comName required' }));
            return;
          }

          // Get file names before deleting — use raw table, NOT the VIEW
          // (rejected items are filtered out of active_detections, so purging
          // rejected detections would return 0 rows and silently fail).
          // With the model, only that row: the two models can report the
          // same second.
          const byModel = typeof model === 'string' && model !== '';
          const where = 'Date=? AND Time=? AND Com_Name=?' + (byModel ? ' AND Model=?' : '');
          const keys = byModel ? [date, time, comName, model] : [date, time, comName];
          const rows = dbWrite.prepare(
            `SELECT File_Name FROM detections WHERE ${where}`
          ).all(...keys);

          if (rows.length === 0) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Detection not found' }));
            return;
          }

          // Delete from DB
          const result = dbWrite.prepare(
            `DELETE FROM detections WHERE ${where}`
          ).run(...keys);

          // Delete associated files (mp3 + png), unless another detection
          // still plays them.
          const fileErrors = [];
          let filesKept = 0;
          for (const name of new Set(rows.map(r => r.File_Name))) {
            const m = name.match(/^(.+?)-\d+-(\d{4}-\d{2}-\d{2})-/);
            if (!m) continue;
            if (clipInUse(dbWrite, name)) { filesKept++; continue; }
            const filePath = path.join(SONGS_DIR, m[2], m[1], name);
            for (const fp of [filePath, filePath + '.png']) {
              try { await fsp.unlink(fp); } catch(e) {
                if (e.code !== 'ENOENT') fileErrors.push(fp);
              }
            }
          }

          // Invalidate caches + refresh aggregates so the UI immediately
          // reflects the deletion without waiting for the 5-min timer.
          clearQueryCache(); resultCache.clearAll();
          try { aggregates.refreshToday(dbWrite, date); } catch {}

          console.log(`[delete] Removed ${result.changes} detection(s): ${logSafe(comName)} ${logSafe(date)} ${logSafe(time)}`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, deleted: result.changes, filesKept, fileErrors }));
        } catch(e) {
          console.error('[delete]', e.message);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: e.message }));
        }
      })();
    });
    return true;
  }

  // ── Route : DELETE /api/detections/species ─────────────────────────────────
  // Bulk-delete ALL detections for a species (requires typed confirmation)
  if (req.method === 'DELETE' && pathname === '/api/detections/species') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      (async () => {
        try {
          const { comName, confirmName } = JSON.parse(body);
          if (!comName || typeof comName !== 'string') {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'comName required' }));
            return;
          }
          // Safety: user must type the exact species name to confirm
          if (confirmName !== comName) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Confirmation name does not match' }));
            return;
          }

          // Get all file names first
          const rows = dbWrite.prepare(
            'SELECT File_Name FROM active_detections WHERE Com_Name=?'
          ).all(comName);

          if (rows.length === 0) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'No detections found for this species' }));
            return;
          }

          // Delete all from DB in a transaction
          const deleteAll = dbWrite.transaction(() => {
            return dbWrite.prepare('DELETE FROM detections WHERE Com_Name=?').run(comName);
          });
          const result = deleteAll();

          // Delete associated files
          const fileErrors = [];
          let filesDeleted = 0;
          for (const row of rows) {
            const m = row.File_Name.match(/^(.+?)-\d+-(\d{4}-\d{2}-\d{2})-/);
            if (!m) continue;
            const filePath = path.join(SONGS_DIR, m[2], m[1], row.File_Name);
            for (const fp of [filePath, filePath + '.png']) {
              try { await fsp.unlink(fp); filesDeleted++; } catch(e) {
                if (e.code !== 'ENOENT') fileErrors.push(fp);
              }
            }
          }

          // Try to clean up empty directories
          const dirs = new Set();
          for (const row of rows) {
            const m = row.File_Name.match(/^(.+?)-\d+-(\d{4}-\d{2}-\d{2})-/);
            if (m) dirs.add(path.join(SONGS_DIR, m[2], m[1]));
          }
          for (const dir of dirs) {
            try {
              const remaining = await fsp.readdir(dir);
              if (remaining.length === 0) await fsp.rmdir(dir);
            } catch(e) { /* ignore */ }
          }

          clearQueryCache(); resultCache.clearAll();
          try { aggregates.rebuildAll(dbWrite); } catch {} // full rebuild after bulk delete

          console.log(`[delete-species] Removed ${result.changes} detections for "${comName}", ${filesDeleted} files deleted`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, deleted: result.changes, filesDeleted, fileErrors }));
        } catch(e) {
          console.error('[delete-species]', e.message);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: e.message }));
        }
      })();
    });
    return true;
  }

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

        // Build a family_sci → localized family_com map if lang is provided
        const famTr = {};
        if (lang && lang !== 'en') {
          const trRows = taxonomyDb.prepare('SELECT family_sci, family_com FROM family_translations WHERE locale = ?').all(lang);
          for (const r of trRows) famTr[r.family_sci] = r.family_com;
        }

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
      let sql = 'SELECT date, time, sci_name, status, notes, updated_at FROM validations';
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
        const now = new Date().toISOString();
        // If status is 'unreviewed', delete the row (reset)
        if (status === 'unreviewed') {
          birdashDb.prepare('DELETE FROM validations WHERE date = ? AND time = ? AND sci_name = ?')
            .run(date, time, sciName);
        } else {
          birdashDb.prepare(`INSERT INTO validations (date, time, sci_name, status, notes, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(date, time, sci_name) DO UPDATE SET
              status = excluded.status,
              notes = COALESCE(excluded.notes, notes),
              updated_at = excluded.updated_at`)
            .run(date, time, sciName, status || 'unreviewed', notes || '', now);
        }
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
      if (/[?&]light=1\b/.test(req.url)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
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
  // ── Route : GET /api/model-comparison ────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/model-comparison') {
    (async () => {
      try {
        const qs = new URLSearchParams(req.url.split('?')[1] || '');
        const days = Math.min(parseInt(qs.get('days') || '7'), 90);
        const minDate = qs.get('dateFrom') || localDateOffset(-days);
        // Confidence filter — consistent with all other endpoints (default 0.7)
        const minConf = require('../lib/config').confParam(qs.get('minConf'));

        const cacheKey = `mc_${minDate}_${minConf}`;
        const hit = resultCache.get(cacheKey);
        if (hit) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(hit));
          return;
        }

        // Models active in period (confidence-filtered to avoid counting noise)
        const models = db.prepare(`
          SELECT DISTINCT Model FROM active_detections WHERE Date >= ? AND Confidence >= ?
        `).all(minDate, minConf).map(r => r.Model);

        // Per-model stats — confidence filter prevents low-quality detections from inflating counts
        const stats = {};
        for (const m of models) {
          const row = db.prepare(`
            SELECT COUNT(*) as total, COUNT(DISTINCT Sci_Name) as species,
                   round(AVG(Confidence),3) as avg_conf
            FROM active_detections WHERE Date >= ? AND Model = ? AND Confidence >= ?
          `).get(minDate, m, minConf);
          stats[m] = row;
        }

        // Species unique to each model — confidence filter applied to both sides
        const unique = {};
        for (const m of models) {
          const others = models.filter(o => o !== m);
          if (others.length === 0) continue;
          const placeholders = others.map(() => '?').join(',');
          const rows = db.prepare(`
            SELECT d.Sci_Name, d.Com_Name, COUNT(*) as n, round(AVG(d.Confidence),3) as avg_conf
            FROM active_detections d
            WHERE d.Date >= ? AND d.Model = ? AND d.Confidence >= ?
            AND d.Sci_Name NOT IN (
              SELECT DISTINCT Sci_Name FROM active_detections
              WHERE Date >= ? AND Model IN (${placeholders}) AND Confidence >= ?
            )
            GROUP BY d.Sci_Name ORDER BY n DESC
          `).all(minDate, m, minConf, minDate, ...others, minConf);
          unique[m] = rows;
        }

        // Species detected by ALL models (overlap) — confidence filter for fair comparison
        let overlap = [];
        if (models.length >= 2) {
          const m1 = models[0], m2 = models[1];
          overlap = db.prepare(`
            SELECT a.Sci_Name, a.Com_Name,
              a.n as n1, a.avg_conf as conf1,
              b.n as n2, b.avg_conf as conf2
            FROM (
              SELECT Sci_Name, Com_Name, COUNT(*) as n, round(AVG(Confidence),3) as avg_conf
              FROM active_detections WHERE Date >= ? AND Model = ? AND Confidence >= ? GROUP BY Sci_Name
            ) a
            INNER JOIN (
              SELECT Sci_Name, COUNT(*) as n, round(AVG(Confidence),3) as avg_conf
              FROM active_detections WHERE Date >= ? AND Model = ? AND Confidence >= ? Group BY Sci_Name
            ) b ON a.Sci_Name = b.Sci_Name
            ORDER BY (a.n + b.n) DESC
            LIMIT 30
          `).all(minDate, m1, minConf, minDate, m2, minConf);
        }

        // Daily detection counts per model — confidence filter for consistency
        const daily = db.prepare(`
          SELECT Date, Model, COUNT(*) as n
          FROM active_detections WHERE Date >= ? AND Confidence >= ?
          GROUP BY Date, Model ORDER BY Date
        `).all(minDate, minConf);

        // How each model spreads its confidence, every stored detection of the
        // period (models score on different scales, so per model and in %).
        const histogram = {};
        for (const r of db.prepare(`
          SELECT Model, MIN(CAST(Confidence * 10 AS INTEGER), 9) as b, COUNT(*) as n
          FROM active_detections WHERE Date >= ?
          GROUP BY Model, b
        `).all(minDate)) {
          if (!models.includes(r.Model)) continue;
          (histogram[r.Model] = histogram[r.Model] || Array(10).fill(0))[r.b] = r.n;
        }

        const result = { models, stats, unique, overlap, daily, histogram, since: minDate };
        resultCache.set(cacheKey, result, 5 * 60 * 1000);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // (readJsonFile/writeJsonFileAtomic defined before createServer)

  // ══════════════════════════════════════════════════════════════════════════
  // ── DETECTION RULES MODULE ──────────────────────────────────────────────
  // ══════════════════════════════════════════════════════════════════════════

  const DETECTION_RULES_PATH = path.join(PROJECT_ROOT, 'config', 'detection_rules.json');

  // ── Route : GET /api/flagged-detections ─────────────────────────────────
  // Detections that match the flagging rules (server/lib/flagging.js), with
  // their validation. Filters: species (scientific or common name), status
  // (unreviewed | doubtful | open = both, the default), reason (rule code),
  // maxConf. Paging: offset, limit (≤ 2000). keys=1 returns only the keys of
  // every match (for actions on a whole filter). `summary` counts by rule,
  // species and group (with its three newest detections) after the species
  // and status filters; `unreviewed` counts the whole range (menu badge).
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
        if (!rules.auto_flag || !rules.rules) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ flagged: [], dateFrom, dateTo, total: 0, returned: 0, unreviewed: 0, summary: null }));
          return;
        }

        // The list without validations, kept a minute (cleared by any
        // validation through clearQueryCache).
        let mtime = 0;
        try { mtime = fs.statSync(DETECTION_RULES_PATH).mtimeMs; } catch {}
        const cacheKey = `flagged:${dateFrom}:${dateTo}:${mtime}`;
        let all = resultCache.get(cacheKey);
        if (!all) {
          const conf = await parseBirdnetConf();
          const lat = parseFloat(conf.LATITUDE || conf.LAT), lon = parseFloat(conf.LONGITUDE || conf.LON);
          all = flagDetections(db, rules, { dateFrom, dateTo, lat, lon });
          resultCache.set(cacheKey, all, 60 * 1000);
        }

        const validations = new Map();
        try {
          for (const v of birdashDb.prepare('SELECT date, time, sci_name, status FROM validations WHERE date >= ? AND date <= ?').all(dateFrom, dateTo)) {
            validations.set(`${v.date}|${v.time}|${v.sci_name}`, v.status);
          }
        } catch {}
        const open = [];
        for (const d of all) {
          const v = validations.get(`${d.date}|${d.time}|${d.sci_name}`);
          if (v === 'confirmed' || v === 'rejected') continue;
          open.push(Object.assign({}, d, { validation: v || 'unreviewed', reasons: d.reason_codes.map(c => FLAG_LABELS[c]) }));
        }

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
            if (g.samples.length < 3) g.samples.push({ date: d.date, time: d.time, sci_name: d.sci_name, com_name: d.com_name, confidence: d.confidence, file_name: d.file_name }); g.min_conf = Math.min(g.min_conf, d.confidence); g.max_conf = Math.max(g.max_conf, d.confidence);
            if (d.date < g.first) g.first = d.date;
            if (d.date > g.last) g.last = d.date;
            gr.set(k, g);
          }
        }
        summary.species = [...sp.values()].sort((a, b) => b.count - a.count);
        summary.groups = [...gr.values()].sort((a, b) => b.count - a.count);

        let list = byStatus;
        if (reason) list = list.filter(d => d.reason_codes.includes(reason));
        summary.below = {};
        for (const th of [30, 40, 50, 60, 70, 80]) summary.below[th] = list.filter(d => d.confidence < th / 100).length;
        if (maxConf != null && !isNaN(maxConf)) list = list.filter(d => d.confidence < maxConf);
        if (qs.get('sort') === 'conf') list = list.slice().sort((a, b) => a.confidence - b.confidence);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (qs.get('keys') === '1') {
          res.end(JSON.stringify({
            total: list.length,
            keys: list.map(d => ({ date: d.date, time: d.time, sci_name: d.sci_name, com_name: d.com_name, confidence: d.confidence, validation: d.validation })),
          }));
          return;
        }
        const page = list.slice(offset, offset + limit);
        res.end(JSON.stringify({
          flagged: page, dateFrom, dateTo,
          total: list.length, returned: page.length, offset,
          unreviewed: open.filter(d => d.validation === 'unreviewed').length,
          summary,
        }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // ── Route : POST /api/bulk-validate ─────────────────────────────────────
  // Bulk confirm or reject detections
  if (req.method === 'POST' && pathname === '/api/bulk-validate') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { detections, status, notes } = JSON.parse(body);
        if (!detections || !Array.isArray(detections) || !['confirmed', 'rejected', 'doubtful', 'unreviewed'].includes(status)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'detections array and status required' }));
          return;
        }
        const noteVal = typeof notes === 'string' ? notes : '';
        // UPSERT preserves any existing non-empty notes value when the caller
        // omits notes — so a normal review action on a previously
        // calibration-tagged row doesn't strip the tag.
        const stmt = birdashDb.prepare(`
          INSERT INTO validations (date, time, sci_name, status, notes, updated_at)
          VALUES (?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(date, time, sci_name) DO UPDATE SET
            status     = excluded.status,
            updated_at = excluded.updated_at,
            notes      = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE validations.notes END
        `);
        // 'unreviewed' removes the validation (undo on the review page).
        const del = birdashDb.prepare('DELETE FROM validations WHERE date = ? AND time = ? AND sci_name = ?');
        const tx = birdashDb.transaction(() => {
          for (const d of detections) {
            if (status === 'unreviewed') del.run(d.date, d.time, d.sci_name);
            else stmt.run(d.date, d.time, d.sci_name, status, noteVal);
          }
        });
        tx();
        refreshRejected();
        clearQueryCache();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, count: detections.length }));
        // Daily totals of every day touched, after the answer and one day
        // at a time (about 0.6 s a day on a Pi 5: a group spread over a
        // season would otherwise hold the server for minutes).
        refreshDaysLater(detections.map(d => d.date), dbWrite);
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

module.exports = { handle };
