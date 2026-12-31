'use strict';
/**
 * A script started by hand does not have the settings of birdash.service, and
 * would take the wrong database: they are asked of systemd.
 */
const { execFileSync } = require('child_process');

function load() {
  const missing = ['BIRDASH_DB', 'BIRDASH_PORT'].filter(k => !process.env[k]);
  if (!missing.length) return;
  let said;
  try { said = execFileSync('systemctl', ['show', 'birdash', '-p', 'Environment'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return; }
  for (const k of missing) {
    const m = said.match(new RegExp(`\\b${k}=(\\S+)`));
    if (m) process.env[k] = m[1];
  }
}

module.exports = { load };
