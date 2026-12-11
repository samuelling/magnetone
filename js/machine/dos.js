// The disk's filing system: new code that keeps the 1978 single-density layout, so disks written here have the directory
// a disk from that machine had. 35 tracks × 10 sectors × 256 bytes; space is handed out in granules of 5 sectors (two to a
// track); the directory is track 17: sector 0 the granule allocation table (GAT), sector 1 the hash index table (HIT),
// sectors 2–9 eight 32-byte entries each.
import { TRACKS, SECTORS, SECSIZE } from '../disk-core.js';

export const DIR_TRACK = 17, GRAN = 5, GRANS = TRACKS * 2;
export class DosError extends Error { get dos() { return true; } }
const BLANK_PW = [0x96, 0x42];

export const hashName = n11 => { let a = 0; for (let i = 0; i < 11; i++) { a ^= n11.charCodeAt(i); a = ((a << 1) | (a >> 7)) & 255; } return a || 1; };
// "NAME/EXT:0" → the 11 characters the directory holds
export function parseSpec(spec) {
  const m = /^\s*([A-Za-z][A-Za-z0-9]{0,7})(?:\/([A-Za-z0-9]{1,3}))?(?:\.[^:]*)?(?::(\d))?\s*$/.exec(spec || '');
  if (!m) throw new DosError('BAD FILE NAME');
  if (m[3] && m[3] !== '0') throw new DosError('DRIVE NOT IN SYSTEM');
  return (m[1].toUpperCase().padEnd(8) + (m[2] || '').toUpperCase().padEnd(3));
}
export const showName = n11 => { const n = n11.slice(0, 8).trimEnd(), e = n11.slice(8).trimEnd(); return e ? `${n}/${e}` : n; };
const str = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));

// Sectors in memory: for building a disk before it is laid down, and for reading a disk image file.
export class RamIO {
  constructor(image = null) { this.b = image ? Uint8Array.from(image) : new Uint8Array(TRACKS * SECTORS * SECSIZE).fill(0xE5); }
  sector(t, s) { return this.b.subarray((t * SECTORS + s) * SECSIZE, (t * SECTORS + s + 1) * SECSIZE); }
  async read(t, s) { return this.sector(t, s).slice(); }
  async write(t, s, data) { this.sector(t, s).set(data.subarray(0, SECSIZE)); }
  async format() {}
  async verify() { return new Array(SECTORS).fill(true); }
}
// Sectors on the drive, the way a DOS used it: try again when a read fails, and re-seek from track 0 in case the head is off.
export class DriveIO {
  constructor(drive) { this.drive = drive; }
  fail(r, t, s, what) {
    if (r.err === 'WP') throw new DosError('DISK WRITE PROTECTED');
    throw new DosError(`DISK I/O ERROR - ${what} TRACK ${t}, SECTOR ${s}`);
  }
  wrap(e) { if (e && e.code === 'NR') throw new DosError('DRIVE NOT READY'); throw e; }
  async read(t, s) {
    let r;
    try { for (let i = 0; i < 4; i++) { r = await this.drive.readSector(t, s); if (!r.err) return r.data; if (i === 1) await this.drive.run(() => this.drive.restore()); } } catch (e) { this.wrap(e); }
    this.fail(r, t, s, 'READING');
  }
  async write(t, s, data, dam = 0xFB) {
    let r;
    try { for (let i = 0; i < 3; i++) { r = await this.drive.writeSector(t, s, data, dam); if (!r.err || r.err === 'WP') break; if (i === 0) await this.drive.run(() => this.drive.restore()); } } catch (e) { this.wrap(e); }
    if (r.err) this.fail(r, t, s, 'WRITING');
  }
  async format(t) { let r; try { r = await this.drive.formatTrack(t); } catch (e) { this.wrap(e); } if (r.err) this.fail(r, t, 0, 'FORMATTING'); }
  async verify(t) { try { return await this.drive.verifyTrack(t); } catch (e) { this.wrap(e); } }
}

