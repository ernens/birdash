'use strict';
/**
 * What the detection engine does, recording by recording (Live processing page).
 *
 * The engine says everything in its journal: which recording it opens, what
 * BirdNET and Perch heard in it, what was kept or set aside and why, how long
 * it took. This module reads those lines and keeps one record per recording.
 *
 * - One reading of the journal, whatever the number of open pages. It starts
 *   with the first page, takes the whole day at once (0.2 s for 8,000 lines on
 *   a Pi 5), follows, and stops a minute after the last page is closed.
 * - The lines of Perch carry no file name. Perch runs behind BirdNET, in the
 *   order of the recordings: its lines are for the oldest one it has not done.
 */
const { family } = require('./detectors');
const { spawn } = require('child_process');
const fsp = require('fs').promises;
const path = require('path');
const { BIRDNET_DIR } = require('./config');
const { localDateStr } = require('./local-date');
const engineStatus = require('./engine-status');

const KEEP = 80;               // recordings kept: an hour of 45 s ones
const GRACE_MS = 60 * 1000;    // journal still read after the last page left
const CHECK_MS = 10 * 1000;    // health, while a page is open

// ── Reading the lines ───────────────────────────────────────────────────────

const LINE = /^(?:\[[\d:]+\]\[birdengine\]\[(\w+)\] ?)?(.*)$/s;
const NAME = '(.+?) — (.+?)';
const RE = {
  open: /^Analyzing: (.+\.wav)$/,
  primary: /^\[([^\]]+)\] Done: (\d+) detections in ([\d.]+)s/,
  secondary: /^\[([^\]]+)\] (\S+\.wav): (\d+) detections in ([\d.]+)s/,
  heard: new RegExp(`^\\s*\\[([^\\]]+)\\] ${NAME} \\(([\\d.]+)%\\)(?: DROPPED(.*))?$`),
  decided: new RegExp(`^\\s*\\[(?:perch|birdnet v3)\\] ${NAME} \\(([\\d.]+)\\) (ACCEPTED|CONFIRMED|REJECTED)(.*)$`),
  dropped: /^\[(privacy|dog)\] DROP (\S+\.wav)/,
  quiet: /^\[dog\] ignoring the start of (\S+\.wav)/,
  model: /^Loading (primary|secondary) model: (\S+)/,
  noSecond: /^Second model disabled/,
};
/** Start of a recording, from its name (local time), in ms. */
function startOf(name) {
  const m = /(\d{4})-(\d{2})-(\d{2})\D.*?(\d{2}):(\d{2}):(\d{2})\.wav$/.exec(name || '');
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : null;
}

const newDay = date => ({
  date, done: 0, birds: 0, aside: 0, empty: 0, privacy: 0, dog: 0, kept: 0, species: 0,
  why: { alone: 0, apart: 0, faint: 0, excluded: 0 }, first: { n: 0, s: 0 }, second: { n: 0, s: 0 }, errors: 0,
});

class Tracker {
  constructor() { this.list = []; this.primary = null; this.secondary = null; this.day = newDay(''); this._species = new Set(); }

  /** One line of the journal, written at `at` (ms). Returns the recordings it changed. */
  line(message, at) {
    const [, level, text] = LINE.exec(String(message).replace(/\s+$/, ''));
    const date = localDateStr(new Date(at));
    if (date !== this.day.date) { this.day = newDay(date); this._species = new Set(); }
    let m;
    if ((m = RE.open.exec(text))) return [this._open(m[1], at)];
    if ((m = RE.decided.exec(text))) return this._decided(m);
    if ((m = RE.primary.exec(text))) { this.primary = m[1]; return this._firstDone(+m[3], at); }
    if ((m = RE.secondary.exec(text))) { this.secondary = m[1]; return this._secondDone(m[2], +m[4], at); }
    if ((m = RE.heard.exec(text))) return this._heard(m);
    if ((m = RE.dropped.exec(text))) {
      const r = this._find(m[2]);
      if (!r || r.stage === 'done') return [];
      r.why = m[1]; this.day[m[1]]++;
      return this._close(r, at);
    }
    if ((m = RE.quiet.exec(text))) { const r = this._find(m[1]); if (r) r.quiet = true; return r ? [r] : []; }
    if ((m = RE.model.exec(text))) {
      this[m[1]] = m[2];
      if (m[1] !== 'primary') return [];
      this.secondary = null;     // named on a later line when there is one
      // A restart: what was under way will be taken up again, or lost.
      const cut = this.list.filter(r => r.stage !== 'done');
      for (const r of cut) { r.stage = 'done'; r.why = 'cut'; }
      return cut;
    }
    if (RE.noSecond.test(text)) return this.single(at);
    if (level === 'ERROR') this.day.errors++;
    return [];
  }

  /** No second model: nothing waits for it. */
  single(at) { this.secondary = null; return this.list.filter(r => r.stage === 'second').flatMap(r => this._close(r, at)); }

