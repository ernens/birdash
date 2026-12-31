'use strict';
/**
 * Station health: looks every minute for something that needs attention.
 *
 * One problem, one message: it is sent when the problem is confirmed, again
 * once a day while it lasts or at once if it gets worse, and a last time when
 * everything is back to normal. What is in progress survives a restart.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn } = require('child_process');
const { BIRDNET_DIR, parseBirdnetConf, execCmd } = require('./config');
const notify = require('./notify');
const { texts: textsOf, fill } = require('./texts');

const CONFIG_DIR = path.join(__dirname, '..', '..', 'config');
const STATE = path.join(CONFIG_DIR, 'alert-state.json');
const EVERY = 60 * 1000;
const REMIND = 24 * 3600 * 1000;
const RETRY = 10 * 60 * 1000;     // after a message that could not be sent

const DEFAULTS = {
  BIRDASH_ALERT_ON_TEMP: 1, BIRDASH_ALERT_TEMP_WARN: 70,
  BIRDASH_ALERT_ON_DISK: 1, BIRDASH_ALERT_DISK_WARN: 85,
  BIRDASH_ALERT_ON_RAM: 1, BIRDASH_ALERT_RAM_WARN: 90,
  BIRDASH_ALERT_ON_SVC_DOWN: 1,
  BIRDASH_ALERT_ON_NO_DET: 1, BIRDASH_ALERT_NO_DET_H: 12,
  BIRDASH_ALERT_ON_SOUND: 1, BIRDASH_ALERT_SOUND_LOW_DBFS: -90,
};
const DISK_FULL = 95;             // %: recording is about to stop
const TEMP_DANGER = 80;           // °C: the Raspberry slows itself down
const BACKLOG = 50;               // recordings waiting
const SOUND_WINDOW = 15 * 60;     // s

/** Settings as numbers; a missing or unreadable one takes its default. */
function settings(conf) {
  const out = {};
  for (const [k, d] of Object.entries(DEFAULTS)) {
    const n = parseFloat(conf[k]);
    out[k] = Number.isFinite(n) ? n : d;
  }
  return out;
}

/**
 * Remembers the problems in progress and decides when to write.
 * `send(id, title, body)` resolves to 'sent', or to anything else when nothing
 * left; it rejects when sending failed.
 */
function createTracker({ send, state = {}, save = () => {}, now = Date.now }) {
  const trySend = async (s, ...message) => {
    if (s.retry && now() < s.retry) return false;
    try { const sent = await send(...message); delete s.retry; return sent === 'sent'; } catch { s.retry = now() + RETRY; return false; }
  };
  return {
    state,
    /**
     * @param {object|null} problem {level, title, body}, or null when all is well
     * @param {object} opts confirm: checks in a row before writing. calm: checks
     *   in a row without it before calling it over. solved: {title, body}.
     */
    async report(id, problem, { confirm = 1, calm = 2, solved, reminder = '' } = {}) {
      const known = state[id];
      if (!problem) {
        if (!known) return;
        known.calm = (known.calm || 0) + 1;
        if (known.sent && known.calm < calm) return;
        if (known.sent && solved) {
          await trySend(known, id, solved.title, solved.body);
          if (known.retry) return;                    // try again later
        }
        delete state[id];
        save();
        return;
      }
      const s = known || (state[id] = { since: now(), seen: 0 });
      s.seen += 1;
      s.calm = 0;
      const level = problem.level || 1;
      if (s.seen < confirm) return;
      const again = s.sent && level <= s.level;
      if (again && now() - s.sent < REMIND) return;
      s.title = problem.title;
      if (await trySend(s, id, again ? `${reminder}: ${problem.title}` : problem.title, problem.body)) {
        s.sent = now();
        s.level = Math.max(level, s.level || 0);
      }
      save();
    },
    /** The person no longer wants to hear about it. */
    forget(id) { if (state[id]) { delete state[id]; save(); } },
  };
}

// ── Measurements: each returns null when it cannot tell ─────────────────────
async function temperature() {
  try { return Math.round(parseFloat(await fsp.readFile('/sys/class/thermal/thermal_zone0/temp', 'utf8')) / 100) / 10; } catch { return null; }
}

