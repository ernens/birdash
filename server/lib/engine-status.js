'use strict';
/**
 * What the detection engine is really running, as it says itself.
 *
 * The engine writes this file after each recording, each settings change and
 * every 30 s (engine.py, _write_status). It lives in memory (/dev/shm) to spare
 * the SD card; engine folder where there is no such thing.
 */
const fsp = require('fs').promises;
const path = require('path');
const { BIRDNET_CONF, BIRDNET_DIR } = require('./config');

const FILE = 'birdengine-status.json';
const STALE_S = 150;

async function read() {
  const files = process.env.BIRDENGINE_STATUS ? [process.env.BIRDENGINE_STATUS]
    : [path.join('/dev/shm', FILE), path.join(BIRDNET_DIR, FILE)];
  for (const f of files) {
    try {
      const s = JSON.parse(await fsp.readFile(f, 'utf8'));
      const saved = (await fsp.stat(BIRDNET_CONF)).mtimeMs / 1000;
      return { ...s, running: Date.now() / 1000 - s.ts < STALE_S, applied: s.conf_mtime >= saved - 0.01 };
    } catch { /* try the next one */ }
  }
  return { running: false, applied: false };
}

module.exports = { read };