export class Dos {
  constructor(io) { this.io = io; }
  dam(t) { return t === DIR_TRACK ? 0xFA : 0xFB; }
  rd(s) { return this.io.read(DIR_TRACK, s); }
  wr(s, b) { return this.io.write(DIR_TRACK, s, b, 0xFA); }
  // ---- format: write every track, check every track, lock out what does not read back, write an empty directory
  async format(name = 'MAGNETON', onStep = null) {
    for (let t = 0; t < TRACKS; t++) { await this.io.format(t); if (onStep) onStep('F', t, true); }
    const locked = [];
    for (let t = 0; t < TRACKS; t++) { const ok = (await this.io.verify(t)).every(Boolean); if (!ok) locked.push(t); if (onStep) onStep('V', t, ok); }
    if (locked.includes(DIR_TRACK) || locked.includes(0)) throw new DosError(`CAN'T FORMAT - TRACK ${locked.includes(0) ? 0 : DIR_TRACK} IS BAD`);
    for (const [s, b] of Dos.emptyDirectory(name, locked)) await this.wr(s, b);
    const boot = new Uint8Array(SECSIZE); boot.set([...'MAGNETONE DATA DISK. NOT A SYSTEM DISK.'].map(c => c.charCodeAt(0)));
    await this.io.write(0, 0, boot);
    return { locked, free: GRANS - 3 - 2 * locked.length };
  }
  static emptyDirectory(name, locked = []) {
    const gat = new Uint8Array(SECSIZE).fill(0xFF), hit = new Uint8Array(SECSIZE), out = [];
    for (let t = 0; t < TRACKS; t++) { gat[t] = 0xFC; gat[0x60 + t] = 0xFC; }
    gat[0] = 0xFD; gat[DIR_TRACK] = 0xFF;
    for (const t of locked) { gat[t] = 0xFF; gat[0x60 + t] = 0xFF; }
    gat.set(BLANK_PW, 0xCE);
    const d = new Date(), date = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${String(d.getFullYear() % 100).padStart(2, '0')}`;
    gat.set([...(name.toUpperCase().slice(0, 8).padEnd(8) + date)].map(c => c.charCodeAt(0)), 0xD0);
    gat.fill(0x20, 0xE0); gat[0xE0] = 0x0D;
    const first = new Uint8Array(SECSIZE);
    const sys = (o, attr, n11, ern, ext) => { first[o] = attr; first.set([...n11].map(c => c.charCodeAt(0)), o + 5); first.set(BLANK_PW, o + 16); first.set(BLANK_PW, o + 18); first[o + 20] = ern; first.fill(0xFF, o + 22, o + 32); first.set(ext, o + 22); };
    sys(0, 0x5E, 'BOOT    SYS', 5, [0, 0]); sys(32, 0x5D, 'DIR     SYS', 10, [DIR_TRACK, 1]);
    hit[0x00] = hashName('BOOT    SYS'); hit[0x20] = hashName('DIR     SYS');
    out.push([0, gat], [1, hit], [2, first]);
    for (let s = 3; s < SECTORS; s++) out.push([s, new Uint8Array(SECSIZE)]);
    return out;
  }
  // ---- reading the directory
  async tables() { return { gat: await this.rd(0), hit: await this.rd(1) }; }
  static freeGrans(gat) { let n = 0; for (let t = 0; t < TRACKS; t++) for (let g = 0; g < 2; g++) if (!(gat[t] & (1 << g))) n++; return n; }
  async dir() {
    const { gat, hit } = await this.tables(), files = [], cache = new Map();
    for (let dec = 0; dec < 256; dec++) {
      if (!hit[dec] || (dec & 0x1F) > 7) continue;
      const sec = (dec & 0x1F) + 2; if (!cache.has(sec)) cache.set(sec, await this.rd(sec));
      const e = cache.get(sec).subarray(dec & 0xE0, (dec & 0xE0) + 32);
      if (!(e[0] & 0x10) || (e[0] & 0x80)) continue;
      const ern = e[20] | (e[21] << 8), size = e[3] ? Math.max(0, ern - 1) * 256 + e[3] : ern * 256;
      files.push({ name: showName(str(e, 5, 11)), size, sys: !!(e[0] & 0x40), hidden: !!(e[0] & 0x08), dec });
    }
    return { files, free: Dos.freeGrans(gat), name: str(gat, 0xD0, 8).trimEnd(), date: str(gat, 0xD8, 8) };
  }
  async find(n11, hit) {
    const h = hashName(n11);
    for (let dec = 0; dec < 256; dec++) {
      if (hit[dec] !== h || (dec & 0x1F) > 7) continue;
      const sec = (dec & 0x1F) + 2, buf = await this.rd(sec), o = dec & 0xE0;
      if ((buf[o] & 0x90) === 0x10 && str(buf, o + 5, 11) === n11) return { dec, sec, buf, o };
    }
    return null;
  }
  // the granules of a file, following continuation entries
  async grans(f) {
    const out = [], chain = [f]; let cur = f;
    for (let guard = 0; guard < 16; guard++) {
      let next = null;
      for (let i = 0; i < 5; i++) {
        const tr = cur.buf[cur.o + 22 + 2 * i], gb = cur.buf[cur.o + 23 + 2 * i];
        if (tr === 0xFF) break;
        if (tr === 0xFE) { next = gb; break; }
        for (let k = 0; k <= (gb & 31); k++) out.push(tr * 2 + (gb >> 5) + k);
      }
      if (next === null) break;
      const sec = (next & 0x1F) + 2; cur = { dec: next, sec, buf: sec === cur.sec ? cur.buf : await this.rd(sec), o: next & 0xE0 }; chain.push(cur);
    }
    return { grans: out, chain };
  }
  async load(spec) {
    const n11 = parseSpec(spec), { hit } = await this.tables(), f = await this.find(n11, hit);
    if (!f) throw new DosError('FILE NOT FOUND');
    const e = f.buf.subarray(f.o, f.o + 32), ern = e[20] | (e[21] << 8), size = e[3] ? Math.max(0, ern - 1) * 256 + e[3] : ern * 256;
    const { grans } = await this.grans(f), out = new Uint8Array(ern * SECSIZE);
    for (let i = 0; i < ern; i++) {
      const g = grans[Math.floor(i / GRAN)]; if (g === undefined) throw new DosError('FILE HAS NO SPACE ALLOCATED');
      out.set(await this.io.read(g >> 1, (g & 1) * GRAN + (i % GRAN)), i * SECSIZE);
    }
    return out.subarray(0, size);
  }
  // ---- writing
  async release(f, gat, hit, dirs) {
    const { grans, chain } = await this.grans(f);
    for (const g of grans) gat[g >> 1] &= ~(1 << (g & 1));
    for (const c of chain) { const b = dirs.get(c.sec) || c.buf; dirs.set(c.sec, b); if (c !== f) { b.fill(0, c.o, c.o + 32); hit[c.dec] = 0; } }
  }
  async save(spec, bytes) {
    const n11 = parseSpec(spec), { gat, hit } = await this.tables(), dirs = new Map();
    const dirBuf = async sec => { if (!dirs.has(sec)) dirs.set(sec, await this.rd(sec)); return dirs.get(sec); };
    let f = await this.find(n11, hit);
    if (f) { dirs.set(f.sec, f.buf); await this.release(f, gat, hit, dirs); }
    const freeDec = () => { for (let e = 0; e < 8; e++) for (let s = 0; s < 8; s++) { const dec = (e << 5) | s; if (!hit[dec]) return dec; } throw new DosError('DIRECTORY FULL'); };
    if (!f) { const dec = freeDec(); f = { dec, sec: (dec & 0x1F) + 2, o: dec & 0xE0 }; f.buf = await dirBuf(f.sec); }
    // space: from the track after the directory outwards, then the tracks before it
    const nsec = Math.ceil(bytes.length / SECSIZE), need = Math.max(1, Math.ceil(nsec / GRAN)), got = [];
    const order = []; for (let t = DIR_TRACK + 1; t < TRACKS; t++) order.push(t); for (let t = DIR_TRACK - 1; t >= 0; t--) order.push(t);
    for (const t of order) for (let g = 0; g < 2 && got.length < need; g++) if (!(gat[t] & (1 << g))) got.push(t * 2 + g);
    if (got.length < need) throw new DosError('DISK FULL');
    for (const g of got) gat[g >> 1] |= 1 << (g & 1);
    for (let i = 0; i < nsec; i++) {
      const g = got[Math.floor(i / GRAN)], sec = new Uint8Array(SECSIZE); sec.set(bytes.subarray(i * SECSIZE, (i + 1) * SECSIZE));
      await this.io.write(g >> 1, (g & 1) * GRAN + (i % GRAN), sec);
    }
    // runs of neighbouring granules become extents; more than four runs continue in another entry
    const runs = []; for (const g of got) { const r = runs[runs.length - 1]; if (r && r[0] + r[1] === g && r[1] < 32) r[1]++; else runs.push([g, 1]); }
    let cur = f, e = cur.buf; hit[cur.dec] = hashName(n11);
    const head = (c, attr, back) => { const b = c.buf, o = c.o; b.fill(0, o, o + 32); b[o] = attr; b[o + 1] = back; b.set([...n11].map(ch => ch.charCodeAt(0)), o + 5); b.set(BLANK_PW, o + 16); b.set(BLANK_PW, o + 18); b.fill(0xFF, o + 22, o + 32); };
    head(cur, 0x10, 0); e[cur.o + 3] = bytes.length & 255; e[cur.o + 20] = nsec & 255; e[cur.o + 21] = nsec >> 8;
    let slot = 0;
    for (let i = 0; i < runs.length; i++) {
      if (slot === 4 && runs.length - i > 1) {
        const dec = freeDec(), nx = { dec, sec: (dec & 0x1F) + 2, o: dec & 0xE0 }; nx.buf = await dirBuf(nx.sec); hit[dec] = hashName(n11);
        cur.buf[cur.o + 30] = 0xFE; cur.buf[cur.o + 31] = dec; head(nx, 0x90, cur.dec); cur = nx; slot = 0;
      }
      const [g, n] = runs[i]; cur.buf[cur.o + 22 + 2 * slot] = g >> 1; cur.buf[cur.o + 23 + 2 * slot] = ((g & 1) << 5) | (n - 1); slot++;
    }
    for (const [sec, b] of dirs) await this.wr(sec, b);
    await this.wr(1, hit); await this.wr(0, gat);
    return { sectors: nsec, free: Dos.freeGrans(gat) };
  }
  async kill(spec) {
    const n11 = parseSpec(spec), { gat, hit } = await this.tables(), f = await this.find(n11, hit);
    if (!f) throw new DosError('FILE NOT FOUND');
    const dirs = new Map([[f.sec, f.buf]]);
    await this.release(f, gat, hit, dirs);
    f.buf.fill(0, f.o, f.o + 32); hit[f.dec] = 0;
    for (const [sec, b] of dirs) await this.wr(sec, b);
    await this.wr(1, hit); await this.wr(0, gat);
  }
}
// a formatted, empty disk's sectors in memory (and files put on it), ready to be laid down
export async function buildImage(name, files = []) {
  const io = new RamIO(), dos = new Dos(io);
  for (const [s, b] of Dos.emptyDirectory(name)) io.sector(DIR_TRACK, s).set(b);
  const boot = io.sector(0, 0); boot.fill(0); boot.set([...'MAGNETONE DATA DISK. NOT A SYSTEM DISK.'].map(c => c.charCodeAt(0)));
  for (const [spec, bytes] of files) await dos.save(spec, bytes);
  return io;
}
