'use strict';
/**
 * Bug report diagnostics: what a developer needs to understand a problem on
 * a station he cannot see, with every secret masked before it leaves.
 *
 *  - the station: version, Pi, system, Node/Python and engine libraries,
 *    models and detection settings, services, analysis backlog, machine;
 *  - the errors of the last 24 h of each service, grouped (count, first and
 *    last time), routine dashboard request lines left out;
 *  - the lines around the latest error of each service (a Python traceback
 *    is in the lines after it).
 *
 * The text goes to a public GitHub issue, or to a file the user sends on:
 * redact() runs on all of it, and again on whatever comes back to be sent.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execCmd, BIRDNET_CONF } = require('./config');

const ROOT = path.join(__dirname, '..', '..');
const CONFIG_DIR = path.join(ROOT, 'config');
const SERVICES = ['birdash', 'birdengine', 'birdengine-recording', 'birdengine-stability', 'caddy', 'ttyd'];
const LOG_SERVICES = ['birdash', 'birdengine', 'birdengine-recording', 'birdengine-stability'];
const MAX_CHARS = 60000;            // GitHub accepts 65 536 per issue body
const ERROR_RE = /\b(error|errors|traceback|exception|fatal|critical|failed|failure|segfault|killed)\b/i;
// The dashboard logs every request; none of them says anything about a bug.
const ROUTINE_RE = /\[BIRDASH\] (GET|POST|PUT|DELETE) \/|→ pathname:|\[slow-query|\[whats-new\]|pam_unix\(sudo|COMMAND=\/usr\/bin\/true/;
const ENGINE_LIBS = ['ai-edge-litert', 'numpy', 'scipy', 'soundfile', 'resampy', 'pillow', 'matplotlib', 'apprise', 'requests', 'urllib3', 'watchdog'];

// ── Secrets ────────────────────────────────────────────────────────────────

const SECRET_KEY_RE = /(PASS|PWD|SECRET|TOKEN|KEY|HASH|BIRDWEATHER_ID|APPRISE|MQTT_USER)/i;

function readText(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } }

/** Every stored secret value of the station, longest first. */
function knownSecrets() {
  const out = new Set();
  for (const line of readText(BIRDNET_CONF).split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (m && SECRET_KEY_RE.test(m[1]) && m[2].trim().length >= 4) out.add(m[2].trim());
  }
  for (const line of readText(path.join(CONFIG_DIR, 'apprise.txt')).split('\n')) {
    if (line.trim() && !line.trim().startsWith('#')) out.add(line.trim());
  }
  const gh = readText(path.join(CONFIG_DIR, 'github-token.txt')).trim();
  if (gh) out.add(gh);
  for (const m of readText(path.join(ROOT, 'engine', 'config.toml')).matchAll(/^\s*[a-z_]*(token|key|password|secret)[a-z_]*\s*=\s*"([^"]{4,})"/gim)) out.add(m[2]);
  try {
    const walk = v => {
      if (v && typeof v === 'object') return Object.entries(v).forEach(([k, x]) => (typeof x === 'string' && SECRET_KEY_RE.test(k) && x.length >= 4) ? out.add(x) : walk(x));
    };
    walk(JSON.parse(readText(path.join(CONFIG_DIR, 'backup.json')) || '{}'));
  } catch { /* no backup settings */ }
  return [...out].sort((a, b) => b.length - a.length);
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Mask what must not be published. Exact stored secrets first, then the
 * shapes secrets take: credentials in URLs, notification URLs (their path is
 * the token), token-like query values, e-mail addresses, long random strings,
 * the user's name in /home/<user>, coordinates finer than ~10 km.
 */
function redact(text, secrets = knownSecrets(), coords = stationCoords()) {
  let s = String(text);
  for (const v of secrets) s = s.split(v).join('[secret]');
  s = s.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[secret]@');
  s = s.replace(/\b((?!https?:\/\/|file:\/\/)[a-z][a-z0-9+]{2,15}:\/\/)[^\s'"<>)\]]+/gi, '$1[secret]');
  s = s.replace(/([?&](?:token|key|apikey|api_key|secret|password|pass|auth|sig|signature|access_token)=)[^&\s'"]+/gi, '$1[secret]');
  s = s.replace(/\b(Bearer|token)\s+[A-Za-z0-9._~+/=-]{16,}/g, '$1 [secret]');
  s = s.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[e-mail]');
  s = s.replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '[secret]');
  s = s.replace(/\b(enc:v1:)[A-Za-z0-9+/=:]+/g, '$1[secret]');
  s = s.replace(/\/home\/[^/\s]+/g, '/home/<user>');
  for (const c of coords) s = s.split(c.raw).join(c.round);
  return s;
}

function stationCoords() {
  const out = [];
  for (const line of readText(BIRDNET_CONF).split('\n')) {
    const m = line.match(/^\s*(LATITUDE|LONGITUDE)\s*=\s*"?(-?\d+\.\d{2,})"?/);
    if (m) out.push({ raw: m[2], round: Number(m[2]).toFixed(1) });
  }
  return out;
}

// ── Station ────────────────────────────────────────────────────────────────

const safe = async (fn, dflt = '?') => { try { return (await fn()) || dflt; } catch { return dflt; } };
// stdout whatever the exit code: "systemctl is-active" exits 3 for "inactive".
const stdoutOf = (cmd, args) => new Promise(resolve => {
  require('child_process').execFile(cmd, args, { timeout: 5000 }, (err, out) => resolve(String(out || '').trim() || '?'));
});

function confValues() {
  const out = {};
  for (const line of readText(BIRDNET_CONF).split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function enginePython() {
  for (const p of [path.join(ROOT, 'engine', 'venv', 'bin', 'python'), path.join(os.homedir(), 'birdengine', 'venv', 'bin', 'python')]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function station(birdnetDir) {
  const conf = confValues();
  let version = '?';
  try { version = JSON.parse(readText(path.join(ROOT, 'package.json'))).version; } catch { /* keep ? */ }
  const commit = await safe(() => execCmd('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD']));
  const pi = readText('/proc/device-tree/model').replace(/\0/g, '').trim() || os.cpus()[0]?.model || '?';
  const osName = (readText('/etc/os-release').match(/^PRETTY_NAME="?([^"\n]*)/m) || [])[1] || os.type();
  const py = enginePython();
  let python = '?', libs = '?';
  if (py) {
    const code = `import sys, importlib.metadata as m\nprint(sys.version.split()[0])\nfor n in ${JSON.stringify(ENGINE_LIBS)}:\n    try: print(n + ' ' + m.version(n))\n    except Exception: pass`;
    const outp = await safe(() => execCmd(py, ['-c', code]), '');
    const lines = outp.split('\n').filter(Boolean);
    python = lines.shift() || '?';
    libs = lines.join(', ') || '?';
  }
  const services = [];
  for (const s of SERVICES) services.push(`${s} ${await stdoutOf('systemctl', ['is-active', s])}`);
  let backlog = '?';
  try {
    const dir = path.join(birdnetDir || path.join(os.homedir(), 'BirdSongs', 'StreamData'), 'audio', 'incoming');
    const wav = fs.readdirSync(dir).filter(f => f.endsWith('.wav')).sort();
    backlog = wav.length ? `${wav.length} recording(s) waiting, oldest ${Math.round((Date.now() - fs.statSync(path.join(dir, wav[0])).mtimeMs) / 1000)} s` : '0 waiting';
  } catch { /* no incoming folder here */ }
  const df = await safe(() => execCmd('df', ['-P', '/']));
  const diskPct = (df.split('\n')[1] || '').split(/\s+/)[4] || '?';
  const temp = (() => { const t = parseInt(readText('/sys/class/thermal/thermal_zone0/temp'), 10); return Number.isFinite(t) ? `${(t / 1000).toFixed(0)} °C` : '?'; })();
  const mem = Math.round((1 - os.freemem() / os.totalmem()) * 100);
  const up = os.uptime();
  return [
    `- Birdash ${version} (${commit})`,
    `- ${pi} · ${osName} · kernel ${os.release()} · ${Math.round(os.totalmem() / 1073741824)} GB RAM`,
    `- Node ${process.version.slice(1)} · Python ${python}`,
    `- Engine libraries: ${libs}`,
    `- Models: ${conf.MODEL || '?'}${conf.DUAL_MODEL_ENABLED === '1' && conf.SECONDARY_MODEL ? ' + ' + conf.SECONDARY_MODEL : ''} · confidence ${conf.CONFIDENCE || conf.BIRDNET_CONFIDENCE || '?'} · sensitivity ${conf.SENSITIVITY || '?'} · species filter ${conf.SF_THRESH || '?'} · recording ${conf.RECORDING_LENGTH || '?'} s`,
    `- Services: ${services.join(', ')}`,
    `- Analysis: ${backlog}`,
    `- Machine: disk ${diskPct} used, memory ${mem} %, ${temp}, up ${Math.floor(up / 86400)} d ${Math.floor(up % 86400 / 3600)} h, load ${os.loadavg().map(v => v.toFixed(2)).join(' ')}`,
  ].join('\n');
}

// ── Logs ───────────────────────────────────────────────────────────────────

/** "2026-12-21T13:05:12+01:00 bird python[123]: msg" → { ts, msg } */
function parseLine(line) {
  const m = line.match(/^(\S+)\s+\S+\s+[^:]+:\s?(.*)$/);
  return m ? { ts: m[1], msg: m[2] } : { ts: '', msg: line };
}

/** Same problem, other numbers/paths/times: one group. */
function signature(msg) {
  return msg.replace(/\[\d{2}:\d{2}:\d{2}\]/g, '').replace(/\d{4}-\d{2}-\d{2}[T ]?[\d:.]*/g, '<date>')
    .replace(/\/[\w./-]+/g, '<path>').replace(/\b0x[0-9a-f]+\b/gi, '<hex>').replace(/\d+(\.\d+)?/g, '<n>').trim().slice(0, 160);
}

function groupErrors(lines) {
  const groups = new Map();
  for (const l of lines) {
    const { ts, msg } = parseLine(l);
    if (!ERROR_RE.test(msg) || ROUTINE_RE.test(msg)) continue;
    const k = signature(msg);
    const g = groups.get(k) || { count: 0, first: ts, last: ts, example: msg };
    g.count++; g.last = ts; g.example = msg;
    groups.set(k, g);
  }
  return [...groups.values()].sort((a, b) => b.last.localeCompare(a.last));
}

/** The lines around the latest error: before it, and the traceback after. */
function contextOf(lines, before = 15, after = 30) {
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const { msg } = parseLine(lines[i]);
    if (ERROR_RE.test(msg) && !ROUTINE_RE.test(msg)) { at = i; break; }
  }
  if (at < 0) return null;
  // Start of a Python traceback block, if the error line closes one.
  let start = at;
  while (start > 0 && at - start < 40 && /Traceback|^\s|File "|raise |^\w+Error/.test(parseLine(lines[start]).msg)) start--;
  const keep = lines.slice(Math.max(0, start - before), at + after + 1).filter(l => !ROUTINE_RE.test(l));
  return keep.join('\n');
}

async function serviceLogs(svc, since = '24 hours ago') {
  const out = await execCmd('journalctl', ['-u', svc, '--since', since, '--no-pager', '-o', 'short-iso', '-q']);
  return out.split('\n').filter(Boolean);
}

// ── Report ─────────────────────────────────────────────────────────────────

/**
 * The diagnostic part of a report (Markdown, readable as plain text too).
 * `client` comes from the browser: page, browser, screen, language.
 */
async function build({ birdnetDir, client = {}, withLogs = true, logsFor = serviceLogs } = {}) {
  const parts = ['## Station', await station(birdnetDir)];
  const c = client || {};
  parts.push(`- Browser: ${c.browser || '?'} · page ${c.page || '?'} · screen ${c.screen || '?'} · language ${c.lang || '?'}`);
  if (withLogs) {
    const table = [], contexts = [];
    for (const svc of LOG_SERVICES) {
      let lines;
      try { lines = await logsFor(svc); } catch { continue; }
      for (const g of groupErrors(lines).slice(0, 12)) {
        table.push(`| ${svc} | ${g.count} | ${g.first.slice(5, 16).replace('T', ' ')} | ${g.last.slice(5, 16).replace('T', ' ')} | ${g.example.replace(/\|/g, '\\|').slice(0, 200)} |`);
      }
      const ctx = contextOf(lines);
      if (ctx) contexts.push(`### ${svc}: around its latest error\n\n\`\`\`\n${ctx}\n\`\`\``);
    }
    parts.push('## Errors, last 24 hours');
    parts.push(table.length ? ['| Service | Count | First | Last | Message |', '|---|---|---|---|---|', ...table].join('\n') : 'None found.');
    if (contexts.length) parts.push(...contexts);
  }
  let text = redact(parts.join('\n\n'));
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS) + '\n\n…(cut: too long for one report)';
  return text;
}

module.exports = { build, redact, knownSecrets, groupErrors, contextOf, signature, MAX_CHARS };
