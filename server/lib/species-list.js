'use strict';
/**
 * When the list of possible species changed (BirdNET's geographic filter).
 *
 * An older engine could keep the same weekly list for months: on a winter
 * list, no migrant can be heard, however loudly it sings, and all of them
 * "arrive" the day the list is renewed. Where these days are known, they are
 * written in engine_settings with Kind = 'list' (docs/QUALITY_METRICS.md);
 * the last one is the day from which the list follows the calendar.
 */
const NEAR = 14;   // days around a change in which an arrival or a departure is the list's

/** The days the list changed, oldest first; [] when none is known. */
function listChanges(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='engine_settings'").get()) return [];
  return db.prepare("SELECT At FROM engine_settings WHERE Kind = 'list' ORDER BY At").pluck().all().map(x => x.slice(0, 10));
}

const T = d => Date.parse(d + 'T12:00:00Z') / 86400000;
/** An arrival just after a change may be older; a departure just before one, later. */
const afterChange = (lists, d) => (lists || []).some(x => T(d) >= T(x) && T(d) - T(x) <= NEAR);
const beforeChange = (lists, d) => (lists || []).some(x => T(d) < T(x) && T(x) - T(d) <= NEAR);
/** Was the list still, at some point from this day on? */
const frozenAt = (lists, d) => !!(lists && lists.length && d < lists[lists.length - 1]);

module.exports = { listChanges, afterChange, beforeChange, frozenAt, NEAR };
