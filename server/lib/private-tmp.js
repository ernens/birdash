'use strict';
/**
 * Temporary files nobody else can prepare.
 *
 * A fixed or guessable name in /tmp (pid + date) lets another account create
 * that path first, as a link to a file of its choice. mkdtemp makes a fresh
 * directory with an unguessable name, readable by this account only (700).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

/** { file, cleanup() } — `file` lies in a new private directory. */
function privateTmp(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-'));
  return {
    file: path.join(dir, name),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

module.exports = { privateTmp };
