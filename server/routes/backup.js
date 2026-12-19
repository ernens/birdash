'use strict';
/**
 * Backup routes — /api/backup-*
 * Extracted from server.js for modularity.
 */
const path = require('path');
const fs   = require('fs');
const fsp  = fs.promises;
const { spawn } = require('child_process');
const safeConfig = require('../lib/safe-config');
// updateBackupCron runs at top level (not inside handle()), so it can't
// rely on the ctx-destructured helpers — pull execCmd from config directly.
const { execCmd } = require('../lib/config');

const PROJECT_ROOT = path.join(__dirname, '..', '..');

let _activeBackupProc = null;
let _backupSizeCache = 0, _backupSizeRefreshing = false;

async function updateBackupCron(config) {
  // Single source of truth for backup scheduling. We install a *night window*
  // (a start + a stop entry) rather than a one-shot run: the full backup —
  // notably the ~340 GB BirdSongs sync — can span several nights, so
  // window-start launches or resumes the backup every evening and window-stop
  // pauses it every morning, keeping heavy IO off the daytime detection engine.
  //
  // Historically there were TWO competing mechanisms: this function used to
  // install a one-shot `# BIRDASH_BACKUP` line while a separately hand-installed
  // `# BIRDASH_BACKUP_WINDOW` pair ran the real backups — setting a schedule in
  // the UI could launch a second, conflicting backup. We now manage the window
  // pair here and strip BOTH tags first so they can never run concurrently.
  // (WIN_TAG contains OLD_TAG as a substring, so matching OLD_TAG removes both.)
  const WIN_TAG = '# BIRDASH_BACKUP_WINDOW';
  const OLD_TAG = '# BIRDASH_BACKUP';
  const startScript = path.join(PROJECT_ROOT, 'scripts', 'backup-window-start.sh');
  const stopScript  = path.join(PROJECT_ROOT, 'scripts', 'backup-window-stop.sh');
  const logPath = path.join(require('os').homedir(), '.local', 'share', 'birdash-backup.log');
  try {
    // Read current crontab
    let crontab = '';
    try { crontab = await execCmd('crontab', ['-l']); } catch(e) {}
    const result = [];
    for (const line of crontab.split('\n')) {
      if (line.includes(OLD_TAG)) continue; // strips both # BIRDASH_BACKUP and # BIRDASH_BACKUP_WINDOW
      result.push(line);
    }
    if (config.schedule && config.schedule !== 'manual') {
      const [sh, sm] = (config.scheduleTime || '19:00').split(':').map(Number);
      const [eh, em] = (config.windowEnd  || '05:00').split(':').map(Number);
      const dow = config.schedule === 'weekly' ? '0' : '*';
      // Start the window on the scheduled day(s); always stop in the morning so
      // a multi-night run is paused every day regardless of when it began.
      result.push(`${sm} ${sh} * * ${dow} ${startScript} >> ${logPath} 2>&1 ${WIN_TAG}`);
      result.push(`${em} ${eh} * * * ${stopScript}  >> ${logPath} 2>&1 ${WIN_TAG}`);
    }
    const tmpCron = '/tmp/birdash-crontab.tmp';
    await fsp.writeFile(tmpCron, result.filter(l => l.trim() !== '').join('\n') + '\n');
    await execCmd('crontab', [tmpCron]);
    await fsp.unlink(tmpCron).catch(() => {});
  } catch(e) {
    console.warn('[BIRDASH] Failed to update backup cron:', e.message);
  }
}


/**
 * Handle backup-related routes.
 * @param {object} req - HTTP request
 * @param {object} res - HTTP response
 * @param {string} pathname - parsed URL pathname
 * @param {object} ctx - shared context { requireAuth, execCmd, readJsonFile, writeJsonFileAtomic, JSON_CT }
 * @returns {boolean} true if route was handled
 */
