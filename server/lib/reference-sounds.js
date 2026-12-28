'use strict';
/**
 * Recordings to compare a clip with: a few songs and calls of a species, from
 * Xeno-canto.
 *
 * They are looked up through GBIF, which Xeno-canto shares its birds with: the
 * author, the licence, the kind of sound and the address of the file, without a
 * key. The files come from Xeno-canto itself, one at a time, only when somebody
 * asks to hear one, and are kept as they are. Nothing is ever fetched ahead.
 *
 * GBIF does not pass on the quality that Xeno-canto gives a recording. BirdNET
 * says where in the file the species is best heard: half of them begin with
 * something else. It only chooses where to begin, and discards nothing.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');
const { STATE_DIR } = require('./backup/config');
const { enginePython } = require('../routes/audio/denoise');
const calls = require('./call-location');

const DATASET = 'b1047888-ae52-4179-9dd5-5448ea342a24';   // Xeno-canto, bird sounds
const GBIF = 'https://api.gbif.org/v1/';
const UA = 'BirdStation (https://github.com/ernens/birdash)';
const HOST = 'xeno-canto.org', FOLDER = '/sounds/uploaded/';
const DIR = path.join(STATE_DIR, 'reference-sounds');
const LIST_DAYS = 180, RETRY_DAYS = 1;
const PER_KIND = 8;
const MAX_BYTES = 6 * 1024 * 1024, KEEP_FILES = 400;      // about 250 MB
const SHORT = 5, LONG = 45, BEST = 20;                    // seconds
const REACH = [8, 25];                                    // degrees around the station, then further
const NAME = /^[A-Z][a-z-]+( [a-z-]+){1,2}$/, NUMBER = /^XC\d{1,9}$/;

const KINDS = {
  song: ['song', 'dawn song'],
  call: ['call', 'flight call', 'nocturnal flight call', 'alarm call'],
  drumming: ['drumming'],
};
/** 'flight call, nocturnal flight call' -> { kind: 'call', type: 'nocturnal flight call' }; null when several kinds are mixed, or none is known. */
function kindOf(behavior) {
  const said = String(behavior || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
  const kind = Object.keys(KINDS).find(k => said.length && said.every(x => KINDS[k].includes(x)));
  return kind ? { kind, type: [...KINDS[kind]].reverse().find(x => said.includes(x)) } : null;
}

/** 'http://creativecommons.org/licenses/by-nc-sa/4.0/' -> { name, url }. Null when it does not allow sharing. */
function licenceOf(url) {
  const m = /^https?:\/\/creativecommons\.org\/(licenses\/(by(?:-nc)?(?:-sa|-nd)?)|publicdomain\/(zero|mark))\/(\d\.\d)/.exec(url || '');
  return m && { name: m[2] ? `CC ${m[2].toUpperCase()} ${m[4]}` : 'CC0', url: `https://creativecommons.org/${m[1]}/${m[4]}/` };
}

/** Only a file of Xeno-canto, over https. */
function soundUrl(u) {
  let x;
  try { x = new URL(u); } catch { return null; }
  return x.protocol === 'https:' && x.hostname === HOST && !x.port && !x.username && !x.password && x.pathname.startsWith(FOLDER) && /\.mp3$/i.test(x.pathname) ? x.href : null;
}

/** What a record of GBIF gives, or null. */
function soundOf(o, taxon) {
  const k = kindOf(o.behavior);
  if (!k || ![o.speciesKey, o.acceptedTaxonKey, o.taxonKey].includes(taxon)) return null;
  for (const m of o.media || []) {
    const s = /^(\d+) s\b/.exec(m.description || ''), url = soundUrl(m.identifier), licence = licenceOf(m.license), xc = /\/(XC\d{1,9})\b/.exec(o.references || '');
    const by = String(m.rightsHolder || m.creator || o.recordedBy || '').trim();
    if (m.type !== 'Sound' || m.format !== 'audio/mpeg' || !s || +s[1] < SHORT || +s[1] > LONG || !url || !licence || !xc || !by || by.includes('@')) continue;   // some signed with their address
    return { ...k, xc: xc[1], url, seconds: +s[1], by, country: /^[A-Z]{2}$/.test(o.countryCode || '') ? o.countryCode : '', date: /^\d{4}-\d{2}-\d{2}/.test(o.eventDate || '') ? o.eventDate.slice(0, 10) : '', licence };
  }
  return null;
}

/**
 * The best few: about twenty seconds long, each kind of call in turn, and not
 * two of the same author in a row as long as there are others.
 */
function choose(sounds, n = PER_KIND) {
  const seen = new Set(), left = sounds.filter(s => !seen.has(s.xc) && seen.add(s.xc)).sort((a, b) => Math.abs(a.seconds - BEST) - Math.abs(b.seconds - BEST));
  const out = [], used = k => out.filter(k).length;
  while (left.length && out.length < n) {
    let best = 0, low = Infinity;
    left.forEach((s, i) => { const c = used(x => x.type === s.type) * 2 + used(x => x.by === s.by) * 3; if (c < low) { low = c; best = i; } });
    out.push(left.splice(best, 1)[0]);
  }
  return out;
}

function getJson(url, ms = 25000) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(ms) }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('GBIF answered ' + res.statusCode)); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; if (body.length > 20e6) res.destroy(new Error('too long')); });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
      res.on('error', reject);
    }).on('error', reject);
  });
}

