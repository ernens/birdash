'use strict';
/**
 * Detections page (1.91.0): what /api/query cannot do well.
 *
 * - POST /api/detections/groups  — "Unique" mode: consecutive detections of
 *   the same species on the same day form one group, over the WHOLE period
 *   (it used to read only the last 5 000 detections) and one page at a time.
 *   Each group shows its first and last time, its size, and the best
 *   detection's time, confidence, recording and model — all from the same
 *   row (they used to mix the first row's time with the best row's file).
 * - POST /api/export/detections  — CSV of every filtered detection (the page
 *   was capped at 10 000 rows by /api/query), with model and audio file.
 * - POST /api/export/ebird       — eBird record file following the same
 *   filters as the page; species are reported present ("X"), not with the
 *   number of detections (which is not a number of birds).
 *
 * Filters (JSON body): { from, to, conf, species: [Com_Name…] | null,
 *   sci: [Sci_Name…] | null } (the Analyses page exports by scientific name).
 * The page builds `species` from its own filters (manual choice, taxonomy,
 * guild, favourites, new species), exactly as for its own list.
 */
const resultCache = require('../lib/result-cache');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_MAX = 200;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) { reject(new Error('body too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// WHERE clause for the page's filters; everything is a bound parameter.
function buildWhere(f, defaultConf) {
  const wheres = [], params = [];
  if (f.from && DATE_RE.test(f.from)) { wheres.push('Date >= ?'); params.push(f.from); }
  if (f.to && DATE_RE.test(f.to)) { wheres.push('Date <= ?'); params.push(f.to); }
  const conf = Number.isFinite(+f.conf) && +f.conf > 0 ? Math.min(1, +f.conf) : defaultConf;
  wheres.push('Confidence >= ?'); params.push(conf);
  if (Array.isArray(f.species)) {
    const sp = f.species.filter(s => typeof s === 'string').slice(0, 2000);
    if (!sp.length) wheres.push('1 = 0');
    else { wheres.push(`Com_Name IN (${sp.map(() => '?').join(',')})`); params.push(...sp); }
  }
  if (Array.isArray(f.sci)) {
    const sp = f.sci.filter(s => typeof s === 'string').slice(0, 2000);
    if (!sp.length) wheres.push('1 = 0');
    else { wheres.push(`Sci_Name IN (${sp.map(() => '?').join(',')})`); params.push(...sp); }
  }
  return { where: wheres.join(' AND '), params, conf };
}

/**
 * Groups of consecutive detections (same species, same day), newest first.
 * Reads the rows in index order and stops as soon as the page is full —
 * unless the total is not known yet, in which case it counts to the end
 * once and caches the count (5 min, cleared on any data change).
 */
function groupsPage(db, where, params, page, pageSize, totalKey) {
  const cachedTotal = resultCache.get(totalKey);
  const stmt = db.prepare(`
    SELECT Date, Time, Com_Name, Sci_Name, Confidence, File_Name, Model
    FROM active_detections WHERE ${where}
    ORDER BY Date DESC, Time DESC
  `);
  const start = (page - 1) * pageSize, end = start + pageSize;
  const groups = [];
  let n = 0, cur = null;
  const close = () => {
    if (!cur) return;
    if (n >= start && n < end) groups.push(cur);
    n++;
  };
  for (const r of stmt.iterate(...params)) {
    if (cur && r.Com_Name === cur.Com_Name && r.Date === cur.Date) {
      cur.count++;
      cur.firstTime = r.Time;                    // rows come newest first
      if (r.Confidence > cur.Confidence) Object.assign(cur, { Time: r.Time, Confidence: r.Confidence, File_Name: r.File_Name, Model: r.Model });
      continue;
    }
    close();
    if (n >= end && cachedTotal != null) { cur = null; break; }
    cur = { Date: r.Date, Time: r.Time, Com_Name: r.Com_Name, Sci_Name: r.Sci_Name, Confidence: r.Confidence,
      File_Name: r.File_Name, Model: r.Model, count: 1, firstTime: r.Time, lastTime: r.Time };
  }
  close();
  const total = cachedTotal != null ? cachedTotal : n;
  if (cachedTotal == null) resultCache.set(totalKey, total, 5 * 60 * 1000);
  return { total, groups };
}

const csvCell = v => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

function handle(req, res, pathname, ctx) {
  const { db, parseBirdnetConf } = ctx;
  const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  const defaultConf = () => require('../lib/config').confParam(null);

  if (req.method === 'POST' && pathname === '/api/detections/groups') {
    readJsonBody(req).then(f => {
      const { where, params } = buildWhere(f, defaultConf());
      const pageSize = Math.max(1, Math.min(PAGE_MAX, parseInt(f.pageSize) || 50));
      const page = Math.max(1, parseInt(f.page) || 1);
      const totalKey = 'det-groups:' + JSON.stringify([where, params]);
      const t0 = Date.now();
      const out = groupsPage(db, where, params, page, pageSize, totalKey);
      const ms = Date.now() - t0;
      if (ms > 500) console.log(`[detections/groups] ${ms} ms, page ${page}, ${out.total} groups`);
      json(200, { page, pageSize, total: out.total, groups: out.groups });
    }).catch(e => json(e instanceof SyntaxError ? 400 : 500, { error: e instanceof SyntaxError ? 'invalid JSON' : 'Failed to group detections' }));
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/export/detections') {
    readJsonBody(req).then(f => {
      const { where, params } = buildWhere(f, defaultConf());
      const stmt = db.prepare(`
        SELECT Date, Time, Com_Name, Sci_Name, Confidence, Model, File_Name
        FROM active_detections WHERE ${where} ORDER BY Date DESC, Time DESC
      `);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="birdash-detections-${f.from || 'all'}-${f.to || 'all'}.csv"`,
      });
      // \ufeff: Excel opens UTF-8 (accents) correctly with a BOM.
      res.write('\ufeffDate,Time,Species,Scientific_Name,Confidence,Model,Audio_File\n');
      let buf = '';
      for (const r of stmt.iterate(...params)) {
        buf += [r.Date, r.Time, csvCell(r.Com_Name), csvCell(r.Sci_Name), (Math.round(r.Confidence * 1000) / 10).toFixed(1),
          csvCell(r.Model), csvCell(r.File_Name)].join(',') + '\n';
        if (buf.length > 65536) { res.write(buf); buf = ''; }
      }
      res.end(buf);
    }).catch(e => json(e instanceof SyntaxError ? 400 : 500, { error: e instanceof SyntaxError ? 'invalid JSON' : 'Export failed' }));
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/export/ebird') {
    readJsonBody(req).then(async f => {
      const { where, params } = buildWhere(f, defaultConf());
      const rows = db.prepare(`
        SELECT Com_Name, Sci_Name, Date FROM active_detections WHERE ${where}
        GROUP BY Date, Sci_Name ORDER BY Date, Com_Name
      `).all(...params);
      const conf = await parseBirdnetConf();
      const lat = conf.LATITUDE || '', lon = conf.LONGITUDE || '';
      // eBird record format (one line per species and day). "X" = present,
      // not counted: an acoustic station counts detections, not birds.
      const lines = ['Common Name,Genus,Species,Number,Species Comments,Location Name,Latitude,Longitude,Date,Start Time,State/Province,Country Code,Protocol,Number of Observers,Duration,All observations reported?,Effort Distance Miles,Effort area acres,Submission Comments'];
      for (const r of rows) {
        const [genus, ...rest] = (r.Sci_Name || '').split(' ');
        const [y, m, d] = (r.Date || '').split('-');
        lines.push([csvCell(r.Com_Name), csvCell(genus || ''), csvCell(rest.join(' ')), 'X', '', 'BirdStation', lat, lon,
          `${m}/${d}/${y}`, '', '', '', 'Stationary', '1', '', 'N', '', '', csvCell('Acoustic detection (BirdNET / Perch)')].join(','));
      }
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="birdash-ebird-${f.from || 'all'}-to-${f.to || 'all'}.csv"`,
      });
      res.end(lines.join('\n') + '\n');
    }).catch(e => json(e instanceof SyntaxError ? 400 : 500, { error: e instanceof SyntaxError ? 'invalid JSON' : 'Export failed' }));
    return true;
  }

  return false;
}

module.exports = { handle, buildWhere, groupsPage };
