'use strict';
/**
 * The memory cards plugged into the Pi, to read the recordings of a recorder.
 *
 * A card is only ever read: when nothing mounted it yet, it is mounted
 * read-only, and given back once it is analysed. Only the systems of files that
 * recorders write are offered, never a disk the station runs on.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const BASE = '/media/birdash', KINDS = /^(vfat|exfat|msdos|ntfs|ntfs3)$/;
const MOST_FILES = 60000, DEPTH = 6;

const run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 30000, maxBuffer: 8 << 20 }, (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().slice(0, 300))) : resolve(String(out)))));

/** From the answer of lsblk: [{ uuid, dev, label, bytes, mount }], the cards that can be offered. */
function choose(tree) {
  const out = [];
  const points = d => [...(d.mountpoints || [d.mountpoint]).filter(Boolean), ...(d.children || []).flatMap(points)];
  for (const disk of (tree && tree.blockdevices) || []) {
    if (!['disk', 'loop'].includes(disk.type) || !(disk.hotplug === true || disk.hotplug === '1' || disk.tran === 'usb')) continue;
    if (points(disk).some(p => p === '/' || p === '[SWAP]' || /^\/(boot|home|usr|var)(\/|$)/.test(p))) continue;
    for (const p of [disk, ...(disk.children || [])]) {
      if (!KINDS.test(p.fstype || '') || !p.uuid || /^(bootfs|boot|system-boot|efi)$/i.test(p.label || '')) continue;
      out.push({ uuid: p.uuid, dev: p.path, label: p.label || '', bytes: +p.size || 0, mount: points(p)[0] || null });
    }
  }
  return out;
}

async function list({ ask = run } = {}) {
  try { return choose(JSON.parse(await ask('lsblk', ['-J', '-b', '-o', 'NAME,PATH,TYPE,FSTYPE,LABEL,UUID,SIZE,MOUNTPOINTS,HOTPLUG,TRAN']))); } catch (e) { console.warn('[readers]', e.message); return []; }
}

/** The folder where a card can be read, mounting it if nothing did. Throws when it is not there. */
async function open(uuid, { ask = run } = {}) {
  const card = (await list({ ask })).find(c => c.uuid === uuid);
  if (!card) throw Object.assign(new Error('the card is not there'), { code: 'card_gone' });
  if (card.mount) return card.mount;
  const where = path.join(BASE, card.uuid.replace(/[^A-Za-z0-9-]/g, ''));
  // By systemd itself, not from here: the engine has to see it as well.
  await ask('sudo', ['-n', 'systemd-mount', '--collect', '--options=ro,nosuid,nodev,noexec,umask=022', card.dev, where]).catch(e => { throw Object.assign(new Error(e.message), { code: 'card_closed' }); });
  return where;
}
/** Gives back a card this station mounted; one that somebody else did is left alone. */
async function release(mount, { ask = run } = {}) {
  if (!mount || !mount.startsWith(BASE + '/')) return false;
  try { await ask('sudo', ['-n', 'systemd-mount', '--umount', mount]); await ask('sudo', ['-n', 'rmdir', mount]).catch(() => {}); return true; } catch (e) { console.warn('[readers]', e.message); return false; }
}

/** The .wav files of a folder, [{ path, size }], and how many others were met. */
async function walk(root) {
  const found = [], stack = [[root, 0]];
  while (stack.length && found.length < MOST_FILES) {
    const [dir, depth] = stack.pop();
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'System Volume Information') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < DEPTH) stack.push([p, depth + 1]);
      else if (e.isFile() && /\.wav$/i.test(e.name)) found.push(p);
    }
  }
  return found.sort();
}
/** First and last bytes of a file. */
async function ends(file, first, last) {
  const h = await fs.promises.open(file, 'r');
  try {
    const { size } = await h.stat(), head = Buffer.alloc(Math.min(first, size)), tail = Buffer.alloc(Math.min(last, size));
    await h.read(head, 0, head.length, 0); await h.read(tail, 0, tail.length, size - tail.length);
    return { size, head, tail };
  } finally { await h.close(); }
}

module.exports = { BASE, choose, list, open, release, walk, ends };