function getFile(url, ms = 45000) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(ms) }, res => {
      // No redirection: the address of a file has none.
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('Xeno-canto answered ' + res.statusCode)); }
      const parts = []; let n = 0;
      res.on('data', c => { n += c.length; if (n > MAX_BYTES) return res.destroy(new Error('too big')); parts.push(c); });
      res.on('end', () => resolve(Buffer.concat(parts)));
      res.on('error', reject);
    }).on('error', reject);
  });
}
const isMp3 = b => b.length > 2000 && (b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));

/** The breeding months, when birds sing. */
const songMonths = lat => (lat < 0 ? [9, 10, 11, 12, 1] : [3, 4, 5, 6, 7]);

/** The box around a place, for GBIF. The place is rounded to the degree (about 100 km): where the station is stays here. */
function boxAround(lat, lon, reach) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
  const a = Math.round(lat), b = Math.round(lon), cap = (v, m) => Math.max(-m, Math.min(m, v));
  return [['decimalLatitude', `${cap(a - reach, 90)},${cap(a + reach, 90)}`], ['decimalLongitude', `${cap(b - reach * 1.5, 180)},${cap(b + reach * 1.5, 180)}`]];
}

/** Asks GBIF. { song: [...], call: [...], drumming: [...] } */
async function search(sci, lat, lon, get = getJson) {
  // The kingdom: Chloris chloris is a finch and a grass.
  const m = await get(GBIF + 'species/match?' + new URLSearchParams({ name: sci, kingdom: 'Animalia', class: 'Aves', strict: 'true' }));
  // An unknown name gives its genus, its family or a name that is close: another
  // bird. One doubled letter is the same bird (sibilatrix, sibillatrix).
  const once = x => String(x || '').toLowerCase().replace(/(.)\1/g, '$1');
  if (!m || m.class !== 'Aves' || !['SPECIES', 'SUBSPECIES'].includes(m.rank) || once(m.canonicalName) !== once(sci)) return null;
  const taxon = m.acceptedUsageKey || m.usageKey, out = { song: [], call: [], drumming: [] };
  const ask = async more => {
    const q = new URLSearchParams([['datasetKey', DATASET], ['taxonKey', taxon], ['mediaType', 'Sound'], ['limit', 300], ...more]);
    for (const o of (await get(GBIF + 'occurrence/search?' + q)).results || []) { const s = soundOf(o, taxon); if (s) out[s.kind].push(s); }
  };
  const months = songMonths(lat).map(x => ['month', x]);
  for (const reach of [...REACH, null]) {
    const box = reach === null ? [] : boxAround(lat, lon, reach);
    if (reach !== null && !box.length) continue;
    if (out.song.length < 3) await ask([...box, ...months]);
    if (out.call.length < 3) await ask(box);
    if (out.song.length >= 3 && out.call.length >= 3) break;
  }
  for (const k of Object.keys(out)) out[k] = choose(out[k]);
  return out;
}

