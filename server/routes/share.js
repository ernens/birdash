'use strict';
/**
 * Observations to hand over (server/lib/share.js, share.html).
 *
 *   GET  /api/share?month=YYYY-MM   { month, first, last, listen, ready, aside, sent, place, birdweather }
 *   POST /api/share/file  { items: [{ date, sci }], exact, sounds, note, lang }   a zip: observations.csv and sons
 *   POST /api/share/sent  { items: [{ date, sci, time }], sent }            remembers them, or forgets them
 *
 * note: a sentence in the language of the page; {m} the detector, {p} its confidence.
 * noteOther: the same for a species recognised by ear instead of the one proposed, {s}.
 *
 * Nothing leaves the station from here.
 */
const fs = require('fs');
const path = require('path');
const lib = require('../lib/share');
const { zip } = require('../lib/zip');
const { clipPath } = require('./audio/denoise');
const { confParam } = require('../lib/config');
const { localDateStr } = require('../lib/local-date');

const RULES = path.join(__dirname, '..', '..', 'config', 'detection_rules.json');
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/, DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^\d{2}:\d{2}:\d{2}$/, SCI = /^[A-Za-z][A-Za-z .()-]{2,80}$/;
const MOST = 200, NOTE = 200;

const placeOf = conf => { const lat = parseFloat(conf.LATITUDE), lon = parseFloat(conf.LONGITUDE); return lat || lon ? { lat, lon } : null; };

async function read(ctx, from, to) {
  const conf = await ctx.parseBirdnetConf(), place = placeOf(conf);
  const out = lib.observations(ctx.db, { from, to, conf: confParam(null), rules: ctx.readJsonFile(RULES) || {}, lat: place && place.lat, lon: place && place.lon, calendar: require('../lib/migration-data').current() });
  return { conf, place, out };
}

/** What the engine sends to BirdWeather by itself: null, or the least confidence it sends. */
function birdweather(conf) {
  const id = String(conf.BIRDWEATHER_ID || '').trim();
  return id && !/^\d+$/.test(id) ? { from: Math.max(0, Math.min(1, parseFloat(conf.BIRDWEATHER_MIN_CONFIDENCE) || 0)) } : null;
}

function handle(req, res, pathname, ctx) {
  if (!/^\/api\/share(\/(file|sent))?$/.test(pathname)) return false;
  const json = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
  const fail = e => { console.error('[share]', e.message); json(500, { error: 'share failed' }); };

  if (req.method === 'GET' && pathname === '/api/share') {
    (async () => {
      const last = localDateStr().slice(0, 7), first = (ctx.db.prepare('SELECT MIN(Date) FROM detections').pluck().get() || last).slice(0, 7);
      const asked = new URL(req.url, 'http://x').searchParams.get('month') || '', month = MONTH.test(asked) && asked >= first && asked <= last ? asked : last;
      const { conf, place, out } = await read(ctx, month + '-01', month + '-31');
      json(200, { month, first, last, ...out, place: !!place, birdweather: birdweather(conf) });
    })().catch(fail);
    return true;
  }
  if (req.method !== 'POST' || pathname === '/api/share') return false;
  if (!ctx.requireAuth(req, res)) return true;
  let body = '';
  req.on('data', x => { if (body.length < 65536) body += x; });
  req.on('end', () => {
    let b; try { b = JSON.parse(body || '{}') || {}; } catch { return json(400, { error: 'JSON expected' }); }
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length || items.length > MOST || !items.every(x => x && DAY.test(x.date || '') && SCI.test(x.sci || ''))) return json(400, { error: 'items: 1 to 200 { date, sci }' });
    (pathname === '/api/share/sent' ? mark : file)(items, b).catch(fail);
  });

  async function mark(items, b) {
    if (typeof b.sent !== 'boolean' || (b.sent && !items.every(x => TIME.test(x.time || '')))) return json(400, { error: 'sent: true or false, with a time' });
    const add = ctx.birdashDb.prepare('INSERT OR REPLACE INTO shared (date, sci_name, time, at) VALUES (?, ?, ?, ?)'), del = ctx.birdashDb.prepare('DELETE FROM shared WHERE date = ? AND sci_name = ?');
    const at = new Date().toISOString();
    ctx.birdashDb.transaction(() => { for (const x of items) b.sent ? add.run(x.date, x.sci, x.time, at) : del.run(x.date, x.sci); })();
    json(200, { ok: true });
  }

  async function file(items, b) {
    const days = items.map(x => x.date).sort(), wanted = new Set(items.map(x => x.date + '|' + x.sci));
    const { place, out } = await read(ctx, days[0], days[days.length - 1]);
    if (!place) return json(409, { error: 'no place' });
    // Read again here: what the page asks for has to be confirmed, one by one.
    const list = [...out.ready, ...out.aside.filter(o => o.why !== 'batch')].filter(o => wanted.has(o.date + '|' + o.sci)).sort((a, b2) => (a.date + a.time).localeCompare(b2.date + b2.time));
    if (!list.length) return json(409, { error: 'nothing confirmed' });
    const line = v => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').slice(0, NOTE) : ''), words = line(b.note), wordsOther = line(b.noteOther);
    const files = [{ name: 'observations.csv', data: Buffer.from(lib.csv(list, { ...place, exact: b.exact === true, lang: Object.keys(lib.WORDS).find(l => l === b.lang), note: o => (o.said ? wordsOther.replace('{s}', o.said) : words).replace('{p}', Math.round(o.conf * 100)).replace('{m}', /perch/i.test(o.model) ? 'Perch' : 'BirdNET') })) }];
    if (b.sounds !== false) for (const o of list) {
      const p = clipPath(ctx.SONGS_DIR, o.file);
      try { if (p) files.push({ name: `sounds/${lib.refOf(o)}.mp3`, data: await fs.promises.readFile(p) }); } catch { /* purged meanwhile */ }
    }
    const data = zip(files);
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': data.length, 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="observations-${days[0]}-${days[days.length - 1]}.zip"`, 'X-Observations': String(list.length), 'X-Sounds': String(files.length - 1) });
    res.end(data);
  }
  return true;
}

module.exports = { handle };
