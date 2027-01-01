'use strict';
/**
 * Places where a recorder was left, each with its own detections.
 *
 * ~/BirdSongs/Places/<id>/place.db (written here) holds the place, the cards
 * handed in, their files, and what people answered; birds.db (written by
 * engine/places.py) the detections, the hours listened to and how far each file
 * was analysed. Mixed with those of the station, these birds would make every
 * one of its pages wrong: no page reads them unless it is told which place.
 *
 * A card: `draft` while it is looked at, `reading` while its headers are, then
 * `go` or `pause`. It is over when every file that can be analysed was.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const rec = require('./recordings');
const readers = require('./card-readers');
const answers = require('./answers');
const engineStatus = require('./engine-status');
const { HOME } = require('./db-path');

const ROOT = path.join(HOME, 'BirdSongs', 'Places');
const ID = /^[0-9a-f]{12}$/, NAME_MAX = 80, CARDS_FILES = 60000;
const ROOM = 2e9;                      // bytes left to the station
const CLIPS_PER_HOUR = 30e6;           // a guess on the high side
const FAR_KM = 1, LOW_RATE = 32000, LOW_VOLTS = 3.6;
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS place (id TEXT PRIMARY KEY, name TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS cards (id TEXT PRIMARY KEY, at TEXT NOT NULL, state TEXT NOT NULL, reader INTEGER NOT NULL DEFAULT 0,
    uuid TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '', mount TEXT NOT NULL DEFAULT '', clock TEXT NOT NULL DEFAULT '', over TEXT);
  CREATE TABLE IF NOT EXISTS files (card TEXT NOT NULL, n INTEGER NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL,
    start TEXT, offset INTEGER, epoch REAL, seconds REAL NOT NULL DEFAULT 0, rate INTEGER NOT NULL DEFAULT 0, channels INTEGER NOT NULL DEFAULT 0,
    device TEXT NOT NULL DEFAULT '', volts REAL, low INTEGER NOT NULL DEFAULT 0, gain TEXT, lat REAL, lon REAL, stopped INTEGER NOT NULL DEFAULT 0,
    skip TEXT NOT NULL DEFAULT '', sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (card, n));
  CREATE INDEX IF NOT EXISTS idx_files_epoch ON files(epoch);`;

const fresh = () => crypto.randomBytes(6).toString('hex');
const birdsOf = id => path.join(dirOf(id), 'birds.db');
const _dirs = new Map();
/** The places there are. */
function ids() {
  let l = [];
  try { l = fs.readdirSync(ROOT).filter(d => ID.test(d) && fs.existsSync(path.join(ROOT, d, 'place.db'))); } catch { /* none yet */ }
  _dirs.clear();
  for (const d of l) _dirs.set(d, path.join(ROOT, d));
  return l;
}
/** The folder of a place: one that was found there, never an address made from what was asked. */
function dirOf(id) {
  if (!_dirs.has(id)) ids();
  const dir = _dirs.get(id);
  if (!dir) throw fault('no_place');
  return dir;
}
const fault = (code, message) => Object.assign(new Error(message || code), { code, known: true });

// ── Opening ───────────────────────────────────────────────────────────────
const _own = new Map(), _ctx = new Map(), _checks = new Map();
function make(file) {
  const db = new Database(file, { timeout: 30000 });
  db.pragma('journal_mode = WAL'); db.pragma('synchronous = NORMAL');
  for (const sql of [SCHEMA, answers.VALIDATIONS, answers.SCHEMA]) db.exec(sql);
  return db;
}
/** place.db of a place; throws `no_place`. */
function own(id) {
  const dir = dirOf(id);
  if (!_own.has(id)) {
    const db = make(path.join(dir, 'place.db'));
    // Cut while the headers of a card were being read: to be done again.
    db.exec("DELETE FROM files WHERE card IN (SELECT id FROM cards WHERE state = 'reading')"); db.exec("DELETE FROM cards WHERE state = 'reading'");
    _own.set(id, db);
  }
  return _own.get(id);
}
function shut(id) {
  for (const m of [_ctx, _own]) { const x = m.get(id); m.delete(id); if (x) try { (x.db || x).close(); } catch { /* closed */ } }
}
const placeOf = id => own(id).prepare('SELECT id, name, lat, lon, at FROM place').get();

/**
 * What a route receives, for a place instead of the station: its databases,
 * its clips, its position. null as long as nothing was analysed there.
 */
