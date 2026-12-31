'use strict';
/** Reading a copy back: used by the monthly test and by a restore. */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { run } = require('./targets');
const { BackupError } = require('./config');

// A copy made by an update, on the station itself: update-20261231-120000-1.160.0
const LOCAL = /^update-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-(\d+\.\d+\.\d+)$/;
const NAME = /^([A-Za-z0-9-]+)-(db|config)-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.tar\.gz$/;

/** { station, part, at } from an archive's name (local time of the station), or null. */
function parse(name) {
  const l = LOCAL.exec(String(name));
  if (l) return { local: true, version: l[7], at: `${l[1]}-${l[2]}-${l[3]}T${l[4]}:${l[5]}:${l[6]}` };
  const m = NAME.exec(String(name));
  return m && { station: m[1], part: m[2], at: `${m[3]}-${m[4]}-${m[5]}T${m[6]}:${m[7]}:${m[8]}` };
}

/** Copies of the databases at the destination, newest first. */
async function copies(target) {
  const settings = new Set((await target.list('config').catch(() => [])).filter(parse).map(n => n.replace('-config-', '-db-')));
  return (await target.list('db')).filter(n => (parse(n) || {}).part === 'db')
    .map(name => ({ name, ...parse(name), settings: settings.has(name) }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Brings an archive into `dir` and opens it there. Only `<part>/` comes out. */
async function unpack(target, name, dir, onPercent) {
  const p = parse(name);
  if (!p) throw new BackupError('invalid_field', name);
  const file = path.join(dir, name), size = await target.size(`${p.part}/${name}`);
  if (!size) throw new BackupError('path_not_found', name);
  let shown = -1;
  await target.fetch(`${p.part}/${name}`, file, b => {
    const x = Math.floor(b / size * 100);
    if (onPercent && x !== shown) onPercent(shown = x);
  });
  if (fs.statSync(file).size !== size) throw new BackupError('size_mismatch', name);
  await fsp.rm(path.join(dir, p.part), { recursive: true, force: true });
  const r = await run('tar', ['-xzf', file, '-C', dir, '--no-same-owner', p.part]);
  if (r.code !== 0) throw new BackupError(/no space left/i.test(r.err) ? 'no_space_local' : 'copy_unreadable', name);
  fs.rmSync(file);
  return path.join(dir, p.part);
}

/** What a set of databases holds: { detections, first, last, species, validations }. */
function describe(files) {
  const Database = require('better-sqlite3'), out = {};
  const ask = (file, fn) => {
    if (!file || !fs.existsSync(file)) return;
    const db = new Database(file, { readonly: true, timeout: 10000 });
    try { fn(db); } finally { db.close(); }
  };
  ask(files['birds.db'], db => {
    Object.assign(out, db.prepare('SELECT COUNT(*) AS detections, MIN(Date) AS first, MAX(Date) AS last, COUNT(DISTINCT Sci_Name) AS species FROM detections').get());
  });
  try { ask(files['birdash.db'], db => { out.validations = db.prepare('SELECT COUNT(*) FROM validations').pluck().get(); }); } catch { /* unreadable: said by its absence */ }
  return out;
}

/** Brings a copy of the databases back and checks it. Resolves { files, manifest, info }. */
const verifyDb = async (target, name, dir, onPercent) => verifyDir(await unpack(target, name, dir, onPercent), name);

/** Checks the databases of a folder and its manifest. */
function verifyDir(at, name) {
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(at, 'manifest.json'), 'utf8')); } catch { throw new BackupError('copy_unreadable', name); }
  const Database = require('better-sqlite3'), files = {};
  for (const d of manifest.databases || []) {
    const file = path.join(at, path.basename(d.name));
    let check;
    try {
      const db = new Database(file, { readonly: true, fileMustExist: true });
      try { check = db.pragma('quick_check(1)', { simple: true }); } finally { db.close(); }
    } catch (e) { check = e.message; }
    if (check !== 'ok') throw new BackupError('copy_damaged', `${d.name}: ${check}`);
    files[path.basename(d.name)] = file;
  }
  if (!files['birds.db']) throw new BackupError('copy_unreadable', name);
  const info = describe(files), said = manifest.databases.find(d => d.name === 'birds.db').detections;
  if (Number.isFinite(said) && said !== info.detections) throw new BackupError('copy_damaged', `${info.detections}/${said}`);
  return { files, manifest, info };
}

module.exports = { parse, copies, unpack, verifyDb, verifyDir, describe };