  _find(name) { return this.list.find(r => r.id === name && r.stage !== 'done'); }
  _open(id, at) {
    // Taken up again after a restart: the same recording, not a second one.
    this.list = this.list.filter(r => r.id !== id);
    const r = { id, start: startOf(id) || at, seen: at, stage: 'first', first: null, second: null, secondAt: null, end: null, why: '', quiet: false, items: [] };
    this.list.push(r);
    if (this.list.length > KEEP) this.list.shift();
    return r;
  }
  _item(r, sci, com) {
    let i = r.items.find(x => x.sci === sci);
    if (!i) { i = { sci, com, first: null, second: null, echo: null, v: '', why: '' }; r.items.push(i); }
    return i;
  }
  _onSecond(tag) { return tag === this.secondary || (tag !== this.primary && family(tag) !== 'birdnet'); }
  _waiting(second) { return this.list.find(r => r.stage === (second ? 'second' : 'first')); }

  _heard([, tag, com, sci, pct, dropped]) {
    const second = this._onSecond(tag), r = this._waiting(second);
    if (!r) return [];
    const i = this._item(r, sci, com), conf = +pct / 100, k = second ? 'second' : 'first';
    if (i.v === 'aside') i.second = null;      // that confidence was refused
    i[k] = Math.max(i[k] || 0, conf);
    if (dropped === undefined) i.v = 'kept';
    else if (i.v !== 'kept') { i.v = 'excluded'; i.why = /include/.test(dropped) && !/exclude/.test(dropped) ? 'include' : 'exclude'; }
    return [r];
  }
  _decided([, com, sci, conf, verdict, rest]) {
    const r = this._waiting(true);
    if (!r) return [];
    const i = this._item(r, sci, com);
    if (verdict === 'REJECTED') {
      if (!i.v) { i.v = 'aside'; i.why = /temporal/.test(rest) ? 'apart' : /top/.test(rest) ? 'faint' : 'alone'; }
      if (i.v === 'aside') i.second = Math.max(i.second || 0, +conf);
    } else {
      if (i.v === 'aside') { i.second = null; i.why = ''; }
      i.second = Math.max(i.second || 0, +conf);
      // Not a row yet: the engine writes one line per species it stores. One
      // that never comes was heard a moment before and is not stored again.
      if (i.v !== 'kept') i.v = 'again';
      const echo = /echo ([\d.]+)/.exec(rest);
      if (echo) i.echo = Math.max(i.echo || 0, +echo[1]);
      if (i.why !== 'sure') i.why = verdict === 'ACCEPTED' ? 'sure' : 'echo';
    }
    return [r];
  }
  _firstDone(secs, at) {
    const r = this._waiting(false);
    if (!r) return [];
    r.first = secs; r.secondAt = at; r.stage = 'second'; this.day.first.n++; this.day.first.s += secs;
    return [r];
  }
  _secondDone(id, secs, at) {
    const r = this.list.find(x => x.id === id && x.stage === 'second');
    if (!r) return [];
    r.second = secs; this.day.second.n++; this.day.second.s += secs;
    const out = this._close(r, at), next = this._waiting(true);
    if (next) { next.secondAt = at; out.push(next); }   // it waited until now
    return out;
  }
  _close(r, at) {
    r.stage = 'done'; r.end = at;
    const d = this.day;
    d.done++;
    let kept = 0, heard = 0, aside = 0;
    for (const i of r.items) {
      if (i.v === 'kept') { kept++; heard++; i.why = i.first && i.second ? 'both' : i.first ? 'first' : i.why || 'sure'; this._species.add(i.sci); }
      else if (i.v === 'aside') { aside++; d.why[i.why]++; }
      else if (i.v === 'excluded') { aside++; d.why.excluded++; }
      else if (i.v === 'again') heard++;
    }
    d.kept += kept; d.species = this._species.size;
    if (!r.why) d[heard ? 'birds' : aside ? 'aside' : 'empty']++;
    return [r];
  }
}

// ── Recordings that wait ────────────────────────────────────────────────────

/**
 * The folder where recordings arrive: the one being written (the latest of
 * each microphone) and those that wait, with the age of the oldest: that is
 * the delay of the analysis. Null when the folder cannot be read.
 */
async function incoming(dir = path.join(BIRDNET_DIR, 'audio', 'incoming'), now = Date.now()) {
  const groups = [];
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    groups.push(['', entries.filter(e => e.isFile()).map(e => e.name)]);
    for (const e of entries) if (e.isDirectory()) groups.push([e.name, await fsp.readdir(path.join(dir, e.name)).catch(() => [])]);
  } catch { return null; }
  let waiting = 0, oldest = null, last = null;
  for (const [sub, names] of groups) {
    const wavs = names.filter(f => f.endsWith('.wav')).sort();
    if (!wavs.length) continue;
    const current = wavs.pop(), s = await fsp.stat(path.join(dir, sub, current)).catch(() => null);
    if (s && (!last || s.mtimeMs > last.written)) last = { id: current, start: startOf(current), written: s.mtimeMs };
    waiting += wavs.length;
    if (wavs.length) {
      const o = await fsp.stat(path.join(dir, sub, wavs[0])).catch(() => null);
      if (o && (oldest === null || o.mtimeMs < oldest)) oldest = o.mtimeMs;
    }
  }
  return { waiting, lag: oldest === null ? 0 : Math.max(0, Math.round((now - oldest) / 1000)), current: last };
}

