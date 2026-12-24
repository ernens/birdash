'use strict';
/**
 * A value from a request, made safe for one log line: control characters
 * (line breaks among them) become spaces, so a value cannot forge a second
 * line in the journal; long values are cut.
 */
function logSafe(v, max = 200) {
  return String(v).replace(/[\r\n]/g, ' ').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, max);
}

module.exports = { logSafe };