const keyOf = sci => sci.replace(/[^A-Za-z-]/g, '_');
const listFile = sci => path.join(DIR, keyOf(sci) + '.json');
const soundFile = xc => path.join(DIR, xc + '.mp3');
const startFile = xc => path.join(DIR, xc + '.json');
const readJson = async f => { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch { return null; } };
async function writeSafe(file, data) {
  await fsp.mkdir(DIR, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, data); await fsp.rename(tmp, file);
}

const _lists = new Map();
/** { at, kinds } of a species, asked again after six months. Kept when GBIF does not answer. */
function listOf(sci, lat, lon, { ask = true, get } = {}) {
  if (!NAME.test(sci || '')) return Promise.resolve(null);
  if (_lists.has(sci)) return _lists.get(sci);
  const run = (async () => {
    const old = await readJson(listFile(sci)), empty = !old || !Object.values(old.kinds).some(l => l.length);
    if (!ask || (old && Date.now() - old.at < (empty ? RETRY_DAYS : LIST_DAYS) * 86400e3)) return old;
    try {
      const fresh = { at: Date.now(), kinds: await search(sci, lat, lon, get) || { song: [], call: [], drumming: [] } };
      await writeSafe(listFile(sci), JSON.stringify(fresh));
      return fresh;
    } catch (e) { if (old && !empty) return old; throw e; }
  })().finally(() => _lists.delete(sci));
  _lists.set(sci, run);
  return run;
}

const startOf = xc => readJson(startFile(xc));
const isHere = xc => { try { return fs.statSync(soundFile(xc)).size > 0; } catch { return false; } };

/** The oldest listened to go first. */
async function tidy() {
  const names = (await fsp.readdir(DIR)).filter(f => /^XC\d+\.mp3$/.test(f));
  if (names.length <= KEEP_FILES) return;
  const seen = await Promise.all(names.map(async f => ({ f, at: (await fsp.stat(path.join(DIR, f))).mtimeMs })));
  for (const x of seen.sort((a, b) => a.at - b.at).slice(0, names.length - KEEP_FILES)) for (const e of ['.mp3', '.json']) await fsp.rm(path.join(DIR, x.f.replace('.mp3', e)), { force: true });
}

/** Where BirdNET hears the species best: { start, heard }, or null when it cannot be asked now. */
async function hear(xc, sci) {
  if (await calls.obstacle('BirdNET')) return null;
  const out = await new Promise((resolve, reject) => execFile('nice', ['-n', '19', enginePython(), calls.SCRIPT, '--best', soundFile(xc), sci],
    { timeout: 60000, maxBuffer: 1 << 20 }, (e, so, se) => (e ? reject(new Error(String(se || '').trim().split('\n').pop() || e.message)) : resolve(so))));
  const r = JSON.parse(out.trim().split('\n').pop());
  return Number.isFinite(r.start) ? { start: r.start, heard: r.heard } : null;
}

let _line = Promise.resolve();
const _pending = new Map();
/** Fetches a recording and finds where to begin: one at a time. { start, heard } */
function prepare(sound, sci, { get = getFile, find = hear } = {}) {
  if (_pending.has(sound.xc)) return _pending.get(sound.xc);
  const run = _line.then(async () => {
    if (!isHere(sound.xc)) {
      const data = await get(sound.url);
      if (!isMp3(data)) throw new Error('not an mp3');
      await writeSafe(soundFile(sound.xc), data);
      await tidy();
    } else { const now = new Date(); await fsp.utimes(soundFile(sound.xc), now, now).catch(() => {}); }
    const known = await startOf(sound.xc);
    if (known) return known;
    let r = null;
    try { r = await find(sound.xc, sci); } catch (e) { console.warn('[reference]', e.message); }
    if (!r) return { start: 0, heard: null };               // asked again next time
    await writeSafe(startFile(sound.xc), JSON.stringify(r));
    return r;
  }).finally(() => _pending.delete(sound.xc));
  _pending.set(sound.xc, run);
  _line = run.catch(() => {});
  return run;
}

module.exports = { NAME, NUMBER, DIR, KINDS, kindOf, licenceOf, soundUrl, soundOf, choose, boxAround, songMonths, search, listOf, startOf, isHere, soundFile, prepare };
