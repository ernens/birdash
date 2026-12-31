'use strict';
/** Where the databases are. Apart from db.js, which opens them: some need the address of a database that does not open. */
const path = require('path');
const HOME = process.env.HOME || require('os').homedir();

module.exports = {
  DB_PATH: process.env.BIRDASH_DB || path.join(HOME, 'birdash', 'data', 'birds.db'),
  BIRDASH_DB_PATH: path.join(HOME, 'birdash', 'birdash.db'),
};
