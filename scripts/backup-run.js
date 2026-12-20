#!/usr/bin/env node
'use strict';
/**
 * BirdStation backup, in its own process. Started by the server.
 *
 *   node scripts/backup-run.js              back up now, with the saved settings
 *   node scripts/backup-run.js --scheduled  same, retrying if the NAS is asleep
 *   node scripts/backup-run.js --test       test the destination given as JSON on stdin
 *
 * By hand, set BIRDASH_DB as in birdash.service if your database is elsewhere
 * than ~/birdash/data/birds.db.
 */
const path = require('path');
const lib = path.join(__dirname, '..', 'server', 'lib', 'backup');

(async () => {
  if (process.argv.includes('--test')) {
    let input = '';
    for await (const c of process.stdin) input += c;
    const { type, dest, acceptNewKey } = JSON.parse(input);
    const { testTarget, killChildren } = require(path.join(lib, 'targets'));
    process.on('SIGTERM', () => { killChildren(); process.exit(1); });
    process.stdout.write(JSON.stringify(await testTarget(type, dest, { acceptNewKey })));
    process.exit(0);
  }
  await require(path.join(lib, 'engine')).backup({ scheduled: process.argv.includes('--scheduled') });
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
