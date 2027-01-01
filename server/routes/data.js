'use strict';
/**
 * Data routes — photo preferences, favorites, notes, query
 */
const path = require('path');
const { logSafe } = require('../lib/log-safe');
const fs = require('fs');

// Use centralized result cache (cleared on mutations via clearAll())
const resultCache = require('../lib/result-cache');
const reviewDays = require('../lib/review-days');
const dayRows = require('../lib/day-rows');
const { mayName } = require('../lib/auth');
const QUERY_CACHE_TTL = 2 * 60 * 1000;
const MAX_QUERY_ROWS = 10000;

// Exported so detections.js can invalidate after DELETE / edit. dets: the songs
// it is about ([{ date, sci_name }], none for a favourite); nothing when it can be anywhere.
function clearQueryCache(dets) { resultCache.clearAll(); reviewDays.forget(dets); dayRows.forget(dets); }

const { rarityContext, checkLocalRarity } = require('../lib/local-rarity');

/** Species of a day that are rare around here (eBird) or at the station,
 *  kept five minutes (home, Today). */
function raresOf({ db, ebirdFreq }, date, conf) {
  const key = 'rare-today:' + date + ':' + conf;
  let rares = resultCache.get(key);
  if (rares) return rares;
  // Today's species — small result set, VIEW cost is negligible
  const list = db.prepare(`SELECT Com_Name, Sci_Name, COUNT(*) as n
    FROM active_detections WHERE Date = ? AND Confidence >= ? GROUP BY Com_Name`).all(date, conf);
  // Past year at this threshold — shared with the timeline so both
  // pages call the same species rare (server/lib/local-rarity.js).
  const rc = rarityContext(db, date, conf);
  rares = [];
  for (const sp of list) {
    const { isRare, hist, source } = checkLocalRarity(rc, ebirdFreq, sp.Com_Name, sp.Sci_Name);
    if (isRare) rares.push({ ...sp, totalDet: hist + sp.n, source });
  }
  resultCache.set(key, rares, 5 * 60 * 1000);
  return rares;
}

