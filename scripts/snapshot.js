#!/usr/bin/env node
'use strict';
/**
 * Copies the databases on the station itself, before an update.
 *
 *   node scripts/snapshot.js 1.160.0
 *
 * Exit code: 0 done, 3 not enough room, 4 a backup or a restore is running,
 * 1 anything else (a damaged database, for instance).
 */
const path = require('path');
const lib = path.join(__dirname, '..', 'server', 'lib', 'backup');
require(path.join(lib, 'service-env')).load();
const engine = require(path.join(lib, 'engine'));

(async () => {
  const version = process.argv[2];
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) { console.error('Usage: node scripts/snapshot.js VERSION'); process.exit(1); }
  if (!engine.lock()) { console.error('A backup or a restore is running'); process.exit(4); }
  try {
    const r = await require(path.join(lib, 'snapshot')).make(version);
    console.log(`Databases copied: ${r.name}, ${r.detections} detections`);
  } finally { engine.unlock(); }
})().then(() => process.exit(0), e => { console.error(`${e.code || ''} ${e.detail || e.message}`.trim()); process.exit(e.code === 'no_space_local' ? 3 : 1); });
