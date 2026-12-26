'use strict';
/**
 * The detectors of this station: those that made detections, and those that
 * run now. The pages speak of one model or of several accordingly.
 *
 * Three are told apart: BirdNET (V1, V2.4), BirdNET V3 and Perch. Two rows of
 * one song count as two opinions only when their detectors differ, and days
 * recorded with other detectors do not compare.
 */
const engineStatus = require('./engine-status');

const DETECTORS = ['birdnet', 'birdnet3', 'perch'];
/** Which detector a model name belongs to: 'perch', 'birdnet3' (V3) or
 *  'birdnet' (V1, V2.4). The same rule as engine/models.py and bird-shared.js. */
const family = m => (/^perch/i.test(m || '') ? 'perch' : /^birdnet.*v3\./i.test(m || '') ? 'birdnet3' : 'birdnet');

/** The same rule in SQL, for a column of model names. */
const familySql = (col = 'Model') => `CASE WHEN ${col} LIKE 'perch%' THEN 'perch' WHEN ${col} LIKE 'birdnet%v3.%' THEN 'birdnet3' ELSE 'birdnet' END`;
/** Condition: the rows of one detector ('' for an unknown name). */
const only = (det, col = 'Model') => (DETECTORS.includes(det) ? `(${familySql(col)}) = '${det}'` : '1');

/**
 * What makes the days of two periods comparable, from the detectors heard on
 * a day (a Set). BirdNET V2.4 is not in it: a quiet day may have none of its
 * detections, and next to Perch or V3 it changes little.
 */
const signature = fam => ['birdnet3', 'perch'].filter(d => fam.has(d)).join('+');

const AGAIN_MS = 10 * 60 * 1000;     // an absent one may come; a present one stays
const seen = {}, asked = {};

async function detectors(db) {
  const st = await engineStatus.read(), out = {};
  const running = [st.primary, st.secondary].filter(m => m && m.name).map(m => family(m.name));
  for (const d of DETECTORS) {
    if (!seen[d] && !(Date.now() - asked[d] < AGAIN_MS)) {
      asked[d] = Date.now();
      seen[d] = !!db.prepare(`SELECT EXISTS (SELECT 1 FROM detections WHERE ${only(d)}) AS x`).get().x;
    }
    out[d] = !!seen[d] || running.includes(d);
  }
  // A station that has recorded nothing yet and does not run: say nothing wrong.
  if (!DETECTORS.some(d => out[d])) out.birdnet = true;
  return out;
}

/** The models in service: { name, det, seconds }, those of the settings when the engine does not run. */
async function inService(cfg = {}) {
  const st = await engineStatus.read(), running = [st.primary, st.secondary].filter(m => m && m.name);
  const list = running.length ? running : [cfg.MODEL, cfg.DUAL_MODEL_ENABLED === '1' && cfg.SECONDARY_MODEL].filter(Boolean).map(name => ({ name, seconds: null }));
  return list.map(m => ({ name: m.name, det: family(m.name), seconds: m.seconds ?? null }));
}

// The pairs in which the first checks the second: the score the first must
// give, and the one from which the second is believed alone (engine.py CHECKS).
const CHECKS = {
  'birdnet+perch': [['BIRDNET_ECHO_CONFIDENCE', 0.15], ['PERCH_STANDALONE_CONFIDENCE', 0.85]],
  'birdnet3+perch': [['BIRDNET3_ECHO_CONFIDENCE', 0.5], ['PERCH_STANDALONE_CONFIDENCE', 0.85]],
  'birdnet+birdnet3': [['BIRDNET_ECHO_CONFIDENCE', 0.15], ['BIRDNET3_STANDALONE_CONFIDENCE', 0.85]],
};
/** The two detectors in service, the one that checks first; null with one. */
function pairOf(models) {
  const p = DETECTORS.filter(d => models.some(m => m.det === d));
  return p.length === 2 ? p : null;
}
function rulesOf(pair, cfg = {}) {
  const [echo, alone] = (CHECKS[(pair || []).join('+')] || CHECKS['birdnet+perch']).map(([k, v]) => parseFloat(cfg[k]) || v);
  return { dual: cfg.DUAL_CONFIRM_ENABLED === '1', echo, alone };
}
/** Where the engine counts how far these two agree. */
const agreementTable = pair => (pair && pair[1] === 'birdnet3' ? 'quality_agreement_v3' : 'quality_agreement');

module.exports = { inService, pairOf, rulesOf, agreementTable, detectors, DETECTORS, family, familySql, only, signature };
