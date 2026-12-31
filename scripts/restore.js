#!/usr/bin/env node
'use strict';
/**
 * Go back to a backup, also when the site no longer opens.
 *
 *   node scripts/restore.js list                      the copies at the destination
 *   node scripts/restore.js check NAME                bring one back and compare
 *   node scripts/restore.js run NAME [--settings]     put it in place
 *   node scripts/restore.js undo                      put back what was there before
 *
 * The page Settings > Backup runs the same commands.
 */
const path = require('path');
const { execFileSync } = require('child_process');

// By hand the service's settings are not there: without them, the wrong database.
for (const [key, re] of [['BIRDASH_DB', /\bBIRDASH_DB=(\S+)/], ['BIRDASH_PORT', /\bBIRDASH_PORT=(\d+)/]]) {
  if (process.env[key]) continue;
  try {
    const m = execFileSync('systemctl', ['show', 'birdash', '-p', 'Environment'], { encoding: 'utf8' }).match(re);
    if (m) process.env[key] = m[1];
  } catch { /* no such service here */ }
}
const restore = require(path.join(__dirname, '..', 'server', 'lib', 'backup', 'restore'));
const say = i => i ? `${i.detections} detections, ${i.first} to ${i.last}, ${i.species} species, ${i.validations ?? '?'} answers` : 'unreadable';

(async () => {
  const [action, name] = process.argv.slice(2);
  if (action === 'list') {
    const all = await restore.list();
    if (process.argv.includes('--json')) return process.stdout.write(JSON.stringify(all));
    for (const c of all) console.log(`${c.name}   ${c.at.replace('T', ' ')}   ${c.settings ? 'with settings' : ''}`);
    return all.length || console.log('No copy at the destination.');
  }
  if (!['check', 'run', 'undo'].includes(action) || (action !== 'undo' && !name)) {
    console.log('Usage: node scripts/restore.js list | check NAME | run NAME [--settings] | undo');
    process.exit(2);
  }
  const c = await restore.perform(action, name, { settings: process.argv.includes('--settings') });
  if (action === 'check') console.log(`Copy    : ${say(c.info)}\nStation : ${say(restore.present())}`);
  else console.log('Done. What was there before is kept: node scripts/restore.js undo');
})().then(() => process.exit(0), e => { console.error(`${e.code || ''} ${e.detail || e.message}`.trim()); process.exit(1); });