function contextOf(base, id) {
  const place = placeOf(id);
  if (!fs.existsSync(birdsOf(id))) return null;
  let c = _ctx.get(id);
  if (!c) {
    const db = new Database(birdsOf(id), { readonly: true, fileMustExist: true, timeout: 30000 });
    db.exec(`ATTACH '${path.join(dirOf(id), 'place.db').replace(/'/g, "''")}' AS vdb`);
    const view = require('./active-view');
    view.create(db);
    _ctx.set(id, c = { db, refresh: () => view.refresh(db) });
  }
  return {
    ...base, place, db: c.db, dbWrite: c.db, birdashDb: own(id), SONGS_DIR: path.join(dirOf(id), 'By_Date'), refreshRejected: c.refresh,
    parseBirdnetConf: async () => ({ ...await base.parseBirdnetConf(), LATITUDE: String(place.lat), LONGITUDE: String(place.lon), LISTEN_SINCE: '' }),
  };
}

// ── Places ────────────────────────────────────────────────────────────────
function valid({ name, lat, lon }) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX), a = Number(lat), o = Number(lon);
  if (!n) throw fault('name');
  if (lat === '' || lon === '' || lat === null || lon === null || !Number.isFinite(a) || !Number.isFinite(o) || Math.abs(a) > 90 || Math.abs(o) > 180 || (!a && !o)) throw fault('position');
  return { name: n, lat: Math.round(a * 1e5) / 1e5, lon: Math.round(o * 1e5) / 1e5 };
}
function create(what) {
  const p = valid(what), id = fresh();
  fs.mkdirSync(path.join(ROOT, id), { recursive: true });
  const db = make(path.join(ROOT, id, 'place.db'));
  db.prepare('INSERT INTO place VALUES (?, ?, ?, ?, ?)').run(id, p.name, p.lat, p.lon, new Date().toISOString());
  _own.set(id, db);
  return id;
}
/** The position chose the species that could be expected: it no longer moves once something was analysed. */
function change(id, what) {
  const p = valid(what), was = placeOf(id);
  if ((p.lat !== was.lat || p.lon !== was.lon) && fs.existsSync(birdsOf(id))) throw fault('position_used');
  own(id).prepare('UPDATE place SET name = ?, lat = ?, lon = ?').run(p.name, p.lat, p.lon);
}
const working = async id => { const s = await engineStatus.read(); return !!(s.running && s.places && s.places.place === id && s.places.file && !['files', 'card'].includes(s.places.waiting)); };
/** Everything of a place, for good. Its cards must be paused, and the engine done with it. */
async function remove(id, { tries = 40, wait = 1000 } = {}) {
  if (own(id).prepare("SELECT COUNT(*) FROM cards WHERE state IN ('go', 'reading') AND over IS NULL").pluck().get()) throw fault('running');
  for (let i = 0; await working(id); i++) { if (i >= tries) throw fault('running'); await new Promise(r => setTimeout(r, wait)); }
  const dir = dirOf(id), gone = path.join(ROOT, '.gone-' + path.basename(dir));
  shut(id);
  await fs.promises.rename(dir, gone);
  await fs.promises.rm(gone, { recursive: true, force: true });
}

// ── Cards ─────────────────────────────────────────────────────────────────
const cardOf = (id, card) => { const c = own(id).prepare('SELECT * FROM cards WHERE id = ?').get(card); if (!c) throw fault('no_card'); return c; };
const touch = (id, card) => _checks.delete(id + card);

/** Adds the files of a card, from their first and last bytes. Those already there keep their place. → [{ n, name, size }] */
function addFiles(id, card, files) {
  const db = own(id), c = cardOf(id, card);
  if (!['draft', 'reading'].includes(c.state)) throw fault('started');
  const have = new Map(db.prepare('SELECT n, name, size FROM files WHERE card = ?').all(card).map(f => [f.name + '|' + f.size, f.n]));
  let n = db.prepare('SELECT COALESCE(MAX(n), 0) FROM files WHERE card = ?').pluck().get(card);
  if (n + files.length > CARDS_FILES) throw fault('too_many');
  const put = db.prepare(`INSERT INTO files (card, n, name, path, size, start, offset, seconds, rate, channels, device, volts, low, gain, lat, lon, stopped, skip)
    VALUES (@card, @n, @name, @path, @size, @start, @offset, @seconds, @rate, @channels, @device, @volts, @low, @gain, @lat, @lon, @stopped, @skip)`);
  db.transaction(() => {
    for (const f of files) {
      const name = f.name.split(/[\\/]/).pop().slice(0, 200), key = name + '|' + f.size;
      if (have.has(key)) continue;
      const d = rec.describe({ ...f, name });
      have.set(key, ++n);
      put.run({ card, n, name, path: f.path || '', size: f.size, start: d.start, offset: d.offset, seconds: d.seconds, rate: d.rate, channels: d.channels,
        device: [d.make, d.id].filter(Boolean).join(' '), volts: d.volts, low: d.low || (d.volts !== null && d.volts <= LOW_VOLTS) ? 1 : 0, gain: d.gain, lat: d.pos && d.pos.lat, lon: d.pos && d.pos.lon, stopped: d.stopped ? 1 : 0, skip: d.skip });
    }
  })();
  touch(id, card);
}

