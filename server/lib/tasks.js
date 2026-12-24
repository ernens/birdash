'use strict';
/**
 * Long tasks of the station, in one place, for the icon in the header.
 *
 * Two sources:
 *   - work done by this process: begin(kind) … progress() … end();
 *   - work done elsewhere, which already writes its state in a file: the
 *     backup, the update, the installation of the external display.
 *
 * Only what a visitor may read goes out: no path, no message of an error. The
 * page of the task has the details.
 */
const KEEP_MS = 10 * 60 * 1000;      // a finished task is told to the pages this long
const _running = new Map(), _ended = [], _watched = [];
let _id = 0;

/**
 * @param {string} kind — see task_<kind> in public/i18n
 * @param {{total?:number, count?:boolean, quiet?:boolean}} [o] — count: false
 *   when `done` is a share and not a number of things; quiet: started by the
 *   station itself, its success is not announced
 * @returns {{progress(done:number, total?:number), end(outcome?:string)}}
 *   outcome: ok (default), partial, stopped, failed
 */
function begin(kind, o = {}) {
  const id = ++_id, t = { kind, startedAt: new Date().toISOString(), done: 0, total: o.total || 0, count: o.count !== false, quiet: !!o.quiet };
  _running.set(id, t);
  return {
    progress(done, total) { t.done = done; if (total) t.total = total; },
    end(outcome = 'ok') {
      if (!_running.delete(id)) return;
      _ended.push({ kind, outcome, quiet: t.quiet, at: new Date().toISOString() });
      while (_ended.length > 20) _ended.shift();
    },
  };
}

/** A task followed elsewhere: read() gives { state: running|ok|partial|stopped|failed, step, percent, startedAt, at } or null. */
function watch(kind, read) { _watched.push({ kind, read }); }

const percentOf = t => (t.total > 0 ? Math.min(99, Math.floor(t.done / t.total * 100)) : null);

function list() {
  const now = Date.now(), running = [], ended = [];
  for (const t of _running.values()) running.push({ kind: t.kind, startedAt: t.startedAt, percent: percentOf(t), ...(t.total > 0 && t.count && { done: t.done, total: t.total }) });
  for (const e of _ended) if (now - Date.parse(e.at) < KEEP_MS) ended.push(e);
  for (const { kind, read } of _watched) {
    let s = null;
    try { s = read(); } catch { /* no file: never ran */ }
    if (!s) continue;
    if (s.state === 'running') running.push({ kind, startedAt: s.startedAt || null, percent: Number.isFinite(s.percent) ? Math.max(0, Math.min(99, Math.round(s.percent))) : null, ...(s.step && { step: s.step }) });
    else if (now - Date.parse(s.at) < KEEP_MS) ended.push({ kind, outcome: s.state, quiet: false, at: s.at });
  }
  return { running, ended };
}

module.exports = { begin, watch, list };
