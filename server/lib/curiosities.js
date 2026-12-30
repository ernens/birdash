'use strict';
/**
 * The curious things a station hears (page curiosities.html), found in its own
 * detections. A case nobody can hear in them is not shown.
 *
 *   mimics    nights when a mimic sang, and the species named at the same
 *             minutes; by day, a mimic and the bird it is known to imitate,
 *             named within a minute of each other much more often than at random
 *   flight    birds that travel at night, heard in the dark of their passage
 *   singers   day birds that sing in the dark
 *
 * The night is the one of the sun, an hour after sunset to an hour before
 * sunrise, and carries the date of its evening. Rejected songs and songs
 * set aside are left out. The lists below are natural history, not measures.
 */
const NIGHT_MIMICS = ['Acrocephalus palustris', 'Luscinia svecica', 'Acrocephalus schoenobaenus'];
// Who imitates whom, by day, and is easily taken for it by a detector.
const DAY_MIMICS = [['Garrulus glandarius', 'Buteo buteo'], ['Garrulus glandarius', 'Accipiter gentilis'], ['Garrulus glandarius', 'Strix aluco'],
  ['Sturnus vulgaris', 'Falco tinnunculus'], ['Sturnus vulgaris', 'Milvus milvus'], ['Sturnus vulgaris', 'Buteo buteo'], ['Sturnus vulgaris', 'Numenius arquata'],
  ['Sturnus vulgaris', 'Oriolus oriolus'], ['Sturnus vulgaris', 'Vanellus vanellus'], ['Hippolais icterina', 'Turdus merula'], ['Hippolais icterina', 'Hirundo rustica']];
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], AUTUMN = [8, 9, 10, 11, 12], PASSAGE = [2, 3, 4, 8, 9, 10, 11, 12];
// Thrushes also sing before dawn in spring, at home: only their autumn is a passage.
const FLIGHT = { 'Turdus iliacus': PASSAGE, 'Turdus philomelos': AUTUMN, 'Turdus merula': [10, 11], 'Turdus pilaris': PASSAGE, 'Actitis hypoleucos': ALL, 'Tringa ochropus': ALL, 'Tringa nebularia': ALL,
  'Numenius arquata': ALL, 'Numenius phaeopus': ALL, 'Vanellus vanellus': ALL, 'Ardea cinerea': ALL, 'Grus grus': ALL, 'Anser anser': ALL, 'Mareca penelope': ALL, 'Anas crecca': ALL,
  'Fulica atra': ALL, 'Gallinula chloropus': ALL, 'Rallus aquaticus': ALL, 'Coturnix coturnix': ALL, 'Anthus trivialis': [8, 9, 10], 'Charadrius dubius': ALL, 'Ficedula hypoleuca': [8, 9] };
const SINGERS = { 'Phoenicurus ochruros': ALL, 'Saxicola rubicola': ALL, 'Erithacus rubecula': ALL, 'Prunella modularis': ALL, 'Turdus merula': [1, 2, 3, 4, 5, 6, 7], 'Turdus philomelos': [1, 2, 3, 4, 5, 6, 7],
  'Luscinia megarhynchos': ALL, 'Locustella naevia': ALL, 'Alauda arvensis': ALL, 'Lullula arborea': ALL, 'Cuculus canorus': ALL };

const LEAST = { mimicSongs: 5, together: 10, times: 3, flightNights: 3, singerNights: 5 };
const SPAN = 5, NEAR_S = 60, SHIFT_S = 45 * 60, SAME = 15, NIGHTS = 5, OTHERS = 8;

const secs = t => t.slice(0, 2) * 3600 + t.slice(3, 5) * 60 + +t.slice(6, 8);
const breathe = () => new Promise(r => setImmediate(r));

