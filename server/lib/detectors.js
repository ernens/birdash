'use strict';
/**
 * The detectors of this station: those that made detections, and those that
 * run now. The pages speak of one model or of two accordingly.
 */
const engineStatus = require('./engine-status');

const LIKE = { birdnet: "Model NOT LIKE 'perch%'", perch: "Model LIKE 'perch%'" };
const AGAIN_MS = 10 * 60 * 1000;     // an absent one may come; a present one stays
const seen = {}, asked = {};

async function detectors(db) {
  const st = await engineStatus.read(), out = {};
  const running = [st.primary, st.secondary].filter(m => m && m.name).map(m => (/^perch/i.test(m.name) ? 'perch' : 'birdnet'));
  for (const d of ['birdnet', 'perch']) {
    if (!seen[d] && !(Date.now() - asked[d] < AGAIN_MS)) {
      asked[d] = Date.now();
      seen[d] = !!db.prepare(`SELECT EXISTS (SELECT 1 FROM detections WHERE ${LIKE[d]}) AS x`).get().x;
    }
    out[d] = !!seen[d] || running.includes(d);
  }
  // A station that has recorded nothing yet and does not run: say nothing wrong.
  if (!out.birdnet && !out.perch) out.birdnet = true;
  return out;
}

module.exports = { detectors };