/** Gives each file its hour, and leaves out those this place already has. clock: 'utc' or 'station', for those that do not say. */
function settle(id, card, clock) {
  const db = own(id), c = cardOf(id, card);
  if (!['draft', 'reading'].includes(c.state)) throw fault('started');
  const rows = db.prepare("SELECT n, start, offset, device, skip FROM files WHERE card = ? AND skip IN ('', 'known') ORDER BY n").all(card);
  const use = clock || c.clock || (rows.some(r => r.offset === null && /AudioMoth/.test(r.device)) ? 'utc' : 'station');
  const seen = new Set(db.prepare("SELECT CAST(f.epoch AS INTEGER) || '|' || f.device FROM files f JOIN cards c ON c.id = f.card WHERE f.card <> ? AND f.skip = '' AND c.state IN ('go', 'pause')").pluck().all(card));
  const put = db.prepare('UPDATE files SET epoch = ?, skip = ? WHERE card = ? AND n = ?');
  db.transaction(() => {
    db.prepare('UPDATE cards SET clock = ? WHERE id = ?').run(use, card);
    for (const r of rows) {
      const epoch = rec.epochOf(r.start, r.offset, use) / 1000, key = Math.floor(epoch) + '|' + r.device;
      put.run(epoch, seen.has(key) ? 'known' : '', card, r.n);
      seen.add(key);
    }
  })();
  touch(id, card);
}

function newCard(id, { reader = 0, uuid = '', label = '', mount = '', state = 'draft' } = {}) {
  const card = fresh();
  own(id).prepare('INSERT INTO cards (id, at, state, reader, uuid, label, mount) VALUES (?, ?, ?, ?, ?, ?, ?)').run(card, new Date().toISOString(), state, reader, uuid, String(label).slice(0, 60), mount);
  return card;
}
/** A card on a reader of the Pi: made at once, its headers read behind. */
async function fromReader(id, uuid) {
  const known = (await readers.list()).find(r => r.uuid === uuid), mount = await readers.open(uuid);
  const card = newCard(id, { reader: 1, uuid, label: known ? known.label : '', mount, state: 'reading' });
  const read = (async () => {
    let batch = [];
    for (const f of await readers.walk(mount)) {
      try { batch.push({ name: f, path: f, ...await readers.ends(f, rec.HEAD, rec.TAIL) }); } catch { /* cannot be read: not offered */ }
      if (batch.length >= 200) { addFiles(id, card, batch); batch = []; }
    }
    addFiles(id, card, batch); settle(id, card);
    own(id).prepare("UPDATE cards SET state = 'draft' WHERE id = ?").run(card);
  })().catch(e => { console.error('[places] reader:', e.message); try { dropCard(id, card); } catch { /* the place is gone */ } });
  return { card, read };
}

function setState(id, card, state) {
  const c = cardOf(id, card);
  if (c.over || c.state === 'reading' || (state === 'pause' && c.state === 'draft')) throw fault('state');
  if (state === 'go' && c.state === 'draft' && !own(id).prepare("SELECT 1 FROM files WHERE card = ? AND skip = '' LIMIT 1").get(card)) throw fault('nothing');
  own(id).prepare('UPDATE cards SET state = ? WHERE id = ?').run(state, card);
  if (state === 'go' && c.state === 'draft') fs.mkdirSync(path.join(dirOf(id), 'cards', c.id), { recursive: true });
  touch(id, card);
}
/** Forgets a card: what was analysed of it stays. Its copies leave. */
function dropCard(id, card) {
  const c = cardOf(id, card), db = own(id);
  if (c.state === 'go' && !c.over) throw fault('running');
  const begun = progress(id, card).files > 0;
  db.transaction(() => {
    // What was analysed stays known, so that the same card is not counted twice.
    if (begun) { db.prepare("UPDATE files SET skip = 'dropped' WHERE card = ? AND skip = '' AND n NOT IN (SELECT value FROM json_each(?))").run(card, JSON.stringify(doneFiles(id, card))); db.prepare("UPDATE cards SET state = 'pause', over = ? WHERE id = ?").run(new Date().toISOString(), card); }
    else { db.prepare('DELETE FROM files WHERE card = ?').run(card); db.prepare('DELETE FROM cards WHERE id = ?').run(card); }
  })();
  fs.rmSync(path.join(dirOf(id), 'cards', c.id), { recursive: true, force: true });
  if (c.reader) readers.release(c.mount);
  touch(id, card);
}

