'use strict';
/** Shared by several modules of server/routes/audio/. */
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { localDateStr } = require('../../lib/local-date');
const { AUDIO_CONFIG_PATH } = require('../../lib/microphone');

const PROJECT_ROOT = path.join(__dirname, '..', '..', '..');
const AUDIO_RATE = 48000;

/**
 * Recursively scan SONGS_DIR for MP3 files modified in the last 48 h, sorted
 * chronologically. Used by /api/audio-stream for live playback of recent
 * detections.
 */
async function getRecentMp3s(songsDir) {
  const files  = [];
  const cutoff = Date.now() - 48 * 3600 * 1000;
  for (let daysAgo = 0; daysAgo <= 1; daysAgo++) {
    const d = new Date(Date.now() - daysAgo * 86400000);
    const dateStr = localDateStr(d);
    const dayDir  = path.join(songsDir, dateStr);
    let species;
    try { species = await fsp.readdir(dayDir); } catch(e) { continue; }
    for (const sp of species) {
      const spDir = path.join(dayDir, sp);
      let entries;
      try { entries = await fsp.readdir(spDir); } catch(e) { continue; }
      for (const f of entries) {
        if (!f.endsWith('.mp3')) continue;
        const fp = path.join(spDir, f);
        try {
          const { mtimeMs } = await fsp.stat(fp);
          if (mtimeMs >= cutoff) files.push({ path: fp, mtime: mtimeMs });
        } catch(e) {}
      }
    }
  }
  return files.sort((a, b) => a.mtime - b.mtime);
}

module.exports = { PROJECT_ROOT, AUDIO_RATE, AUDIO_CONFIG_PATH, getRecentMp3s };