/** Fullest of the system disk and the one that holds the recordings. */
async function diskUsage(songsDir) {
  const used = [];
  for (const dir of ['/', songsDir]) {
    if (!dir) continue;
    const out = await execCmd('df', ['-P', dir]).catch(() => '');
    const pct = parseInt((out.trim().split('\n')[1] || '').split(/\s+/)[4], 10);
    if (Number.isFinite(pct)) used.push(pct);
  }
  return used.length ? Math.max(...used) : null;
}

async function memoryUsage() {
  try {
    const info = await fsp.readFile('/proc/meminfo', 'utf8');
    const kb = name => parseInt(info.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))[1], 10);
    return Math.round((1 - kb('MemAvailable') / kb('MemTotal')) * 100);
  } catch { return null; }
}

/** 'up', 'down', or null while it starts, stops or does not answer. */
function serviceState(name) {
  return new Promise(resolve => {
    let out = '';
    const done = v => { clearTimeout(timer); resolve(v); };
    const proc = spawn('systemctl', ['is-active', name]);
    const timer = setTimeout(() => { proc.kill('SIGKILL'); done(null); }, 5000);
    proc.stdout.on('data', d => { out += d; });
    proc.on('error', () => done(null));
    proc.on('close', () => done({ active: 'up', inactive: 'down', failed: 'down' }[out.trim()] ?? null));
  });
}

async function waitingRecordings() {
  try { return (await fsp.readdir(path.join(BIRDNET_DIR, 'audio', 'incoming'))).filter(f => f.endsWith('.wav')).length; } catch { return null; }
}

/** Hours since the last detection, or null without any. */
function hoursWithoutBird(db, now = Date.now()) {
  // MAX(Date) first: it reads one index entry instead of the whole table.
  const row = db.prepare('SELECT Date, MAX(Time) AS Time FROM detections WHERE Date = (SELECT MAX(Date) FROM detections)').get();
  const last = row && row.Date ? new Date(`${row.Date}T${row.Time}`).getTime() : NaN;
  return Number.isFinite(last) ? Math.max(0, (now - last) / 3600000) : null;
}

/** What the last 15 minutes sound like, or null without enough recordings. */
function soundState(buffer, now = Date.now() / 1000) {
  const recent = (buffer || []).filter(e => Number.isFinite(e.leq) && e.ts >= now - SOUND_WINDOW);
  const heard = recent.reduce((s, e) => s + (e.dur || 45), 0);
  if (recent.length < 3 || heard < SOUND_WINDOW * 0.6) return null;
  return {
    average: 10 * Math.log10(recent.reduce((s, e) => s + 10 ** (e.leq / 10), 0) / recent.length),
    distorted: recent.filter(e => e.peak >= -1).length > recent.length / 2,
  };
}

// ── Monitoring ──────────────────────────────────────────────────────────────
let _tracker = null;
let _timer = null;
let _start = null;

function tracker() {
  if (_tracker) return _tracker;
  let state = {};
  try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { /* nothing in progress */ }
  _tracker = createTracker({
    state,
    send: async (id, title, body) => {
      const conf = await parseBirdnetConf().catch(() => ({}));
      return notify.send(id, `${title} · ${notify.stationName(conf)}`, body);
    },
    save: () => { try { fs.writeFileSync(STATE, JSON.stringify(state)); } catch (e) { console.error('[alerts] state:', e.message); } },
  });
  return _tracker;
}