// ── What a card holds ─────────────────────────────────────────────────────
const km = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return Math.sqrt(x * x + y * y) * 6371; };
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);

/** For the page, before anything is analysed: recorders, dates, hours, and what deserves a look. */
function check(id, card) {
  const key = id + card;
  if (_checks.has(key)) return _checks.get(key);
  const db = own(id), place = placeOf(id), all = db.prepare('SELECT n, name, size, start, offset, epoch, seconds, rate, channels, device, volts, low, gain, lat, lon, stopped, skip FROM files WHERE card = ? ORDER BY epoch, n').all(card);
  const good = all.filter(f => !f.skip), left = {}, devices = new Map();
  for (const f of all) if (f.skip) left[f.skip] = (left[f.skip] || 0) + 1;
  for (const f of good) { const d = devices.get(f.device) || { name: f.device, files: 0, rate: f.rate, gain: f.gain, volts: null, list: [] }; d.files++; d.list.push(f); if (f.volts !== null) d.volts = f.volts; devices.set(f.device, d); }
  const list = [...devices.values()], out = { total: all.length, good: good.length, left, clock: cardOf(id, card).clock, asks: good.some(f => f.offset === null), bytes: good.reduce((a, f) => a + f.size, 0), seconds: Math.round(good.reduce((a, f) => a + f.seconds, 0)), alerts: [] };
  out.devices = list.map(d => ({ name: d.name, files: d.files, rate: d.rate, gain: d.gain, volts: d.volts, ...rec.rhythm(d.list) }));
  if (good.length) {
    const end = good.reduce((m, f) => Math.max(m, f.epoch + f.seconds), 0);
    out.from = rec.localStamp(good[0].epoch * 1000); out.to = rec.localStamp(end * 1000);
    const days = [...new Set(good.map(f => rec.localStamp(f.epoch * 1000).slice(0, 10)))].sort(), missing = [];
    days.forEach((d, i) => { const n = i ? daysBetween(days[i - 1], d) - 1 : 0; if (n > 0) missing.push({ after: days[i - 1], before: d, n }); });
    if (missing.length) out.alerts.push({ code: 'days', n: missing.reduce((a, m) => a + m.n, 0), ...missing[0] });
    for (const d of list) {
      const last = d.list[d.list.length - 1];
      if (d.list.some(f => f.stopped) || last.low) out.alerts.push({ code: 'battery', device: d.name, volts: last.volts });
    }
    const low = Math.min(...good.map(f => f.rate)); if (low < LOW_RATE) out.alerts.push({ code: 'rate', rate: low });
    const far = good.filter(f => f.lat !== null).map(f => km(place, f)).sort((a, b) => b - a)[0]; if (far > FAR_KM) out.alerts.push({ code: 'far', km: Math.round(far) });
    // Two recorders side by side would count every bird twice.
    const spans = list.map(d => ({ name: d.name, from: d.list[0].epoch, to: d.list[d.list.length - 1].epoch }));
    for (const o of db.prepare("SELECT f.device AS name, MIN(f.epoch) AS 'from', MAX(f.epoch) AS 'to' FROM files f JOIN cards c ON c.id = f.card WHERE f.card <> ? AND f.skip = '' AND c.state IN ('go', 'pause') GROUP BY f.device").all(card)) spans.push(o);
    if (spans.some((a, i) => spans.some((b, j) => i < j && a.name !== b.name && a.from <= b.to && b.from <= a.to))) out.alerts.push({ code: 'recorders' });
  }
  _checks.set(key, out);
  return out;
}

