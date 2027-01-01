'use strict';
/**
 * What a recording says of itself, read from its first and last bytes: when it
 * was made, by which recorder, how long it is. The sound is not read.
 *
 *   AudioMoth   a comment in the header (LIST/INFO/ICMT): « Recorded at 19:30:00
 *               12/11/2021 (UTC+1) by AudioMoth 248D… at medium gain while
 *               battery was 4.1V and temperature was 14.0C. » The name holds the
 *               same hour, or, in its first versions, seconds since 1970.
 *   Song Meter  a chunk after the sound, « guan » (GUANO: lines « Key: value »)
 *               or « wamd » before it: hour with its offset, serial number, place.
 *   any other   the date and hour in the name of the file.
 *
 * `start` is the clock of the recorder and `offset` its distance from universal
 * time, in minutes, null when it does not say: the page then asks.
 */
const HEAD = 2048, TAIL = 4096;      // bytes: an AudioMoth header is 488 long
const EARLIEST = 2010;               // a recorder whose clock was never set says 1970 or 2000
const pad = (n, k = 2) => String(n).padStart(k, '0');

/** Date and hour in a file name: 20261015_163000, 2026-10-15-birdnet-16:30:00, 2026-10-15T16.30.00… */
function fromName(name) {
  const base = name.replace(/\.wav$/i, '');
  const m = /(?:^|[^0-9])(20\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[T _-]|-birdnet-)([01]\d|2[0-3])[-:_.h]?([0-5]\d)[-:_.m]?([0-5]\d)(?![0-9])/.exec(base);
  if (m) return { start: `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`, offset: null };
  // AudioMoth before 1.2: 5BBF6F0E is a number of seconds, in universal time.
  if (/^[0-9A-F]{8}$/.test(base)) { const d = new Date(parseInt(base, 16) * 1000).toISOString(); return { start: d.slice(0, 10) + ' ' + d.slice(11, 19), offset: 0 }; }
  return null;
}

const offsetOf = s => { if (!s || /^(Z|UTC)$/i.test(s)) return 0; const m = /^(?:UTC)?([+-])(\d{1,2}):?(\d\d)?$/i.exec(s); return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0)) : null; };
/** « 2026-05-12T05:00:00+02:00 », the offset optional. */
function fromStamp(s) {
  const m = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.\d+)?\s*(Z|[+-]\d\d:?\d\d)?/.exec((s || '').trim());
  return m && { start: `${m[1]} ${m[2]}`, offset: m[3] ? offsetOf(m[3]) : null };
}

function fromAudioMoth(text) {
  const who = /AudioMoth ([0-9A-Fa-f]{16})/.exec(text), when = /Recorded at (\d\d:\d\d:\d\d)(?:\.\d+)? (\d\d)\/(\d\d)\/(\d{4}) \((UTC[^)]*)\)/.exec(text);
  if (!who && !when) return null;
  const volts = /battery (?:state )?was (?:(less than|greater than|<|>) ?)?(\d+(?:\.\d+)?)V/.exec(text), deg = /temperature was (-?\d+(?:\.\d+)?)C/.exec(text), gain = /at ((?:low|low-medium|medium|medium-high|high)) gain|at gain setting (\d)/.exec(text);
  return {
    ...(when && { start: `${when[4]}-${when[3]}-${when[2]} ${when[1]}`, offset: offsetOf(when[5]) }),
    make: 'AudioMoth', id: who ? who[1].toUpperCase() : '',
    volts: volts ? +volts[2] : null, low: !!volts && /less|</.test(volts[1] || ''), temp: deg ? +deg[1] : null, gain: gain ? gain[1] || gain[2] : null,
    stopped: /low voltage|low battery/i.test(text),
  };
}

const position = s => { const m = /(-?\d+\.\d+)[, ]+(-?\d+\.\d+)/.exec(s || ''); return m && (+m[1] || +m[2]) && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180 ? { lat: +m[1], lon: +m[2] } : null; };

