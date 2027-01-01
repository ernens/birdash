'use strict';
/** Where the databases are. Apart from db.js, which opens them: some need the address of a database that does not open. */
const fs = require('fs');
const os = require('os');
const path = require('path');
let HOME = process.env.HOME || os.homedir();
// A test loads the code of the station it runs on: it must never open its
// databases, whatever file it requires. Those it starts have a HOME of their own.
const testing = !!process.env.NODE_TEST_CONTEXT && path.resolve(HOME) === path.resolve(os.userInfo().homedir);
if (testing) {
  HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'birdash-test-home-'));
  process.on('exit', () => fs.rmSync(HOME, { recursive: true, force: true }));
}

module.exports = {
  HOME,
  DB_PATH: (!testing && process.env.BIRDASH_DB) || path.join(HOME, 'birdash', 'data', 'birds.db'),
  BIRDASH_DB_PATH: path.join(HOME, 'birdash', 'birdash.db'),
};