/** The recorders of a period, for the report: [{ name, from, to, rate, gain, length, every }]. */
function recorders(id, from, to) {
  const by = new Map();
  for (const f of own(id).prepare("SELECT f.epoch, f.seconds, f.rate, f.gain, f.device FROM files f JOIN cards c ON c.id = f.card WHERE f.skip = '' AND c.state IN ('go', 'pause') ORDER BY f.epoch").all()) {
    const day = rec.localStamp(f.epoch * 1000).slice(0, 10);
    if (day < from || day > to) continue;
    if (!by.has(f.device)) by.set(f.device, { name: f.device, from: day, rate: f.rate, gain: f.gain, list: [] });
    const d = by.get(f.device); d.to = day; d.list.push(f);
  }
  return [...by.values()].map(({ list: l, ...d }) => ({ ...d, ...rec.rhythm(l) }));
}

const birds = (id, fn, none) => {
  if (!fs.existsSync(birdsOf(id))) return none;
  const db = new Database(birdsOf(id), { readonly: true, timeout: 30000 });
  try { return fn(db); } catch (e) { if (/no such table/.test(e.message)) return none; throw e; } finally { db.close(); }
};
const doneFiles = (id, card) => birds(id, db => db.prepare('SELECT File FROM card_files WHERE Card = ? AND Seconds > 0').pluck().all(card), []);
/** { files, seconds, errors, at }: how far the engine is. */
const progress = (id, card) => birds(id, db => db.prepare("SELECT COUNT(*) AS files, COALESCE(SUM(Done), 0) AS done, COALESCE(SUM(Seconds), 0) AS seconds, COALESCE(SUM(Error <> ''), 0) AS errors, MAX(At) AS at FROM card_files WHERE Card = ?").get(card), { files: 0, done: 0, seconds: 0, errors: 0, at: null });

/** Seconds of work for that many seconds of sound, beside the station; null when its pace is not known. */
function lasts(seconds, status, length = 45) {
  if (status.places && status.places.pace) return Math.round(seconds / status.places.pace);
  const s = k => (status[k] && status[k].seconds) || 0, mine = (s('primary') + s('secondary')) / length, free = 1 - (s('primary') + s('secondary') + s('trial')) / length;
  return status.running && mine && free > 0.05 ? Math.round(seconds * mine / free) : null;
}
async function room(bytes, seconds) {
  let dir = ROOT;
  while (!fs.existsSync(dir)) dir = path.dirname(dir);
  const s = await fs.promises.statfs(dir), free = s.bavail * s.bsize, need = bytes + seconds / 3600 * CLIPS_PER_HOUR + ROOM;
  return { free, need, ok: free >= need };
}

/** A card as the page shows it. */
async function cardView(id, card, status, length) {
  const c = cardOf(id, card), base = { id: card, at: c.at, state: c.state, reader: !!c.reader, label: c.label, over: c.over };
  if (c.state === 'reading') return { ...base, read: own(id).prepare('SELECT COUNT(*) FROM files WHERE card = ?').pluck().get(card) };
  const k = check(id, card), p = progress(id, card), sent = c.reader ? { files: k.good, bytes: k.bytes } : own(id).prepare("SELECT COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes FROM files WHERE card = ? AND skip = '' AND sent = 1").get(card);
  const left = Math.max(0, k.seconds - p.seconds), now = status.running && status.places && status.places.card === card ? status.places : null;
  return { ...base, ...k, sent, done: { files: p.done, seconds: Math.round(p.seconds), errors: p.errors }, lasts: c.over ? 0 : lasts(left, status, length), now: now && { waiting: now.waiting || null },
    ...(c.state === 'draft' ? { room: await room(c.reader ? 0 : k.bytes, k.seconds) } : {}) };
}

/** Marks what ended, gives the cards back, mounts again those that are needed. Called now and then, and by the page. */
async function look() {
  for (const id of ids()) {
    const db = own(id);
    for (const c of db.prepare("SELECT * FROM cards WHERE state IN ('go', 'pause') AND over IS NULL").all()) {
      const good = db.prepare("SELECT COUNT(*) FROM files WHERE card = ? AND skip = ''").pluck().get(c.id);
      if (progress(id, c.id).done >= good) {
        db.prepare('UPDATE cards SET over = ? WHERE id = ?').run(new Date().toISOString(), c.id);
        if (c.reader) await readers.release(c.mount);
      } else if (c.reader && c.state === 'go' && !fs.existsSync(db.prepare("SELECT path FROM files WHERE card = ? AND skip = '' ORDER BY epoch DESC LIMIT 1").pluck().get(c.id))) {
        // The Pi restarted, or the card was taken out: as soon as it is there, it goes on.
        try { const at = await readers.open(c.uuid); if (at !== c.mount) { db.prepare('UPDATE files SET path = ? || SUBSTR(path, ?) WHERE card = ? AND path LIKE ?').run(at, c.mount.length + 1, c.id, c.mount + '/%'); db.prepare('UPDATE cards SET mount = ? WHERE id = ?').run(at, c.id); } } catch { /* not there yet */ }
      }
    }
  }
}

