/**
 * Recorders left elsewhere: what the pages Recorders and Report share.
 *
 *   BIRDASH.lengthText(t, seconds)   « 55 s », « 12 min », « 4 h 10 », « 3 days »
 *   BIRDASH.rhythm(t, { length, every })   « 1 min every 10 min »
 *   BIRDASH.recorderFiles            what the browser does with the card: reads
 *                                    the ends of the files, then sends them
 *
 * Must be loaded AFTER bird-vue-core.js.
 */
(function (BIRDASH) {
  'use strict';
  const U = window.BIRDASH_UTILS, HEAD = 2048, TAIL = 4096, AT_ONCE = 60, SIDE = 2, TRIES = 6;

  function lengthText(t, s) {
    s = Math.round(s);
    if (s < 60) return BIRDASH.fmtN(s) + ' s';
    const min = Math.round(s / 60);
    if (min < 60) return BIRDASH.fmtN(min) + ' min';
    const h = Math.floor(min / 60), m = min % 60;
    if (h < 48) return t('fld_h', { n: BIRDASH.fmtN(h) }) + (m && h < 10 ? ' ' + String(m).padStart(2, '0') : '');
    return t('fld_days', { n: BIRDASH.fmtN(Math.round(h / 24)) });
  }
  const rhythm = (t, r) => (!r.length ? t('fld_r_none') : r.every ? t('fld_r_every', { len: lengthText(t, r.length), every: lengthText(t, r.every) }) : t('fld_r_never', { len: lengthText(t, r.length) }));

  const api = (path, o = {}) => fetch(BIRD_CONFIG.apiUrl + '/places' + path, { ...o, headers: { ...(o.body && typeof o.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...BIRDASH.authHeaders(), ...o.headers } });
  /** The answer, or an Error whose message is the code of the refusal. */
  async function ask(path, o) {
    const r = await api(path, o), j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return j;
  }
  const post = (path, b) => ask(path, { method: 'POST', body: JSON.stringify(b) });

  const b64 = async blob => { const a = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 4096) s += String.fromCharCode(...a.subarray(i, i + 4096)); return window.btoa(s); };
  const isWav = f => /\.wav$/i.test(f.name) && !f.name.startsWith('.');
  const keyOf = f => f.name + '|' + f.size;

  /** Tells the station what the files are, from their first and last bytes alone. */
  async function describe(place, card, files, progress) {
    for (let i = 0; i < files.length; i += AT_ONCE) {
      const part = await Promise.all(files.slice(i, i + AT_ONCE).map(async f => ({ name: f.name, size: f.size, head: await b64(f.slice(0, HEAD)), tail: await b64(f.slice(Math.max(0, f.size - TAIL))) })));
      await post(`/${place}/cards/${card}`, { files: part, last: i + AT_ONCE >= files.length });
      progress(Math.min(files.length, i + AT_ONCE), files.length);
    }
  }
  /**
   * Sends what the station still lacks, two files side by side. A cut is tried
   * again, longer and longer after. stopped(): asked between two files.
   * → the files it lacks that are not among those given.
   */
  async function send(place, card, files, { progress = () => {}, stopped = () => false } = {}) {
    const mine = new Map(files.map(f => [keyOf(f), f])), { files: todo } = await ask(`/${place}/cards/${card}?files=1`);
    const list = todo.filter(f => mine.has(keyOf(f)));
    let at = 0, refused = null;
    const one = async () => {
      while (at < list.length && !stopped() && !refused) {
        const f = list[at++];
        for (let n = 0; ; n++) {
          try { await ask(`/${place}/cards/${card}/${f.n}`, { method: 'PUT', body: mine.get(keyOf(f)), headers: { 'Content-Type': 'application/octet-stream' } }); progress(f); break; } catch (e) {
            // No room, no such card: trying again changes nothing.
            if ([400, 401, 404, 409, 507].includes(e.status) || n >= TRIES) { refused = e; return; }
            await new Promise(r => setTimeout(r, Math.min(60000, 2000 * 2 ** n)));
            if (stopped()) return;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: SIDE }, one));
    if (refused) throw refused;
    return todo.length - list.length;
  }

  Object.assign(BIRDASH, { lengthText, rhythm, recorderFiles: { ask, post, isWav, describe, send } });
})(window.BIRDASH);
