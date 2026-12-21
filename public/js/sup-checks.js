/* global module */
/**
 * Supervision: what needs looking at, from what the page has loaded.
 *
 * Each check returns { level: 'err' | 'warn', key, params }; the page turns
 * the key into a sentence. Thresholds are written once, here:
 *   - a stopped detection, recording, dashboard or web service: error;
 *     any other service stopped: warning;
 *   - analysis behind by more than 30 s: warning, more than 2 min: error;
 *   - no detection for 24 h: warning, 48 h: error (a winter night is
 *     about 16 h without birds, so less would cry wolf every morning);
 *   - disk 85 %: warning, 95 %: error; memory 90 %: warning;
 *   - temperature 70 °C: warning, 80 °C: error (the Pi slows itself at 85 °C);
 *   - no Internet, or the backup NAS not answering: warning;
 *   - last backup failed: error; a daily backup older than 2 days or a
 *     weekly one older than 9 days: warning.
 */
(function (root) {
  'use strict';
  const CRITICAL = ['birdengine', 'birdengine-recording', 'birdash', 'caddy'];
  const MAX_AGE_DAYS = { daily: 2, weekly: 9 };
  const H = 3600 * 1000;

  function evaluate(s, now = Date.now()) {
    const out = [];
    const add = (level, key, params = {}) => out.push({ level, key, params });
    for (const what of s.unreadable || []) add('warn', 'sup_chk_unreadable', { what });
    if (s.apiDown) add('err', 'sup_chk_api');

    for (const svc of s.services || []) {
      if (['active', 'activating', 'reloading'].includes(svc.state)) continue;
      add(CRITICAL.includes(svc.name) ? 'err' : 'warn',
          svc.state === 'failed' ? 'sup_chk_svc_failed' : 'sup_chk_svc_stopped', { name: svc.name });
    }
    if (s.lag > 120) add('err', 'sup_chk_lag', { secs: s.lag });
    else if (s.lag > 30) add('warn', 'sup_chk_lag', { secs: s.lag });

    if (s.lastDetection === null) add('err', 'sup_chk_no_det_week');
    else if (s.lastDetection) {
      const h = Math.floor((now - s.lastDetection) / H);
      if (h >= 48) add('err', 'sup_chk_no_det', { hours: h });
      else if (h >= 24) add('warn', 'sup_chk_no_det', { hours: h });
    }

    if (s.diskPct >= 95) add('err', 'sup_chk_disk', { pct: s.diskPct });
    else if (s.diskPct >= 85) add('warn', 'sup_chk_disk', { pct: s.diskPct });
    if (s.ramPct >= 90) add('warn', 'sup_chk_ram', { pct: s.ramPct });
    if (s.temp >= 80) add('err', 'sup_chk_temp', { temp: s.temp });
    else if (s.temp >= 70) add('warn', 'sup_chk_temp', { temp: s.temp });

    if (s.internet === false) add('warn', 'sup_chk_internet');
    if (s.nasHost && s.nasReachable === false) add('warn', 'sup_chk_nas', { host: s.nasHost });

    const b = s.backup;
    if (b) {
      const ok = ['success', 'partial'].includes(b.status);
      if (b.status && !ok) add('err', 'sup_chk_backup_failed');
      else if (MAX_AGE_DAYS[b.schedule]) {
        if (!b.lastRun) add('warn', 'sup_chk_backup_never');
        else {
          const days = Math.floor((now - new Date(b.lastRun).getTime()) / (24 * H));
          if (days > MAX_AGE_DAYS[b.schedule]) add('warn', 'sup_chk_backup_old', { days });
        }
      }
    }
    return out.sort((x, y) => (x.level === 'err' ? 0 : 1) - (y.level === 'err' ? 0 : 1));
  }

  root.SupChecks = { evaluate, CRITICAL };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SupChecks;
})(typeof window !== 'undefined' ? window : globalThis);