/**
 * Is the analysis well? The worst first: 'engine' stopped, 'recorder' writes
 * nothing, 'late' or 'catching' up on recordings that wait, else 'ok'.
 */
function judge({ running, inc, length, now = Date.now() }) {
  if (!running) return 'engine';
  if (!inc) return 'unknown';
  if (!inc.current || now - inc.current.written > Math.max(60, 2 * length) * 1000) return 'recorder';
  return inc.lag > 300 ? 'late' : inc.lag > 90 ? 'catching' : 'ok';
}

// ── One reading for every page ──────────────────────────────────────────────

const listeners = new Set();
let tracker = null, journal = null, idle = null, check = null, health = null, ready = null, conf = null;

const view = () => ({ now: Date.now(), day: tracker.day, health });
// Nobody left (stop) while something was being read: nothing to say. It stopped
// the whole server, three times on 24/12/2026.
function say(type, body) { if (!tracker) return; const s = JSON.stringify({ type, ...view(), ...body }); for (const f of listeners) f(s); }

async function look() {
  const mine = tracker, c = await conf(), length = parseInt(c.RECORDING_LENGTH || '45', 10) || 45;
  const [engine, inc] = await Promise.all([engineStatus.read(), incoming()]);
  if (mine !== tracker) return;   // stopped, or started again, meanwhile
  if (engine.running && !engine.secondary && tracker) for (const r of tracker.single(Date.now())) say('recording', { recording: r });
  health = {
    state: judge({ running: engine.running, inc, length }), waiting: inc ? inc.waiting : 0, lag: inc ? inc.lag : 0, length,
    current: inc && inc.current ? inc.current.start : null,
    models: engine.running ? { first: engine.primary && engine.primary.name, second: engine.secondary ? engine.secondary.name : null } : null,
  };
}

function start(parseConf) {
  conf = parseConf; tracker = new Tracker();
  const mine = tracker;
  let buf = '', past = true;
  ready = new Promise(resolve => {
    let quiet = null;
    const settled = () => { if (past) { past = false; look().catch(() => {}).then(resolve); } };
    journal = spawn('journalctl', ['-u', 'birdengine', '--since', 'today', '-n', 'all', '-f', '--no-pager', '-o', 'json', '--output-fields=MESSAGE']);
    journal.stdout.setEncoding('utf8');
    journal.stdout.on('data', chunk => {
      buf += chunk;
      const lines = buf.split('\n'), touched = new Set(); buf = lines.pop();
      for (const l of lines) {
        try {
          const j = JSON.parse(l), msg = Array.isArray(j.MESSAGE) ? Buffer.from(j.MESSAGE).toString('utf8') : j.MESSAGE;
          for (const r of mine.line(msg || '', Math.round(j.__REALTIME_TIMESTAMP / 1000))) touched.add(r);
        } catch { /* a line that is not ours */ }
      }
      // The day so far comes in one go; it is over when nothing comes for 150 ms.
      if (past) { clearTimeout(quiet); quiet = setTimeout(settled, 150); return; }
      if (mine !== tracker || !touched.size) return;
      const send = () => { for (const r of touched) say('recording', { recording: r }); };
      // A new recording is opened when the next one starts: read the folder again.
      if ([...touched].some(r => r.stage === 'first')) look().then(send, send).catch(() => {}); else send();
    });
    quiet = setTimeout(settled, 2000);
    const gone = () => { if (mine === tracker) journal = null; settled(); };
    journal.on('error', gone); journal.on('close', gone);
  });
  check = setInterval(() => look().then(() => say('health', {})).catch(() => {}), CHECK_MS);
}
function stop() {
  clearInterval(check); clearTimeout(idle); check = idle = null;
  const j = journal; journal = null; tracker = null; ready = null; health = null;
  if (j) j.kill();
}

/** f(text) for each event, the first one with all the recordings kept. Returns how to leave. */
function subscribe(parseConf, f) {
  clearTimeout(idle); idle = null;
  if (!tracker || !journal) { if (tracker) stop(); start(parseConf); }
  let left = false;
  ready.then(() => { if (!left && tracker) { f(JSON.stringify({ type: 'all', ...view(), recordings: tracker.list })); listeners.add(f); } });
  return () => {
    left = true; listeners.delete(f);
    if (!listeners.size && !idle) { idle = setTimeout(() => { idle = null; if (!listeners.size) stop(); }, GRACE_MS); idle.unref(); }
  };
}

module.exports = { Tracker, startOf, incoming, judge, subscribe, stop, KEEP };