function fromGuano(text) {
  const k = {};
  for (const l of text.split(/\r?\n/)) { const i = l.indexOf(':'); if (i > 0) k[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const volts = parseFloat(k['WA|Song Meter|Battery Voltage'] || k['OAD|Battery Voltage'] || ''), temp = parseFloat(k['Temperature Ext'] || k['Temperature Int'] || '');
  return { ...(fromStamp(k.Timestamp) || {}), make: [k.Make, k.Model].filter(Boolean).join(' ').slice(0, 60), id: (k.Serial || k['WA|Song Meter|Prefix'] || '').slice(0, 40), pos: position(k['Loc Position']), volts: Number.isFinite(volts) ? volts : null, temp: Number.isFinite(temp) ? temp : null, gain: null };
}
/** Wildlife Acoustics before GUANO: entries of a number, a length and a text. */
function fromWamd(b) {
  const k = {};
  for (let i = 0; i + 6 <= b.length;) { const id = b.readUInt16LE(i), n = b.readUInt32LE(i + 2); if (n > b.length - i - 6) break; k[id] = b.toString('latin1', i + 6, i + 6 + n).replace(/\0+$/, ''); i += 6 + n; }
  return { ...(fromStamp(k[5]) || {}), make: (k[1] || '').slice(0, 60), id: (k[2] || '').slice(0, 40), pos: position((k[6] || '').replace(/^WGS84,/, '')), volts: null, temp: null, gain: null };
}

/**
 * head, tail: Buffers, the first HEAD and last TAIL bytes of a file of `size` bytes.
 * → { seconds, rate, bits, channels, start, offset, make, id, pos, volts, low, temp, gain, stopped, skip }
 *   skip: why it cannot be analysed: empty, format, triggered, no_date; '' otherwise
 */
function describe({ name, size, head, tail }, now = Date.now()) {
  const base = name.split(/[\\/]/).pop(), out = { seconds: 0, rate: 0, bits: 0, channels: 0, start: null, offset: null, make: '', id: '', pos: null, volts: null, low: false, temp: null, gain: null, stopped: false, skip: '' };
  const give = o => { for (const [k, v] of Object.entries(o || {})) if (v !== undefined && v !== null && v !== '') out[k] = v; };
  give(fromName(base));
  if (size < 44 || head.length < 44) return { ...out, skip: 'empty' };
  if (!/^(RIFF|RF64)$/.test(head.toString('latin1', 0, 4)) || head.toString('latin1', 8, 12) !== 'WAVE') return { ...out, skip: 'format' };
  const tail0 = size - tail.length, at = (i, n) => (i + n <= head.length ? head.subarray(i, i + n) : i >= tail0 && i + n <= size ? tail.subarray(i - tail0, i - tail0 + n) : null);
  let tag = 0, perSecond = 0, data = null;
  for (let i = 12, turns = 0; i + 8 <= size && turns < 40; turns++) {
    const h = at(i, 8);
    if (!h) break;
    const id = h.toString('latin1', 0, 4), n = h.readUInt32LE(4), from = i + 8, body = m => at(from, Math.min(n, m, size - from)) || Buffer.alloc(0);
    if (id === 'fmt ') {
      const b = body(40);
      if (b.length < 16) break;
      tag = b.readUInt16LE(0); out.channels = b.readUInt16LE(2); out.rate = b.readUInt32LE(4); perSecond = b.readUInt32LE(8); out.bits = b.readUInt16LE(14);
      if (tag === 0xFFFE && b.length >= 26) tag = b.readUInt16LE(24);
    } else if (id === 'LIST') { const t = body(1400).toString('latin1'); if (/AudioMoth/.test(t)) give(fromAudioMoth(t)); } else if (id === 'guan') give(fromGuano(body(TAIL).toString('utf8'))); else if (id === 'wamd') give(fromWamd(body(TAIL)));
    else if (id === 'data') {
      // A recorder that lost its power leaves a length of zero, or one the file does not hold.
      data = Math.min(n && n !== 0xFFFFFFFF ? n : size - from, size - from);
    }
    i = from + n + (n & 1);
    if (id === 'data' && (!n || from + n > size)) break;
  }
  if (![1, 3].includes(tag) || !out.rate || !perSecond) return { ...out, skip: 'format' };
  out.seconds = Math.round((data || 0) / perSecond * 1000) / 1000;
  if (out.seconds < 3) return { ...out, skip: 'empty' };
  // Silences were cut out: the hours inside such a file are not those of the clock.
  if (/\dT\.wav$/i.test(base)) return { ...out, skip: 'triggered' };
  if (!out.start) return { ...out, skip: 'no_date' };
  const y = +out.start.slice(0, 4);
  if (y < EARLIEST || Date.parse(out.start.replace(' ', 'T') + 'Z') > now + 2 * 864e5) return { ...out, skip: 'bad_date' };
  return out;
}

/** Milliseconds since 1970 of a clock. clock: 'utc' or 'station', for a recorder that does not say. */
function epochOf(start, offset, clock = 'station') {
  const [d, t] = start.split(' ');
  if (offset !== null && offset !== undefined) return Date.parse(`${d}T${t}Z`) - offset * 60000;
  return clock === 'utc' ? Date.parse(`${d}T${t}Z`) : new Date(`${d}T${t}`).getTime();
}
/** 'YYYY-MM-DD HH:MM:SS' here. */
const localStamp = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };

const middle = l => { const s = [...l].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
/** How it was told to record: { length, every } in seconds, from files { epoch, seconds }; every null when it never stops, both null when nothing repeats. */
function rhythm(files) {
  const l = [...files].sort((a, b) => a.epoch - b.epoch), length = Math.round(middle(l.map(f => f.seconds))), steps = l.slice(1).map((f, i) => f.epoch - l[i].epoch).filter(x => x > 0);
  if (steps.length < 2) return { length: null, every: null };
  const every = Math.round(middle(steps));
  return steps.filter(x => Math.abs(x - every) <= 5).length < steps.length / 2 ? { length: null, every: null } : { length, every: every - length <= 10 ? null : every };
}

module.exports = { HEAD, TAIL, fromName, describe, epochOf, localStamp, rhythm };
