/**
 * tft-display.js — External TFT (PiTFT 3.5") HAT kiosk
 *
 * Exposes:
 *   GET  /api/tft-display/status       → { hatDetected, spiEnabled, fbExists, serviceActive, ... }
 *   GET  /api/tft-display/config       → current persisted config
 *   POST /api/tft-display/config       → save config (requires auth)
 *   GET  /api/tft-display/frame-data   → JSON the Python renderer needs each tick
 *   POST /api/tft-display/install      → runs scripts/tft-install.sh with sudo
 *   POST /api/tft-display/service      → systemctl start|stop|restart birdash-tft
 *
 * The Python renderer polls /frame-data (anonymous, local-only via Caddy)
 * every few seconds and writes RGB565 to /dev/fb1. Keeping the heavy SQL
 * on the Node side means the Python service stays tiny (PIL + requests).
 */

const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const SunCalc = require('suncalc');

const PROJECT_ROOT = path.join(__dirname, '..', '..');
const CONFIG_PATH = path.join(PROJECT_ROOT, 'config', 'tft-display.json');
const INSTALL_SCRIPT = path.join(PROJECT_ROOT, 'scripts', 'tft-install.sh');
const INSTALL_LOG = path.join(PROJECT_ROOT, 'config', 'tft-install.log');
const INSTALL_STATE = path.join(PROJECT_ROOT, 'config', 'tft-install.json');

const DISPLAY_MODES = ['pulse', 'headline', 'leaderboard', 'ambient'];

const DEFAULT_CONFIG = {
  enabled: false,
  rotation: 90,
  refreshSec: 3,
  mode: 'pulse',
  cycleSec: 60,
  cycleModes: ['headline', 'leaderboard', 'ambient'],
};

function _loadConfig() {
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) }; }
  catch { return { ...DEFAULT_CONFIG }; }
}

function _saveConfig(cfg) {
  const merged = { ...DEFAULT_CONFIG, ...cfg };
  // Validate
  merged.enabled = !!merged.enabled;
  merged.rotation = [0, 90, 180, 270].includes(+merged.rotation) ? +merged.rotation : 90;
  merged.refreshSec = Math.max(1, Math.min(60, +merged.refreshSec || 3));
  merged.mode = [...DISPLAY_MODES, 'cycle'].includes(merged.mode) ? merged.mode : 'pulse';
  merged.cycleSec = Math.max(10, Math.min(600, +merged.cycleSec || 60));
  // cycleModes: keep only known display modes; need at least one or fall back.
  const cm = Array.isArray(merged.cycleModes) ? merged.cycleModes.filter(m => DISPLAY_MODES.includes(m)) : [];
  merged.cycleModes = cm.length ? cm : ['headline', 'leaderboard', 'ambient'];
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  const tmp = CONFIG_PATH + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmp, CONFIG_PATH);
  return merged;
}

// Probe the system for each capability we care about. Cheap reads only —
// this is called from the UI on every open of the tab.
function _probeSystem() {
  const out = {
    hatDetected: false, hatProduct: '',
    spiEnabled: false, fbExists: false,
    overlayInConfig: false, overlayLine: '',
    ready: false,
  };
  // HAT EEPROM — PiTFT 3.5" has no EEPROM, so absence is normal. Informational only.
  try { out.hatProduct = fs.readFileSync('/proc/device-tree/hat/product', 'utf8').replace(/\0/g, '').trim(); } catch {}
  out.hatDetected = !!out.hatProduct;

  // SPI: /dev/spidev* is the naive check but the pitft35-resistive overlay
  // claims the bus via the in-kernel fbtft driver and doesn't expose spidev.
  // In that case the SPI bus is absolutely enabled — we just can't see it
  // from userland. Fall back to raspi-config, then to the fbExists proxy.
  try {
    if (fs.existsSync('/dev/spidev0.0') || fs.existsSync('/dev/spidev0.1')) {
      out.spiEnabled = true;
    } else {
      try {
        const r = execFileSync('raspi-config', ['nonint', 'get_spi'], { encoding: 'utf8' }).trim();
        out.spiEnabled = r === '0';  // 0 = enabled, 1 = disabled
      } catch {}
    }
  } catch {}

  try { out.fbExists = fs.existsSync('/dev/fb1'); } catch {}

  // Did someone (our install script or the user) add the overlay line? Tells
  // us whether a reboot alone would be enough to get fb1 back if it ever
  // disappeared.
  for (const p of ['/boot/firmware/config.txt', '/boot/config.txt']) {
    try {
      const txt = fs.readFileSync(p, 'utf8');
      const m = txt.match(/^dtoverlay=pitft.*$/m);
      if (m) { out.overlayInConfig = true; out.overlayLine = m[0]; break; }
    } catch {}
  }

  // If the overlay claimed SPI, spidev is absent but SPI is in fact on — use
  // fbExists as the ground truth for "the overlay is live".
  if (out.fbExists) out.spiEnabled = true;

  // The one boolean the UI really needs.
  out.ready = out.fbExists;
  return out;
}

