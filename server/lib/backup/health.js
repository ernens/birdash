'use strict';
/**
 * Are the copies any good?
 *
 *   config/backup-test.json    last copy read back from its destination
 *   config/backup-count.json   detections in the last normal copy
 */
const fs = require('fs');
const path = require('path');
const { CONFIG_PATH } = require('./config');

const DIR = path.dirname(CONFIG_PATH);
const TEST_PATH = path.join(DIR, 'backup-test.json'), COUNT_PATH = path.join(DIR, 'backup-count.json');
const TEST_EVERY_DAYS = 30;
const KEPT_SHARE = 0.9, SMALL = 100;   // below this share, and by more than this many

const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function write(f, data) {
  fs.writeFileSync(f + '.tmp', JSON.stringify(data));
  fs.renameSync(f + '.tmp', f);
}

const lastTest = () => read(TEST_PATH);
const noteTest = r => write(TEST_PATH, { at: new Date().toISOString(), ...r });
function testDue(now = Date.now()) {
  const t = lastTest();
  return !t || !t.ok || !(now - Date.parse(t.at) < TEST_EVERY_DAYS * 86400000);
}

/**
 * { now, before } when a copy holds far fewer detections than the last normal
 * one; else remembers its number and returns null.
 */
function fewer(now) {
  const n = Number(now) || 0, before = (read(COUNT_PATH) || {}).detections || 0;
  if (n < before * KEPT_SHARE && before - n > SMALL) return { now: n, before };
  write(COUNT_PATH, { detections: n });
  return null;
}
/** The last backup of the databases, if it raised that doubt and nobody has answered. */
function doubt(history) {
  for (const h of [...history].reverse()) {
    const s = Array.isArray(h.steps) && h.steps.find(x => x.id === 'db');
    if (s && s.ok) return s.fewer && (read(COUNT_PATH) || {}).detections === s.fewer.before ? s.fewer : null;
  }
  return null;
}
/** "This is normal": the number to compare with from now on. */
const acceptCount = n => write(COUNT_PATH, { detections: Number(n) || 0 });

module.exports = { lastTest, noteTest, testDue, fewer, doubt, acceptCount, TEST_EVERY_DAYS };
