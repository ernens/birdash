'use strict';
/**
 * How many stations are in use? Nobody knows: there is no server to ask.
 *
 * A station that agreed (STATION_COUNT=1 in birdnet.conf) downloads one small
 * file a month, that of the month, from the release « census » of the
 * repository. GitHub counts the downloads of each file, and shows the count to
 * everyone. Nothing about the station is sent: no identifier, no name, no
 * place, no version. GitHub sees an internet address, as it does for updates.
 *
 * The files are made ahead by scripts/census-release.sh.
 */
const fs = require('fs');
const path = require('path');

const REPO = 'ernens/birdash', RELEASE = 'census';
const FILE_URL = month => `https://github.com/${REPO}/releases/download/${RELEASE}/${month}.txt`;
const COUNT_URL = `https://api.github.com/repos/${REPO}/releases/tags/${RELEASE}`;
const STATE = path.join(__dirname, '..', '..', 'config', 'station-count.json');
const ASK_AFTER_DAYS = 7;          // a station that is only being tried is not asked
const ROUND_MS = 6 * 3600 * 1000, FIGURES_MS = 12 * 3600 * 1000;
const HEADERS = { 'User-Agent': 'birdash' };       // the same for all: it says nothing

/** 'YYYY-MM', in universal time: the same month for all the stations. */
const monthOf = d => d.toISOString().slice(0, 7);
const readState = (file = STATE) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };

/** To be counted now? Only after a yes, and once a month. */
const isDue = (now, conf, state) => String(conf.STATION_COUNT) === '1' && state.month !== monthOf(now);

/** To be asked? Never answered, and here for a week. firstDay: 'YYYY-MM-DD' or null. */
const toAsk = (now, conf, firstDay) => !['0', '1'].includes(String(conf.STATION_COUNT ?? ''))
  && !!firstDay && now - new Date(firstDay + 'T00:00:00Z') >= ASK_AFTER_DAYS * 86400000;

const trusted = url => { const u = new URL(url); return u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname.endsWith('.githubusercontent.com')); };

/** Downloads the file of the month, to its end. True if it was there. */
async function knock(month, get = fetch) {
  let url = FILE_URL(month);
  for (let hop = 0; hop < 4 && trusted(url); hop++) {
    const r = await get(url, { redirect: 'manual', headers: HEADERS, signal: AbortSignal.timeout(30000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), url).href; continue; }
    await r.arrayBuffer();
    return r.status === 200;
  }
  return false;
}

async function round(parseBirdnetConf, { now = new Date(), get = fetch, file = STATE } = {}) {
  if (!isDue(now, await parseBirdnetConf(), readState(file))) return false;
  const month = monthOf(now);
  if (!(await knock(month, get))) return false;
  fs.writeFileSync(file, JSON.stringify({ month, at: now.toISOString() }) + '\n');
  return true;
}

/** The public count: [{ month, stations }], the latest first; null if GitHub does not answer. */
let _figures = null, _figuresAt = 0;
async function figures(get = fetch, now = Date.now()) {
  if (_figures && now - _figuresAt < FIGURES_MS) return _figures;
  try {
    const r = await get(COUNT_URL, { headers: { ...HEADERS, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return _figures;
    _figures = ((await r.json()).assets || [])
      .map(a => ({ month: (/^(\d{4}-\d{2})\.txt$/.exec(a.name) || [])[1], stations: Number(a.download_count) || 0 }))
      .filter(a => a.month && a.stations > 0 && a.month <= monthOf(new Date(now)))
      .sort((a, b) => (a.month < b.month ? 1 : -1));
    _figuresAt = now;
  } catch { /* offline: what was known, or nothing */ }
  return _figures;
}

let _timer = null;
/** First look 10 to 60 minutes after the start, then every six hours. */
function start(parseBirdnetConf) {
  const later = ms => { _timer = setTimeout(tick, ms); _timer.unref(); };
  async function tick() {
    try { await round(parseBirdnetConf); } catch (e) { console.warn('[station-count]', e.message); }
    later(ROUND_MS);
  }
  later((10 + Math.random() * 50) * 60 * 1000);
}
const stop = () => clearTimeout(_timer);

module.exports = { monthOf, isDue, toAsk, knock, round, figures, readState, start, stop, FILE_URL, COUNT_URL };