/** What the place has given: { first, last, hours, species, n }. */
function summary(base, id, conf) {
  const ctx = contextOf(base, id);
  if (!ctx) return null;
  const h = ctx.db.prepare('SELECT MIN(Date) AS first, MAX(Date) AS last, COALESCE(SUM(seconds), 0) / 3600 AS hours, COALESCE(SUM(dropped), 0) / 3600 AS dropped FROM listening_hours').get();
  if (!h.first) return null;
  return { first: h.first, last: h.last, hours: Math.round(h.hours * 1000) / 1000, dropped: Math.round(h.dropped * 1000) / 1000, ...ctx.db.prepare('SELECT COUNT(DISTINCT Sci_Name) AS species, COUNT(*) AS n FROM active_detections WHERE Confidence >= ?').get(conf) };
}

async function list(base, conf, length) {
  await look();
  const status = await engineStatus.read(), out = [];
  for (const id of ids()) {
    const cards = [];
    for (const c of own(id).prepare('SELECT id FROM cards ORDER BY at DESC').pluck().all()) cards.push(await cardView(id, c, status, length));
    const s = summary(base, id, conf);
    out.push({ ...placeOf(id), fixed: fs.existsSync(birdsOf(id)), cards, found: s });
  }
  return { places: out.sort((a, b) => a.name.localeCompare(b.name)), engine: { running: !!status.running, ready: status.places !== undefined } };
}

// ── Receiving the files of a computer ─────────────────────────────────────
const waiting = (id, card) => own(id).prepare("SELECT n, name, size FROM files WHERE card = ? AND skip = '' AND sent = 0 ORDER BY epoch, n").all(card);
/** Writes the body of a request as file n of a card: whole, or not at all. */
async function receive(id, card, n, stream, length) {
  const c = cardOf(id, card), f = own(id).prepare("SELECT n, size, sent FROM files WHERE card = ? AND n = ? AND skip = ''").get(card, n);
  if (c.reader || c.over || !['go', 'pause'].includes(c.state) || !f) throw fault('no_file');
  if (f.sent) return;
  if (length !== f.size) throw fault('size');
  const r = await room(f.size, 0);
  if (!r.ok) throw fault('room');
  const dir = path.join(dirOf(id), 'cards', c.id), part = path.join(dir, `${f.n}.part`);
  await fs.promises.mkdir(dir, { recursive: true });
  let got = 0;
  try {
    await require('stream/promises').pipeline(stream, async function* (src) { for await (const b of src) { got += b.length; if (got > f.size) throw fault('size'); yield b; } }, fs.createWriteStream(part));
    if (got !== f.size) throw fault('size');
    await fs.promises.rename(part, path.join(dir, `${f.n}.wav`));
  } catch (e) { await fs.promises.rm(part, { force: true }); throw e; }
  own(id).prepare('UPDATE files SET sent = 1 WHERE card = ? AND n = ?').run(card, n);
}

// ── For the icon of the header ────────────────────────────────────────────
/** { state, percent, startedAt, at } of the analysis, as tasks.watch() wants it; null when there is none. */
function task() {
  let secs = 0, done = 0, since = null, over = null;
  for (const id of ids()) for (const c of own(id).prepare("SELECT id, at, over, state FROM cards WHERE state = 'go'").all()) {
    if (c.over) { if (!over || c.over > over) over = c.over; continue; }
    const k = check(id, c.id); secs += k.seconds; done += progress(id, c.id).seconds;
    if (!since || c.at < since) since = c.at;
  }
  return secs ? { state: 'running', percent: done / secs * 100, startedAt: since } : over ? { state: 'ok', at: over } : null;
}

let _timer = null;
function start() { if (!_timer) { _timer = setInterval(() => look().catch(e => console.warn('[places]', e.message)), 60 * 1000); _timer.unref(); } }
function stop() { clearInterval(_timer); _timer = null; for (const id of [..._own.keys()]) shut(id); }

module.exports = { ROOT, ID, km, recorders, create, change, remove, placeOf, contextOf, newCard, addFiles, settle, fromReader, setState, dropCard, cardView, check, lasts, look, list, waiting, receive, task, ids, start, stop };
