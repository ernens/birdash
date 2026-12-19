'use strict';
/**
 * Settings files that ship with the repository AND can be edited from the UI.
 *
 * Writing to the shipped copy makes git see a modified file, which blocks the
 * in-app update (and a forced update then erases the user's profiles). So the
 * user's copy lives in config/local/, ignored by git, and starts as a copy of
 * the shipped one on the first change.
 */
const fs = require('fs');
const path = require('path');

const CONFIG_DIR = path.join(__dirname, '..', '..', 'config');
const LOCAL_DIR = path.join(CONFIG_DIR, 'local');

/** File to read: the user's copy when there is one, else the shipped one. */
function readPath(name) {
  const local = path.join(LOCAL_DIR, name);
  return fs.existsSync(local) ? local : path.join(CONFIG_DIR, name);
}

/** File to write: the user's copy, created from the shipped one if needed. */
function writePath(name) {
  const local = path.join(LOCAL_DIR, name);
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  try { fs.copyFileSync(path.join(CONFIG_DIR, name), local, fs.constants.COPYFILE_EXCL); } catch (e) {
    if (e.code !== 'EEXIST' && e.code !== 'ENOENT') throw e;
  }
  return local;
}

module.exports = { readPath, writePath };