async function check({ db, songsDir }) {
  const conf = await parseBirdnetConf();
  const on = settings(conf);
  const texts = textsOf(notify.language(conf), 'alerts');
  const t = tracker();

  // One problem: is it there (level 1 or 2), and with what words?
  const look = async (id, enabled, value, level, args, opts) => {
    if (!enabled) return t.forget(id);
    if (value === null) return;                        // cannot tell: change nothing
    const x = texts[id], say = tpl => fill(tpl, { v: args[0], max: args[1] });
    const problem = level ? { level, title: level === 2 ? x.title2 : x.title, body: say(level === 2 ? x.body2 : x.body) } : null;
    await t.report(id, problem, { ...opts, reminder: texts.reminder, solved: { title: `✅ ${texts.solved}`, body: say(x.solved) } });
  };

  const temp = await temperature(), tempMax = on.BIRDASH_ALERT_TEMP_WARN;
  await look('temp', on.BIRDASH_ALERT_ON_TEMP, temp, temp >= Math.max(TEMP_DANGER, tempMax + 1) ? 2 : temp >= tempMax ? 1 : 0, [temp, tempMax], { confirm: 3, calm: 60 });

  const disk = await diskUsage(songsDir), diskMax = on.BIRDASH_ALERT_DISK_WARN;
  await look('disk', on.BIRDASH_ALERT_ON_DISK, disk, disk >= Math.max(DISK_FULL, diskMax + 1) ? 2 : disk >= diskMax ? 1 : 0, [disk, diskMax], { calm: 60 });

  const ram = await memoryUsage(), ramMax = on.BIRDASH_ALERT_RAM_WARN;
  await look('ram', on.BIRDASH_ALERT_ON_RAM, ram, ram >= ramMax ? 1 : 0, [ram, ramMax], { confirm: 5, calm: 60 });

  for (const [id, service] of [['recorder', 'birdengine-recording'], ['engine', 'birdengine']]) {
    const state = on.BIRDASH_ALERT_ON_SVC_DOWN ? await serviceState(service) : null;
    await look(id, on.BIRDASH_ALERT_ON_SVC_DOWN, state, state === 'down' ? 1 : 0, [], { confirm: 2 });
  }
  const waiting = await waitingRecordings();
  await look('backlog', on.BIRDASH_ALERT_ON_SVC_DOWN, waiting, waiting >= BACKLOG ? 1 : 0, [waiting], { confirm: 5, calm: 5 });

  const hours = db ? hoursWithoutBird(db) : null;
  await look('silence', on.BIRDASH_ALERT_ON_NO_DET, hours, hours >= on.BIRDASH_ALERT_NO_DET_H ? 1 : 0, [Math.floor(hours)], { calm: 1 });

  let sound = null;
  try { sound = soundState(JSON.parse(await fsp.readFile(path.join(CONFIG_DIR, 'sound_level.json'), 'utf8')).buffer); } catch { /* engine not started yet */ }
  await look('mute', on.BIRDASH_ALERT_ON_SOUND, sound, sound && sound.average <= on.BIRDASH_ALERT_SOUND_LOW_DBFS ? 1 : 0, [sound && Math.round(sound.average)], { calm: 5 });
  await look('distorted', on.BIRDASH_ALERT_ON_SOUND, sound, sound && sound.distorted ? 1 : 0, [], { calm: 15 });
}

function startAlerts(ctx) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await check(ctx); } catch (e) { console.error('[alerts]', e.message); }
    busy = false;
  };
  _start = setTimeout(() => { run(); _timer = setInterval(run, EVERY); }, 30000);   // let the services start
  console.log('[alerts] Station health checked every minute');
}

function stopAlerts() { clearTimeout(_start); clearInterval(_timer); }

/** `last`: a failed entry of the backup history. */
async function sendBackupAlert(last) {
  const conf = await parseBirdnetConf().catch(() => ({}));
  const x = textsOf(notify.language(conf), 'alerts').backup;
  return notify.send('backup', `${x.title} · ${notify.stationName(conf)}`, fill(x.body, { dest: last.label || last.destination || '', why: (x.why && x.why[last.code]) || last.detail || last.code || '' })).catch(() => {});
}

/** A message of its own, said once. `values`: v and max, written as in the station's language. */
async function sendAlert(id, values = {}) {
  const conf = await parseBirdnetConf().catch(() => ({})), lang = notify.language(conf);
  const x = textsOf(lang, 'alerts')[id], shown = {};
  for (const [k, v] of Object.entries(values)) shown[k] = Number(v).toLocaleString(lang);
  return notify.send(id, `${x.title} · ${notify.stationName(conf)}`, fill(x.body, shown)).catch(() => {});
}

/** Problems already announced and not over yet. */
const inProgress = () => Object.entries(tracker().state).filter(([, s]) => s.sent).map(([id, s]) => ({ id, title: s.title, since: s.since }));

module.exports = { startAlerts, stopAlerts, sendBackupAlert, sendAlert, inProgress, createTracker, hoursWithoutBird, soundState, settings, DEFAULTS };