/** Rows of one species -> songs: two detectors within a few seconds are one. Oldest first. */
function songsOf(rows) {
  const out = [];
  for (const r of rows) {
    const s = secs(r.time), last = out[out.length - 1];
    if (last && last.date === r.date && s - last.s <= SAME && !last.models.has(r.model)) { last.models.add(r.model); if (r.file && (!last.file || r.conf > last.conf)) Object.assign(last, { conf: r.conf, file: r.file, model: r.model, clip: r.time }); } else out.push({ date: r.date, time: r.time, clip: r.time, s, conf: r.conf, file: r.file, model: r.model, models: new Set([r.model]) });
  }
  return out;
}
const clipOf = (x, sci, com) => (x && x.file ? { sci, com, date: x.date, time: x.clip, conf: x.conf, model: x.model, file: x.file } : null);
const surest = l => l.filter(x => x.file).sort((a, b) => b.conf - a.conf)[0] || null;

/** db: active_detections; windows(date): isNight(minutes), night (lib/flagging.js); conf: the display threshold; nightBirds: heard at night as a rule. */
async function build(db, { conf, windows, sun, nightBirds = [] }) {
  const read = db.prepare('SELECT Date AS date, Time AS time, Confidence AS conf, Model AS model, Com_Name AS com, CASE WHEN Audio_Purged_At IS NULL THEN File_Name END AS file FROM active_detections WHERE Sci_Name = ? AND Confidence >= ? ORDER BY Date, Time');
  const kept = new Map();
  const life = async sci => {
    if (!kept.has(sci)) { const rows = read.all(sci, conf); kept.set(sci, { com: rows.length ? rows[rows.length - 1].com : null, songs: songsOf(rows) }); await breathe(); }
    return kept.get(sci);
  };
  const isNight = x => windows(x.date).isNight(x.s / 60);
  const eveningOf = x => {
    if (x.s >= 12 * 3600) return x.date;
    const [y, m, d] = x.date.split('-').map(Number), e = new Date(y, m - 1, d - 1, 12);
    return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, '0')}-${String(e.getDate()).padStart(2, '0')}`;
  };
  const inTheDark = async (sci, months) => { const l = await life(sci); return { com: l.com, songs: l.songs.filter(x => months.includes(+x.date.slice(5, 7)) && isNight(x)) }; };

  // ── Mimics, at night ─────────────────────────────────────────────────────
  const night = [], around = db.prepare('SELECT Date AS date, Time AS time, Confidence AS conf, Model AS model, Sci_Name AS sci, Com_Name AS com, CASE WHEN Audio_Purged_At IS NULL THEN File_Name END AS file FROM active_detections WHERE Date = ? AND Confidence >= ? ORDER BY Time');
  for (const sci of NIGHT_MIMICS) {
    const { com, songs } = await inTheDark(sci, ALL), nights = new Map();
    for (const x of songs) { const e = eveningOf(x); if (!nights.has(e)) nights.set(e, []); nights.get(e).push(x); }
    const out = [];
    for (const [date, mine] of nights) {
      if (mine.length < LEAST.mimicSongs) continue;
      const others = new Map();
      for (const day of new Set(mine.map(x => x.date))) {
        const at = mine.filter(x => x.date === day).map(x => x.s), by = new Map();
        for (const r of around.all(day, conf)) {
          const s = secs(r.time);
          if (r.sci === sci || nightBirds.includes(r.sci) || !windows(day).isNight(s / 60) || !at.some(a => Math.abs(a - s) <= SPAN * 60)) continue;
          if (!by.has(r.sci)) by.set(r.sci, []);
          by.get(r.sci).push(r);
        }
        for (const [k, rows] of by) { const o = others.get(k) || { sci: k, com: rows[0].com, songs: [] }; o.songs.push(...songsOf(rows)); others.set(k, o); }
      }
      const list = [...others.values()].sort((a, b) => b.songs.length - a.songs.length || a.sci.localeCompare(b.sci));
      out.push({ date, day: mine[Math.floor(mine.length / 2)].date, songs: mine.length, first: mine[0].time, last: mine[mine.length - 1].time, clip: clipOf(surest(mine), sci, com),
        species: list.length, others: list.slice(0, OTHERS).map(o => ({ sci: o.sci, com: o.com, n: o.songs.length, clip: clipOf(surest(o.songs), o.sci, o.com) })) });
      await breathe();
    }
    if (out.length) night.push({ sci, com, nights: out.sort((a, b) => b.date.localeCompare(a.date)) });
  }

  // ── Mimics, by day: together much more often than at random ──────────────
  const pairs = [];
  for (const [sci, of] of DAY_MIMICS) {
    const a = await life(sci), b = await life(of);
    if (!a.songs.length || !b.songs.length) continue;
    const days = new Map();
    for (const x of a.songs) { if (!days.has(x.date)) days.set(x.date, []); days.get(x.date).push(x.s); }
    const beside = (x, shift) => (days.get(x.date) || []).some(s => Math.abs(s + shift - x.s) <= NEAR_S);
    const day = b.songs.filter(x => !isNight(x)), close = day.filter(x => beside(x, 0));
    const chance = (day.filter(x => beside(x, SHIFT_S)).length + day.filter(x => beside(x, -SHIFT_S)).length) / 2;
    if (close.length < LEAST.together || close.length < LEAST.times * chance) continue;
    pairs.push({ sci, com: a.com, of, ofCom: b.com, together: close.length, chance, total: day.length, clips: close.filter(x => x.file).sort((x, y) => y.conf - x.conf).slice(0, 3).map(x => clipOf(x, of, b.com)) });
  }

  // ── Travellers ───────────────────────────────────────────────────────────
  const flight = [], sky = new Map();
  for (const [sci, months] of Object.entries(FLIGHT)) {
    const { com, songs } = await inTheDark(sci, months), nights = new Map();
    for (const x of songs) { const e = eveningOf(x); nights.set(e, (nights.get(e) || 0) + 1); }
    if (nights.size < LEAST.flightNights) continue;
    const by = Array(12).fill(0);
    for (const e of nights.keys()) by[+e.slice(5, 7) - 1]++;
    flight.push({ sci, com, songs: songs.length, nights: nights.size, months: by, last: [...nights.keys()].sort().pop(), clip: clipOf(surest(songs), sci, com) });
    for (const [e, n] of nights) { if (!sky.has(e)) sky.set(e, []); sky.get(e).push({ sci, com, n }); }
  }
  const sum = l => l.reduce((n, x) => n + x.n, 0);
  const best = [...sky].map(([date, l]) => ({ date, songs: sum(l), species: l.sort((a, b) => b.n - a.n) })).sort((a, b) => b.species.length - a.species.length || b.songs - a.songs).slice(0, NIGHTS);

  // ── Singers in the dark ──────────────────────────────────────────────────
  const singers = [];
  for (const [sci, months] of Object.entries(SINGERS)) {
    const { com, songs } = await inTheDark(sci, months), nights = new Set(songs.map(eveningOf));
    if (nights.size < LEAST.singerNights) continue;
    // How long before sunrise, for the songs of the end of the night.
    const before = songs.filter(x => x.s < 12 * 3600).map(x => { const s = sun(x.date); return s ? s.rise - x.s / 60 : null; }).filter(x => x > 0).sort((a, b) => a - b);
    const by = Array(12).fill(0);
    for (const e of nights) by[+e.slice(5, 7) - 1]++;
    singers.push({ sci, com, songs: songs.length, nights: nights.size, months: by, before: before.length >= LEAST.singerNights ? Math.round(before[Math.floor(before.length / 2)]) : null, evening: songs.filter(x => x.s >= 12 * 3600).length, clip: clipOf(surest(songs), sci, com) });
  }
  const more = (a, b) => b.nights - a.nights || a.sci.localeCompare(b.sci);
  return { night, pairs, flight: flight.sort(more), best, singers: singers.sort(more) };
}

module.exports = { build, songsOf, NIGHT_MIMICS, DAY_MIMICS, FLIGHT, SINGERS };
