'use strict';
/**
 * When backups run. The server checks every 30 s; there is no crontab entry
 * any more (older versions rewrote the user's crontab for this).
 *
 * A slot missed while the station was off is caught up for 12 hours.
 */
const CATCH_UP_MS = 12 * 3600 * 1000;

function slotOn(day, cfg) {
  const [h, m] = cfg.scheduleTime.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
}
function walk(cfg, now, step) {
  if (cfg.schedule === 'manual') return null;
  for (let i = 0; i <= 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i * step);
    const s = slotOn(d, cfg);
    if (cfg.schedule === 'weekly' && s.getDay() !== cfg.weekday) continue;
    if (step > 0 ? s > now : s <= now) return s;
  }
  return null;
}
const nextSlot = (cfg, now = new Date()) => walk(cfg, now, 1);
const lastSlot = (cfg, now = new Date()) => walk(cfg, now, -1);

/** The slot to run now, or null. `done` is the last slot handled (ms). */
function dueSlot(cfg, done, now = new Date()) {
  const s = lastSlot(cfg, now);
  return s && s.getTime() > done && now - s < CATCH_UP_MS ? s : null;
}

/** When the long audio copy must pause, or null for no limit. */
function audioDeadline(cfg, start = new Date()) {
  if (!cfg.audioUntil || cfg.audioUntil === cfg.scheduleTime) return null;
  const [h, m] = cfg.audioUntil.split(':').map(Number);
  const d = new Date(start.getFullYear(), start.getMonth(), start.getDate(), h, m);
  if (d <= start) d.setDate(d.getDate() + 1);
  return d;
}

/**
 * Which copies to delete: keeps the `keep` most recent and, if `monthly`, the
 * newest of each of the last 12 months. Only looks at names this station wrote.
 */
function toPrune(names, prefix, keep, monthly = true) {
  const re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-(\\d{6})\\d{2}-\\d{6}\\.tar\\.gz$');
  const mine = names.filter(n => re.test(n)).sort().reverse();
  const kept = new Set(mine.slice(0, keep));
  const months = new Set();
  if (monthly) for (const n of mine) {
    const month = n.match(re)[1];
    if (months.has(month) || months.size >= 12) continue;
    months.add(month); kept.add(n);
  }
  return mine.filter(n => !kept.has(n));
}

module.exports = { nextSlot, lastSlot, dueSlot, audioDeadline, toPrune };