function handle(req, res, pathname, ctx) {
  const { requireAuth, execCmd, readJsonFile, writeJsonFileAtomic, JSON_CT, db, parseBirdnetConf } = ctx;

  // ── Route : GET /api/backup-config ──────────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/backup-config') {
    (async () => {
      try {
        const cfgPath = path.join(PROJECT_ROOT, 'config', 'backup.json');
        let config = { destination: 'local', content: ['all'], schedule: 'manual', scheduleTime: '02:00', retention: 30, local: { path: '/mnt/backup' }, smb: { host: '', share: '', user: '', pass: '', remotePath: '/birdash-backup' }, nfs: { host: '', exportPath: '', mountPoint: '/mnt/nfs-backup', remotePath: '/birdash-backup' }, sftp: { host: '', port: 22, user: '', pass: '', remotePath: '/birdash-backup' }, s3: { bucket: '', region: 'eu-west-1', accessKey: '', secretKey: '', remotePath: 'birdash-backup' }, gdrive: { folderId: '' }, webdav: { url: '', user: '', pass: '', remotePath: '/birdash-backup' }, lastRun: null, lastStatus: null };
        try {
          const raw = await fsp.readFile(cfgPath, 'utf8');
          config = { ...config, ...JSON.parse(raw) };
        } catch(e) {}
        // Redact passwords for frontend
        const safe = JSON.parse(JSON.stringify(config));
        if (safe.smb && safe.smb.pass) safe.smb.pass = safe.smb.pass ? '••••••' : '';
        if (safe.sftp && safe.sftp.pass) safe.sftp.pass = safe.sftp.pass ? '••••••' : '';
        if (safe.s3 && safe.s3.secretKey) safe.s3.secretKey = safe.s3.secretKey ? '••••••' : '';
        if (safe.webdav && safe.webdav.pass) safe.webdav.pass = safe.webdav.pass ? '••••••' : '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(safe));
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // ── Route : POST /api/backup-config ─────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/backup-config') {
    if (!requireAuth(req, res)) return true;
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const updates = JSON.parse(body);
        const cfgPath = path.join(PROJECT_ROOT, 'config', 'backup.json');
        const cfgDir = path.dirname(cfgPath);
        if (!fs.existsSync(cfgDir)) fs.mkdirSync(cfgDir, { recursive: true });

        // Load existing config to preserve secrets when redacted
        let existing = {};
        try { existing = JSON.parse(await fsp.readFile(cfgPath, 'utf8')); } catch(e) {}

        // Validate destination type
        const validDest = ['local', 'smb', 'nfs', 'sftp', 's3', 'gdrive', 'webdav'];
        if (updates.destination && !validDest.includes(updates.destination)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid destination type' }));
          return;
        }

        // Validate content array
        const validContent = ['all', 'db', 'audio', 'config'];
        if (updates.content && (!Array.isArray(updates.content) || !updates.content.every(c => validContent.includes(c)))) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid content selection' }));
          return;
        }

        // Validate schedule
        const validSched = ['manual', 'daily', 'weekly'];
        if (updates.schedule && !validSched.includes(updates.schedule)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid schedule' }));
          return;
        }

        const merged = await safeConfig.updateConfig(
          cfgPath,
          (current) => {
            // Preserve passwords if sent as redacted
            for (const section of ['smb', 'sftp', 'webdav']) {
              if (updates[section] && updates[section].pass === '••••••' && current[section]) {
                updates[section].pass = current[section].pass;
              }
            }
            if (updates.s3 && updates.s3.secretKey === '••••••' && current.s3) {
              updates.s3.secretKey = current.s3.secretKey;
            }
            return Object.assign(current, updates);
          },
          null,
          { label: 'POST /api/backup-config', defaultValue: {} }
        );

        // Update cron if schedule changed
        await updateBackupCron(merged);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return true;
  }

  // ── Route : POST /api/backup-run ────────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/backup-run') {
    if (!requireAuth(req, res)) return true;
    (async () => {
      try {
        const cfgPath = path.join(PROJECT_ROOT, 'config', 'backup.json');
        let config;
        try { config = JSON.parse(await fsp.readFile(cfgPath, 'utf8')); }
        catch(e) { throw new Error('No backup configuration found'); }

        const scriptPath = path.join(PROJECT_ROOT, 'scripts', 'backup.sh');
        if (!fs.existsSync(scriptPath)) {
          throw new Error('Backup script not found: scripts/backup.sh');
        }

        // Run backup script asynchronously
        const statusPath = path.join(PROJECT_ROOT, 'config', 'backup-status.json');
        const proc = spawn('bash', [scriptPath], { env: { ...process.env, BACKUP_CONFIG: cfgPath, BACKUP_STATUS: statusPath } });
        _activeBackupProc = proc; // Track for graceful shutdown
        let stdout = '', stderr = '';
        proc.stdout.on('data', d => stdout += d);
        proc.stderr.on('data', d => stderr += d);
        proc.on('close', async (code) => {
          const status = code === 0 ? 'success' : 'failed';
          const now = new Date().toISOString();
          try {
            // Measure backup size after success (outside the lock so we
            // don't hold up other writers during the du call).
            let lastBackupSize = null;
            if (code === 0) {
              try {
                const peek = JSON.parse(await fsp.readFile(cfgPath, 'utf8'));
                const dest = peek.destination || 'local';
                const bkpDir = dest === 'local' ? (peek.local && peek.local.path || '/mnt/backup')
                  : (dest === 'nfs' && peek.nfs) ? path.join(peek.nfs.mountPoint || '/mnt/backup', peek.nfs.remotePath || 'birdash-backup')
                  : null;
                if (bkpDir) {
                  const sizeOut = await execCmd('du', ['-sb', bkpDir]);
                  lastBackupSize = parseInt(sizeOut.split(/\s/)[0]);
                }
              } catch {}
            }
            await safeConfig.updateConfig(
              cfgPath,
              (cfg) => {
                cfg.lastRun = now;
                cfg.lastStatus = status;
                cfg.lastMessage = code === 0 ? '' : (stderr || stdout).slice(0, 500);
                if (lastBackupSize != null) cfg.lastBackupSize = lastBackupSize;
                return cfg;
              },
              null,
              { label: 'backup.proc.on(close)', defaultValue: {} }
            );
          } catch(e) {}
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, message: 'Backup started' }));
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // ── Route : GET /api/backup-progress ──────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/backup-progress') {
    (async () => {
      try {
        const statusPath = path.join(PROJECT_ROOT, 'config', 'backup-status.json');
        let status = { state: 'idle', percent: 0, step: '', detail: '', startedAt: null, updatedAt: null };
        try {
          const raw = await fsp.readFile(statusPath, 'utf8');
          status = JSON.parse(raw);
          // If last update was more than 5 minutes ago and state is "running", mark as stale
          if (status.state === 'running' && status.updatedAt) {
            const elapsed = Date.now() - new Date(status.updatedAt).getTime();
            if (elapsed > 5 * 60 * 1000) {
              status.state = 'stale';
              status.detail = 'No update for ' + Math.round(elapsed / 60000) + ' min';
            }
          }
        } catch(e) {}

        // Enrich with disk info for any running/paused backup
        if (status.state === 'running' || status.state === 'paused') {
          let nfsPath = '/mnt/backup';
          try {
            const cfgRaw = await fsp.readFile(path.join(PROJECT_ROOT, 'config', 'backup.json'), 'utf8');
            const cfg = JSON.parse(cfgRaw);
            if (cfg.destination === 'nfs' && cfg.nfs && cfg.nfs.mountPoint) nfsPath = cfg.nfs.mountPoint;
            else if (cfg.destination === 'local' && cfg.local && cfg.local.path) nfsPath = cfg.local.path;
          } catch(e) {}
          // df is instant — always include
          try {
            const dfOut = await execCmd('df', ['-B1', '--output=size,used,avail', nfsPath]);
            const dfLines = dfOut.trim().split('\n');
            if (dfLines.length >= 2) {
              const parts = dfLines[1].trim().split(/\s+/);
              status.diskTotal = parseInt(parts[0]) || 0;
              status.diskUsed = parseInt(parts[1]) || 0;
              status.diskFree = parseInt(parts[2]) || 0;
            }
          } catch(e) {}
          // Backup size: use diskUsed from df (already represents total usage on the NFS mount)
          // This avoids the very slow du -sb on large backup dirs
          status.backupSize = status.diskUsed || 0;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(status));
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // ── Route : GET /api/backup-history ──────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/backup-history') {
    (async () => {
      const histPath = path.join(PROJECT_ROOT, 'config', 'backup-history.json');
      try {
        const raw = await fsp.readFile(histPath, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(raw);
      } catch(e) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('[]');
      }
    })();
    return true;
  }

  // ── Route : GET /api/backup-schedule ───────────────────────────────────────
  if (req.method === 'GET' && pathname === '/api/backup-schedule') {
    (async () => {
      try {
        const cronOut = await execCmd('crontab', ['-l']);
        const line = cronOut.split('\n').find(l => l.includes('BIRDASH_BACKUP') && !l.startsWith('#'));
        let schedule = null;
        if (line) {
          const parts = line.trim().split(/\s+/);
          const min = parts[0], hour = parts[1], dow = parts[4];
          const time = (hour.length === 1 ? '0' : '') + hour + ':' + (min.length === 1 ? '0' : '') + min;
          const type = dow === '*' ? 'daily' : 'weekly';
          const now = new Date();
          const next = new Date(now);
          next.setHours(parseInt(hour), parseInt(min), 0, 0);
          if (type === 'weekly') {
            const targetDay = parseInt(dow);
            let daysUntil = (targetDay - now.getDay() + 7) % 7;
            if (daysUntil === 0 && next <= now) daysUntil = 7;
            next.setDate(now.getDate() + daysUntil);
          } else {
            if (next <= now) next.setDate(next.getDate() + 1);
          }
          schedule = { type, time, nextRun: next.toISOString(), cronLine: line.trim() };
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ schedule }));
      } catch(e) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ schedule: null }));
      }
    })();
    return true;
  }

  // ── Route : POST /api/backup-pause ────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/backup-pause') {
    if (!requireAuth(req, res)) return true;
    (async () => {
      try {
        // Find backup process (new or legacy)
        let pids = [];
        for (const pattern of ['scripts/backup\\.sh']) {
          try {
            const out = await execCmd('pgrep', ['-f', pattern]);
            pids.push(...out.trim().split('\n').filter(Boolean));
          } catch(e) {}
        }
        // Also find child rsync processes
        try {
          const out = await execCmd('pgrep', ['-f', 'rsync.*/mnt/backup']);
          pids.push(...out.trim().split('\n').filter(Boolean));
        } catch(e) {}
        try {
          const out = await execCmd('pgrep', ['-f', 'rsync.*BirdSongs']);
          pids.push(...out.trim().split('\n').filter(Boolean));
        } catch(e) {}

        if (pids.length === 0) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No backup process found' }));
          return;
        }

        const unique = [...new Set(pids)];
        // Check current state — if stopped (T), resume with SIGCONT; else pause with SIGSTOP
        let action = 'pause';
        try {
          const statOut = await execCmd('bash', ['-c', `cat /proc/${unique[0]}/status 2>/dev/null | grep State`]);
          if (/stopped|tracing/.test(statOut)) action = 'resume';
        } catch(e) {}

        const signal = action === 'pause' ? 'STOP' : 'CONT';
        for (const pid of unique) {
          try { await execCmd('kill', [`-${signal}`, pid]); } catch(e) {}
        }

        // Update status file
        const statusPath = path.join(PROJECT_ROOT, 'config', 'backup-status.json');
        try {
          await safeConfig.updateConfig(
            statusPath,
            (s) => {
              if (action === 'pause') { s.state = 'paused'; s.detail = 'Mis en pause'; }
              else { s.state = 'running'; s.detail = 'Reprise...'; }
              s.updatedAt = new Date().toISOString();
              return s;
            },
            null,
            { label: `POST /api/backup-${action}`, defaultValue: {} }
          );
        } catch(e) {}

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, action }));
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // ── Route : POST /api/backup-stop ─────────────────────────────────────────
  if (req.method === 'POST' && pathname === '/api/backup-stop') {
    if (!requireAuth(req, res)) return true;
    (async () => {
      try {
        let pids = [];
        for (const pattern of ['scripts/backup\\.sh']) {
          try {
            const out = await execCmd('pgrep', ['-f', pattern]);
            pids.push(...out.trim().split('\n').filter(Boolean));
          } catch(e) {}
        }
        try {
          const out = await execCmd('pgrep', ['-f', 'rsync.*/mnt/backup']);
          pids.push(...out.trim().split('\n').filter(Boolean));
        } catch(e) {}
        try {
          const out = await execCmd('pgrep', ['-f', 'rsync.*BirdSongs']);
          pids.push(...out.trim().split('\n').filter(Boolean));
        } catch(e) {}

        if (pids.length === 0) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No backup process found' }));
          return;
        }

        const unique = [...new Set(pids)];
        // First SIGCONT (in case paused), then SIGTERM
        for (const pid of unique) {
          try { await execCmd('kill', ['-CONT', pid]); } catch(e) {}
        }
        for (const pid of unique) {
          try { await execCmd('kill', ['-TERM', pid]); } catch(e) {}
        }

        // Update status file
        const statusPath = path.join(PROJECT_ROOT, 'config', 'backup-status.json');
        try {
          await safeConfig.updateConfig(
            statusPath,
            (prev) => ({
              state: 'stopped',
              percent: prev.percent || 0,
              step: prev.step || '',
              detail: 'Arrêté par l\'utilisateur',
              startedAt: prev.startedAt || null,
              updatedAt: new Date().toISOString(),
            }),
            null,
            { label: 'POST /api/backup-stop', defaultValue: {} }
          );
        } catch(e) {}

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, killed: unique.length }));
      } catch(e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    })();
    return true;
  }

  // Route : GET /api/export/ebird
  if (req.method === 'GET' && pathname === '/api/export/ebird') {
    (async () => {
    try {
      const qp   = new URL(req.url, 'http://localhost').searchParams;
      const from = qp.get('from') || '2000-01-01';
      const to   = qp.get('to')   || '2099-12-31';
      const conf = parseFloat(qp.get('conf') || '0');

      const rows = db.prepare(
        'SELECT Com_Name, Sci_Name, Date, COUNT(*) as cnt FROM active_detections WHERE Date BETWEEN ? AND ? AND Confidence >= ? GROUP BY Date, Com_Name ORDER BY Date, Com_Name'
      ).all(from, to, conf);

      const bConf = await parseBirdnetConf();
      const lat = bConf.LATITUDE  || '';
      const lon = bConf.LONGITUDE || '';

      const csvHeaders = 'Common Name,Genus,Species,Number,Date,Start Time,State/Province,Country,Location,Latitude,Longitude,Protocol,Duration,All Obs Reported';
      const csvLines = [csvHeaders];
      for (const r of rows) {
        const parts = (r.Sci_Name || '').split(' ');
        const genus   = parts[0] || '';
        const species = parts.slice(1).join(' ') || '';
        // Convert YYYY-MM-DD to MM/DD/YYYY
        const dp = (r.Date || '').split('-');
        const dateFmt = dp.length === 3 ? dp[1] + '/' + dp[2] + '/' + dp[0] : r.Date;
        csvLines.push([
          '"' + (r.Com_Name || '').replace(/"/g, '""') + '"',
          '"' + genus.replace(/"/g, '""') + '"',
          '"' + species.replace(/"/g, '""') + '"',
          r.cnt,
          dateFmt,
          '',
          '',
          '',
          '',
          lat,
          lon,
          'Stationary',
          '',
          'N',
        ].join(','));
      }

      const csv = csvLines.join('\n');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="birdash-ebird-' + from + '-to-' + to + '.csv"',
      });
      res.end(csv);
    } catch (err) {
      console.error('[ebird-export]', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    })();
    return true;
  }


  return false; // not handled
}

function shutdown() {
  if (_activeBackupProc) try { _activeBackupProc.kill(); } catch{}
}

module.exports = { handle, shutdown };