function _serviceStatus() {
  const out = { installed: false, active: false, failed: false, enabled: false, since: null, ramMB: null, pid: null };
  try {
    const v = Object.fromEntries(execFileSync('systemctl', ['show', '-p', 'LoadState,ActiveState,UnitFileState,MainPID,ActiveEnterTimestamp', 'birdash-tft.service'], { encoding: 'utf8' })
      .trim().split('\n').map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    out.installed = v.LoadState === 'loaded';
    out.active = v.ActiveState === 'active';
    out.failed = v.ActiveState === 'failed';
    out.enabled = v.UnitFileState === 'enabled';
    out.pid = out.active ? parseInt(v.MainPID, 10) || null : null;
    if (out.active && v.ActiveEnterTimestamp) out.since = new Date(v.ActiveEnterTimestamp).toISOString();
  } catch { /* no systemd: nothing installed */ }
  if (out.pid) {
    try {
      const rssPages = parseInt(fs.readFileSync(`/proc/${out.pid}/statm`, 'utf8').split(/\s+/)[1], 10);
      out.ramMB = Math.round(rssPages * 4 / 1024);  // 4K pages on ARM
    } catch {}
  }
  return out;
}

/** Last run of the install script: running, done, reboot, failed. */
function _installState() {
  let st;
  try { st = JSON.parse(fs.readFileSync(INSTALL_STATE, 'utf8')); } catch { return null; }
  if (st.state === 'running') {
    let alive;
    try { process.kill(st.pid, 0); alive = true; } catch (e) { alive = e.code === 'EPERM'; }   // EPERM: runs as root
    if (!alive) st.state = 'failed';    // the server restarted meanwhile, or the script died
  }
  try { st.lines = fs.readFileSync(INSTALL_LOG, 'utf8').trim().split('\n').slice(-20); } catch { st.lines = []; }
  return st;
}

function _sudoAvailable() {
  try { execFileSync('sudo', ['-n', '-l', INSTALL_SCRIPT], { stdio: 'ignore' }); return true; }
  catch { return false; }
}

function _localDateStr() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Compose all the data the Python renderer needs for one tick.
async function _frameData(ctx) {
  const { db, parseBirdnetConf } = ctx;
  const today = _localDateStr();
  const conf = require('../lib/config').displayConfidence();
  const out = { time: new Date().toISOString(), stationName: '', pulseRate: 0, river: [], nowFrac: 0, latestDet: null, topToday: [], sun: null, kpis: { species: 0, total: 0, lastHour: 0 } };

  let bn = null;
  try {
    bn = await parseBirdnetConf();
    out.stationName = (bn && (bn.SITE_NAME || bn.SITE_BRAND)) || '';
  } catch {}

  try {
    const lat = parseFloat(bn?.LATITUDE || bn?.LAT || '0');
    const lon = parseFloat(bn?.LONGITUDE || bn?.LON || '0');
    if (lat !== 0 || lon !== 0) {
      const times = SunCalc.getTimes(new Date(), lat, lon);
      const pad = n => String(n).padStart(2, '0');
      const toFrac = d => (d.getHours() * 60 + d.getMinutes()) / 1440;
      const fmt = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      out.sun = {
        rise:     fmt(times.sunrise),
        set:      fmt(times.sunset),
        riseFrac: toFrac(times.sunrise),
        setFrac:  toFrac(times.sunset),
      };
    }
  } catch {}

  const now = new Date();
  out.nowFrac = (now.getHours() * 60 + now.getMinutes()) / 1440;

  try {
    const row = db.prepare(
      "SELECT COUNT(*) as n FROM active_detections WHERE Date=? AND Confidence>=? AND Time>=time('now','-10 minutes','localtime')"
    ).get(today, conf);
    out.pulseRate = row ? Math.round(row.n / 10 * 10) / 10 : 0;
  } catch {}

  try {
    const rows = db.prepare(
      'SELECT Time, Confidence FROM active_detections WHERE Date=? AND Confidence>=? ORDER BY Time ASC'
    ).all(today, conf);
    out.river = rows.map(r => {
      const t = (r.Time || '').split(':');
      const mins = (parseInt(t[0], 10) || 0) * 60 + (parseInt(t[1], 10) || 0);
      const c = Math.max(0.5, Math.min(1, r.Confidence || 0));
      const tier = c >= 0.85 ? 'high' : c >= 0.70 ? 'mid' : 'low';
      return { x: mins / 1440, conf: c, tier };
    });
  } catch {}

  try {
    const td = db.prepare(
      'SELECT COUNT(*) as total, COUNT(DISTINCT Com_Name) as species FROM active_detections WHERE Date=? AND Confidence>=?'
    ).get(today, conf);
    out.kpis.species = td?.species || 0;
    out.kpis.total = td?.total || 0;
    const lh = db.prepare(
      "SELECT COUNT(*) as n FROM active_detections WHERE Date=? AND Confidence>=? AND Time>=time('now','-1 hour','localtime')"
    ).get(today, conf);
    out.kpis.lastHour = lh?.n || 0;
  } catch {}

  try {
    const ld = db.prepare(
      // Like every other page: above the display threshold, rejected ones left out.
      'SELECT Date, Time, Com_Name, Sci_Name, Confidence, Model FROM active_detections WHERE Confidence >= ? ORDER BY Date DESC, Time DESC LIMIT 1'
    ).get(conf);
    if (ld) {
      out.latestDet = {
        comName: ld.Com_Name,
        sciName: ld.Sci_Name,
        date: ld.Date || '',
        time: (ld.Time || '').substring(0, 5),
        confidence: Math.round((ld.Confidence || 0) * 100),
        model: ld.Model || '',
      };
    }
  } catch {}

  // Top 6 species today, with trend vs. same time yesterday (fair comparison
  // — at 9am today vs 9am yesterday, not vs yesterday's full day).
  try {
    const top = db.prepare(
      'SELECT Com_Name as comName, Sci_Name as sciName, COUNT(*) as count ' +
      'FROM active_detections WHERE Date=? AND Confidence>=? ' +
      'GROUP BY Com_Name ORDER BY count DESC LIMIT 6'
    ).all(today, conf);
    if (top.length) {
      const yd = new Date(now.getTime() - 86400000);
      const pad = n => String(n).padStart(2, '0');
      const yesterday = `${yd.getFullYear()}-${pad(yd.getMonth() + 1)}-${pad(yd.getDate())}`;
      const nowHHMM = `${pad(now.getHours())}:${pad(now.getMinutes())}:59`;
      const placeholders = top.map(() => '?').join(',');
      const yRows = db.prepare(
        'SELECT Com_Name as comName, COUNT(*) as count ' +
        'FROM active_detections WHERE Date=? AND Confidence>=? AND Time<=? ' +
        `AND Com_Name IN (${placeholders}) GROUP BY Com_Name`
      ).all(yesterday, conf, nowHHMM, ...top.map(t => t.comName));
      const yMap = Object.fromEntries(yRows.map(r => [r.comName, r.count]));
      out.topToday = top.map(t => {
        const y = yMap[t.comName] || 0;
        const trend = t.count > y ? 'up' : t.count < y ? 'down' : 'flat';
        return { comName: t.comName, sciName: t.sciName, count: t.count, yesterdayCount: y, trend };
      });
    }
  } catch {}

  return out;
}

function handle(req, res, pathname, ctx) {
  const { requireAuth, JSON_CT, jsonOk, jsonErr } = ctx;

  if (req.method === 'GET' && pathname === '/api/tft-display/status') {
    const sys = _probeSystem();
    const svc = _serviceStatus();
    const cfg = _loadConfig();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ...sys, service: svc, config: cfg, sudoReady: _sudoAvailable(), install: _installState() }));
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/tft-display/config') {
    jsonOk(res, _loadConfig());
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/tft-display/config') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      if (req._bodyLimited && req._bodyLimited()) return;
      try {
        const cfg = _saveConfig(JSON.parse(body || '{}'));
        jsonOk(res, cfg);
      } catch (e) { jsonErr(res, 400, e.message); }
    });
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/tft-display/frame-data') {
    _frameData(ctx).then(d => jsonOk(res, d)).catch(e => jsonErr(res, 500, e.message));
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/tft-display/install') {
    if (!requireAuth(req, res)) return true;
    if (!_sudoAvailable()) {
      res.writeHead(501, JSON_CT);
      res.end(JSON.stringify({
        error: 'Passwordless sudo not configured for tft-install.sh',
        hint: 'Add /etc/sudoers.d/birdash-tft: birdash ALL=(root) NOPASSWD: ' + INSTALL_SCRIPT,
        manualCommands: [
          'sudo raspi-config nonint do_spi 0',
          `echo "dtoverlay=pitft35-resistive,rotate=90,speed=32000000,fps=25" | sudo tee -a /boot/firmware/config.txt`,
          'sudo apt-get install -y python3-pil python3-requests',
          `sudo cp ${path.join(PROJECT_ROOT, 'tft-display', 'birdash-tft.service')} /etc/systemd/system/`,
          'sudo systemctl daemon-reload',
          'sudo systemctl enable --now birdash-tft.service',
          'sudo reboot',
        ],
      }));
      return true;
    }
    const cur = _installState();
    if (cur && cur.state === 'running') return jsonErr(res, 409, 'already running'), true;
    // 202 immediately; the script runs on, its end is read by /status.
    try {
      const log = fs.openSync(INSTALL_LOG, 'w');
      const child = spawn('sudo', ['-n', INSTALL_SCRIPT], { detached: true, stdio: ['ignore', log, log] });
      fs.closeSync(log);
      const write = st => fs.writeFileSync(INSTALL_STATE, JSON.stringify(st));
      const started = { state: 'running', pid: child.pid, startedAt: new Date().toISOString() };
      write(started);
      child.on('exit', code => write({ ...started, state: code === 0 ? 'done' : code === 10 ? 'reboot' : 'failed', code, endedAt: new Date().toISOString() }));
      child.on('error', e => write({ ...started, state: 'failed', error: e.message, endedAt: new Date().toISOString() }));
      child.unref();
      res.writeHead(202, JSON_CT);
      res.end(JSON.stringify({ ok: true, started: true }));
    } catch (e) { jsonErr(res, 500, e.message); }
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/tft-display/service') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      if (req._bodyLimited && req._bodyLimited()) return;
      let action;
      try { ({ action } = JSON.parse(body || '{}')); }
      catch { return jsonErr(res, 400, 'Invalid JSON'); }
      if (!['start', 'stop', 'restart'].includes(action)) return jsonErr(res, 400, 'Unknown action');
      if (!_serviceStatus().installed) return jsonErr(res, 409, 'The screen is not installed');
      try {
        execFileSync('sudo', ['-n', '/bin/systemctl', action, 'birdash-tft.service'], { stdio: 'ignore' });
        jsonOk(res, { ok: true, action });
      } catch (e) {
        res.writeHead(500, JSON_CT);
        res.end(JSON.stringify({ error: 'systemctl failed', hint: 'Check sudoers for birdash-tft.service', detail: e.message }));
      }
    });
    return true;
  }

  return false;
}

module.exports = { handle, installState: _installState };
