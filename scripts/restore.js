#!/usr/bin/env node
'use strict';
/**
 * Go back to a backup, also when the site no longer opens.
 *
 *   node scripts/restore.js list                      the copies
 *   node scripts/restore.js check NAME                bring one back and compare
 *   node scripts/restore.js run NAME [--settings]     put it in place
 *                                    [--only-answers] only birdash.db: validations, not the detections
 *   node scripts/restore.js undo                      put back what was there before
 *
 * The page Settings > Backup runs the same commands.
 */
const path = require('path');
require(path.join(__dirname, '..', 'server', 'lib', 'backup', 'service-env')).load();
const restore = require(path.join(__dirname, '..', 'server', 'lib', 'backup', 'restore'));
const say = i => i ? `${i.detections} detections, ${i.first} to ${i.last}, ${i.species} species, ${i.validations ?? '?'} answers` : 'unreadable';

(async () => {
  const [action, name] = process.argv.slice(2);
  if (action === 'list') {
    const all = await restore.list();
    if (process.argv.includes('--json')) return process.stdout.write(JSON.stringify(all));
    for (const c of all.copies) console.log(`${c.name}   ${c.at.replace('T', ' ')}   ${c.settings ? 'with settings' : c.local ? 'on the station, before an update' : ''}`);
    if (all.error) console.log(`The backup place cannot be reached: ${all.error.code} ${all.error.detail || ''}`);
    return all.copies.length || console.log('No copy at the destination.');
  }
  if (!['check', 'run', 'undo'].includes(action) || (action !== 'undo' && !name)) {
    console.log('Usage: node scripts/restore.js list | check NAME | run NAME [--settings] [--only-answers] | undo');
    process.exit(2);
  }
  const c = await restore.perform(action, name, { settings: process.argv.includes('--settings'), onlyAnswers: process.argv.includes('--only-answers') });
  if (action === 'check') console.log(`Copy    : ${say(c.info)}\nStation : ${say(restore.present())}`);
  else console.log('Done. What was there before is kept: node scripts/restore.js undo');
})().then(() => process.exit(0), e => { console.error(`${e.code || ''} ${e.detail || e.message}`.trim()); process.exit(1); });
