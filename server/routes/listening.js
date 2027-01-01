'use strict';
/**
 * The listening journal (server/lib/listening.js).
 *
 *   GET /api/listening?month=YYYY-MM
 *       since      first hour counted; the months before are not known
 *       month, first, last     the month shown, and the ones that can be
 *       days       [{ date, h }]: one letter per hour, o listened, r rain,
 *                  w wind, b both, - not listening, ? listening but not counted,
 *                  space outside the count
 *       sum        hours: possible, listened, disturbed (rain, wind, both), off;
 *                  unknown: listening, not counted, in none of the others
 *       months     the same sums, the last twelve months
 *       levels     background and hum in dBFS, by day; by hour the first days
 *       cost       what a disturbed hour costs here, in species
 *   GET /api/listening/period?from=&to=
 *       sum, and partial: the days with hours not listened to
 */
const lib = require('../lib/listening');
const resultCache = require('../lib/result-cache');
const { localDateStr, localTimeStr } = require('../lib/local-date');

const DAY = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const TTL = 5 * 60 * 1000, MONTHS = 12, BY_HOUR = 4;      // days measured before a point is a day

const lastOf = m => { const [y, k] = m.split('-').map(Number); return `${m}-${new Date(Date.UTC(y, k, 0)).getUTCDate()}`; };
const before = (m, n) => { const [y, k] = m.split('-').map(Number); return new Date(Date.UTC(y, k - 1 - n, 1)).toISOString().slice(0, 7); };

/** Where the count starts, the hour under way, the length of a recording. */
async function span(ctx) {
  const conf = ctx.parseBirdnetConf ? await ctx.parseBirdnetConf().catch(() => ({})) : {};
  return { since: lib.sinceOf(ctx.db), now: `${localDateStr()} ${localTimeStr().slice(0, 2)}`, length: parseInt(conf.RECORDING_LENGTH, 10) || 45, ...(ctx.place ? { least: 1 } : {}) };
}

/** One day, for the Today page; null when it was not counted. */
async function dayOf(ctx, date) {
  const s = await span(ctx);
  if (!s.since || date < s.since.slice(0, 10)) return null;
  const p = lib.period(ctx.db, date, date, s);
  return p.sum.possible ? { ...p.sum, gaps: lib.gaps(p.days[0].h) } : null;
}

async function monthOf(ctx, asked) {
  const { db } = ctx, s = await span(ctx), last = localDateStr().slice(0, 7);
  if (!s.since) return { since: null };
  const first = s.since.slice(0, 7), month = MONTH.test(asked || '') && asked >= first && asked <= last ? asked : last;
  const months = [];
  for (let i = MONTHS - 1; i >= 0; i--) {
    const m = before(last, i);
    if (m >= first) { const { sum } = lib.period(db, m + '-01', lastOf(m), s); months.push({ month: m, hours: new Date(lastOf(m)).getUTCDate() * 24, ...sum }); }
  }
  const p = lib.period(db, month + '-01', lastOf(month), s);
  const byDay = lib.levels(p.hours, 'day');
  return { since: s.since, month, first, last, days: p.days.map(({ date, h }) => ({ date, h })), sum: p.sum, months, byHour: byDay.length > 0 && byDay.length < BY_HOUR, levels: byDay.length < BY_HOUR ? lib.levels(p.hours, 'hour') : byDay };
}

function handle(req, res, pathname, ctx) {
  if (req.method !== 'GET' || !['/api/listening', '/api/listening/period'].includes(pathname)) return false;
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const q = new URL(req.url, 'http://x').searchParams;
  const cached = async (key, ttl, make) => { let out = resultCache.get(key); if (!out) { out = await make(); resultCache.set(key, out, ttl); } return out; };
  (async () => {
    if (pathname === '/api/listening/period') {
      const today = localDateStr(), s = await span(ctx);
      let from = q.get('from') || '', to = q.get('to') || today;
      if (!DAY.test(from) || !DAY.test(to) || from > to) return send(400, { error: 'from and to must be days' });
      if (!s.since) return send(200, { since: null });
      if (to > today) to = today;
      const asked = from;
      if (from < s.since.slice(0, 10)) from = s.since.slice(0, 10);
      if (from > to) return send(200, { since: s.since, asked, sum: null, partial: [] });
      return send(200, await cached(`listening-p:${asked}:${to}:${s.now}`, TTL, async () => {
        const p = lib.period(ctx.db, from, to, s);
        // A whole day missing is an outage, told elsewhere.
        return { since: s.since, asked, from, to, sum: p.sum, partial: p.days.filter(d => d.off && d.off < d.n).map(d => ({ date: d.date, off: d.off })) };
      }));
    }
    const month = MONTH.test(q.get('month') || '') ? q.get('month') : '';
    const out = await cached(`listening:${month}:${localDateStr()}`, TTL, () => monthOf(ctx, month));
    if (!out.since) return send(200, out);
    const cost = await cached(`listening-cost:${localDateStr()}`, 86400e3, async () => ({ value: lib.cost(ctx.db, await span(ctx)) }));
    send(200, { ...out, cost: cost.value });
  })().catch(e => { console.error('[listening]', e.message); send(500, { error: 'listening failed' }); });
  return true;
}

module.exports = { handle, dayOf, spanOf: span };
