'use strict';
/**
 * Zip archives.
 *   zip(files)      made in memory, without compression: a few sounds that are
 *                   already compressed and a small text. files: [{ name, data: Buffer }]
 *   new ZipStream(out)   written as it goes to a response, for what may be long:
 *                   await add(name, Buffer) as it is, await pack(name, chunks)
 *                   compressed, from texts that come one after the other, end()
 */
const zlib = require('zlib');
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c >>> 0; });
const crcOf = (c, buf) => { for (const b of buf) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return c; };
const crc32 = buf => (crcOf(0xffffffff, buf) ^ 0xffffffff) >>> 0;

function zip(files, when = new Date()) {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), day = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [], index = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2);          // version, names in UTF-8
    common.writeUInt16LE(time, 6); common.writeUInt16LE(day, 8);
    common.writeUInt32LE(crc32(f.data), 10); common.writeUInt32LE(f.data.length, 14); common.writeUInt32LE(f.data.length, 18);
    common.writeUInt16LE(name.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, name, f.data);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, name);
    at += 30 + name.length + f.data.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(dir.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, dir, Buffer.from('PK\x05\x06', 'latin1'), end]);
}

class ZipStream {
  constructor(out, when = new Date()) {
    this.out = out; this.at = 0; this.index = []; this.gone = false;
    this.time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
    this.day = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
    out.on('close', () => { this.gone = true; });
  }
  /** Waits when the other side reads slowly; stops when it left. */
  async write(buf) {
    if (this.gone) throw Object.assign(new Error('the download was stopped'), { code: 'gone' });
    this.at += buf.length;
    if (!this.out.write(buf)) await new Promise(ok => { const on = () => { this.out.off('drain', on); this.out.off('close', on); ok(); }; this.out.on('drain', on); this.out.on('close', on); });
  }
  /** The 26 bytes shared by a file and its line in the index. flags 8: sum and sizes come after the data. */
  common(name, method, flags, sum, packed, size) {
    const b = Buffer.alloc(26);
    b.writeUInt16LE(20, 0); b.writeUInt16LE(0x0800 | flags, 2); b.writeUInt16LE(method, 4); b.writeUInt16LE(this.time, 6); b.writeUInt16LE(this.day, 8);
    b.writeUInt32LE(sum, 10); b.writeUInt32LE(packed, 14); b.writeUInt32LE(size, 18); b.writeUInt16LE(name.length, 22);
    return b;
  }
  async add(fileName, data) {
    const name = Buffer.from(fileName), from = this.at, head = this.common(name, 0, 0, crc32(data), data.length, data.length);
    await this.write(Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), head, name])); await this.write(data);
    this.index.push({ name, head, from });
  }
  async pack(fileName, chunks) {
    const name = Buffer.from(fileName), from = this.at, z = zlib.createDeflateRaw({ level: 6 });
    await this.write(Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), this.common(name, 8, 8, 0, 0, 0), name]));
    let sum = 0xffffffff, size = 0;
    const start = this.at, feed = (async () => {
      for await (const c of chunks) { const b = Buffer.from(c); sum = crcOf(sum, b); size += b.length; if (!z.write(b)) await new Promise(ok => z.once('drain', ok)); }
      z.end();
    })().catch(e => z.destroy(e));
    for await (const b of z) await this.write(b);
    await feed;
    sum = (sum ^ 0xffffffff) >>> 0;
    const packed = this.at - start, tail = Buffer.alloc(16);
    tail.write('PK\x07\x08', 0, 'latin1'); tail.writeUInt32LE(sum, 4); tail.writeUInt32LE(packed, 8); tail.writeUInt32LE(size, 12);
    await this.write(tail);
    this.index.push({ name, head: this.common(name, 8, 8, sum, packed, size), from });
  }
  async end() {
    const from = this.at;
    for (const f of this.index) { const tail = Buffer.alloc(14); tail.writeUInt32LE(f.from, 10); await this.write(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), f.head, tail, f.name])); }
    const end = Buffer.alloc(22); end.write('PK\x05\x06', 0, 'latin1');
    end.writeUInt16LE(this.index.length, 8); end.writeUInt16LE(this.index.length, 10); end.writeUInt32LE(this.at - from, 12); end.writeUInt32LE(from, 16);
    await this.write(end);
    this.out.end();
  }
}

module.exports = { zip, crc32, ZipStream };
