'use strict';
/**
 * Local rarity — one rule for every page (home "rare today", timeline).
 *
 * A species is rare here when eBird says it is rare in the region AND this
 * station heard it on fewer than RARE_LOCAL_DAYS days of the past year. A
 * rural area in winter has few eBird lists, so common residents can look
 * rare to eBird alone; the station's own history corrects that.
 *
 * The word « rare » is kept for this rule. Counts of a few detections in all
 * (page rarities.html, calendar, weekly digest) say « seldom heard » instead.
 */
const RARE_LOCAL_DAYS = 10;

// History of the 365 days before dateStr, at the given threshold:
// detections and active days per species, and the number of days with data.
function rarityContext(db, dateStr, conf) {
  const totalDays = db.prepare(
    'SELECT COUNT(DISTINCT date) as n FROM daily_stats WHERE date < ?'
  ).get(dateStr)?.n || 0;
  // count_07 is pre-aggregated at 0.7 only; any other threshold reads the
  // detections themselves (slower, still well under a second).
  const rows = Math.abs(conf - 0.7) < 1e-9 ? db.prepare(`
    SELECT com_name as Com_Name, SUM(count_07) as cnt, SUM(count_07 > 0) as days
    FROM daily_stats
    WHERE date < ? AND date >= DATE(?, '-365 days')
    GROUP BY com_name
  `).all(dateStr, dateStr) : db.prepare(`
    SELECT Com_Name, COUNT(*) as cnt, COUNT(DISTINCT Date) as days
    FROM active_detections
    WHERE Date < ? AND Date >= DATE(?, '-365 days') AND Confidence >= ?
    GROUP BY Com_Name
  `).all(dateStr, dateStr, conf);
  const histMap = {}, daysMap = {};
  for (const h of rows) { histMap[h.Com_Name] = h.cnt; daysMap[h.Com_Name] = h.days; }
  return { totalDays, histMap, daysMap };
}

function checkLocalRarity(rc, ebirdFreq, comName, sciName) {
  const hist = rc.histMap[comName] || 0;
  if ((rc.daysMap[comName] || 0) >= RARE_LOCAL_DAYS) return { isRare: false, source: 'local_days', hist };
  const check = ebirdFreq
    ? ebirdFreq.checkRarity(sciName, hist, rc.totalDays)
    : { isRare: false, source: 'unavailable' };
  return { ...check, hist };
}

module.exports = { RARE_LOCAL_DAYS, rarityContext, checkLocalRarity };