function handle(req, res, pathname, ctx) {
  const { requireAuth, db, dbWrite, readJsonFile, writeJsonFileAtomic, JSON_CT, validateQuery, photoCacheKey, PHOTO_CACHE_DIR, ebirdFreq, SONGS_DIR, parseBirdnetConf } = ctx;

  // ── Route : GET /api/rare-today ──────────────────────────────────────────
  // Returns species detected today that are genuinely rare in the region
  // (via eBird) or locally (after 30+ days of data).
  // Uses raw `detections` table for historical scans (not the active_detections
  // VIEW) because the NOT EXISTS anti-join costs ~6s on 1M rows. The ~13
  // rejected detections are negligible for rarity classification.
  // Result cached 5 min via resultCache (cleared on mutations).
  // ── Route : GET /api/ebird-regional ──────────────────────────────────────
  // The species reported on eBird around the station lately: the rarities
  // page marks the rare species found there as plausible.
  if (req.method === 'GET' && pathname === '/api/ebird-regional') {
    const list = ebirdFreq && ebirdFreq.regionalList ? ebirdFreq.regionalList() : { species: [], ts: null };
    res.writeHead(200, JSON_CT);
    res.end(JSON.stringify(list));
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/rare-today') {
    (async () => {
      try {
        const { localDateStr } = require('../lib/local-date');
        const _qs = new URL(req.url, 'http://x').searchParams;
        const dateStr = _qs.get('date') || localDateStr();
        const conf = require('../lib/config').confParam(_qs.get('conf'));
        const rares = raresOf(ctx, dateStr, conf);
        res.writeHead(200, JSON_CT);
        res.end(JSON.stringify(rares));
      } catch (e) {
        res.writeHead(500, JSON_CT);
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // /api/photo-pref (GET/POST) now lives in routes/photos.js with the rest
  // of the photo logic, behind requireAuth for writes.

  // ── Route : GET /api/favorites/stats?conf=0.7 ───────────────────────────
  // Each favourite with its figures at the station's threshold, by
  // scientific name: total, first and last detection (date AND time, the
  // detection itself: it was the latest hour of any day, and the last date
  // counted detections under the threshold), today's count. Plus whether
  // the « favourite back today » alert is on.
  if (req.method === 'GET' && pathname === '/api/favorites/stats') {
    (async () => {
    try {
      const qs = new URL(req.url, 'http://x').searchParams;
      let conf = parseFloat(qs.get('conf'));
      if (!(conf >= 0 && conf <= 1)) conf = 0.7;
      const at07 = Math.abs(conf - 0.7) < 1e-9;
      let notify = false;
      try { const c = await parseBirdnetConf(); notify = String(c.NOTIFY_FAVORITES || '0') === '1'; } catch { /* no birdnet.conf */ }
      const favs = db.prepare('SELECT com_name, sci_name, added_at FROM favorites ORDER BY added_at DESC').all();
      const { localDateStr } = require('../lib/local-date');
      const today = localDateStr();
      // A favourite saved without its scientific name (older versions):
      // found through its common name.
      const sciOf = db.prepare('SELECT Sci_Name FROM detections WHERE Com_Name = ? LIMIT 1');
      const totals = at07
        ? db.prepare('SELECT count_07 AS n, first_07 AS first_date, last_07 AS last_date FROM species_stats WHERE sci_name = ?')
        : db.prepare('SELECT COUNT(*) AS n, MIN(Date) AS first_date, MAX(Date) AS last_date FROM active_detections WHERE Sci_Name = ? AND Confidence >= ?');
      const lastOf = db.prepare(`SELECT Date, Time, Confidence, File_Name, Model FROM active_detections
        WHERE Date = ? AND Sci_Name = ? AND Confidence >= ? ORDER BY Time DESC LIMIT 1`);
      const todayOf = db.prepare('SELECT COUNT(*) AS n FROM active_detections WHERE Date = ? AND Sci_Name = ? AND Confidence >= ?');
      const out = favs.map(f => {
        const sci = f.sci_name || (sciOf.get(f.com_name) || {}).Sci_Name || '';
        const tot = sci ? (at07 ? totals.get(sci) : totals.get(sci, conf)) || {} : {};
        const n = tot.n || 0;
        const last = n && tot.last_date ? lastOf.get(tot.last_date, sci, conf) : null;
        return {
          com_name: f.com_name, sci_name: sci, added_at: f.added_at,
          total_detections: n,
          first_date: n ? tot.first_date : null,
          last_date: last ? last.Date : null, last_time: last ? last.Time : null,
          last_conf: last ? last.Confidence : null, last_file: last ? last.File_Name : null, last_model: last ? last.Model : null,
          today_detections: sci ? todayOf.get(today, sci, conf).n : 0,
        };
      });
      res.writeHead(200, JSON_CT);
      res.end(JSON.stringify({
        favorites: out, conf, notify_favorites: notify,
        stats: { total: out.length, today_detections: out.reduce((s, f) => s + f.today_detections, 0),
                 active_today: out.filter(f => f.today_detections > 0).length },
      }));
    } catch(e) {
      res.writeHead(500, JSON_CT);
      res.end(JSON.stringify({ error: e.message }));
    }
    })();
    return true;
  }

  // ── Route : GET /api/favorites ────────────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/favorites') {
    try {
      const rows = db.prepare('SELECT com_name, sci_name, added_at FROM favorites ORDER BY added_at DESC').all();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rows));
    } catch(e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return true;
  }

  // ── Route : POST /api/favorites ───────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/favorites') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { action, com_name, sci_name } = JSON.parse(body);
        if (!com_name) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'com_name required' }));
          return;
        }
        if (action === 'remove') {
          dbWrite.prepare('DELETE FROM favorites WHERE com_name=?').run(com_name);
        } else {
          dbWrite.prepare('INSERT OR REPLACE INTO favorites (com_name, sci_name) VALUES (?, ?)').run(com_name, sci_name || '');
        }
        clearQueryCache([]); // clears resultCache too
        const rows = db.prepare('SELECT com_name, sci_name, added_at FROM favorites ORDER BY added_at DESC').all();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, favorites: rows }));
      } catch(e) {
        console.error('[favorites]', e.message);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal error' }));
      }
    });
    return true;
  }

  // ── Route : GET /api/notes?com_name=X ─────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/notes') {
    const comName = new URL(req.url, 'http://localhost').searchParams.get('com_name');
    if (!comName) { res.writeHead(400, JSON_CT); res.end('{"error":"com_name required"}'); return true; }
    try {
      const rows = db.prepare('SELECT id, com_name, sci_name, date, time, note, created_at, updated_at FROM notes WHERE com_name=? ORDER BY date IS NULL, date DESC, time DESC').all(comName);
      res.writeHead(200, JSON_CT);
      res.end(JSON.stringify(rows));
    } catch(e) { console.error('[notes]', e.message); res.writeHead(500, JSON_CT); res.end(JSON.stringify({ error: 'Internal error' })); }
    return true;
  }

  // ── Route : POST /api/notes ──────────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/notes') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { id, com_name, sci_name, date, time, note } = JSON.parse(body);
        if (!com_name || !note?.trim()) {
          res.writeHead(400, JSON_CT);
          res.end('{"error":"com_name and note required"}');
          return;
        }
        let result;
        if (id) {
          // Update existing
          dbWrite.prepare('UPDATE notes SET note=?, updated_at=datetime(\'now\') WHERE id=?').run(note.trim(), id);
          result = { ok: true, id };
        } else {
          // Insert new
          const info = dbWrite.prepare('INSERT INTO notes (com_name, sci_name, date, time, note) VALUES (?,?,?,?,?)')
            .run(com_name, sci_name || '', date || null, time || null, note.trim());
          result = { ok: true, id: info.lastInsertRowid };
        }
        res.writeHead(200, JSON_CT);
        res.end(JSON.stringify(result));
      } catch(e) { console.error('[notes]', e.message); res.writeHead(500, JSON_CT); res.end(JSON.stringify({ error: 'Internal error' })); }
    });
    return true;
  }

  // ── Route : DELETE /api/notes?id=X ───────────────────────────────────────
  if (req.method === 'DELETE' && pathname === '/api/notes') {
    if (!requireAuth(req, res)) return true;
    const id = new URL(req.url, 'http://localhost').searchParams.get('id');
    if (!id) { res.writeHead(400, JSON_CT); res.end('{"error":"id required"}'); return true; }
    try {
      dbWrite.prepare('DELETE FROM notes WHERE id=?').run(id);
      res.writeHead(200, JSON_CT);
      res.end('{"ok":true}');
    } catch(e) { console.error('[notes]', e.message); res.writeHead(500, JSON_CT); res.end(JSON.stringify({ error: 'Internal error' })); }
    return true;
  }

  // ── Route : POST /api/recordings/clear-orphan ───────────────────────────
  // Self-healing endpoint: when the spectro modal hits 404 on the audio
  // file, it pings here so the dangling File_Name reference is set aside in
  // Audio_Missing; the engine puts it back if the file returns. Without this, the same orphan row keeps surfacing
  // in the "best recordings" view (GROUP BY Com_Name + MAX(Confidence))
  // and frustrates the user every time.
  //
  // Server verifies the file is actually missing before mutating — a
  // malicious or buggy client can't nullify rows whose audio still exists.
  // The detection row itself stays (count/conf are real signal); only the
  // File_Name column is cleared so the row drops out of File_Name != ''
  // queries. No auth required: it's a constrained, self-validating op.
  if (req.method === 'POST' && pathname === '/api/recordings/clear-orphan') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const { fileName } = JSON.parse(body);
        if (typeof fileName !== 'string' || !fileName) {
          res.writeHead(400, JSON_CT); res.end('{"error":"fileName required"}'); return;
        }
        // Same regex as buildAudioUrl / purge.js — avoids path traversal
        // and rejects malformed names before we touch the filesystem.
        const m = fileName.match(/^(.+?)-\d+-(\d{4}-\d{2}-\d{2})-/);
        if (!m || fileName.includes('/') || fileName.includes('..')) {
          res.writeHead(400, JSON_CT); res.end('{"error":"bad fileName"}'); return;
        }
        const species = m[1];
        const date = m[2];
        const fp = path.join(SONGS_DIR, date, species, fileName);
        if (fs.existsSync(fp)) {
          // File is on disk — refuse to mutate.
          res.writeHead(409, JSON_CT); res.end('{"error":"file still on disk"}'); return;
        }
        const r = dbWrite.prepare("UPDATE detections SET Audio_Missing = File_Name, File_Name = '' WHERE File_Name = ?").run(fileName);
        if (r.changes > 0) {
          // Clear cached "best" / recordings query results so the row
          // disappears from the UI on next refresh.
          clearQueryCache();
          console.log(`[orphan-audio] cleared ${r.changes} ref(s) to missing ${logSafe(fileName)}`);
        }
        res.writeHead(200, JSON_CT);
        res.end(JSON.stringify({ ok: true, cleared: r.changes }));
      } catch (e) {
        res.writeHead(500, JSON_CT);
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return true;
  }

  // Route : POST /api/query
  // NOTE: intentionally NOT gated by requireAuth — this is the read-only data
  // path used by birdQuery() on every page (validateQuery blocks non-SELECT).
  // Gating it would break the whole frontend the moment BIRDASH_API_TOKEN is
  // set. Abuse protection belongs in validateQuery + a statement watchdog.
  //   fresh:    skips the 2-minute cache (Settings > Database)
  //   truncate: past MAX_ROWS, answers the first ones with `truncated` instead of an error
  if (req.method === 'POST' && pathname === '/api/query') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const answer = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(typeof data === 'string' ? data : JSON.stringify(data)); };
      let q;
      try { q = JSON.parse(body); } catch { return answer(400, { error: 'Invalid JSON' }); }
      const { sql, params = [], fresh = false, truncate = false } = q || {};
      if (!validateQuery(sql)) return answer(400, { error: 'Query not allowed' });
      // These two hold the name of the account.
      if (/\b(answers|deletions)\b/i.test(sql) && !mayName(req)) return answer(403, { error: 'Sign in to read this table' });

      // Cache expensive read-only queries for 2 min
      const qKey = 'q:' + sql + '|' + JSON.stringify(params) + (truncate ? '|t' : '');
      const qHit = !fresh && resultCache.get(qKey);
      if (qHit) return answer(200, qHit);

      try {
        // Slow-query log: queries crossing 500 ms get a one-line console
        // entry with the SQL and params, surfacing hotspots empirically.
        const _qt0 = Date.now();
        const stmt = db.prepare(sql);
        if (!stmt.reader) return answer(400, { error: 'This statement returns no rows' });
        // SQLite's own verdict. The base is opened read-only, but the list of
        // rejected detections is a temporary table: `WITH … REPLACE INTO temp.…
        // RETURNING` got past the words refused above and could change it.
        if (!stmt.readonly) return answer(400, { error: 'Query not allowed' });
        stmt.raw(true);
        // Stops reading once past the limit: loading a whole table first used
        // to hold the server for seconds before refusing it.
        const rows = [];
        let truncated = false;
        for (const r of stmt.iterate(...params)) {
          if (rows.length === MAX_QUERY_ROWS) { truncated = true; break; }
          rows.push(r);
        }
        const _qt = Date.now() - _qt0;
        if (_qt > 500) {
          const oneLine = sql.replace(/\s+/g, ' ').trim().slice(0, 200);
          console.warn(`[slow-query ${_qt}ms] ${oneLine} :: ${JSON.stringify(params).slice(0, 100)}`);
        }
        if (truncated && !truncate) return answer(400, { error: `Too many rows (max ${MAX_QUERY_ROWS})` });

        const json = JSON.stringify({ columns: stmt.columns().map(c => c.name), rows, ...(truncated && { truncated: true }) });
        resultCache.set(qKey, json, QUERY_CACHE_TTL);
        answer(200, json);
      } catch (err) {
        // The query's own mistake: say which, it is what the person can fix.
        if (err.code && String(err.code).startsWith('SQLITE_') || err instanceof RangeError || err instanceof TypeError) return answer(400, { error: err.message });
        console.error('[BIRDASH] Erreur SQL :', err.message);
        answer(500, { error: 'Internal error while executing query' });
      }
    });
    return true;
  }

  return false;
}

module.exports = { handle, clearQueryCache, raresOf, MAX_QUERY_ROWS };
