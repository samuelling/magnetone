// The disk computer's filing system: the 1983 block-structured volume layout. A disk is numbered 512-byte blocks: two
// boot blocks, a four-block volume directory starting at block 2 (39-byte entries, thirteen to a block, the first one the
// volume's own name), a one-block map of free blocks, then files. A small file is one block (a seedling); a larger one has
// an index block listing its data blocks (a sapling); beyond 128 KB a master index of index blocks (a tree, read only here).
import { locate, blocksOf } from './gdrive.js';

export class FsError extends Error { get fs() { return true; } }
export const TYPES = { 0x04: 'TXT', 0x06: 'BIN', 0x0F: 'DIR', 0xFC: 'BAS', 0xFF: 'SYS', 0xFA: 'INT', 0xFD: 'VAR' };
const ENTRY = 39, PER = 13, DIR0 = 2, MAP = 6;
const u16 = (b, o) => b[o] | (b[o + 1] << 8), p16 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; };
export function cleanName(s) {
  const n = String(s).trim().toUpperCase().replace(/^\/[A-Z][A-Z0-9.]*\//, '').replace(/^\//, '');
  if (!/^[A-Z][A-Z0-9.]{0,14}$/.test(n)) throw new FsError('SYNTAX ERROR');
  return n;
}
function stamp(d = new Date()) { return [((d.getFullYear() % 100) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), (d.getHours() << 8) | d.getMinutes()]; }
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const showDate = v => (v ? `${String(v & 31).padStart(2)}-${MONTHS[((v >> 5) & 15) - 1] || '???'}-${String(v >> 9).padStart(2, '0')}` : '<NO DATE>');

// blocks held in memory (for laying a disk down, and for images)
export class RamBlocks {
  constructor(n, image = null) { this.n = n; this.b = new Uint8Array(n * 512); if (image) this.b.set(image.subarray(0, n * 512)); }
  block(k) { return this.b.subarray(k * 512, k * 512 + 512); }
  async read(k) { return this.block(k).slice(); }
  async write(k, d) { this.block(k).set(d.subarray(0, 512)); }
  async format() {}
}
// blocks on a drive: each read or write is one or two sectors, retried as the system did, with a recalibration between
export class DriveBlocks {
  constructor(drive) { this.drive = drive; }
  get n() { return blocksOf(this.drive.p); }
  where(q) { return this.drive.kind === '35' ? [q.i >> 1, q.i & 1, q.s] : [q.i, 0, q.s]; }
  fail(r, what) { throw new FsError(r.err === 'WP' ? 'WRITE PROTECTED' : 'I/O ERROR'); }
  wrap(e) { if (e && e.code === 'NR') throw new FsError('NO DEVICE CONNECTED'); throw e; }
  async sector(q) {
    let r;
    for (let tries = 0; tries < 4; tries++) {
      try { r = await this.drive.readSector(...this.where(q)); } catch (e) { this.wrap(e); }
      if (!r.err) return r.data;
      if (tries === 1) await this.drive.run(async () => { try { await this.drive.recalibrate(); } catch (e) { /* the disk came out */ } });
    }
    this.fail(r);
  }
  async read(k) { if (!this.drive.disk) throw new FsError('NO DEVICE CONNECTED'); const out = new Uint8Array(512); for (const q of locate(this.drive.p, k)) out.set((await this.sector(q)).subarray(0, q.n), q.o); return out; }
  async write(k, d) {
    if (!this.drive.disk) throw new FsError('NO DEVICE CONNECTED');
    for (const q of locate(this.drive.p, k)) { let r; try { r = await this.drive.writeSector(...this.where(q), d.subarray(q.o, q.o + q.n)); } catch (e) { this.wrap(e); } if (r.err) this.fail(r); }
  }
  // lay down every track, then read each back; returns the blocks that cannot be used
  async format(onStep) {
    const d = this.drive, p = d.p, badSec = new Set();
    if (!d.disk) throw new FsError('NO DEVICE CONNECTED');
    for (let t = 0; t < p.tracks; t++) for (let side = 0; side < p.sides; side++) {
      let r; try { r = await d.formatTrack(t, side); } catch (e) { this.wrap(e); } if (r.err) this.fail(r);
      let ok; try { ok = await d.verifyTrack(t, side); } catch (e) { this.wrap(e); }
      ok.forEach((v, s) => { if (!v) badSec.add(d.idx(t, side) * 16 + s); });
      if (onStep) onStep(t, side, ok.every(Boolean));
    }
    const bad = []; for (let b = 0; b < this.n; b++) if (locate(p, b).some(q => badSec.has(q.i * 16 + q.s))) bad.push(b);
    return bad;
  }
}

export class Volume {
  constructor(io) { this.io = io; }
  // ---- formatting
  static blank(n, name, bad = []) {
    const out = new Map(), [date, time] = stamp();
    for (let k = 0; k < 4; k++) {
      const b = new Uint8Array(512); p16(b, 0, k ? DIR0 + k - 1 : 0); p16(b, 2, k < 3 ? DIR0 + k + 1 : 0);
      if (!k) { b[4] = 0xF0 | name.length; for (let i = 0; i < name.length; i++) b[5 + i] = name.charCodeAt(i); p16(b, 0x1C, date); p16(b, 0x1E, time); b[0x22] = 0xC3; b[0x23] = ENTRY; b[0x24] = PER; p16(b, 0x27, MAP); p16(b, 0x29, n); }
      out.set(DIR0 + k, b);
    }
    const map = new Uint8Array(512); for (let k = 7; k < n; k++) if (!bad.includes(k)) map[k >> 3] |= 0x80 >> (k & 7);
    out.set(MAP, map); out.set(0, new Uint8Array(512)); out.set(1, new Uint8Array(512));
    return out;
  }
  async format(name, onStep) {
    name = cleanName(name);
    const bad = await this.io.format(onStep);
    if (bad.some(b => b < 7)) throw new FsError('I/O ERROR');
    for (const [k, b] of Volume.blank(this.io.n, name, bad)) await this.io.write(k, b);
    return { name, free: this.io.n - 7 - bad.length, bad: bad.length };
  }
  // ---- the directory
  async dirBlocks() {
    const out = []; let k = DIR0;
    while (k && out.length < 64) { const b = await this.io.read(k); out.push([k, b]); k = u16(b, 2); }
    const h = out[0][1];
    if ((h[4] >> 4) !== 0xF || h[0x23] !== ENTRY || h[0x24] !== PER) throw new FsError('NOT A DISK THIS SYSTEM KNOWS');
    return out;
  }
  static entries(blocks) {
    const out = [];
    blocks.forEach(([k, b], bi) => { for (let e = bi ? 0 : 1; e < PER; e++) { const o = 4 + e * ENTRY, st = b[o] >> 4, len = b[o] & 15; out.push({ k, b, o, st, name: st ? String.fromCharCode(...b.subarray(o + 1, o + 1 + len)) : '' }); } });
    return out;
  }
  static info(e) {
    const { b, o } = e;
    return { name: e.name, type: b[o + 0x10], typeName: TYPES[b[o + 0x10]] || '$' + b[o + 0x10].toString(16).toUpperCase().padStart(2, '0'), key: u16(b, o + 0x11), blocks: u16(b, o + 0x13), size: b[o + 0x15] | (b[o + 0x16] << 8) | (b[o + 0x17] << 16),
      locked: !(b[o + 0x1E] & 0x02), aux: u16(b, o + 0x1F), date: showDate(u16(b, o + 0x21) || u16(b, o + 0x18)), st: e.st };
  }
  async catalog() {
    const blocks = await this.dirBlocks(), h = blocks[0][1], map = await this.io.read(u16(h, 0x27)), total = u16(h, 0x29);
    let free = 0; for (let k = 0; k < total; k++) if (map[k >> 3] & (0x80 >> (k & 7))) free++;
    return { name: String.fromCharCode(...h.subarray(5, 5 + (h[4] & 15))), files: Volume.entries(blocks).filter(e => e.st).map(Volume.info), free, total };
  }
  async find(name) { name = cleanName(name); const blocks = await this.dirBlocks(), e = Volume.entries(blocks).find(x => x.st && x.name === name); return { blocks, e, name }; }
  async dataBlocks(f) {
    const n = Math.ceil(f.size / 512);
    if (f.st === 1) return [f.key];
    const idx = async k => { const b = await this.io.read(k); return Array.from({ length: 256 }, (_, i) => b[i] | (b[256 + i] << 8)); };
    if (f.st === 2) return (await idx(f.key)).slice(0, n);
    if (f.st === 3) { const out = []; for (const k of (await idx(f.key)).slice(0, Math.ceil(n / 256))) out.push(...(k ? await idx(k) : new Array(256).fill(0))); return out.slice(0, n); }
    throw new FsError('FILE TYPE MISMATCH');
  }
  async load(name) {
    const { e } = await this.find(name); if (!e) throw new FsError('PATH NOT FOUND');
    const f = Volume.info(e), out = new Uint8Array(f.size); let o = 0;
    for (const k of await this.dataBlocks(f)) { if (k) out.set((await this.io.read(k)).subarray(0, Math.min(512, f.size - o)), o); o += 512; }
    return { bytes: out, type: f.type, aux: f.aux, typeName: f.typeName };
  }
  async release(f, map) { const ks = (await this.dataBlocks(f)).filter(Boolean); if (f.st === 2) ks.push(f.key); for (const k of ks) map[k >> 3] |= 0x80 >> (k & 7); }
  async save(name, bytes, type = 0xFC, aux = 0x0801) {
    const { blocks, e: old, name: nm } = await this.find(name), h = blocks[0][1], mapK = u16(h, 0x27), total = u16(h, 0x29), map = await this.io.read(mapK);
    if (bytes.length > 256 * 512) throw new FsError('DISK FULL');
    let e = old, f0 = null;
    if (old) { f0 = Volume.info(old); if (f0.locked) throw new FsError('FILE LOCKED'); if (f0.type !== type) throw new FsError('FILE TYPE MISMATCH'); if (f0.st > 2) throw new FsError('FILE TYPE MISMATCH'); await this.release(f0, map); }
    else { e = Volume.entries(blocks).find(x => !x.st); if (!e) throw new FsError('DIRECTORY FULL'); }
    const nData = Math.max(1, Math.ceil(bytes.length / 512)), need = nData + (nData > 1 ? 1 : 0), got = [];
    for (let k = 7; k < total && got.length < need; k++) if (map[k >> 3] & (0x80 >> (k & 7))) got.push(k);
    if (got.length < need) throw new FsError('DISK FULL');
    for (const k of got) map[k >> 3] &= ~(0x80 >> (k & 7));
    const key = got[0], data = nData > 1 ? got.slice(1) : got;
    for (let i = 0; i < nData; i++) { const b = new Uint8Array(512); b.set(bytes.subarray(i * 512, i * 512 + 512)); await this.io.write(data[i], b); }
    if (nData > 1) { const b = new Uint8Array(512); data.forEach((k, i) => { b[i] = k & 255; b[256 + i] = k >> 8; }); await this.io.write(key, b); }
    const { b, o } = e, [date, time] = stamp();
    if (!old) { b.fill(0, o, o + ENTRY); p16(b, o + 0x18, date); p16(b, o + 0x1A, time); b[o + 0x1E] = 0xC3; p16(b, o + 0x25, DIR0); p16(h, 0x25, u16(h, 0x25) + 1); }
    b[o] = ((nData > 1 ? 2 : 1) << 4) | nm.length; for (let i = 0; i < 15; i++) b[o + 1 + i] = i < nm.length ? nm.charCodeAt(i) : 0;
    b[o + 0x10] = type; p16(b, o + 0x11, key); p16(b, o + 0x13, need); b[o + 0x15] = bytes.length & 255; b[o + 0x16] = (bytes.length >> 8) & 255; b[o + 0x17] = bytes.length >> 16;
    p16(b, o + 0x1F, aux); p16(b, o + 0x21, date); p16(b, o + 0x23, time);
    await this.io.write(mapK, map); await this.io.write(e.k, b); if (e.k !== DIR0 && !old) await this.io.write(DIR0, h);
    let free = 0; for (let k = 0; k < total; k++) if (map[k >> 3] & (0x80 >> (k & 7))) free++;
    return { blocks: need, free };
  }
  async del(name) {
    const { blocks, e } = await this.find(name); if (!e) throw new FsError('PATH NOT FOUND');
    const f = Volume.info(e), h = blocks[0][1], mapK = u16(h, 0x27), map = await this.io.read(mapK);
    if (f.locked) throw new FsError('FILE LOCKED'); if (f.st > 2) throw new FsError('FILE TYPE MISMATCH');
    await this.release(f, map); e.b[e.o] = 0; p16(h, 0x25, Math.max(0, u16(h, 0x25) - 1));
    await this.io.write(mapK, map); await this.io.write(e.k, e.b); if (e.k !== DIR0) await this.io.write(DIR0, h);
  }
  async rename(a, bname) {
    const { blocks, e } = await this.find(a), nm = cleanName(bname); if (!e) throw new FsError('PATH NOT FOUND');
    if (Volume.entries(blocks).some(x => x.st && x.name === nm)) throw new FsError('DUPLICATE FILE NAME');
    if (Volume.info(e).locked) throw new FsError('FILE LOCKED');
    const { b, o } = e; b[o] = (b[o] & 0xF0) | nm.length; for (let i = 0; i < 15; i++) b[o + 1 + i] = i < nm.length ? nm.charCodeAt(i) : 0;
    await this.io.write(e.k, b);
  }
  async lock(name, on) { const { e } = await this.find(name); if (!e) throw new FsError('PATH NOT FOUND'); e.b[e.o + 0x1E] = on ? 0x21 : 0xC3; await this.io.write(e.k, e.b); }
}
// a volume built in memory: [[name, bytes, type, aux], …]
export async function buildVolume(n, name, files) {
  const ram = new RamBlocks(n); for (const [k, b] of Volume.blank(n, name)) ram.block(k).set(b);
  const v = new Volume(ram); for (const [nm, bytes, type, aux] of files) await v.save(nm, bytes, type, aux);
  return ram;
}
