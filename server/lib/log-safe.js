'use strict';
/**
 * A value from a request, made safe for one log line: line breaks
 * are removed and other control characters become spaces, so a value cannot forge a second
 * line in the journal; long values are cut. Line breaks go first, in the form
 * CodeQL recognises.
 */
function logSafe(v, max = 200) {
  return String(v).replace(/\n|\r/g, '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, max);
}

module.exports = { logSafe };
